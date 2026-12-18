export type RepetitionGuardMode = "off" | "warn" | "stop";
export interface RepetitionGuardOptions {
    mode: RepetitionGuardMode;
    minUnitChars: number;
    maxUnitChars: number;
    minRepeats: number;
    minCoveredChars: number;
    tailChars: number;
}
export interface RepetitionHit {
    unit: string;
    unitLength: number;
    repeats: number;
    coveredChars: number;
    mode: RepetitionGuardMode;
}
export declare const DEFAULT_REPETITION_GUARD: Readonly<RepetitionGuardOptions>;
export declare function normalizeRepetitionGuardOptions(input?: Partial<RepetitionGuardOptions>): RepetitionGuardOptions;
export declare function repetitionGuardOptionsFromEnv(env?: Record<string, string | undefined>): RepetitionGuardOptions;
export declare function detectRepetition(text: string, options?: Partial<RepetitionGuardOptions>): RepetitionHit | undefined;
/** Bounded tail detector for streaming text. */
export declare class RepetitionDetector {
    private readonly options;
    private tail;
    private reported;
    constructor(options?: Partial<RepetitionGuardOptions>);
    push(delta: string): RepetitionHit | undefined;
    reset(): void;
    get hit(): boolean;
}
