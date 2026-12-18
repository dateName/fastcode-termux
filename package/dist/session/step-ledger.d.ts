export interface StepState {
    stepId: string;
    idempotencyKey: string;
    status: "running" | "done";
    result?: unknown;
}
/**
 * In-memory logical-step deduplication. Re-running the same step with the same
 * idempotency key replays the stored result without executing side effects.
 */
export declare class StepLedger {
    private readonly steps;
    runOnce<T>(stepId: string, idempotencyKey: string, action: () => T | Promise<T>): Promise<{
        executed: boolean;
        result: T | undefined;
    }>;
    state(stepId: string): StepState | undefined;
    completed(stepId: string, idempotencyKey: string): boolean;
    clear(): void;
}
