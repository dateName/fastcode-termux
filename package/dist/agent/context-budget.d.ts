export declare const DEFAULT_TOOL_RESULT_TOKEN_LIMIT = 50000;
export declare const DEFAULT_PREVIEW_HEAD_LINES = 5;
export declare const DEFAULT_PREVIEW_TAIL_LINES = 5;
export declare const DEFAULT_PREVIEW_LINE_CHARS = 1000;
export interface ContextBudgetConfig {
    toolResultTokenLimit: number;
    previewHeadLines: number;
    previewTailLines: number;
    previewLineChars: number;
}
export declare const DEFAULT_CONTEXT_BUDGET_CONFIG: ContextBudgetConfig;
export declare function contextBudgetConfigFromEnv(): ContextBudgetConfig;
export declare function estimateToolResultTokens(text: string, options?: {
    providerId?: string;
    model?: string;
}): number;
export declare function shouldEvictToolResult(text: string, config?: ContextBudgetConfig, options?: {
    providerId?: string;
    model?: string;
}): boolean;
/**
 * Bounded head/tail preview for oversized tool output. The caller is
 * responsible for saving the full output and appending the rawRef hint.
 */
export declare function buildToolResultPreview(text: string, config?: ContextBudgetConfig): string;
