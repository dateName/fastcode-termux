/**
 * Streaming request runner with an idle timeout and prefix-safe retry.
 *
 * `provider.stream()` only exposes the caller's AbortSignal, so a connection
 * that stalls after the headers arrive can wait forever. This wrapper adds:
 *   • an idle timer reset on every chunk (default 60s),
 *   • retries routed through `retryStream`, which skips the already delivered
 *     prefix instead of duplicating tokens,
 *   • `incomplete` detection so the chat loop can tell "server closed early"
 *     from a normal finish.
 */
import type { ChatChunk, ChatRequest, Provider } from "../types.js";
import { type ReplayGuardOptions } from "./replay-guard.js";
export interface RetryAttempt {
    attempt: number;
    delayMs: number;
    error: string;
}
export interface RunStreamOptions {
    signal?: AbortSignal;
    idleTimeoutMs?: number;
    maxRetries?: number;
    onDelta?: (delta: string, text: string) => void;
    onReset?: () => void;
    onRetry?: (attempt: RetryAttempt) => void;
    replayGuard?: Partial<ReplayGuardOptions> | false;
    onReplayKeepalive?: () => void;
    clientRequestId?: string;
    retryBackoffMs?: number[];
}
export interface RunStreamResult {
    text: string;
    /** Thinking/reasoning text, kept separate from the visible answer. */
    reasoning?: string;
    usage?: ChatChunk["usage"];
    toolCalls?: ChatChunk["toolCalls"];
    suppressPseudoParse?: boolean;
    warnings?: string[];
    incomplete: boolean;
    retried: number;
    retryEvents?: RetryAttempt[];
}
export declare function runStream(provider: Provider, req: ChatRequest, apiKey: string | undefined, options?: RunStreamOptions): Promise<RunStreamResult>;
