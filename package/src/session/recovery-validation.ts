import { resolve, sep } from "node:path";
import { requestCheckpointModeOf } from "./request-checkpoint.js";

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
    requestCheckpointCount: number;
}

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

function inside(root: string, target: string): boolean {
    const base = resolve(root);
    const full = resolve(target);
    return full === base || full.startsWith(base + sep);
}

export function validateRecoveryFacts(facts: any[], cwd: string): RecoveryValidation {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (facts.length === 0)
        return { ok: true, schemaVersion: CHECKPOINT_SCHEMA_VERSION, errors, warnings, completed: false, checkpointCount: 0, requestCheckpointCount: 0 };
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
    let maxFactSeq = 0;
    const seqs = new Set<number>();
    for (const fact of facts) {
        const seq = Number(fact?.seq);
        if (Number.isFinite(seq)) {
            seqs.add(seq);
            if (seq > maxFactSeq)
                maxFactSeq = seq;
        }
    }
    const requestCheckpoints = facts.filter((fact) => fact?.type === "request_checkpoint");
    for (let index = 0; index < requestCheckpoints.length; index += 1) {
        const fact = requestCheckpoints[index];
        const mode = requestCheckpointModeOf(fact);
        if (mode === "legacy-full")
            continue;
        if (fact.version !== 2 || (fact.mode !== "compact" && fact.mode !== "full")) {
            errors.push(`request_checkpoint[${index}] has unsupported version/mode`);
            continue;
        }
        if (fact.historyHash !== undefined && (typeof fact.historyHash !== "string" || !HASH_PATTERN.test(fact.historyHash)))
            errors.push(`request_checkpoint[${index}] has invalid historyHash`);
        if (fact.systemHash !== undefined && (typeof fact.systemHash !== "string" || !HASH_PATTERN.test(fact.systemHash)))
            errors.push(`request_checkpoint[${index}] has invalid systemHash`);
        if (mode === "compact") {
            if (typeof fact.historyHash !== "string" || !HASH_PATTERN.test(fact.historyHash))
                errors.push(`request_checkpoint[${index}] compact mode requires a valid historyHash`);
            if (typeof fact.systemHash !== "string" || !HASH_PATTERN.test(fact.systemHash))
                errors.push(`request_checkpoint[${index}] compact mode requires a valid systemHash`);
            if (!Number.isInteger(fact.messageCount) || fact.messageCount < 0)
                errors.push(`request_checkpoint[${index}] has invalid messageCount`);
            if (!Array.isArray(fact.toolNames) || fact.toolNames.some((name: unknown) => typeof name !== "string"))
                errors.push(`request_checkpoint[${index}] has invalid toolNames`);
            const fromSeq = Number(fact.fromFactSeq);
            const toSeq = Number(fact.toFactSeq);
            if (!Number.isInteger(fromSeq) || fromSeq < 1 || !Number.isInteger(toSeq) || toSeq < fromSeq)
                errors.push(`request_checkpoint[${index}] has invalid fact range ${String(fact.fromFactSeq)}..${String(fact.toFactSeq)}`);
            else {
                if (maxFactSeq > 0 && toSeq > maxFactSeq)
                    errors.push(`request_checkpoint[${index}] references missing facts up to seq ${toSeq}`);
                const rangeFacts = facts.filter((entry) => {
                    const seq = Number(entry?.seq);
                    return Number.isFinite(seq) && seq >= fromSeq && seq <= toSeq;
                });
                if (rangeFacts.length === 0)
                    errors.push(`request_checkpoint[${index}] references an empty fact range ${fromSeq}..${toSeq}`);
            }
            if (fact.deltaFromCheckpointSeq !== null && fact.deltaFromCheckpointSeq !== undefined) {
                const deltaSeq = Number(fact.deltaFromCheckpointSeq);
                if (!Number.isInteger(deltaSeq) || !seqs.has(deltaSeq))
                    errors.push(`request_checkpoint[${index}] references missing delta checkpoint seq ${String(fact.deltaFromCheckpointSeq)}`);
            }
        }
        else if (fact.messages !== undefined && !Array.isArray(fact.messages))
            errors.push(`request_checkpoint[${index}] full mode has invalid messages`);
    }
    const completed = facts.some((fact) => fact?.type === "session_end");
    return {
        ok: errors.length === 0,
        schemaVersion: CHECKPOINT_SCHEMA_VERSION,
        errors,
        warnings,
        completed,
        checkpointCount: checkpoints.length,
        requestCheckpointCount: requestCheckpoints.length,
    };
}
