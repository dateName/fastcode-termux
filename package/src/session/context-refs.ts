import { createHash } from "node:crypto";

export interface ContextRefInput {
    kind: "path" | "uri";
    target: string;
    label?: string;
}

export interface ContextRefRecord extends ContextRefInput {
    id: number;
    digest: string;
}

export interface ContextRefBundle {
    refs: ContextRefRecord[];
    text: string;
    hash: string;
    /** Context refs render metadata only; they never read or embed file contents. */
    readFiles: false;
}

export type ContextRefCode = "INVALID_REF" | "TOO_MANY" | "TOO_LONG" | "PATH_ESCAPE" | "UNSAFE_URI";

export type ContextRefResult =
    | { ok: true; bundle: ContextRefBundle }
    | { ok: false; code: ContextRefCode; error: string; index?: number };

export interface ContextRefOptions {
    maxRefs?: number;
    maxTargetChars?: number;
    maxLabelChars?: number;
}

const DEFAULT_MAX_REFS = 16;
const DEFAULT_MAX_TARGET_CHARS = 512;
const DEFAULT_MAX_LABEL_CHARS = 80;

function limit(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function fail(code: ContextRefCode, error: string, index?: number): ContextRefResult {
    return { ok: false, code, error, ...(index !== undefined ? { index } : {}) };
}

function safePath(target: string): boolean {
    if (target.includes("\0") || /[\u0000-\u001f]/.test(target))
        return false;
    if (/^[A-Za-z]:[\\/]/.test(target) || target.startsWith("/") || target.startsWith("\\"))
        return false;
    return !target.split(/[\\/]+/).includes("..");
}

function safeUri(target: string): boolean {
    return /^(file|https?):\/\//i.test(target) && !target.includes("\0") && !/[\u0000-\u001f]/.test(target);
}

/**
 * Validate and render explicit context references. Only metadata is inserted
 * into prompt text; file/URI targets are never opened or attached here.
 */
export function buildContextRefs(input: unknown, options: ContextRefOptions = {}): ContextRefResult {
    if (!Array.isArray(input))
        return fail("INVALID_REF", "context refs must be an array");
    const maxRefs = limit(options.maxRefs, DEFAULT_MAX_REFS);
    const maxTargetChars = limit(options.maxTargetChars, DEFAULT_MAX_TARGET_CHARS);
    const maxLabelChars = limit(options.maxLabelChars, DEFAULT_MAX_LABEL_CHARS);
    if (input.length > maxRefs)
        return fail("TOO_MANY", `too many context refs (${input.length} > ${maxRefs})`);
    const refs: ContextRefRecord[] = [];
    for (let index = 0; index < input.length; index += 1) {
        const raw = input[index] as Partial<ContextRefInput> | null | undefined;
        if (!raw || typeof raw !== "object")
            return fail("INVALID_REF", "context ref must be an object", index);
        if (raw.kind !== "path" && raw.kind !== "uri")
            return fail("INVALID_REF", `context ref kind must be path or uri`, index);
        if (typeof raw.target !== "string" || !raw.target.trim())
            return fail("INVALID_REF", "context ref target must be a non-empty string", index);
        if (raw.target.length > maxTargetChars)
            return fail("TOO_LONG", `context ref target exceeds ${maxTargetChars} chars`, index);
        if (raw.label !== undefined) {
            if (typeof raw.label !== "string")
                return fail("INVALID_REF", "context ref label must be a string", index);
            if (raw.label.length > maxLabelChars)
                return fail("TOO_LONG", `context ref label exceeds ${maxLabelChars} chars`, index);
        }
        if (raw.kind === "path") {
            if (!safePath(raw.target))
                return fail("PATH_ESCAPE", `unsafe context ref path "${raw.target}"`, index);
        }
        else if (!safeUri(raw.target)) {
            return fail("UNSAFE_URI", `unsafe context ref uri "${raw.target}"`, index);
        }
        const digest = createHash("sha256").update(`${raw.kind}:${raw.target}`).digest("hex").slice(0, 8);
        refs.push({
            kind: raw.kind,
            target: raw.target,
            ...(raw.label !== undefined ? { label: raw.label } : {}),
            id: index + 1,
            digest,
        });
    }
    const text = refs.length === 0
        ? ""
        : ["## Context references (metadata only; not auto-read)", ...refs.map((ref) =>
            `- [ctx#${ref.id}] ${ref.kind}: ${ref.target} (sha256:${ref.digest})${ref.label ? ` — ${ref.label}` : ""}`,
        )].join("\n");
    const bundle: ContextRefBundle = Object.freeze({
        refs: Object.freeze(refs.map((ref) => Object.freeze(ref))) as ContextRefRecord[],
        text,
        hash: createHash("sha256").update(text).digest("hex"),
        readFiles: false,
    });
    return { ok: true, bundle };
}
