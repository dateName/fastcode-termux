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

function finiteNonNegative(value: unknown): number | undefined {
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : undefined;
}

function sameToolNames(a: any, b: any): boolean {
    return JSON.stringify(Array.isArray(a) ? a : []) === JSON.stringify(Array.isArray(b) ? b : []);
}

export function cacheMissReasonBetween(previous: any, latest: any): UsageSummary["cacheMissReason"] {
    if (!previous || !latest)
        return "first_request_or_no_checkpoint";
    if (typeof previous.systemHash === "string" && typeof latest.systemHash === "string" &&
        previous.systemHash !== latest.systemHash)
        return "system_changed";
    if (!sameToolNames(previous.toolNames, latest.toolNames))
        return "tools_changed";
    const previousCount = Number(previous.messageCount);
    const latestCount = Number(latest.messageCount);
    if (Number.isFinite(previousCount) && Number.isFinite(latestCount) &&
        (latestCount < previousCount ||
            (latestCount === previousCount && previous.historyHash !== latest.historyHash)))
        return "history_rewritten";
    return "prefix_stable_cache_miss";
}

/**
 * Aggregate usage facts without double-counting cached input or reasoning
 * output (they are subsets of input/output). Also offers a best-effort cache
 * miss cause by comparing the two latest compact request checkpoints.
 */
export function summarizeUsageFacts(facts: any[]): UsageSummary {
    const summary: UsageSummary = {
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        cacheCreationInputTokens: 0,
        reasoningTokens: 0,
        costUsd: 0,
        costUnknownRequests: 0,
        cacheHitRate: null,
    };
    let previousCheckpoint: any;
    let latestCheckpoint: any;
    let latestUsage: any;
    for (const fact of facts) {
        if (fact?.type === "request_checkpoint" && fact.version === 2 && fact.mode === "compact") {
            previousCheckpoint = latestCheckpoint;
            latestCheckpoint = fact;
        }
        else if (fact?.type === "usage" && fact.usage) {
            summary.requests += 1;
            latestUsage = fact.usage;
            summary.inputTokens += finiteNonNegative(fact.usage.inputTokens) ?? 0;
            summary.outputTokens += finiteNonNegative(fact.usage.outputTokens) ?? 0;
            summary.cachedInputTokens += finiteNonNegative(fact.usage.cachedInputTokens) ?? 0;
            summary.cacheCreationInputTokens += finiteNonNegative(fact.usage.cacheCreationInputTokens) ?? 0;
            summary.reasoningTokens += finiteNonNegative(fact.usage.reasoningTokens) ?? 0;
            const cost = finiteNonNegative(fact.usage.costUsd);
            if (cost !== undefined)
                summary.costUsd += cost;
            if (fact.usage.costUnknown === true || (cost === undefined && (fact.usage.inputTokens !== undefined || fact.usage.outputTokens !== undefined)))
                summary.costUnknownRequests += 1;
        }
    }
    summary.cacheHitRate = summary.inputTokens > 0 ? summary.cachedInputTokens / summary.inputTokens : null;
    if (latestUsage) {
        const cached = finiteNonNegative(latestUsage.cachedInputTokens);
        if (cached === undefined)
            summary.cacheMissReason = "cache_not_reported";
        else if (cached === 0)
            summary.cacheMissReason = cacheMissReasonBetween(previousCheckpoint, latestCheckpoint);
    }
    return summary;
}
