export const DEFAULT_LOOP_DETECTION = Object.freeze({
    window: 5,
    readOnlyThreshold: 5,
    sideEffectThreshold: 3,
    exemptReadOnly: false,
});
export const DEFAULT_SHELL_TIMEOUT_MS = 120_000;
function positiveInt(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}
export function loopDetectionFromEnv(env = process.env) {
    return {
        window: positiveInt(env["FASTCODE_LOOP_WINDOW"], DEFAULT_LOOP_DETECTION.window),
        readOnlyThreshold: positiveInt(env["FASTCODE_LOOP_READONLY_THRESHOLD"], DEFAULT_LOOP_DETECTION.readOnlyThreshold),
        sideEffectThreshold: positiveInt(env["FASTCODE_LOOP_SIDE_EFFECT_THRESHOLD"], DEFAULT_LOOP_DETECTION.sideEffectThreshold),
        exemptReadOnly: ["1", "true", "yes", "on"].includes((env["FASTCODE_LOOP_EXEMPT_READONLY"] ?? "").trim().toLowerCase()),
    };
}
export function shellDefaultTimeoutMs(env = process.env) {
    return positiveInt(env["FASTCODE_SHELL_TIMEOUT_MS"], DEFAULT_SHELL_TIMEOUT_MS);
}
