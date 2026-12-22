import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import type { ChatChunk, ChatMessage, NativeToolCall, Provider, ReasoningEffort, ToolSchema } from "../types.js";
import type { ActiveFile } from "../session/log.js";
import type { CollectionMeta } from "../session/raw-output.js";
import type { SideEffects, ToolCheckResult, ToolReceipt, ToolResult } from "./tools/types.js";
import { estMessagesTokens, estTokens, estimateCostUsd, getModelMeta } from "../lib/model-meta.js";
import { parseJsonObjectWithRepair, type StructuredDiff } from "../lib/values.js";
import { compactMessages, DEFAULT_COMPACTION_CONFIG, isContextOverflowError, selectCompactionSlice, shouldCompact, type CompactionConfig } from "./compaction.js";
import { isLoopExempt, isReadOnlyToolCall, toolCallFingerprint } from "./guards.js";
import { boundToolMessage } from "./limits.js";
import { RAW_OUTPUT_THRESHOLD_CHARS, rawCollectionHint } from "../session/raw-output.js";
import { buildToolResultPreview, contextBudgetConfigFromEnv, shouldEvictToolResult } from "./context-budget.js";
import { pruneOldToolResults, toolResultPruneConfigFromEnv, type PrunedToolResultEntry } from "./tool-result-pruner.js";
import { pairToolMessages } from "../session/projection.js";
import { isNativeUnsupportedError, isToolPairingError, type ToolProtocol } from "./protocol-mode.js";
import type { ApprovalResolver } from "./approval.js";
import { formatToolResults, hasUnexecutedToolMarkup, parseToolCalls, stripToolCalls, systemPromptForFallback } from "./protocol.js";
import { redactDeep, redactSensitive } from "./policy/sensitive.js";
import { runStream, type RetryAttempt } from "./stream.js";
import { detectRepetition, repetitionGuardOptionsFromEnv, type RepetitionHit } from "./repetition-guard.js";
import { validatePromptText } from "./prompt-assembly.js";
import { canonicalRequestEnvelope } from "./token-pressure.js";
import { promptCacheKeyFor, promptCachingEnabled } from "./cache-policy.js";
import { buildCacheSafeSummaryRequest } from "./summary-request.js";
import { runAgentTool } from "./tools.js";

export interface ToolCall {
    tool: string;
    [key: string]: any;
}

import { DEFAULT_LOOP_DETECTION, loopDetectionFromEnv, type LoopDetectionOptions } from "./guard-config.js";
export type { LoopDetectionOptions } from "./guard-config.js";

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
    onRetry?: (attempt: RetryAttempt) => void;
    onRepetition?: (hit: RepetitionHit) => void;
    /** When maxTurns is reached, make one final no-tools text-summary request. */
    maxStepsSummary?: boolean;
    beforeRequest?: (request: RequestCheckpoint) => { ok: boolean; error?: string };
    beforeCompaction?: (checkpoint: CompactionCheckpoint) => void;
    onToolResultsPruned?: (entries: PrunedToolResultEntry[]) => void;
    requestApproval?: ApprovalResolver;
    forceAnchor?: boolean;
    sessionFile?: string;
    saveRawOutput?: (content: string, droppedChars: number, options?: { force?: boolean }) => CollectionMeta | undefined;
}

export interface RequestCheckpoint {
    turn: number;
    providerId: string;
    model: string;
    system?: string;
    messages: ChatMessage[];
    toolNames: string[];
}

export interface CompactionCheckpoint {
    turn: number;
    cwd: string;
    providerId: string;
    model: string;
    activeFiles: ActiveFile[];
    messageCount: number;
    lastUserRequest?: string;
}

export type AgentStopReason =
    | "complete"
    | "max_turns"
    | "token_budget"
    | "cost_budget"
    | "loop_detected"
    | "aborted"
    | "incomplete"
    | "stream_error"
    | "protocol_error";

export type AgentErrorKind = "token_budget" | "cost_budget" | "loop_detected" | "aborted" | "stream_error" | "protocol_error" | "incomplete";

export type AgentEvent =
    | {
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
        firstKeptSeq?: number;
        reason: "threshold" | "heap" | "anchor";
        source: "local" | "server";
        summaryFile?: string;
        archiveFile?: string;
        recovery?: "overflow";
    }
    | { type: "assistant_raw"; text: string; toolCalls?: NativeToolCall[]; reasoning?: string }
    | { type: "assistant_text"; text: string }
    | { type: "tool_call"; id: string; call: ToolCall; native?: boolean }
    | { type: "tool_result"; id: string; call: ToolCall; ok: boolean; output: string; sideEffects?: SideEffects; code?: string; retryable?: boolean; hint?: string; truncated?: boolean; totalLines?: number; returnedLines?: number; totalBytes?: number; returnedBytes?: number; filesRead?: number; filesSkipped?: number; matches?: number; oldText?: string; newText?: string; changedStartLine?: number; oldLineCount?: number; newLineCount?: number; diffTruncated?: boolean; diffs?: Array<StructuredDiff & { path: string; unified?: string }>; atomic?: boolean; check?: ToolCheckResult; receipt?: ToolReceipt; receipts?: ToolReceipt[]; elapsedMs?: number; rawOutput?: string; rawRef?: string; collection?: CollectionMeta; droppedChars?: number }
    | { type: "egress_denied"; outlet: string; target?: string; rule: string; mode: "audit" | "block"; wouldBlock: boolean; code: "EGRESS_DENY"; reason: string }
    | { type: "usage"; usage: NonNullable<ChatChunk["usage"]>; envelope?: string }
    | { type: "loop_detected"; fingerprint: string; occurrences: number; warned: boolean }
    | { type: "notice"; text: string }
    | { type: "error"; kind: AgentErrorKind; message: string; text?: string; used?: number; detail?: string }
    | { type: "checkpoint"; turn: number; cwd: string; providerId: string; model: string; activeFiles: ActiveFile[] }
    | { type: "done"; history: ChatMessage[]; finalText: string; stopReason: AgentStopReason };

export const LOOP_WARNING = "[loop detection] You appear to be repeating the same tool call. " +
    "Do not repeat it again: inspect the result you already have, or change approach.";

interface LoopVerdict {
    action: "ok" | "warn" | "stop";
    occurrences: number;
}

/**
 * Sliding-window loop detector.
 *
 * Semantics (fixed by FC-004, do not re-interpret):
 * - hits count the last `window` tool calls, not turns;
 * - read-only tools use a higher threshold than side-effecting tools (D-02);
 * - the first threshold hit yields a warning and resets that fingerprint's count;
 * - only a second full accumulation yields a terminal error;
 * - the table lives for one run (turn), so a new user task starts clean;
 * - fingerprints are normalized per tool call (absolute paths, timeoutMs removed).
 */
class LoopState {
    private entries = new Map<string, { warned: boolean; hits: number[] }>();
    private calls = 0;
    private readonly readOnlyThreshold: number;
    private readonly sideEffectThreshold: number;
    private readonly window: number;
    private readonly exemptReadOnly: boolean;
    constructor(options: LoopDetectionOptions = {}) {
        this.window = positive(options.window, DEFAULT_LOOP_DETECTION.window);
        // A threshold above the window can never be reached: the sliding
        // window keeps at most `window` hits, so clamp both thresholds.
        this.readOnlyThreshold = Math.min(positive(options.readOnlyThreshold, DEFAULT_LOOP_DETECTION.readOnlyThreshold), this.window);
        this.sideEffectThreshold = Math.min(positive(options.sideEffectThreshold, DEFAULT_LOOP_DETECTION.sideEffectThreshold), this.window);
        this.exemptReadOnly = options.exemptReadOnly ?? DEFAULT_LOOP_DETECTION.exemptReadOnly;
    }
    check(fingerprint: string, readOnly: boolean): LoopVerdict {
        if (readOnly && this.exemptReadOnly)
            return { action: "ok", occurrences: 0 };
        this.calls += 1;
        const index = this.calls;
        let entry = this.entries.get(fingerprint);
        if (!entry) {
            entry = { warned: false, hits: [] };
            this.entries.set(fingerprint, entry);
        }
        entry.hits = entry.hits.filter((hit) => index - hit < this.window);
        entry.hits.push(index);
        const threshold = readOnly ? this.readOnlyThreshold : this.sideEffectThreshold;
        if (entry.hits.length < threshold)
            return { action: "ok", occurrences: entry.hits.length };
        const occurrences = entry.hits.length;
        if (!entry.warned) {
            entry.warned = true;
            entry.hits = [];
            return { action: "warn", occurrences };
        }
        return { action: "stop", occurrences };
    }
}

export async function* runAgent(options: RunOptions): AsyncGenerator<AgentEvent, void, void> {
    const provider = options.provider;
    const model = options.model;
    const cwd = options.cwd ?? process.cwd();
    const signal = options.signal;
    const maxTurns = Math.max(1, Math.floor(positive(options.maxTurns, 8)));
    const tokenBudget = optionalPositive(options.tokenBudget);
    const costBudget = optionalPositive(options.costBudgetUsd);
    const loop = new LoopState({ ...loopDetectionFromEnv(), ...(options.loopDetection ?? {}) });
    let history: ChatMessage[] = [...(options.messages ?? []), { role: "user", content: options.prompt }];
    let currentText = "";
    let lastVisible = "";
    let consumedInput = 0;
    let spentCost = 0;
    let stopReason: AgentStopReason = "complete";
    let errorMessage = "";
    let consecutiveProtocolErrors = 0;
    let lastProtocolError = "";
    let lastTurnHadProtocolError = false;
    // Fingerprints of broken markup already re-emitted once; a repeat means the
    // model is not going to recover, so stop instead of burning every turn.
    const protocolReemit = new Set<string>();
    let naturalFinish = false;
    let toolCallSeq = 0;
    let protocol: ToolProtocol = options.protocol ?? "legacy";
    let anchorChars = 0;
    let lastAnchorTurn = -1;
    let forceAnchorPending = options.forceAnchor === true || ["1", "true", "yes", "on"].includes((process.env["FASTCODE_FORCE_ANCHOR"] ?? "").trim().toLowerCase());
    let fellBack = false;
    let pairRetried = false;
    let overflowRecoveryAttempts = 0;
    let consecutiveCompactionFailures = 0;
    let compactionBreakerTripped = false;
    const recordCompactionFailure = (limit: number, reason: string): string | undefined => {
        consecutiveCompactionFailures += 1;
        if (limit > 0 && consecutiveCompactionFailures >= limit && !compactionBreakerTripped) {
            compactionBreakerTripped = true;
            return reason;
        }
        return undefined;
    };
    let activeSystem = options.system;
    const stableTools = options.tools
        ? Object.freeze(options.tools.map((schema) => JSON.parse(JSON.stringify(schema)))) as typeof options.tools
        : undefined;
    const repetitionOptions = repetitionGuardOptionsFromEnv();
    const toolBudget = contextBudgetConfigFromEnv();
    const l1PruneConfig = toolResultPruneConfigFromEnv();
    const activeFiles = new Map<string, ActiveFile>();
    for (let turn = 0; turn < maxTurns; turn += 1) {
        if (signal?.aborted) {
            stopReason = "aborted";
            break;
        }
        lastTurnHadProtocolError = false;
        for (const steering of options.takeSteering?.() ?? []) {
            history = [...history, { role: "system", content: "[user steering] " + steering }];
            yield { type: "notice", text: "Steering applied to the next request." };
        }
        // A dangling assistant(tool_calls) makes every subsequent request a
        // 400 ("tool messages must follow"). Repair before building the body so
        // aborts/loop stops can never poison the history.
        const paired = pairToolMessages(history);
        if (paired.repaired)
            history = paired.messages;
        const contextWindow = options.contextWindow ?? getModelMeta(provider.id, model).contextWindow;
        const anchorLimit = Math.max(0, Math.floor(options.compaction?.anchorChars ?? 0));
        const anchorCooldown = Math.max(0, Math.floor(options.compaction?.anchorCooldownTurns ?? 3));
        const anchorDue = (forceAnchorPending || (anchorLimit > 0 && anchorChars >= anchorLimit)) && (lastAnchorTurn < 0 || turn - lastAnchorTurn >= anchorCooldown);
        const compactionSettings = options.compaction ?? DEFAULT_COMPACTION_CONFIG;
        const compactionOptions = {
            contextWindow,
            providerId: provider.id,
            model,
            serverOpaqueState: options.serverOpaqueState,
            activeFiles: Array.from(activeFiles.keys()),
            force: anchorDue,
            ...(anchorDue ? { forceReason: "anchor" as const } : {}),
        };
        const compactionDue = !compactionBreakerTripped && shouldCompact(history, compactionSettings, compactionOptions);
        if (options.beforeCompaction && compactionDue) {
            const lastUser = [...history].reverse().find((message) => message.role === "user")?.content ?? "";
            try {
                options.beforeCompaction({
                    turn: turn + 1,
                    cwd,
                    providerId: provider.id,
                    model,
                    activeFiles: Array.from(activeFiles.values()),
                    messageCount: history.length,
                    lastUserRequest: lastUser.slice(0, 1_000),
                });
            }
            catch {
                // Emergency checkpoint is best-effort; compaction still proceeds.
            }
        }
        if (compactionDue && l1PruneConfig.enabled) {
            const pruned = pruneOldToolResults(history, l1PruneConfig, { providerId: provider.id, model });
            if (pruned.changed) {
                history = pruned.messages;
                try {
                    options.onToolResultsPruned?.(pruned.entries);
                }
                catch {
                    // Persistence of L1 cleanup must not break the turn.
                }
            }
        }
        let compacted: ReturnType<typeof compactMessages> | undefined;
        if (compactionDue && compactionSettings.modelSummaryEnabled) {
            const selection = selectCompactionSlice(history, compactionSettings, compactionOptions);
            if (selection) {
                const summaryRequest = buildCacheSafeSummaryRequest({
                    history,
                    system: activeSystem,
                    tools: protocol === "native" ? stableTools : undefined,
                    promptCacheKey: promptCachingEnabled()
                        ? promptCacheKeyFor({
                            providerId: provider.id,
                            model,
                            system: activeSystem,
                            toolNames: stableTools?.map((tool) => tool.function.name) ?? [],
                        })
                        : undefined,
                    instruction: "Summarize the earlier conversation context for compaction. Preserve the user's goals, constraints, decisions, files and commands touched, errors or failures, and the next steps. Output only a concise structured markdown summary.",
                });
                try {
                    const summaryStream = await runStream(provider, {
                        model,
                        messages: summaryRequest.messages,
                        system: summaryRequest.system,
                        ...(summaryRequest.promptCacheKey ? { promptCacheKey: summaryRequest.promptCacheKey } : {}),
                        ...(summaryRequest.tools ? { tools: summaryRequest.tools } : {}),
                        maxOutputTokens: compactionSettings.maxSummaryTokens,
                    }, options.apiKey, {
                        signal,
                        idleTimeoutMs: options.idleTimeoutMs,
                        maxRetries: 1,
                    });
                    if (signal?.aborted) {
                        stopReason = "aborted";
                        break;
                    }
                    const summaryText = stripToolCalls(summaryStream.text).trim();
                    if (summaryText) {
                        if (summaryStream.usage) {
                            consumedInput += summaryStream.usage.inputTokens ?? 0;
                            spentCost += summaryStream.usage.costUsd ?? 0;
                            yield { type: "usage", usage: summaryStream.usage };
                        }
                        compacted = compactMessages(history, compactionSettings, { ...compactionOptions, summaryOverride: summaryText });
                    }
                    else {
                        yield { type: "notice", text: "Model summary was empty; falling back to local summary." };
                    }
                }
                catch (err) {
                    if (signal?.aborted) {
                        stopReason = "aborted";
                        break;
                    }
                    yield { type: "notice", text: `Model summary failed; falling back to local summary: ${String((err as { message?: string })?.message ?? err).slice(0, 160)}` };
                }
            }
        }
        if (!compacted)
            compacted = compactMessages(history, compactionSettings, compactionOptions);
        if (compacted.compacted) {
            const writeFailure = compacted.summaryWriteFailed ? "summary_write_failed" : compacted.archiveWriteFailed ? "archive_write_failed" : undefined;
            if (writeFailure) {
                const tripped = recordCompactionFailure(compactionSettings.maxConsecutiveCompactionFailures, writeFailure);
                if (tripped)
                    yield { type: "notice", text: `Compaction breaker opened after ${consecutiveCompactionFailures} consecutive failures (last: ${tripped}).` };
            }
            else {
                consecutiveCompactionFailures = 0;
            }
            history = compacted.messages;
            if (compacted.reason === "anchor") {
                anchorChars = 0;
                lastAnchorTurn = turn;
                forceAnchorPending = false;
            }
            yield {
                type: "compaction",
                beforeChars: compacted.beforeChars,
                afterChars: compacted.afterChars,
                beforeTokens: compacted.beforeTokens,
                afterTokens: compacted.afterTokens,
                droppedMessages: compacted.droppedMessages,
                ...(compacted.droppedFromSeq !== undefined ? { droppedFromSeq: compacted.droppedFromSeq } : {}),
                ...(compacted.droppedToSeq !== undefined ? { droppedToSeq: compacted.droppedToSeq } : {}),
                ...(compacted.droppedCount !== undefined ? { droppedCount: compacted.droppedCount } : {}),
                ...(compacted.droppedSeqUnmapped ? { droppedSeqUnmapped: true } : {}),
                ...(compacted.firstKeptSeq !== undefined ? { firstKeptSeq: compacted.firstKeptSeq } : {}),
                keptMessages: compacted.keptMessages,
                reason: compacted.reason ?? "threshold",
                source: compacted.source === "server" ? "server" : "local",
                summaryFile: compacted.summaryFile,
                ...(compacted.archiveFile ? { archiveFile: compacted.archiveFile } : {}),
            };
        }
        else if (compactionDue && (compacted.skipReason === "no_safe_range" || compacted.skipReason === "min_reclaim_not_met")) {
            const tripped = recordCompactionFailure(compactionSettings.maxConsecutiveCompactionFailures, compacted.skipReason);
            if (tripped)
                yield { type: "notice", text: `Compaction breaker opened after ${consecutiveCompactionFailures} consecutive failures (last: ${tripped}).` };
        }
        const promptTokens = estMessagesTokens(history, { providerId: provider.id, model }) +
            estTokens(activeSystem ?? "", { providerId: provider.id, model });
        if (tokenBudget !== undefined && consumedInput + promptTokens > tokenBudget) {
            stopReason = "token_budget";
            errorMessage = `Token budget exhausted (${consumedInput + promptTokens} > ${tokenBudget} estimated input tokens). Partial output is kept.`;
            yield { type: "error", kind: "token_budget", message: errorMessage, text: lastVisible, used: consumedInput + promptTokens };
            break;
        }
        if (costBudget !== undefined && spentCost >= costBudget) {
            stopReason = "cost_budget";
            errorMessage = `Cost budget exhausted ($${spentCost.toFixed(4)} of $${costBudget}). Partial output is kept.`;
            yield { type: "error", kind: "cost_budget", message: errorMessage, text: lastVisible };
            break;
        }
        const promptValidation = validatePromptText(activeSystem ?? "");
        if (promptValidation.ok === false) {
            stopReason = "protocol_error";
            errorMessage = `System prompt validation failed before dispatch (${promptValidation.code}): ${promptValidation.error}`;
            lastProtocolError = errorMessage;
            break;
        }
        if (options.beforeRequest) {
            let checkpointDecision: { ok: boolean; error?: string };
            try {
                checkpointDecision = options.beforeRequest({
                    turn: turn + 1,
                    providerId: provider.id,
                    model,
                    system: activeSystem,
                    messages: history,
                    toolNames: stableTools?.map((tool) => tool.function.name) ?? [],
                });
            }
            catch (err: any) {
                checkpointDecision = { ok: false, error: String(err?.message ?? err) };
            }
            if (!checkpointDecision.ok) {
                stopReason = "stream_error";
                errorMessage = `Request checkpoint failed before dispatch: ${checkpointDecision.error ?? "unknown error"}`;
                yield { type: "error", kind: "stream_error", message: errorMessage, text: lastVisible || undefined };
                break;
            }
        }
        const requestEnvelope = canonicalRequestEnvelope({
            providerId: provider.id,
            model,
            system: activeSystem,
            messages: history,
            tools: protocol === "native" ? stableTools : undefined,
        });
        const promptCacheKey = promptCachingEnabled()
            ? promptCacheKeyFor({
                providerId: provider.id,
                model,
                system: activeSystem,
                toolNames: stableTools?.map((tool) => tool.function.name) ?? [],
            })
            : undefined;
        currentText = "";
        let resetNotice = "";
        let streamed;
        try {
            streamed = await runStream(provider, {
                model,
                messages: history,
                system: activeSystem,
                reasoningEffort: options.reasoningEffort,
                ...(promptCacheKey ? { promptCacheKey } : {}),
                ...(protocol === "native" && stableTools && stableTools.length > 0 ? { tools: stableTools } : {}),
            }, options.apiKey, {
                signal,
                idleTimeoutMs: options.idleTimeoutMs,
                maxRetries: 1,
                onRetry: (attempt) => options.onRetry?.(attempt),
                onDelta: (delta, text) => {
                    currentText = text;
                    options.onDelta?.(delta, text);
                },
                onReset: () => {
                    resetNotice = "Retried stream returned different content; the earlier partial output was discarded and replaced by the new stream.";
                },
            });
        }
        catch (err) {
            if (err?.name === "AbortError" || signal?.aborted) {
                stopReason = "aborted";
                break;
            }
            errorMessage = String(err?.message ?? err);
            const partialBeforeRecovery = stripToolCalls(String((err as { partialText?: string })?.partialText ?? "")).trim();
            if (!partialBeforeRecovery && overflowRecoveryAttempts < 1 && isContextOverflowError(err)) {
                overflowRecoveryAttempts += 1;
                const recovery = compactMessages(history, compactionSettings, { ...compactionOptions, force: true });
                if (recovery.compacted) {
                    const writeFailure = recovery.summaryWriteFailed ? "summary_write_failed" : recovery.archiveWriteFailed ? "archive_write_failed" : undefined;
                    if (writeFailure) {
                        const tripped = recordCompactionFailure(compactionSettings.maxConsecutiveCompactionFailures, writeFailure);
                        if (tripped)
                            yield { type: "notice", text: `Compaction breaker opened after ${consecutiveCompactionFailures} consecutive failures (last: ${tripped}).` };
                    }
                    else {
                        consecutiveCompactionFailures = 0;
                    }
                    history = recovery.messages;
                    yield {
                        type: "compaction",
                        beforeChars: recovery.beforeChars,
                        afterChars: recovery.afterChars,
                        beforeTokens: recovery.beforeTokens,
                        afterTokens: recovery.afterTokens,
                        droppedMessages: recovery.droppedMessages,
                        ...(recovery.droppedFromSeq !== undefined ? { droppedFromSeq: recovery.droppedFromSeq } : {}),
                        ...(recovery.droppedToSeq !== undefined ? { droppedToSeq: recovery.droppedToSeq } : {}),
                        ...(recovery.droppedCount !== undefined ? { droppedCount: recovery.droppedCount } : {}),
                        ...(recovery.droppedSeqUnmapped ? { droppedSeqUnmapped: true } : {}),
                        ...(recovery.firstKeptSeq !== undefined ? { firstKeptSeq: recovery.firstKeptSeq } : {}),
                        keptMessages: recovery.keptMessages,
                        reason: recovery.reason ?? "threshold",
                        source: recovery.source === "server" ? "server" : "local",
                        summaryFile: recovery.summaryFile,
                        ...(recovery.archiveFile ? { archiveFile: recovery.archiveFile } : {}),
                        recovery: "overflow",
                    };
                    yield { type: "notice", text: "Context overflow detected; compacted history and retrying once." };
                    turn -= 1;
                    continue;
                }
                const tripped = recordCompactionFailure(compactionSettings.maxConsecutiveCompactionFailures, recovery.skipReason ?? "no_safe_range");
                if (tripped)
                    yield { type: "notice", text: `Compaction breaker opened after ${consecutiveCompactionFailures} consecutive failures (last: ${tripped}).` };
                yield { type: "notice", text: `Context overflow recovery skipped: ${recovery.skipReason ?? "unknown"}.` };
            }
            if (protocol === "native" && !pairRetried && isToolPairingError(errorMessage)) {
                pairRetried = true;
                history = pairToolMessages(history).messages;
                yield { type: "notice", text: "Tool history was repaired after a pairing 400; retrying on the same protocol." };
                continue;
            }
            if (protocol === "native" && !fellBack && isNativeUnsupportedError(errorMessage)) {
                fellBack = true;
                protocol = "legacy";
                activeSystem = systemPromptForFallback(activeSystem);
                options.onProtocolFallback?.(`Native tools were rejected (${errorMessage.slice(0, 160)}); retrying with the pseudo protocol.`);
                turn -= 1;
                continue;
            }
            stopReason = "stream_error";
            const partial = stripToolCalls(String((err as { partialText?: string })?.partialText ?? "")).trim();
            // Reset, don't keep: a 402 before the first byte has no partial, and
            // reusing the previous turn's text wrote a stale assistant message.
            lastVisible = partial;
            yield { type: "error", kind: "stream_error", message: errorMessage, text: partial || undefined };
            break;
        }
        if (signal?.aborted) {
            stopReason = "aborted";
            if (protocol === "native" && options.allowTools !== false && streamed.toolCalls?.length) {
                yield { type: "assistant_raw", text: streamed.text, toolCalls: streamed.toolCalls, ...(streamed.reasoning ? { reasoning: streamed.reasoning } : {}) };
                for (const native of streamed.toolCalls) {
                    const id = native.id || `tc_${++toolCallSeq}`;
                    const call: ToolCall = { tool: native.name };
                    const output = "Cancelled before tool dispatch.";
                    yield { type: "tool_call", id, call, native: true };
                    yield { type: "tool_result", id, call, ok: false, output, code: "ABORTED", retryable: false };
                }
            }
            break;
        }
        if (resetNotice)
            yield { type: "notice", text: resetNotice };
        if (streamed.retried > 0) {
            const details = (streamed.retryEvents ?? [])
                .map((event) => `attempt ${event.attempt} after ${event.delayMs}ms: ${event.error}`)
                .join("; ");
            yield { type: "notice", text: `Network stream was interrupted; retried ${streamed.retried} time(s).${details ? ` ${details}` : ""}` };
        }
        for (const warning of streamed.warnings ?? [])
            yield { type: "notice", text: warning };
        const repetition = detectRepetition(streamed.text, repetitionOptions);
        if (repetition) {
            try {
                options.onRepetition?.(repetition);
            }
            catch {
                // Diagnostics must not alter the model turn.
            }
            yield {
                type: "notice",
                text: `Repetition detected in model output: ${repetition.unitLength}-char unit repeated ${repetition.repeats}× (${repetition.coveredChars} chars, mode=${repetition.mode}).`,
            };
            if (repetition.mode === "stop") {
                stopReason = "loop_detected";
                errorMessage = `Repetition guard stopped a repeated output (${repetition.unitLength}-char unit repeated ${repetition.repeats}×).`;
                yield { type: "error", kind: "loop_detected", message: errorMessage, text: lastVisible || undefined };
                yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
                break;
            }
        }
        if (streamed.usage) {
            consumedInput += streamed.usage.inputTokens ?? promptTokens;
            if (streamed.usage.costUsd === undefined) {
                const estimated = estimateCostUsd(
                    streamed.usage.inputTokens ?? promptTokens,
                    streamed.usage.outputTokens ?? 0,
                    getModelMeta(provider.id, model).pricing,
                );
                if (estimated !== undefined)
                    streamed.usage.costUsd = estimated;
            }
            spentCost += streamed.usage.costUsd ?? 0;
            yield { type: "usage", usage: streamed.usage, envelope: requestEnvelope };
        }
        else {
            consumedInput += promptTokens;
        }
        if (streamed.incomplete) {
            const partial = stripToolCalls(streamed.text).trim();
            if (partial)
                lastVisible = partial;
            stopReason = "incomplete";
            errorMessage = `Connection ended before the response finished${streamed.retried > 0 ? ` (retried ${streamed.retried}×)` : ""}. ` +
                "Partial output is kept — send another message to continue.";
            yield { type: "notice", text: errorMessage };
            // Terminal state gets both a notice (kept in the transcript) and an
            // error event so headless/JSON consumers see a non-complete stop
            // without inferring it from the notice text.
            yield { type: "error", kind: "incomplete", message: errorMessage, text: partial || undefined };
            yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
            break;
        }
        // Native turns are schema-driven; text markup is ordinary content and
        // must not be parsed or silently stripped.
        const visibleText = streamed.suppressPseudoParse || protocol === "native"
            ? streamed.text.trim()
            : stripToolCalls(streamed.text);
        if (visibleText)
            lastVisible = visibleText;
        const nativeCalls: NativeToolCall[] = protocol === "native" && options.allowTools !== false ? (streamed.toolCalls ?? []) : [];
        if (nativeCalls.length > 0) {
            yield { type: "assistant_raw", text: streamed.text, toolCalls: nativeCalls, ...(streamed.reasoning ? { reasoning: streamed.reasoning } : {}) };
            if (visibleText)
                yield { type: "assistant_text", text: visibleText };
            anchorChars += visibleText.length;
            history = [...history, { role: "assistant", content: streamed.text, toolCalls: redactDeep(nativeCalls) }];
            const nativeIds = nativeCalls.map((native) => native.id || `tc_${++toolCallSeq}`);
            const executed = new Set<string>();
            let nativeTurnHadError = false;
            for (let nativeIndex = 0; nativeIndex < nativeCalls.length; nativeIndex += 1) {
                const native = nativeCalls[nativeIndex];
                if (signal?.aborted) {
                    stopReason = "aborted";
                    break;
                }
                const id = nativeIds[nativeIndex];
                let call: ToolCall | undefined;
                let parseError = "";
                try {
                    const parsed = parseJsonObjectWithRepair(native.arguments ?? "");
                    if (parsed.error || !parsed.value)
                        throw new Error(parsed.error ?? "arguments must be a JSON object");
                    call = { ...parsed.value, tool: native.name };
                }
                catch (err: any) {
                    parseError = `invalid arguments for ${native.name}: ${err?.message ?? String(err)}`;
                    nativeTurnHadError = true;
                    lastTurnHadProtocolError = true;
                    consecutiveProtocolErrors += 1;
                    lastProtocolError = parseError;
                }
                if (!call) {
                    // Never execute a tool with fabricated/default arguments when
                    // the provider's JSON was invalid. Feed the error back once.
                    const errorCall: ToolCall = { tool: native.name };
                    const output = `Invalid arguments for ${native.name}; the tool was NOT executed. ${parseError}\n` +
                        "Re-emit a complete JSON object for this tool.";
                    yield { type: "tool_call", id, call: errorCall, native: true };
                    yield { type: "tool_result", id, call: errorCall, ok: false, output, code: "INVALID_ARGS", hint: "Re-emit a complete JSON object." };
                    history = [...history, { role: "tool", toolCallId: id, content: redactSensitive(output).text }];
                    executed.add(id);
                    if (consecutiveProtocolErrors >= 2) {
                        stopReason = "protocol_error";
                        errorMessage = `Tool-call protocol failed ${consecutiveProtocolErrors} time(s); native arguments were invalid twice. Last error: ${lastProtocolError}`;
                        break;
                    }
                    continue;
                }
                const fingerprint = toolCallFingerprint(call, cwd);
                if (!isLoopExempt(call.tool)) {
                    const verdict = loop.check(fingerprint, isReadOnlyToolCall(call));
                    if (verdict.action === "warn") {
                        yield { type: "loop_detected", fingerprint, occurrences: verdict.occurrences, warned: false };
                        history = [...history, { role: "system", content: LOOP_WARNING }];
                    }
                    else if (verdict.action === "stop") {
                        stopReason = "loop_detected";
                        errorMessage = `Loop detected: the same tool call repeated ${verdict.occurrences} times. Stopped before executing it again.`;
                        yield { type: "error", kind: "loop_detected", message: errorMessage, text: lastVisible };
                        break;
                    }
                }
                yield { type: "tool_call", id, call, native: true };
                const result: any = await runAgentTool(call, cwd, { signal, turn: turn + 1, requestApproval: options.requestApproval, sessionFile: options.sessionFile });
                const rawOutput = String(result.rawOutput ?? result.output ?? "");
                const prepared = prepareToolOutput({
                    rawOutput,
                    resultOutput: typeof result.output === "string" ? result.output : String(result.output ?? ""),
                    droppedChars: Number(result.droppedChars ?? 0),
                    providerId: provider.id,
                    model,
                    budget: toolBudget,
                    saveRawOutput: options.saveRawOutput,
                });
                const { collection, rawRef, outputWithRawRef } = prepared;
                trackSideEffects(activeFiles, result.sideEffects);
                if (result.egress)
                    yield { type: "egress_denied", ...result.egress };
                yield { type: "tool_result", id, call, ok: Boolean(result.ok), output: outputWithRawRef, ...toolResultMeta(result), ...(prepared.includeRawOutput ? { rawOutput } : {}), ...(rawRef ? { rawRef } : {}), ...(collection ? { collection } : {}), ...(result.droppedChars ? { droppedChars: result.droppedChars } : {}) };
                anchorChars += outputWithRawRef.length;
                history = [...history, { role: "tool", toolCallId: id, content: redactSensitive(outputWithRawRef).text }];
                executed.add(id);
                consecutiveProtocolErrors = 0;
                lastProtocolError = "";
            }
            // Aborted or loop-stopped mid-batch: every tool_call_id still needs
            // a matching tool message, or the next request is invalid.
            for (let unexecutedIndex = 0; unexecutedIndex < nativeIds.length; unexecutedIndex += 1) {
                const id = nativeIds[unexecutedIndex];
                if (executed.has(id))
                    continue;
                const native = nativeCalls[unexecutedIndex];
                if (stopReason === "aborted") {
                    const call: ToolCall = { tool: native.name };
                    const output = "Cancelled before tool dispatch.";
                    yield { type: "tool_call", id, call, native: true };
                    yield { type: "tool_result", id, call, ok: false, output, code: "ABORTED", retryable: false };
                    history = [...history, { role: "tool", toolCallId: id, content: redactSensitive(output).text }];
                    continue;
                }
                history = [...history, {
                    role: "tool",
                    toolCallId: id,
                    content: "[not executed: the run stopped before this tool call could run]",
                }];
            }
            if (!nativeTurnHadError) {
                consecutiveProtocolErrors = 0;
                lastProtocolError = "";
            }
            yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
            if (stopReason === "complete")
                options.onNativeOk?.();
            if (stopReason !== "complete")
                break;
            continue;
        }
        // Two protocol parsers are mutually exclusive: a native turn never
        // rescans text for pseudo calls (the model was given schemas instead).
        const parsed = options.allowTools === false || streamed.suppressPseudoParse || protocol === "native"
            ? { calls: [] as ToolCall[], consumedEnd: 0, errors: [] as string[], errorCodes: [] as string[], detectedDialects: [] as string[] }
            : parseToolCalls(streamed.text);
        const calls: ToolCall[] = parsed.calls;
        yield { type: "assistant_raw", text: streamed.text, ...(streamed.reasoning ? { reasoning: streamed.reasoning } : {}) };
        if (calls.length === 0) {
            const foreignDialect = parsed.detectedDialects.length > 0 ||
                parsed.errorCodes.includes("UNSUPPORTED_DIALECT") ||
                parsed.errors.some((error) => /unsupported tool-call dialect/i.test(error));
            if (foreignDialect) {
                // Recognized but unexecutable markup: report once and stop.
                // Re-prompting here is what let one bad example burn every turn.
                const detail = parsed.detectedDialects.length > 0
                    ? `Detected tool-call dialects: ${parsed.detectedDialects.join(", ")}.`
                    : "Detected an unsupported tool-call dialect.";
                stopReason = "protocol_error";
                errorMessage = `${detail} No valid call could be parsed; stopping instead of re-emitting.`;
                consecutiveProtocolErrors += 1;
                lastProtocolError = errorMessage;
                lastTurnHadProtocolError = true;
                yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
                break;
            }
            if (parsed.errors.length > 0) {
                // Never let a broken <fastcode_tool> block end the turn silently:
                // inject one visible tool error so the model can re-emit. The
                // same fingerprint twice means it did not recover — stop.
                const reemitKey = parsed.errors.join("\n");
                if (protocolReemit.has(reemitKey)) {
                    stopReason = "protocol_error";
                    errorMessage = "Tool-call markup was invalid again after one re-emit request; stopped instead of looping.";
                    consecutiveProtocolErrors += 1;
                    lastProtocolError = errorMessage;
                    lastTurnHadProtocolError = true;
                    yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
                    break;
                }
                protocolReemit.add(reemitKey);
                consecutiveProtocolErrors += 1;
                lastProtocolError = parsed.errors.join("\n");
                lastTurnHadProtocolError = true;
                const id = `tc_${++toolCallSeq}`;
                const call: ToolCall = { tool: "protocol_error" };
                const output = "Previous output contained invalid tool-call markup. " +
                    "Re-emit a complete <fastcode_tool>{\"tool\":...}</fastcode_tool> block.\n" +
                    parsed.errors.join("\n");
                yield { type: "tool_call", id, call };
                yield { type: "tool_result", id, call, ok: false, output, code: "INVALID_ARGS", hint: "Re-emit a complete tool call." };
                history = [...history, { role: "user", content: formatToolResults([{ call: redactDeep(call), ok: false, output: redactSensitive(output).text }]) }];
                yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
                continue;
            }
            const baseVisible = visibleText || streamed.text;
            lastVisible = hasUnexecutedToolMarkup(streamed.text)
                ? `${baseVisible}\n\n[fastcode] Tool-call markup was present but not executed; a call must start at a line boundary.`.trim()
                : baseVisible;
            naturalFinish = true;
            stopReason = "complete";
            consecutiveProtocolErrors = 0;
            lastProtocolError = "";
            yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
            break;
        }
        consecutiveProtocolErrors = 0;
        lastProtocolError = "";
        history = [...history, { role: "assistant", content: streamed.text }];
        if (visibleText)
            yield { type: "assistant_text", text: visibleText };
        const results: Array<{ call: ToolCall; ok: boolean; output: string; sideEffects?: SideEffects }> = [];
        for (let callIndex = 0; callIndex < calls.length; callIndex += 1) {
            const call = calls[callIndex];
            if (signal?.aborted) {
                stopReason = "aborted";
                for (let abortedIndex = callIndex; abortedIndex < calls.length; abortedIndex += 1) {
                    const abortedCall = calls[abortedIndex];
                    const id = `tc_${++toolCallSeq}`;
                    const output = "Cancelled before tool dispatch.";
                    yield { type: "tool_call", id, call: abortedCall };
                    yield { type: "tool_result", id, call: abortedCall, ok: false, output, code: "ABORTED", retryable: false };
                    results.push({ call: abortedCall, ok: false, output });
                }
                break;
            }
            const fingerprint = toolCallFingerprint(call, cwd);
            if (!isLoopExempt(call.tool)) {
                const verdict = loop.check(fingerprint, isReadOnlyToolCall(call));
                if (verdict.action === "warn") {
                    yield { type: "loop_detected", fingerprint, occurrences: verdict.occurrences, warned: false };
                    history = [...history, { role: "system", content: LOOP_WARNING }];
                }
                else if (verdict.action === "stop") {
                    stopReason = "loop_detected";
                    errorMessage = `Loop detected: the same tool call repeated ${verdict.occurrences} times. Stopped before executing it again.`;
                    yield { type: "error", kind: "loop_detected", message: errorMessage, text: lastVisible };
                    break;
                }
            }
            const id = `tc_${++toolCallSeq}`;
            yield { type: "tool_call", id, call };
            const result: any = await runAgentTool(call, cwd, { signal, turn: turn + 1, requestApproval: options.requestApproval, sessionFile: options.sessionFile });
            const rawOutput = String(result.rawOutput ?? result.output ?? "");
            const prepared = prepareToolOutput({
                rawOutput,
                resultOutput: typeof result.output === "string" ? result.output : String(result.output ?? ""),
                droppedChars: Number(result.droppedChars ?? 0),
                providerId: provider.id,
                model,
                budget: toolBudget,
                saveRawOutput: options.saveRawOutput,
            });
            const { collection, rawRef, outputWithRawRef } = prepared;
            results.push({ call, ok: Boolean(result.ok), output: outputWithRawRef, sideEffects: result.sideEffects });
            trackSideEffects(activeFiles, result.sideEffects);
            if (result.egress)
                yield { type: "egress_denied", ...result.egress };
            yield { type: "tool_result", id, call, ok: Boolean(result.ok), output: outputWithRawRef, ...toolResultMeta(result), ...(prepared.includeRawOutput ? { rawOutput } : {}), ...(rawRef ? { rawRef } : {}), ...(collection ? { collection } : {}) };
            anchorChars += outputWithRawRef.length;
        }
        if (results.length > 0)
            history = [...history, { role: "user", content: formatToolResults(results.map((item) => ({ ...item, call: redactDeep(item.call), output: redactSensitive(item.output).text }))) }];
        yield { type: "checkpoint", turn: turn + 1, cwd, providerId: provider.id, model, activeFiles: Array.from(activeFiles.values()) };
        if (stopReason !== "complete")
            break;
    }
    if (stopReason === "stream_error") {
        const partial = lastVisible;
        if (partial)
            history = [...history, { role: "assistant", content: partial }];
        yield { type: "done", history, finalText: partial, stopReason };
        return;
    }
    if (stopReason === "complete" && !naturalFinish)
        stopReason = "max_turns";
    let maxStepsSummaryText = "";
    if (stopReason === "max_turns" && options.maxStepsSummary && !signal?.aborted) {
        const summaryRequest = buildCacheSafeSummaryRequest({
            history,
            system: activeSystem,
            promptCacheKey: promptCachingEnabled()
                ? promptCacheKeyFor({
                    providerId: provider.id,
                    model,
                    system: activeSystem,
                    toolNames: stableTools?.map((tool) => tool.function.name) ?? [],
                })
                : undefined,
            instruction: "Maximum tool steps reached. Tools are disabled for this final turn. " +
                "Provide a concise text summary of work completed, remaining work, and suggested next step.",
        });
        try {
            const summaryStream = await runStream(provider, {
                model,
                messages: summaryRequest.messages,
                system: summaryRequest.system,
                ...(summaryRequest.promptCacheKey ? { promptCacheKey: summaryRequest.promptCacheKey } : {}),
            }, options.apiKey, {
                signal,
                idleTimeoutMs: options.idleTimeoutMs,
                maxRetries: 1,
            });
            const summaryText = stripToolCalls(summaryStream.text).trim();
            if (summaryText) {
                maxStepsSummaryText = summaryText;
                lastVisible = summaryText;
                yield { type: "assistant_raw", text: summaryStream.text };
                yield { type: "assistant_text", text: summaryText };
                if (summaryStream.usage)
                    yield { type: "usage", usage: summaryStream.usage };
            }
        }
        catch {
            // The terminal max_turns event below remains the authoritative outcome.
        }
    }
    // A protocol error only rewrites the turn cap when the *last* turn still
    // failed. A single early bad argument followed by successful turns must
    // remain a normal max_turns/completed run.
    if (stopReason === "max_turns" && lastTurnHadProtocolError && consecutiveProtocolErrors > 0) {
        stopReason = "protocol_error";
        errorMessage = `Tool-call protocol failed ${consecutiveProtocolErrors} time(s); the run stopped before producing a valid tool call.` +
            (lastProtocolError ? ` Last error: ${lastProtocolError}` : "");
    }
    let finalText = "";
    if (stopReason === "aborted") {
        const partial = stripToolCalls(currentText).trim() || lastVisible;
        finalText = (partial ? partial + "\n\n" : "") + "[user interrupted]";
        yield { type: "error", kind: "aborted", message: "Cancelled.", text: partial };
    }
    else if (stopReason === "protocol_error") {
        // Keep the error in the single error event; do not also repeat it as
        // final assistant text (TUI/headless would render it twice).
        finalText = lastVisible;
        yield { type: "error", kind: "protocol_error", message: errorMessage, text: lastVisible || undefined, detail: lastProtocolError || undefined };
    }
    else if (stopReason === "token_budget" || stopReason === "cost_budget" || stopReason === "loop_detected" || stopReason === "incomplete") {
        finalText = lastVisible || errorMessage;
    }
    else if (stopReason === "max_turns") {
        finalText = maxStepsSummaryText || `Reached the maximum of ${maxTurns} agent tool turns. The work so far is kept in this session �� send another message to keep going.`;
    }
    else {
        finalText = lastVisible;
    }
    if (finalText)
        history = [...history, { role: "assistant", content: finalText }];
    yield { type: "done", history, finalText, stopReason };
}

function prepareToolOutput(args: {
    rawOutput: string;
    resultOutput: string;
    droppedChars: number;
    providerId: string;
    model: string;
    budget: ReturnType<typeof contextBudgetConfigFromEnv>;
    saveRawOutput?: RunOptions["saveRawOutput"];
}): { outputWithRawRef: string; collection?: CollectionMeta; rawRef?: string; includeRawOutput: boolean } {
    const offloadDue = shouldEvictToolResult(args.rawOutput, args.budget, { providerId: args.providerId, model: args.model });
    const saveDue = args.rawOutput.length > RAW_OUTPUT_THRESHOLD_CHARS || offloadDue;
    let collection: CollectionMeta | undefined;
    if (saveDue && args.saveRawOutput) {
        try {
            collection = args.saveRawOutput(args.rawOutput, args.droppedChars, offloadDue ? { force: true } : undefined);
        }
        catch {
            collection = {
                outputChars: args.rawOutput.length,
                droppedChars: args.rawOutput.length,
                redacted: 0,
                rulesetVersion: "unknown",
                error: "write_failed",
            };
        }
    }
    const offloaded = offloadDue && Boolean(collection?.rawRef);
    const baseOutput = offloaded
        ? buildToolResultPreview(args.rawOutput, args.budget)
        : boundToolMessage(args.resultOutput);
    return {
        outputWithRawRef: baseOutput + rawCollectionHint(collection),
        collection,
        rawRef: collection?.rawRef,
        includeRawOutput: saveDue,
    };
}

function positive(value: number | undefined, fallback: number): number {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function optionalPositive(value: number | undefined): number | undefined {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function toolResultMeta(result: ToolResult) {
    return {
        sideEffects: result.sideEffects,
        ...(result.code ? { code: result.code } : {}),
        ...(result.retryable !== undefined ? { retryable: result.retryable } : {}),
        ...(result.hint ? { hint: result.hint } : {}),
        ...(result.truncated !== undefined ? { truncated: result.truncated } : {}),
        ...(result.totalLines !== undefined ? { totalLines: result.totalLines } : {}),
        ...(result.returnedLines !== undefined ? { returnedLines: result.returnedLines } : {}),
        ...(result.totalBytes !== undefined ? { totalBytes: result.totalBytes } : {}),
        ...(result.returnedBytes !== undefined ? { returnedBytes: result.returnedBytes } : {}),
        ...(result.filesRead !== undefined ? { filesRead: result.filesRead } : {}),
        ...(result.filesSkipped !== undefined ? { filesSkipped: result.filesSkipped } : {}),
        ...(result.matches !== undefined ? { matches: result.matches } : {}),
        ...(result.oldText !== undefined ? { oldText: result.oldText } : {}),
        ...(result.newText !== undefined ? { newText: result.newText } : {}),
        ...(result.changedStartLine !== undefined ? { changedStartLine: result.changedStartLine } : {}),
        ...(result.oldLineCount !== undefined ? { oldLineCount: result.oldLineCount } : {}),
        ...(result.newLineCount !== undefined ? { newLineCount: result.newLineCount } : {}),
        ...(result.diffTruncated !== undefined ? { diffTruncated: result.diffTruncated } : {}),
        ...(result.diffs ? { diffs: result.diffs } : {}),
    ...(result.atomic === false ? { atomic: false } : {}),
    ...(result.check ? { check: result.check } : {}),
    ...(result.receipt ? { receipt: result.receipt } : {}),
    ...(result.receipts && result.receipts.length > 0 ? { receipts: result.receipts } : {}),
    ...(result.elapsedMs !== undefined ? { elapsedMs: result.elapsedMs } : {}),
  };
}

function trackSideEffects(activeFiles: Map<string, ActiveFile>, sideEffects: SideEffects | undefined): void {
    if (!sideEffects)
        return;
    for (const file of [...(sideEffects.touched ?? []), ...(sideEffects.created ?? [])]) {
        const meta = describeActiveFile(file);
        if (meta)
            activeFiles.set(file, meta);
    }
    for (const file of sideEffects.removed ?? [])
        activeFiles.delete(file);
}

function describeActiveFile(file: string): ActiveFile | undefined {
    try {
        const info = statSync(file);
        if (!info.isFile())
            return undefined;
        const sha1_8 = info.size > 8 * 1024 * 1024
            ? "large"
            : createHash("sha1").update(readFileSync(file)).digest("hex").slice(0, 8);
        return { path: file, sha1_8, mtime: info.mtime.toISOString() };
    }
    catch {
        return undefined;
    }
}
