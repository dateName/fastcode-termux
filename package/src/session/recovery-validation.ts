import { resolve, sep } from "node:path";

export const CHECKPOINT_SCHEMA_VERSION = 1;
export const MAX_CHECKPOINT_FACT_BYTES = 256 * 1024;
export const MAX_CHECKPOINT_ACTIVE_FILES = 200;

export interface RecoveryValidation {
    ok: boolean;
    schemaVersion: number;
    errors: string[];
    warnings: string[];
    completed: boolean;
    checkpointCount: number;
}

function inside(root: string, target: string): boolean {
    const base = resolve(root);
    const full = resolve(target);
    return full === base || full.startsWith(base + sep);
}

export function validateRecoveryFacts(facts: any[], cwd: string): RecoveryValidation {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (facts.length === 0)
        return { ok: true, schemaVersion: CHECKPOINT_SCHEMA_VERSION, errors, warnings, completed: false, checkpointCount: 0 };
    if (!facts.some((fact) => fact?.type === "session_start"))
        errors.push("session_start fact is missing");
    const checkpoints = facts.filter((fact) => fact?.type === "checkpoint");
    for (let index = 0; index < checkpoints.length; index += 1) {
        const fact = checkpoints[index];
        if (Buffer.byteLength(JSON.stringify(fact), "utf8") > MAX_CHECKPOINT_FACT_BYTES)
            errors.push(`checkpoint[${index}] exceeds ${MAX_CHECKPOINT_FACT_BYTES} bytes`);
        if (fact.schemaVersion !== undefined && fact.schemaVersion !== CHECKPOINT_SCHEMA_VERSION)
            errors.push(`checkpoint[${index}] has unsupported schemaVersion ${String(fact.schemaVersion)}`);
        const turn = Number(fact.turn);
        if (!Number.isFinite(turn) || turn < 0)
            errors.push(`checkpoint[${index}] has invalid turn`);
        if (typeof fact.cwd !== "string" || !fact.cwd)
            errors.push(`checkpoint[${index}] is missing cwd`);
        if (!Array.isArray(fact.activeFiles)) {
            errors.push(`checkpoint[${index}] is missing activeFiles array`);
            continue;
        }
        if (fact.activeFiles.length > MAX_CHECKPOINT_ACTIVE_FILES)
            errors.push(`checkpoint[${index}] has too many activeFiles (${fact.activeFiles.length} > ${MAX_CHECKPOINT_ACTIVE_FILES})`);
        for (const file of fact.activeFiles) {
            if (!file || typeof file.path !== "string" || !file.path || typeof file.sha1_8 !== "string" || !file.sha1_8) {
                errors.push(`checkpoint[${index}] has invalid activeFile entry`);
                continue;
            }
            if (cwd && !inside(cwd, file.path))
                errors.push(`checkpoint[${index}] active file outside recovery cwd: ${file.path}`);
        }
    }
    const completed = facts.some((fact) => fact?.type === "session_end");
    return { ok: errors.length === 0, schemaVersion: CHECKPOINT_SCHEMA_VERSION, errors, warnings, completed, checkpointCount: checkpoints.length };
}
