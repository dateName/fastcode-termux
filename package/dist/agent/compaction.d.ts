import type { ChatMessage } from "../types.js";
export interface CompactionConfig {
    enabled: boolean;
    localThresholdRatio: number;
    reserveTokens: number;
    minReclaimTokens: number;
    maxConsecutiveCompactionFailures: number;
    modelSummaryEnabled: boolean;
    keepTurns: number;
    serverCompactionAware: boolean;
    serverCompactThreshold?: number;
    clampAboveServerByTokens: number;
    maxSummaryTokens: number;
    heapLimitMb: number;
    anchorChars: number;
    anchorCooldownTurns: number;
}
export declare const DEFAULT_COMPACTION_CONFIG: CompactionConfig;
export interface CompactionOptions {
    contextWindow: number;
    providerId?: string;
    model?: string;
    force?: boolean;
    forceReason?: "anchor";
    serverOpaqueState?: string;
    activeFiles?: string[];
    summaryOverride?: string;
}
export interface CompactionResult {
    messages: ChatMessage[];
    compacted: boolean;
    reason?: "threshold" | "heap" | "anchor";
    skipReason?: "disabled" | "below_threshold" | "no_safe_range" | "min_reclaim_not_met";
    summaryWriteFailed?: boolean;
    archiveWriteFailed?: boolean;
    source: "local" | "server" | "none";
    beforeTokens: number;
    afterTokens: number;
    beforeChars: number;
    afterChars: number;
    droppedMessages: number;
    droppedFromSeq?: number;
    droppedToSeq?: number;
    droppedCount?: number;
    droppedSeqUnmapped?: boolean;
    firstKeptSeq?: number;
    keptMessages: number;
    summary?: string;
    summaryFile?: string;
    archiveFile?: string;
}
export declare function compactionConfigFromEnv(): CompactionConfig;
export declare function localThresholdTokens(config: CompactionConfig, contextWindow: number): number;
export declare function isContextOverflowError(error: unknown): boolean;
export declare function heapExceeded(config: CompactionConfig): boolean;
export declare function shouldCompact(messages: ChatMessage[], config: CompactionConfig, options: CompactionOptions): boolean;
export declare function compactMessages(messages: ChatMessage[], config: CompactionConfig, options: CompactionOptions): CompactionResult;
export declare function selectCompactionSlice(messages: ChatMessage[], config: CompactionConfig, _options: CompactionOptions): {
    headCount: number;
    tailStart: number;
    middle: ChatMessage[];
    preservedPlan?: ChatMessage;
    middleSeqs: number[];
} | undefined;
export declare function buildSummary(messages: ChatMessage[], config: CompactionConfig, options: Pick<CompactionOptions, "providerId" | "model">): string;
/** Delete a summary file only when it is one of our summary-*.md artifacts. */
export declare function removeSummaryFile(file?: string): void;
export declare function writeArchiveFile(messages: ChatMessage[]): string | undefined;
export declare function safeCompactionArtifactPath(ref: string): string | undefined;
export declare function readCompactionArchive(ref: string, messageIndex?: number): {
    ok: true;
    path: string;
    messageCount: number;
    text?: string;
    message?: any;
} | {
    ok: false;
    error: string;
};
