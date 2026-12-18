import type { AgentEvent } from "./runner.js";
export declare const EVENT_STREAM_VERSION = 1;
export declare const SUPPORTED_EVENT_STREAM_VERSIONS: readonly number[];
/** Deep-clone an event payload so consumers cannot mutate producer-owned nested data. */
export declare function cloneEventPayload<T>(value: T): T;
export declare function eventTags(event: Record<string, any> | null | undefined): string[];
export declare function filterEventsByTag<T extends {
    tags?: unknown;
}>(events: T[], tag: string): T[];
export type EventFrameParseResult = {
    ok: true;
    frame: Record<string, any>;
} | {
    ok: false;
    code: "INVALID_JSON" | "INVALID_FRAME" | "UNSUPPORTED_VERSION";
    error: string;
    version?: unknown;
};
export declare function parseEventFrame(line: string): EventFrameParseResult;
export interface EventStreamOptions {
    /** Soft byte budget for emitted frames; overflow emits one explicit error frame. */
    maxBytes?: number;
    /** Soft frame budget; overflow emits one explicit error frame. */
    maxEvents?: number;
}
export declare class EventStream {
    private readonly sessionId;
    private readonly sink;
    private seq;
    private turn;
    private lastEmittedTurn;
    private events;
    private bytes;
    private overflowed;
    private readonly maxBytes;
    private readonly maxEvents;
    constructor(sessionId: string, sink?: (line: string) => void, options?: EventStreamOptions);
    setTurn(turn: number): void;
    emit(event: Record<string, any>, turn?: number): boolean;
    private emitError;
}
export declare function headlessSessionId(resume?: string): string;
/** Map an AgentEvent to its stable NDJSON payload (without the envelope). */
export declare function serializeAgentEvent(event: AgentEvent): Record<string, any> | undefined;
