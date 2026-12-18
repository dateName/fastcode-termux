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
export class StepLedger {
    private readonly steps = new Map<string, StepState>();

    async runOnce<T>(stepId: string, idempotencyKey: string, action: () => T | Promise<T>): Promise<{ executed: boolean; result: T | undefined }> {
        if (typeof stepId !== "string" || !stepId.trim())
            throw new Error("stepId must be a non-empty string");
        if (typeof idempotencyKey !== "string" || !idempotencyKey.trim())
            throw new Error("idempotencyKey must be a non-empty string");
        const existing = this.steps.get(stepId);
        if (existing && existing.idempotencyKey === idempotencyKey && existing.status === "done")
            return { executed: false, result: existing.result as T };
        this.steps.set(stepId, { stepId, idempotencyKey, status: "running" });
        try {
            const result = await action();
            this.steps.set(stepId, { stepId, idempotencyKey, status: "done", result });
            return { executed: true, result };
        }
        catch (error) {
            this.steps.delete(stepId);
            throw error;
        }
    }

    state(stepId: string): StepState | undefined {
        return this.steps.get(stepId);
    }

    completed(stepId: string, idempotencyKey: string): boolean {
        const state = this.steps.get(stepId);
        return Boolean(state && state.idempotencyKey === idempotencyKey && state.status === "done");
    }

    clear(): void {
        this.steps.clear();
    }
}
