export const DEFAULT_REPETITION_GUARD = Object.freeze({
    mode: "warn",
    minUnitChars: 8,
    maxUnitChars: 256,
    minRepeats: 8,
    minCoveredChars: 96,
    tailChars: 8192,
});
function positiveInt(value, fallback, minimum = 1) {
    const n = Number(value);
    return Number.isFinite(n) && n >= minimum ? Math.floor(n) : fallback;
}
function validUnit(unit) {
    if (!/[A-Za-z0-9]/.test(unit))
        return false;
    if (/^[0-9]+$/.test(unit))
        return false;
    return true;
}
export function normalizeRepetitionGuardOptions(input = {}) {
    const mode = input.mode === "off" || input.mode === "stop" || input.mode === "warn"
        ? input.mode
        : DEFAULT_REPETITION_GUARD.mode;
    const minUnitChars = positiveInt(input.minUnitChars, DEFAULT_REPETITION_GUARD.minUnitChars, 2);
    const maxUnitChars = Math.max(minUnitChars, positiveInt(input.maxUnitChars, DEFAULT_REPETITION_GUARD.maxUnitChars, minUnitChars));
    const minRepeats = positiveInt(input.minRepeats, DEFAULT_REPETITION_GUARD.minRepeats, 2);
    const minCoveredChars = positiveInt(input.minCoveredChars, DEFAULT_REPETITION_GUARD.minCoveredChars, 1);
    const tailChars = Math.max(maxUnitChars * minRepeats, positiveInt(input.tailChars, DEFAULT_REPETITION_GUARD.tailChars, maxUnitChars * minRepeats));
    return { mode, minUnitChars, maxUnitChars, minRepeats, minCoveredChars, tailChars };
}
export function repetitionGuardOptionsFromEnv(env = process.env) {
    const rawMode = String(env["FASTCODE_REPETITION_GUARD"] ?? "").trim().toLowerCase();
    const mode = rawMode === "off" || rawMode === "stop" ? rawMode : "warn";
    return normalizeRepetitionGuardOptions({
        mode,
        minRepeats: positiveInt(env["FASTCODE_REPETITION_MIN_REPEATS"], DEFAULT_REPETITION_GUARD.minRepeats, 2),
        minCoveredChars: positiveInt(env["FASTCODE_REPETITION_MIN_CHARS"], DEFAULT_REPETITION_GUARD.minCoveredChars, 1),
    });
}
export function detectRepetition(text, options = {}) {
    const opts = normalizeRepetitionGuardOptions(options);
    if (opts.mode === "off")
        return undefined;
    const tail = text.length > opts.tailChars ? text.slice(-opts.tailChars) : text;
    if (tail.length < opts.minRepeats * opts.minUnitChars)
        return undefined;
    const maxUnit = Math.min(opts.maxUnitChars, Math.floor(tail.length / opts.minRepeats));
    for (let unitLength = opts.minUnitChars; unitLength <= maxUnit; unitLength += 1) {
        const required = Math.max(opts.minRepeats, Math.ceil(opts.minCoveredChars / unitLength));
        if (tail.length < required * unitLength)
            continue;
        const unit = tail.slice(tail.length - unitLength);
        if (!validUnit(unit))
            continue;
        let repeats = 1;
        let cursor = tail.length - unitLength;
        while (cursor >= unitLength && tail.slice(cursor - unitLength, cursor) === unit && repeats < required) {
            repeats += 1;
            cursor -= unitLength;
        }
        if (repeats >= required) {
            return {
                unit: unit.slice(0, 80),
                unitLength,
                repeats,
                coveredChars: repeats * unitLength,
                mode: opts.mode,
            };
        }
    }
    return undefined;
}
/** Bounded tail detector for streaming text. */
export class RepetitionDetector {
    options;
    tail = "";
    reported = false;
    constructor(options = {}) {
        this.options = normalizeRepetitionGuardOptions(options);
    }
    push(delta) {
        if (this.options.mode === "off" || this.reported)
            return undefined;
        this.tail += String(delta ?? "");
        if (this.tail.length > this.options.tailChars)
            this.tail = this.tail.slice(-this.options.tailChars);
        const hit = detectRepetition(this.tail, this.options);
        if (hit) {
            this.reported = true;
            return hit;
        }
        return undefined;
    }
    reset() {
        this.tail = "";
        this.reported = false;
    }
    get hit() {
        return this.reported;
    }
}
