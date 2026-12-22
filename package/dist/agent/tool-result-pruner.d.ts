import type { ChatMessage } from "../types.js";
export interface ToolResultPruneConfig {
    enabled: boolean;
    keepRecent: number;
    minTokens: number;
}
export interface PrunedToolResultEntry {
    toolCallId: string;
    toolName: string;
    placeholder: string;
    originalChars: number;
    originalTokens: number;
}
export interface ToolResultPruneResult {
    messages: ChatMessage[];
    entries: PrunedToolResultEntry[];
    changed: boolean;
}
export declare function toolResultPruneConfigFromEnv(): ToolResultPruneConfig;
/**
 * L1 no-model cleanup of old oversized native tool results. Only tool
 * messages before the latest human user message are eligible; recent tool
 * results and edit/write-style tools are always preserved. The original
 * facts remain append-only and the returned entries are persisted as
 * `tool_result_cleared` facts by the caller.
 */
export declare function pruneOldToolResults(messages: ChatMessage[], config?: ToolResultPruneConfig, options?: {
    providerId?: string;
    model?: string;
}): ToolResultPruneResult;
