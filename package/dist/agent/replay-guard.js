export const DEFAULT_REPLAY_GUARD = Object.freeze({
    gapMs: 1500,
    confirmChars: 32,
    minEmitted: 64,
    keepaliveMs: 500,
});
function nonNegative(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}
export function normalizeReplayGuardOptions(input = {}) {
    return {
        gapMs: nonNegative(input.gapMs, DEFAULT_REPLAY_GUARD.gapMs),
        confirmChars: nonNegative(input.confirmChars, DEFAULT_REPLAY_GUARD.confirmChars),
        minEmitted: nonNegative(input.minEmitted, DEFAULT_REPLAY_GUARD.minEmitted),
        keepaliveMs: nonNegative(input.keepaliveMs, DEFAULT_REPLAY_GUARD.keepaliveMs),
    };
}
/**
 * Suppress a replayed prefix after a long idle gap until enough new output has
 * arrived to confirm the replay; keepalive pulses can be emitted while held.
 */
export class ReplayGuard {
    options;
    emitted = "";
    pending = "";
    holding = false;
    lastAt = 0;
    lastKeepalive = 0;
    constructor(options = {}) {
        this.options = normalizeReplayGuardOptions(options);
    }
    push(delta, now = Date.now()) {
        const value = String(delta ?? "");
        if (!value)
            return { text: "", held: this.holding, keepalive: false, suppressedChars: 0 };
        if (!this.holding && this.emitted.length >= this.options.minEmitted &&
            this.lastAt > 0 && now - this.lastAt >= this.options.gapMs) {
            this.holding = true;
            this.pending = "";
            this.lastKeepalive = now;
        }
        if (!this.holding) {
            this.emitted += value;
            this.lastAt = now;
            return { text: value, held: false, keepalive: false, suppressedChars: 0 };
        }
        this.pending += value;
        this.lastAt = now;
        if (this.emitted.startsWith(this.pending)) {
            return { text: "", held: true, keepalive: this.keepaliveDue(now), suppressedChars: value.length };
        }
        if (this.pending.startsWith(this.emitted)) {
            const extra = this.pending.slice(this.emitted.length);
            if (extra.length < this.options.confirmChars) {
                return { text: "", held: true, keepalive: this.keepaliveDue(now), suppressedChars: value.length };
            }
            this.holding = false;
            this.emitted += extra;
            this.pending = "";
            return { text: extra, held: false, keepalive: false, suppressedChars: value.length - extra.length };
        }
        const released = this.pending;
        this.holding = false;
        this.emitted += released;
        this.pending = "";
        return { text: released, held: false, keepalive: false, suppressedChars: 0 };
    }
    keepaliveDue(now) {
        if (this.options.keepaliveMs <= 0)
            return false;
        if (now - this.lastKeepalive < this.options.keepaliveMs)
            return false;
        this.lastKeepalive = now;
        return true;
    }
    /** Release any confirmed-but-short trailing text when the stream ends. */
    flush() {
        if (!this.holding)
            return "";
        const pending = this.pending;
        this.holding = false;
        this.pending = "";
        let released = "";
        if (pending.startsWith(this.emitted))
            released = pending.slice(this.emitted.length);
        else if (this.emitted.startsWith(pending))
            released = "";
        else
            released = pending;
        this.emitted += released;
        return released;
    }
    reset() {
        this.emitted = "";
        this.pending = "";
        this.holding = false;
        this.lastAt = 0;
        this.lastKeepalive = 0;
    }
    get held() {
        return this.holding;
    }
    get text() {
        return this.emitted;
    }
}
