export interface UsageSummary {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    cacheCreationInputTokens: number;
    reasoningTokens: number;
    costUsd: number;
    costUnknownRequests: number;
    cacheHitRate: number | null;
    cacheMissReason?: "cache_not_reported" | "system_changed" | "tools_changed" | "history_rewritten" | "prefix_stable_cache_miss" | "first_request_or_no_checkpoint";
}
export declare function cacheMissReasonBetween(previous: any, latest: any): UsageSummary["cacheMissReason"];
/**
 * Aggregate usage facts without double-counting cached input or reasoning
 * output (they are subsets of input/output). Also offers a best-effort cache
 * miss cause by comparing the two latest compact request checkpoints.
 */
export declare function summarizeUsageFacts(facts: any[]): UsageSummary;
