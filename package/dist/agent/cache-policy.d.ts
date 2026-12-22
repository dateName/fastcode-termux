export type CachePolicyMode = "auto" | "none";
export type CacheBreakpointKind = "tools" | "system" | "tail" | "manual";
export interface CacheBreakpoint {
    kind: CacheBreakpointKind;
    /** Stable position within the kind (tool index / system part / message index). */
    index: number;
    label?: string;
}
export interface CachePolicyInput {
    toolCount: number;
    systemParts?: string[];
    messageCount: number;
    manualHints?: CacheBreakpoint[];
}
export interface CachePolicyOptions {
    mode?: CachePolicyMode;
    maxBreakpoints?: number;
    ttl?: string;
}
export interface CachePolicyResult {
    mode: CachePolicyMode;
    maxBreakpoints: number;
    ttl?: string;
    breakpoints: CacheBreakpoint[];
    droppedManual: number;
    droppedAuto: number;
    warnings: string[];
}
export interface PromptCacheKeyInput {
    providerId?: string;
    model?: string;
    system?: string;
    toolNames?: string[];
}
export declare function promptCachingEnabled(): boolean;
/**
 * Stable route hint for providers that support prompt_cache_key. It depends
 * only on the stable request prefix (provider/model/system/tool names), never
 * on request ids, timestamps, or per-turn message content.
 */
export declare function promptCacheKeyFor(input: PromptCacheKeyInput): string;
/**
 * Deterministic cache-breakpoint policy.
 *
 * Manual hints are kept first and count against the budget. Auto breakpoints
 * are then added in a fixed order: last tool definition, first/last distinct
 * system part, and conversation tail. The default budget is four.
 */
export declare function buildCacheBreakpoints(input: CachePolicyInput, options?: CachePolicyOptions): CachePolicyResult;
