import { IncompleteStreamError, retryStream } from "../lib/net.js";
import { chunkToStreamEvents, StreamAssembler } from "./stream-events.js";
import { ReplayGuard } from "./replay-guard.js";
export async function runStream(provider, req, apiKey, options = {}) {
    const idleTimeoutMs = positive(options.idleTimeoutMs, 60_000);
    // A direct stream call is single-attempt unless the caller explicitly
    // requests bounded retries; non-finite values never become infinite loops.
    const requestedRetries = options.maxRetries ?? 0;
    const maxRetries = provider.capabilities?.retryable === false
        ? 0
        : Number.isFinite(requestedRetries) ? Math.max(0, Math.floor(requestedRetries)) : 0;
    let retried = 0;
    const retryEvents = [];
    const assembler = new StreamAssembler();
    const replayGuard = options.replayGuard === false || options.replayGuard === undefined
        ? undefined
        : new ReplayGuard(options.replayGuard);
    let sawDone = false;
    let suppressPseudoParse = false;
    const send = async function* ({ clientRequestId }) {
        yield* attemptChunks(provider, { ...req, clientRequestId }, apiKey, {
            signal: options.signal,
            idleTimeoutMs,
        });
    };
    try {
        for await (const chunk of retryStream(send, {
            clientRequestId: options.clientRequestId,
            retries: maxRetries,
            signal: options.signal,
            backoffMs: options.retryBackoffMs,
            onRetry: (error, attempt, delayMs) => {
                retried += 1;
                const record = { attempt, delayMs, error: String(error?.message ?? error).slice(0, 200) };
                retryEvents.push(record);
                try {
                    options.onRetry?.(record);
                }
                catch {
                    // Retry notification failures must not change retry behavior.
                }
            },
            onReset: options.onReset,
        })) {
            // Prefix-safe retry replaces the whole stream; clear the assembly
            // state before applying the replacement chunk.
            if (chunk.reset) {
                assembler.reset();
                replayGuard?.reset();
            }
            if (chunk.suppressPseudoParse)
                suppressPseudoParse = true;
            let effective = chunk;
            if (replayGuard && chunk.delta) {
                const decision = replayGuard.push(chunk.delta);
                if (decision.keepalive)
                    options.onReplayKeepalive?.();
                effective = { ...chunk, delta: decision.text };
            }
            if (replayGuard && chunk.done) {
                const flushed = replayGuard.flush();
                if (flushed)
                    effective = { ...effective, delta: (effective.delta ?? "") + flushed };
            }
            // After turn-end nothing may reach onDelta; a malformed provider
            // that appends records after done must not extend the answer.
            if (!assembler.ended) {
                for (const event of chunkToStreamEvents(effective))
                    assembler.push(event);
                if (effective.delta)
                    options.onDelta?.(effective.delta, assembler.text);
            }
            if (chunk.done)
                sawDone = true;
        }
    }
    catch (err) {
        const partial = assembler.text;
        const calls = assembler.toolCalls();
        if (err instanceof IncompleteStreamError) {
            return {
                text: partial || err.partialText,
                reasoning: assembler.thinking || undefined,
                usage: assembler.usage,
                toolCalls: calls.length > 0 ? calls : undefined,
                suppressPseudoParse: suppressPseudoParse || undefined,
                warnings: assembler.warnings.length > 0 ? assembler.warnings : undefined,
                incomplete: true,
                retried,
                ...(retryEvents.length > 0 ? { retryEvents } : {}),
            };
        }
        if (err && typeof err === "object" && !err.partialText && partial)
            err.partialText = partial;
        throw err;
    }
    const assembled = assembler.snapshot();
    return {
        text: assembled.text,
        reasoning: assembled.thinking || undefined,
        usage: assembled.usage,
        toolCalls: assembled.toolCalls.length > 0 ? assembled.toolCalls : undefined,
        suppressPseudoParse: suppressPseudoParse || undefined,
        warnings: assembled.warnings.length > 0 ? assembled.warnings : undefined,
        incomplete: !sawDone,
        retried,
        ...(retryEvents.length > 0 ? { retryEvents } : {}),
    };
}
async function* attemptChunks(provider, req, apiKey, options) {
    const parent = options.signal;
    const child = new AbortController();
    let timedOut = false;
    const forwardAbort = () => child.abort();
    if (parent) {
        if (parent.aborted)
            child.abort();
        else
            parent.addEventListener("abort", forwardAbort, { once: true });
    }
    let timer;
    const resetIdle = () => {
        if (timer)
            clearTimeout(timer);
        timer = setTimeout(() => {
            timedOut = true;
            child.abort();
        }, options.idleTimeoutMs);
    };
    resetIdle();
    try {
        for await (const chunk of provider.stream({ ...req, signal: child.signal, idleTimeoutMs: options.idleTimeoutMs }, apiKey)) {
            resetIdle();
            yield chunk;
            if (chunk.done)
                return;
        }
    }
    catch (err) {
        if (parent?.aborted)
            throw abortError();
        if (timedOut)
            throw new Error(`stream idle timeout after ${options.idleTimeoutMs}ms (no data received)`);
        throw toError(err);
    }
    finally {
        if (timer)
            clearTimeout(timer);
        parent?.removeEventListener("abort", forwardAbort);
    }
}
function abortError() {
    const error = new Error("Aborted");
    error.name = "AbortError";
    return error;
}
function toError(value) {
    return value instanceof Error ? value : new Error(String(value));
}
function positive(value, fallback) {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
