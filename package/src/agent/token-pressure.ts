import { createHash } from "node:crypto";
import type { ChatMessage, ChatRequest } from "../types.js";
import { estMessagesTokens, estTokens } from "../lib/model-meta.js";
import { factsToMessages } from "../session/projection.js";

export interface EnvelopeInput {
    providerId?: string;
    model: string;
    system?: string;
    messages: ChatMessage[];
    tools?: unknown[];
}

export interface TokenPressure {
    inputTokens: number;
    outputTokens: number;
    source: "provider_usage" | "estimate";
    envelopeMatched: boolean;
}

/** Stable hash of the request shape used for usage-envelope matching. */
export function canonicalRequestEnvelope(input: EnvelopeInput): string {
    const canonical = {
        providerId: input.providerId ?? "",
        model: input.model ?? "",
        system: input.system ?? "",
        messages: (input.messages ?? []).map((message) => ({
            role: message.role,
            content: message.content ?? "",
            ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
            ...(message.toolCalls ? { toolCalls: message.toolCalls.map((call) => ({ id: call.id, name: call.name, arguments: call.arguments })) } : {}),
        })),
        tools: input.tools ?? [],
    };
    return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function canonicalEnvelopeForRequest(req: ChatRequest, providerId?: string): string {
    return canonicalRequestEnvelope({
        providerId,
        model: req.model,
        system: req.system,
        messages: req.messages,
        tools: req.tools,
    });
}

/**
 * Replay durable facts to estimate context pressure without calling a model.
 * Provider usage is reused only when the latest usage fact's request envelope
 * exactly matches the current envelope.
 */
export function pressureFromFacts(facts: any[], envelope: string, options: { providerId?: string; model?: string; system?: string } = {}): TokenPressure {
    for (let index = facts.length - 1; index >= 0; index -= 1) {
        const fact = facts[index];
        if (fact?.type !== "usage" || fact.envelope !== envelope)
            continue;
        const inputTokens = Number(fact.usage?.inputTokens);
        if (!Number.isFinite(inputTokens))
            continue;
        const outputTokens = Number(fact.usage?.outputTokens);
        return {
            inputTokens,
            outputTokens: Number.isFinite(outputTokens) ? outputTokens : 0,
            source: "provider_usage",
            envelopeMatched: true,
        };
    }
    const messages = factsToMessages(facts);
    const modelOptions = { providerId: options.providerId, model: options.model };
    const inputTokens = estMessagesTokens(messages, modelOptions) + estTokens(options.system ?? "", modelOptions);
    const usageOutputs = facts
        .filter((fact) => fact?.type === "usage" && Number.isFinite(Number(fact.usage?.outputTokens)))
        .map((fact) => Number(fact.usage.outputTokens));
    return {
        inputTokens,
        outputTokens: usageOutputs.at(-1) ?? 0,
        source: "estimate",
        envelopeMatched: false,
    };
}
