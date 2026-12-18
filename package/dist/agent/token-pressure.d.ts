import type { ChatMessage, ChatRequest } from "../types.js";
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
export declare function canonicalRequestEnvelope(input: EnvelopeInput): string;
export declare function canonicalEnvelopeForRequest(req: ChatRequest, providerId?: string): string;
/**
 * Replay durable facts to estimate context pressure without calling a model.
 * Provider usage is reused only when the latest usage fact's request envelope
 * exactly matches the current envelope.
 */
export declare function pressureFromFacts(facts: any[], envelope: string, options?: {
    providerId?: string;
    model?: string;
    system?: string;
}): TokenPressure;
