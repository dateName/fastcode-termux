import { assertNever } from "../lib/values.js";
/**
 * Incremental chunk-to-response assembler.
 *
 * Tolerant of delta-only protocols (no block-start/end): deltas create their
 * slot on first sight. A completed `tool-call-end` freezes that slot so a
 * misbehaving provider cannot append to a closed call.
 */
export class StreamAssembler {
    textParts = [];
    thinkingParts = [];
    partials = new Map();
    completed = new Map();
    _usage;
    _finish;
    _ended = false;
    _warnings = [];
    /** Drop all accumulated content (prefix-safe retry replaced the stream). */
    reset() {
        this.textParts = [];
        this.thinkingParts = [];
        this.partials.clear();
        this.completed.clear();
        this._usage = undefined;
        this._finish = undefined;
        this._ended = false;
        this._warnings = [];
    }
    push(event) {
        // Malformed providers sometimes emit trailing records; the last
        // turn-end wins no more information, so ignore them instead of
        // corrupting an already-final response.
        if (this._ended)
            return;
        switch (event.type) {
            case "block-start":
                return;
            case "text-delta":
                this.textParts.push(event.text);
                return;
            case "thinking-delta":
                this.thinkingParts.push(event.text);
                return;
            case "tool-call-delta": {
                const index = event.index;
                const partial = this.partials.get(index) ?? { id: event.id, name: "", arguments: "" };
                if (event.id)
                    partial.id = event.id;
                if (event.name)
                    partial.name = event.name;
                partial.arguments += event.argumentsDelta;
                this.partials.set(index, partial);
                return;
            }
            case "tool-call-end":
                this.completed.set(event.index, event.call);
                this.partials.delete(event.index);
                return;
            case "usage": {
                // Some gateways send usage twice (stream frame + final frame).
                // Keep the latest values but surface the duplicate instead of
                // silently overwriting the first report.
                if (this._usage && !this._warnings.includes("Stream reported usage more than once; the latest values were kept."))
                    this._warnings.push("Stream reported usage more than once; the latest values were kept.");
                this._usage = event.usage;
                return;
            }
            case "turn-end":
                this._finish = event.reason;
                this._ended = true;
                return;
            default:
                return assertNever(event, "StreamAssembler.push");
        }
    }
    get text() {
        return this.textParts.join("");
    }
    get thinking() {
        return this.thinkingParts.join("");
    }
    get ended() {
        return this._ended;
    }
    get usage() {
        return this._usage;
    }
    get warnings() {
        return [...this._warnings];
    }
    /**
     * Complete tool calls in stream order. Deltas are frozen only when the
     * turn ended with `tool-calls`; an interrupted or otherwise unfinished
     * stream never exposes a partial call for execution.
     */
    toolCalls() {
        const calls = new Map(this.completed);
        if (this._ended && this._finish === "tool-calls") {
            for (const [index, partial] of this.partials) {
                if (calls.has(index))
                    continue;
                if (!partial.name)
                    continue;
                calls.set(index, {
                    id: partial.id || `call_${index}`,
                    name: partial.name,
                    arguments: partial.arguments || "{}",
                });
            }
        }
        return Array.from(calls.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([, call]) => call);
    }
    snapshot() {
        return {
            text: this.text,
            thinking: this.thinking,
            toolCalls: this.toolCalls(),
            usage: this._usage,
            finish: this._finish,
            warnings: [...this._warnings],
        };
    }
}
/** Translate one legacy `ChatChunk` into canonical events. */
export function chunkToStreamEvents(chunk) {
    const events = [];
    if (chunk.reasoning)
        events.push({ type: "thinking-delta", text: chunk.reasoning });
    if (chunk.delta)
        events.push({ type: "text-delta", text: chunk.delta });
    if (chunk.usage)
        events.push({ type: "usage", usage: chunk.usage });
    if (chunk.done && chunk.toolCalls) {
        chunk.toolCalls.forEach((call, index) => events.push({ type: "tool-call-end", index, call }));
    }
    else if (chunk.toolCalls) {
        // A complete call on a non-final chunk must not be lost: fold it into
        // the accumulator and let the turn-end freeze it, like deltas.
        chunk.toolCalls.forEach((call, index) => events.push({
            type: "tool-call-delta",
            index,
            id: call.id,
            name: call.name,
            argumentsDelta: call.arguments,
        }));
    }
    if (chunk.done) {
        events.push({
            type: "turn-end",
            reason: chunk.toolCalls && chunk.toolCalls.length > 0 ? "tool-calls" : "stop",
        });
    }
    return events;
}
