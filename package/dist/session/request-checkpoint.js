import { createHash } from "node:crypto";
import { redactDeep, redactSensitive } from "../agent/policy/sensitive.js";
export const REQUEST_CHECKPOINT_VERSION = 2;
const checkpointState = new WeakMap();
export function requestCheckpointModeFromEnv() {
    const raw = (process.env["FASTCODE_REQUEST_CHECKPOINT_MODE"] ?? "").trim().toLowerCase();
    return raw === "full" ? "full" : "compact";
}
function stableValue(value) {
    if (Array.isArray(value))
        return value.map(stableValue);
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.keys(value)
            .filter((key) => value[key] !== undefined)
            .sort()
            .map((key) => [key, stableValue(value[key])]));
    }
    return value;
}
function sha256(value) {
    return "sha256:" + createHash("sha256").update(JSON.stringify(stableValue(value))).digest("hex");
}
export function requestSystemHash(system) {
    return sha256(redactSensitive(system ?? "").text);
}
export function requestMessagesHash(messages) {
    return sha256(redactDeep(messages ?? []));
}
export function buildRequestCheckpointEntry(request, options = {}) {
    const mode = options.mode ?? requestCheckpointModeFromEnv();
    const systemHash = requestSystemHash(request.system);
    const historyHash = requestMessagesHash(request.messages);
    const base = {
        type: "request_checkpoint",
        version: REQUEST_CHECKPOINT_VERSION,
        mode,
        turn: request.turn,
        providerId: request.providerId,
        model: request.model,
        systemHash,
        historyHash,
        messageCount: request.messages.length,
        toolNames: request.toolNames,
        fromFactSeq: options.fromFactSeq,
        toFactSeq: options.toFactSeq,
        deltaFromCheckpointSeq: options.deltaFromCheckpointSeq ?? null,
    };
    if (mode === "compact")
        return base;
    return {
        ...base,
        system: request.system ? redactSensitive(request.system).text : undefined,
        messages: redactDeep(request.messages),
    };
}
export function requestCheckpointModeOf(entry) {
    if (entry?.version === REQUEST_CHECKPOINT_VERSION && entry?.mode === "compact")
        return "compact";
    if (entry?.version === REQUEST_CHECKPOINT_VERSION && entry?.mode === "full")
        return "full";
    return "legacy-full";
}
export function appendRequestCheckpoint(session, request, appendEntry = (entry) => session.append(entry)) {
    const mode = requestCheckpointModeFromEnv();
    const previous = checkpointState.get(session) ?? { lastCheckpointSeq: null, lastToFactSeq: 0 };
    const toFactSeq = session.count();
    const entry = buildRequestCheckpointEntry(request, {
        mode,
        fromFactSeq: previous.lastToFactSeq + 1,
        toFactSeq,
        deltaFromCheckpointSeq: previous.lastCheckpointSeq,
    });
    const seq = appendEntry(entry);
    if (!seq)
        return { ok: false, seq: 0, entry, mode, error: "session log write failed" };
    checkpointState.set(session, {
        lastCheckpointSeq: seq,
        lastToFactSeq: toFactSeq,
    });
    return { ok: true, seq, entry, mode };
}
