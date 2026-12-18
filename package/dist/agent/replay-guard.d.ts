export interface ReplayGuardOptions {
    /** Minimum idle gap before a new chunk is treated as a possible replay. */
    gapMs: number;
    /** Extra characters required after the replayed prefix before releasing. */
    confirmChars: number;
    /** Minimum already-emitted characters before replay holding applies. */
    minEmitted: number;
    /** While holding, emit a keepalive pulse after this interval. */
    keepaliveMs: number;
}
export interface ReplayDecision {
    text: string;
    held: boolean;
    keepalive: boolean;
    suppressedChars: number;
}
export declare const DEFAULT_REPLAY_GUARD: Readonly<ReplayGuardOptions>;
export declare function normalizeReplayGuardOptions(input?: Partial<ReplayGuardOptions>): ReplayGuardOptions;
/**
 * Suppress a replayed prefix after a long idle gap until enough new output has
 * arrived to confirm the replay; keepalive pulses can be emitted while held.
 */
export declare class ReplayGuard {
    private readonly options;
    private emitted;
    private pending;
    private holding;
    private lastAt;
    private lastKeepalive;
    constructor(options?: Partial<ReplayGuardOptions>);
    push(delta: string, now?: number): ReplayDecision;
    private keepaliveDue;
    /** Release any confirmed-but-short trailing text when the stream ends. */
    flush(): string;
    reset(): void;
    get held(): boolean;
    get text(): string;
}
