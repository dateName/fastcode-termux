import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { redactSensitive, RULESET_VERSION } from "../agent/policy/sensitive.js";

export const RAW_OUTPUT_THRESHOLD_CHARS = 30_000;
export const RAW_FILE_MAX_CHARS = 1_000_000;
export const RAW_SESSION_MAX_CHARS = 50_000_000;
export const RAW_OUTPUT_DEFAULT_RETENTION_DAYS = 30;

export interface RawCleanupResult {
    removed: number;
    protectedReferenced: number;
    sessionDirsPruned: number;
    skippedSymlinks: number;
}

export function rawOutputRetentionDays(): number {
    const raw = Number(process.env["FASTCODE_RAW_OUTPUT_RETENTION_DAYS"]);
    if (!Number.isFinite(raw) || raw < 0)
        return RAW_OUTPUT_DEFAULT_RETENTION_DAYS;
    return Math.floor(raw);
}

function rawArtifactIsReferenced(sessionsDir: string, sessionName: string, rawRef: string): boolean {
    const log = join(sessionsDir, `${sessionName}.jsonl`);
    if (!existsSync(log))
        return false;
    try {
        // Raw artifacts are session-scoped: protect a file while its owning
        // session log still references it (including compacted/resumed logs).
        return readFileSync(log, "utf8").includes(rawRef);
    }
    catch {
        // If the reference cannot be checked, prefer keeping the artifact.
        return true;
    }
}

/**
 * Best-effort age-based cleanup of session raw artifacts. It only removes
 * regular files under <sessions>/outputs/<session>/ and never follows or
 * deletes symlinks. Files still referenced by their owning session log are
 * protected even when older than the retention window. Zero retention
 * disables cleanup.
 */
export function cleanupExpiredRawOutputs(
    sessionsDir: string,
    options: { maxAgeDays?: number; now?: number } = {},
): RawCleanupResult {
    const result: RawCleanupResult = { removed: 0, protectedReferenced: 0, sessionDirsPruned: 0, skippedSymlinks: 0 };
    const days = options.maxAgeDays ?? rawOutputRetentionDays();
    if (days <= 0)
        return result;
    const now = options.now ?? Date.now();
    const cutoff = now - days * 24 * 60 * 60 * 1000;
    const root = join(sessionsDir, "outputs");
    let rootInfo;
    try {
        rootInfo = lstatSync(root);
    }
    catch {
        return result;
    }
    if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink())
        return result;
    let sessionEntries;
    try {
        sessionEntries = readdirSync(root, { withFileTypes: true });
    }
    catch {
        return result;
    }
    for (const entry of sessionEntries) {
        const sessionDir = join(root, entry.name);
        try {
            const info = lstatSync(sessionDir);
            if (info.isSymbolicLink()) {
                result.skippedSymlinks += 1;
                continue;
            }
            if (!info.isDirectory())
                continue;
            for (const file of readdirSync(sessionDir, { withFileTypes: true })) {
                const target = join(sessionDir, file.name);
                try {
                    const fileInfo = lstatSync(target);
                    if (fileInfo.isSymbolicLink()) {
                        result.skippedSymlinks += 1;
                        continue;
                    }
                    if (!fileInfo.isFile())
                        continue;
                    if (fileInfo.mtimeMs < cutoff) {
                        const rawRef = `outputs/${entry.name}/${file.name}`;
                        if (rawArtifactIsReferenced(sessionsDir, entry.name, rawRef)) {
                            result.protectedReferenced += 1;
                            continue;
                        }
                        unlinkSync(target);
                        result.removed += 1;
                    }
                }
                catch {
                    // best effort; another process may have removed it
                }
            }
            if (readdirSync(sessionDir).length === 0) {
                rmdirSync(sessionDir);
                result.sessionDirsPruned += 1;
            }
        }
        catch {
            // best effort
        }
    }
    return result;
}

export interface CollectionMeta {
    rawRef?: string;
    sha1_8?: string;
    outputChars: number;
    droppedChars: number;
    redacted: number;
    rulesetVersion: string;
    error?: "too_large" | "quota" | "write_failed";
}

export type RawArtifactVerification =
    | { ok: true; sha1_8: string }
    | { ok: false; error: "missing" | "meta_missing" | "meta_corrupt" | "hash_mismatch" | "path_escape" };

export function sessionOutputId(sessionFile: string): string {
    return basename(sessionFile).replace(/[.]jsonl$/i, "");
}

function outputsDir(sessionFile: string): string {
    return join(dirname(sessionFile), "outputs", sessionOutputId(sessionFile));
}

function sessionRawBytes(sessionFile: string): number {
    const dir = outputsDir(sessionFile);
    if (!existsSync(dir))
        return 0;
    let total = 0;
    for (const name of readdirSync(dir)) {
        if (!name.endsWith(".txt"))
            continue;
        try {
            total += readFileSync(join(dir, name), "utf8").length;
        }
        catch {
            // best effort
        }
    }
    return total;
}

/** Persist the full tool output for a fact; redaction applies only to this file. */
export function saveRawOutput(sessionFile: string, seq: number, content: string, droppedChars = 0, options: { force?: boolean } = {}): CollectionMeta {
    const outputChars = content.length;
    const base: CollectionMeta = {
        outputChars,
        droppedChars,
        redacted: 0,
        rulesetVersion: RULESET_VERSION,
    };
    if (!options.force && outputChars <= RAW_OUTPUT_THRESHOLD_CHARS)
        return base;
    if (outputChars > RAW_FILE_MAX_CHARS)
        return { ...base, droppedChars: outputChars, error: "too_large" };
    if (sessionRawBytes(sessionFile) + outputChars > RAW_SESSION_MAX_CHARS)
        return { ...base, droppedChars: outputChars, error: "quota" };
    const dir = outputsDir(sessionFile);
    try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const safe = redactSensitive(content);
        const sha1_8 = createHash("sha1").update(safe.text).digest("hex").slice(0, 8);
        const file = join(dir, seq + ".txt");
        writeFileSync(file, safe.text, { encoding: "utf8", mode: 0o600 });
        writeFileSync(join(dir, seq + ".json"), JSON.stringify({
            version: 1,
            outputChars,
            redacted: safe.redacted,
            rulesetVersion: RULESET_VERSION,
            sha1_8,
        }), { encoding: "utf8", mode: 0o600 });
        return {
            ...base,
            rawRef: relative(dirname(sessionFile), file).replace(/\\/g, "/"),
            sha1_8,
            redacted: safe.redacted,
        };
    }
    catch {
        return { ...base, droppedChars: outputChars, error: "write_failed" };
    }
}

/** Model-facing hint for a successful spill or a structured spill failure. */
export function rawCollectionHint(meta: CollectionMeta | undefined): string {
    if (meta?.rawRef) {
        return `\n\n[raw output truncated; rawRef=${meta.rawRef}; read full output with read_file {"path":"raw://${meta.rawRef}","offset":1,"limit":2000}]`;
    }
    if (meta?.error) {
        return `\n\n[raw output offload failed: ${meta.error}; showing bounded output (${meta.outputChars} chars, dropped ${meta.droppedChars})]`;
    }
    return "";
}

export function readRawOutput(sessionFile: string, rawRef: string): string | undefined {
    const root = dirname(sessionFile);
    const file = join(root, rawRef);
    const rel = relative(root, file).replace(/\\/g, "/");
    if (rel.startsWith("..") || rel.startsWith("/"))
        return undefined;
    try {
        return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    }
    catch {
        return undefined;
    }
}

/** Read only a file under this session's own outputs/ directory. */
export function readSessionRawOutput(sessionFile: string, rawRef: string): string | undefined {
    const prefix = `outputs/${sessionOutputId(sessionFile)}/`;
    if (!rawRef.startsWith(prefix))
        return undefined;
    const name = rawRef.slice(prefix.length);
    if (!name || name.includes("/") || name.includes("\\") || name.includes("..") || !/^[A-Za-z0-9._-]+\.txt$/.test(name))
        return undefined;
    return readRawOutput(sessionFile, rawRef);
}

/** Verify an offloaded artifact against its sidecar handle and sha1_8. */
export function verifyRawOutputArtifact(sessionFile: string, rawRef: string): RawArtifactVerification {
    const text = readSessionRawOutput(sessionFile, rawRef);
    if (text === undefined)
        return { ok: false, error: "missing" };
    const metaRef = rawRef.replace(/\.txt$/, ".json");
    if (metaRef === rawRef)
        return { ok: false, error: "path_escape" };
    const prefix = `outputs/${sessionOutputId(sessionFile)}/`;
    if (!metaRef.startsWith(prefix))
        return { ok: false, error: "path_escape" };
    const metaName = metaRef.slice(prefix.length);
    if (!metaName || metaName.includes("/") || metaName.includes("\\") || metaName.includes("..") || !/^[A-Za-z0-9._-]+\.json$/.test(metaName))
        return { ok: false, error: "path_escape" };
    let meta: any;
    try {
        const raw = readFileSync(join(dirname(sessionFile), metaRef), "utf8");
        meta = JSON.parse(raw);
    }
    catch (err: any) {
        return { ok: false, error: err?.code === "ENOENT" ? "meta_missing" : "meta_corrupt" };
    }
    const actual = createHash("sha1").update(text).digest("hex").slice(0, 8);
    if (typeof meta?.sha1_8 !== "string" || meta.sha1_8 !== actual)
        return { ok: false, error: "hash_mismatch" };
    return { ok: true, sha1_8: actual };
}

export function removeRawOutputsForSession(sessionFile: string): void {
    try {
        rmSync(outputsDir(sessionFile), { recursive: true, force: true });
    }
    catch {
        // best effort
    }
}
