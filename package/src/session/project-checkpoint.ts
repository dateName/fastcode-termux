import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { getPaths } from "../config/paths.js";
import type { ActiveFile } from "./log.js";

export const PROJECT_CHECKPOINT_VERSION = 1;

export interface ProjectCheckpoint {
    version: 1;
    cwd: string;
    cwdDigest: string;
    sessionFile: string;
    lastFactSeq: number;
    epoch: string;
    activeFiles: ActiveFile[];
    updatedAt: string;
}

export type ProjectCheckpointRead =
    | { ok: true; checkpoint: ProjectCheckpoint }
    | { ok: false; error: "missing" | "corrupt" | "version_mismatch" | "path_escape" | "cwd_mismatch" | string };

function digestFor(cwd: string): string {
    return createHash("sha1").update(resolve(cwd)).digest("hex").slice(0, 12);
}

function checkpointsDir(): string {
    return join(getPaths().sessions, "checkpoints");
}

function inside(root: string, target: string): boolean {
    const base = resolve(root);
    const full = resolve(target);
    return full === base || full.startsWith(base + sep);
}

export function projectCheckpointPath(cwd: string): string {
    return join(checkpointsDir(), digestFor(cwd) + ".json");
}

export function saveProjectCheckpoint(cwd: string, input: { sessionFile: string; lastFactSeq: number; epoch: string; activeFiles?: ActiveFile[] }): ProjectCheckpoint {
    if (typeof cwd !== "string" || !cwd.trim())
        throw new Error("project checkpoint requires cwd");
    if (!inside(getPaths().sessions, input.sessionFile))
        throw new Error("project checkpoint sessionFile must be under sessions/");
    const checkpoint: ProjectCheckpoint = {
        version: PROJECT_CHECKPOINT_VERSION,
        cwd: resolve(cwd),
        cwdDigest: digestFor(cwd),
        sessionFile: resolve(input.sessionFile),
        lastFactSeq: Number.isFinite(input.lastFactSeq) ? input.lastFactSeq : 0,
        epoch: String(input.epoch ?? "none"),
        activeFiles: Array.isArray(input.activeFiles) ? input.activeFiles.slice(0, 200) : [],
        updatedAt: new Date().toISOString(),
    };
    const target = projectCheckpointPath(cwd);
    mkdirSync(checkpointsDir(), { recursive: true, mode: 0o700 });
    const tmp = target + "." + process.pid + ".tmp";
    try {
        writeFileSync(tmp, JSON.stringify(checkpoint, null, 2), { encoding: "utf8", mode: 0o600 });
        renameSync(tmp, target);
    }
    catch (err) {
        try {
            rmSync(tmp, { force: true });
        }
        catch {
            // best effort
        }
        throw err;
    }
    return checkpoint;
}

export function loadProjectCheckpoint(cwd: string): ProjectCheckpointRead {
    let raw: any;
    try {
        raw = JSON.parse(readFileSync(projectCheckpointPath(cwd), "utf8"));
    }
    catch (err: any) {
        if (err?.code === "ENOENT")
            return { ok: false, error: "missing" };
        return { ok: false, error: "corrupt" };
    }
    if (!raw || raw.version !== PROJECT_CHECKPOINT_VERSION)
        return { ok: false, error: "version_mismatch" };
    if (raw.cwdDigest !== digestFor(cwd))
        return { ok: false, error: "cwd_mismatch" };
    if (typeof raw.sessionFile !== "string" || !inside(getPaths().sessions, raw.sessionFile))
        return { ok: false, error: "path_escape" };
    if (typeof raw.cwd !== "string" || resolve(raw.cwd) !== resolve(cwd))
        return { ok: false, error: "cwd_mismatch" };
    return {
        ok: true,
        checkpoint: {
            version: PROJECT_CHECKPOINT_VERSION,
            cwd: raw.cwd,
            cwdDigest: raw.cwdDigest,
            sessionFile: resolve(raw.sessionFile),
            lastFactSeq: Number(raw.lastFactSeq) || 0,
            epoch: String(raw.epoch ?? "none"),
            activeFiles: Array.isArray(raw.activeFiles) ? raw.activeFiles : [],
            updatedAt: String(raw.updatedAt ?? ""),
        },
    };
}

export function clearProjectCheckpoint(cwd: string): void {
    try {
        rmSync(projectCheckpointPath(cwd), { force: true });
    }
    catch {
        // best effort
    }
}
