/**
 * Canonical event-stream serialization.
 *
 * TUI consumers read AgentEvent objects directly; JSON/NDJSON consumers use
 * this module so every transport gets the same envelope and event names.
 */
import { randomUUID } from "node:crypto";
import { basename } from "node:path";
import type { AgentEvent } from "./runner.js";

export const EVENT_STREAM_VERSION = 1;
export const SUPPORTED_EVENT_STREAM_VERSIONS = Object.freeze([EVENT_STREAM_VERSION]);

/** Deep-clone an event payload so consumers cannot mutate producer-owned nested data. */
export function cloneEventPayload<T>(value: T): T {
    if (typeof structuredClone === "function")
        return structuredClone(value);
    return JSON.parse(JSON.stringify(value)) as T;
}

export function eventTags(event: Record<string, any> | null | undefined): string[] {
    return Array.isArray(event?.tags) ? event.tags.filter((tag: unknown): tag is string => typeof tag === "string") : [];
}

export function filterEventsByTag<T extends { tags?: unknown }>(events: T[], tag: string): T[] {
    return events.filter((event) => eventTags(event as Record<string, any>).includes(tag));
}

export type EventFrameParseResult =
    | { ok: true; frame: Record<string, any> }
    | { ok: false; code: "INVALID_JSON" | "INVALID_FRAME" | "UNSUPPORTED_VERSION"; error: string; version?: unknown };

export function parseEventFrame(line: string): EventFrameParseResult {
    let parsed: any;
    try {
        parsed = JSON.parse(line);
    }
    catch (err) {
        return { ok: false, code: "INVALID_JSON", error: `invalid event frame JSON: ${err instanceof Error ? err.message : String(err)}` };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return { ok: false, code: "INVALID_FRAME", error: "event frame must be a JSON object" };
    if (typeof parsed.v !== "number" || !SUPPORTED_EVENT_STREAM_VERSIONS.includes(parsed.v as 1))
        return { ok: false, code: "UNSUPPORTED_VERSION", error: `unsupported event stream version ${String(parsed.v)}`, version: parsed.v };
    return { ok: true, frame: parsed };
}

export interface EventStreamOptions {
    /** Soft byte budget for emitted frames; overflow emits one explicit error frame. */
    maxBytes?: number;
    /** Soft frame budget; overflow emits one explicit error frame. */
    maxEvents?: number;
}

export class EventStream {
    private seq = 0;
    private turn = 1;
    private lastEmittedTurn = 1;
    private events = 0;
    private bytes = 0;
    private overflowed = false;
    private readonly maxBytes: number;
    private readonly maxEvents: number;

    constructor(private readonly sessionId: string, private readonly sink: (line: string) => void = (line) => process.stdout.write(line), options: EventStreamOptions = {}) {
        this.maxBytes = Number.isFinite(options.maxBytes) && Number(options.maxBytes) > 0 ? Math.floor(Number(options.maxBytes)) : 0;
        this.maxEvents = Number.isFinite(options.maxEvents) && Number(options.maxEvents) > 0 ? Math.floor(Number(options.maxEvents)) : 0;
    }

    setTurn(turn: number): void {
        if (Number.isFinite(turn) && turn > 0)
            this.turn = Math.max(this.turn, Math.floor(turn));
    }

    emit(event: Record<string, any>, turn = this.turn): boolean {
        if (this.overflowed)
            return false;
        const requestedTurn = Number.isFinite(turn) ? Math.floor(turn) : this.turn;
        const emittedTurn = Math.max(1, this.lastEmittedTurn, requestedTurn);
        if (this.maxEvents > 0 && this.events + 1 > this.maxEvents)
            return this.emitError("stream_overflow", "STREAM_OVERFLOW", `event feed exceeded ${this.maxEvents} frame budget`, emittedTurn);
        const nextSeq = this.seq + 1;
        const type = typeof event.type === "string"
            ? event.type
            : typeof event.event === "string" ? event.event : undefined;
        const normalized = type ? { ...event, type, event: type } : event;
        const frame = {
            v: EVENT_STREAM_VERSION,
            seq: nextSeq,
            ts: new Date().toISOString(),
            session_id: this.sessionId,
            turn: emittedTurn,
            ...normalized,
        };
        let line: string;
        try {
            line = JSON.stringify(frame) + "\n";
        }
        catch (err) {
            return this.emitError("stream_encoding", "STREAM_ENCODING", `event could not be encoded: ${err instanceof Error ? err.message : String(err)}`, emittedTurn);
        }
        const size = Buffer.byteLength(line, "utf8");
        if (this.maxBytes > 0 && this.bytes + size > this.maxBytes)
            return this.emitError("stream_overflow", "STREAM_OVERFLOW", `event feed exceeded ${this.maxBytes} byte budget`, emittedTurn);
        this.seq = nextSeq;
        this.lastEmittedTurn = emittedTurn;
        this.turn = Math.max(this.turn, emittedTurn);
        try {
            this.sink(line);
            this.events += 1;
            this.bytes += size;
            return true;
        }
        catch {
            return false;
        }
    }

    private emitError(kind: string, code: string, message: string, emittedTurn: number): false {
        this.seq += 1;
        this.lastEmittedTurn = emittedTurn;
        this.turn = Math.max(this.turn, emittedTurn);
        if (kind === "stream_overflow")
            this.overflowed = true;
        const frame = {
            v: EVENT_STREAM_VERSION,
            seq: this.seq,
            ts: new Date().toISOString(),
            session_id: this.sessionId,
            turn: emittedTurn,
            type: "error",
            event: "error",
            kind,
            code,
            message,
        };
        const line = JSON.stringify(frame) + "\n";
        try {
            this.sink(line);
            this.events += 1;
            this.bytes += Buffer.byteLength(line, "utf8");
        }
        catch {
            // The sink itself is unavailable; false still tells the caller the event was not delivered.
        }
        return false;
    }
}

export function headlessSessionId(resume?: string): string {
    if (resume) {
        const id = basename(resume).replace(/[.]jsonl$/i, "");
        if (id)
            return id;
    }
    return `headless-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
}

/** Map an AgentEvent to its stable NDJSON payload (without the envelope). */
export function serializeAgentEvent(event: AgentEvent): Record<string, any> | undefined {
    switch (event.type) {
        case "assistant_raw":
            return event.reasoning ? { event: "reasoning", text: event.reasoning } : undefined;
        case "assistant_text":
            return { event: "assistant", text: event.text };
        case "tool_call":
            return {
                event: "tool_call",
                id: event.id,
                tool: event.call.tool,
                args: event.call,
                ...(event.native ? { native: true } : {}),
            };
        case "tool_result":
            return {
                event: "tool_result",
                id: event.id,
                tool: event.call.tool,
                ok: event.ok,
                output: event.output,
                ...(event.sideEffects ? { side_effects: event.sideEffects } : {}),
                ...(event.code ? { code: event.code } : {}),
                ...(event.retryable !== undefined ? { retryable: event.retryable } : {}),
                ...(event.hint ? { hint: event.hint } : {}),
                ...(event.truncated !== undefined ? { truncated: event.truncated } : {}),
                ...(event.totalLines !== undefined ? { total_lines: event.totalLines } : {}),
                ...(event.returnedLines !== undefined ? { returned_lines: event.returnedLines } : {}),
                ...(event.totalBytes !== undefined ? { total_bytes: event.totalBytes } : {}),
                ...(event.returnedBytes !== undefined ? { returned_bytes: event.returnedBytes } : {}),
                ...(event.filesRead !== undefined ? { files_read: event.filesRead } : {}),
                ...(event.filesSkipped !== undefined ? { files_skipped: event.filesSkipped } : {}),
                ...(event.matches !== undefined ? { matches: event.matches } : {}),
                ...(event.oldText !== undefined ? { old_text: event.oldText } : {}),
                ...(event.newText !== undefined ? { new_text: event.newText } : {}),
                ...(event.changedStartLine !== undefined ? { changed_start_line: event.changedStartLine } : {}),
                ...(event.oldLineCount !== undefined ? { old_line_count: event.oldLineCount } : {}),
                ...(event.newLineCount !== undefined ? { new_line_count: event.newLineCount } : {}),
                ...(event.diffTruncated !== undefined ? { diff_truncated: event.diffTruncated } : {}),
                ...(event.diffs ? { diffs: event.diffs } : {}),
                ...(event.atomic === false ? { atomic: false } : {}),
                ...(event.check ? { check: event.check } : {}),
                ...(event.receipt ? { receipt: event.receipt } : {}),
                ...(event.receipts ? { receipts: event.receipts } : {}),
                ...(event.elapsedMs !== undefined ? { elapsed_ms: event.elapsedMs } : {}),
            };
        case "loop_detected":
            return {
                event: "loop_detected",
                fingerprint: event.fingerprint,
                occurrences: event.occurrences,
                warned: event.warned,
            };
        case "compaction":
            return {
                event: "compaction",
                before_chars: event.beforeChars,
                after_chars: event.afterChars,
                before_tokens: event.beforeTokens,
                after_tokens: event.afterTokens,
                dropped_messages: event.droppedMessages,
                kept_messages: event.keptMessages,
                reason: event.reason,
                source: event.source,
                ...(event.summaryFile ? { summary_file: event.summaryFile } : {}),
            };
        case "checkpoint":
            return {
                event: "checkpoint",
                turn: event.turn,
                cwd: event.cwd,
                provider_id: event.providerId,
                model: event.model,
                active_files: event.activeFiles,
            };
        case "egress_denied":
            return {
                event: "egress_denied",
                outlet: event.outlet,
                ...(event.target ? { target: event.target } : {}),
                rule: event.rule,
                mode: event.mode,
                would_block: event.wouldBlock,
                code: event.code,
                reason: event.reason,
            };
        case "usage":
            return {
                event: "usage",
                input_tokens: event.usage.inputTokens ?? 0,
                output_tokens: event.usage.outputTokens ?? 0,
                ...(event.usage.cachedInputTokens !== undefined ? { cached_input_tokens: event.usage.cachedInputTokens } : {}),
                ...(event.usage.cacheCreationInputTokens !== undefined ? { cache_creation_input_tokens: event.usage.cacheCreationInputTokens } : {}),
                ...(event.usage.reasoningTokens !== undefined ? { reasoning_tokens: event.usage.reasoningTokens } : {}),
                cost_usd: event.usage.costUsd ?? null,
                ...(event.usage.costUnknown ? { cost_unknown: true } : {}),
            };
        case "notice":
            return { event: "notice", text: event.text };
        case "error":
            return {
                event: "error",
                kind: event.kind,
                code: event.kind,
                message: event.message,
                ...(event.detail ? { detail: event.detail } : {}),
            };
        case "done":
            return { event: "done", stopReason: event.stopReason, finalText: event.finalText, stop_reason: event.stopReason, final_text: event.finalText };
        default:
            return undefined;
    }
}
