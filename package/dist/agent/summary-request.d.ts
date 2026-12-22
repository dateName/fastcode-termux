import type { ChatMessage, ToolSchema } from "../types.js";
export interface CacheSafeSummaryRequestInput {
    history: ChatMessage[];
    instruction: string;
    system?: string;
    tools?: ToolSchema[];
    promptCacheKey?: string;
}
export interface CacheSafeSummaryRequest {
    messages: ChatMessage[];
    instructionIndex: number;
    system?: string;
    tools?: ToolSchema[];
    promptCacheKey?: string;
}
/**
 * Build a cache-friendly summary request: keep the existing history prefix
 * byte-for-byte in place and append only one compaction/summary instruction.
 * No message is reordered, rewritten, or stripped from the shared prefix.
 */
export declare function buildCacheSafeSummaryRequest(input: CacheSafeSummaryRequestInput): CacheSafeSummaryRequest;
