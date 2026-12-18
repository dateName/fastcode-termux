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
/**
 * Deterministic cache-breakpoint policy.
 *
 * Manual hints are kept first and count against the budget. Auto breakpoints
 * are then added in a fixed order: last tool definition, first/last distinct
 * system part, and conversation tail. The default budget is four.
 */
export declare function buildCacheBreakpoints(input: CachePolicyInput, options?: CachePolicyOptions): CachePolicyResult;
