/**
 * Build a cache-friendly summary request: keep the existing history prefix
 * byte-for-byte in place and append only one compaction/summary instruction.
 * No message is reordered, rewritten, or stripped from the shared prefix.
 */
export function buildCacheSafeSummaryRequest(input) {
    const messages = [...input.history, { role: "user", content: input.instruction }];
    return {
        messages,
        instructionIndex: input.history.length,
        ...(input.system !== undefined ? { system: input.system } : {}),
        ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
        ...(input.promptCacheKey ? { promptCacheKey: input.promptCacheKey } : {}),
    };
}
