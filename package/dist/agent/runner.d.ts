import type { ChatChunk, ChatMessage, NativeToolCall, Provider, ReasoningEffort, ToolSchema } from "../types.js";
import type { ActiveFile } from "../session/log.js";
import type { SideEffects, ToolCheckResult, ToolReceipt } from "./tools/types.js";
import { type StructuredDiff } from "../lib/values.js";
import { type CompactionConfig } from "./compaction.js";
import { type ToolProtocol } from "./protocol-mode.js";
import type { ApprovalResolver } from "./approval.js";
export interface ToolCall {
    tool: string;
    [key: string]: any;
}
export interface LoopDetectionOptions {
    readOnlyThreshold?: number;
    sideEffectThreshold?: number;
    window?: number;
    exemptReadOnly?: boolean;
}
export interface RunOptions {
    provider: Provider;
    apiKey?: string;
    model: string;
    messages?: ChatMessage[];
    prompt: string;
    system?: string;
    maxTurns?: number;
    allowTools?: boolean;
    tokenBudget?: number;
    costBudgetUsd?: number;
    signal?: AbortSignal;
    cwd?: string;
    idleTimeoutMs?: number;
    compaction?: CompactionConfig;
    contextWindow?: number;
    serverOpaqueState?: string;
    loopDetection?: LoopDetectionOptions;
    reasoningEffort?: ReasoningEffort;
    protocol?: ToolProtocol;
    tools?: ToolSchema[];
    onProtocolFallback?: (message: string) => void;
    onNativeOk?: () => void;
    takeSteering?: () => string[];
    onDelta?: (delta: string, text: string) => void;
    requestApproval?: ApprovalResolver;
    forceAnchor?: boolean;
}
export type AgentStopReason = "complete" | "max_turns" | "token_budget" | "cost_budget" | "loop_detected" | "aborted" | "incomplete" | "stream_error" | "protocol_error";
export type AgentErrorKind = "token_budget" | "cost_budget" | "loop_detected" | "aborted" | "stream_error" | "protocol_error" | "incomplete";
export type AgentEvent = {
    type: "compaction";
    beforeChars: number;
    afterChars: number;
    beforeTokens: number;
    afterTokens: number;
    droppedMessages: number;
    droppedFromSeq?: number;
    droppedToSeq?: number;
    droppedCount?: number;
    droppedSeqUnmapped?: boolean;
    keptMessages: number;
    reason: "threshold" | "heap" | "anchor";
    source: "local" | "server";
    summaryFile?: string;
} | {
    type: "assistant_raw";
    text: string;
    toolCalls?: NativeToolCall[];
    reasoning?: string;
} | {
    type: "assistant_text";
    text: string;
} | {
    type: "tool_call";
    id: string;
    call: ToolCall;
    native?: boolean;
} | {
    type: "tool_result";
    id: string;
    call: ToolCall;
    ok: boolean;
    output: string;
    sideEffects?: SideEffects;
    code?: string;
    retryable?: boolean;
    hint?: string;
    truncated?: boolean;
    totalLines?: number;
    returnedLines?: number;
    totalBytes?: number;
    returnedBytes?: number;
    filesRead?: number;
    filesSkipped?: number;
    matches?: number;
    oldText?: string;
    newText?: string;
    changedStartLine?: number;
    oldLineCount?: number;
    newLineCount?: number;
    diffTruncated?: boolean;
    diffs?: Array<StructuredDiff & {
        path: string;
        unified?: string;
    }>;
    atomic?: boolean;
    check?: ToolCheckResult;
    receipt?: ToolReceipt;
    receipts?: ToolReceipt[];
    elapsedMs?: number;
    rawOutput?: string;
    droppedChars?: number;
} | {
    type: "egress_denied";
    outlet: string;
    target?: string;
    rule: string;
    mode: "audit" | "block";
    wouldBlock: boolean;
    code: "EGRESS_DENY";
    reason: string;
} | {
    type: "usage";
    usage: NonNullable<ChatChunk["usage"]>;
} | {
    type: "loop_detected";
    fingerprint: string;
    occurrences: number;
    warned: boolean;
} | {
    type: "notice";
    text: string;
} | {
    type: "error";
    kind: AgentErrorKind;
    message: string;
    text?: string;
    used?: number;
    detail?: string;
} | {
    type: "checkpoint";
    turn: number;
    cwd: string;
    providerId: string;
    model: string;
    activeFiles: ActiveFile[];
} | {
    type: "done";
    history: ChatMessage[];
    finalText: string;
    stopReason: AgentStopReason;
};
export declare const LOOP_WARNING: string;
export declare function runAgent(options: RunOptions): AsyncGenerator<AgentEvent, void, void>;
