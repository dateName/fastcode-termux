export interface LoopDetectionOptions {
    readOnlyThreshold?: number;
    sideEffectThreshold?: number;
    window?: number;
    exemptReadOnly?: boolean;
}
export interface LoopDetectionConfig {
    readOnlyThreshold: number;
    sideEffectThreshold: number;
    window: number;
    exemptReadOnly: boolean;
}
export declare const DEFAULT_LOOP_DETECTION: LoopDetectionConfig;
export declare const DEFAULT_SHELL_TIMEOUT_MS = 120000;
export declare function loopDetectionFromEnv(env?: Record<string, string | undefined>): LoopDetectionConfig;
export declare function shellDefaultTimeoutMs(env?: Record<string, string | undefined>): number;
