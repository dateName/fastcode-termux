/**
 * In-memory logical-step deduplication. Re-running the same step with the same
 * idempotency key replays the stored result without executing side effects.
 */
export class StepLedger {
    steps = new Map();
    async runOnce(stepId, idempotencyKey, action) {
        if (typeof stepId !== "string" || !stepId.trim())
            throw new Error("stepId must be a non-empty string");
        if (typeof idempotencyKey !== "string" || !idempotencyKey.trim())
            throw new Error("idempotencyKey must be a non-empty string");
        const existing = this.steps.get(stepId);
        if (existing && existing.idempotencyKey === idempotencyKey && existing.status === "done")
            return { executed: false, result: existing.result };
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
    state(stepId) {
        return this.steps.get(stepId);
    }
    completed(stepId, idempotencyKey) {
        const state = this.steps.get(stepId);
        return Boolean(state && state.idempotencyKey === idempotencyKey && state.status === "done");
    }
    clear() {
        this.steps.clear();
    }
}
