import type { NativeToolCall } from "../types.js";
import { type RequestSpec } from "./spec.js";
export interface ModelInfo {
    id: string;
    label?: string;
    [key: string]: any;
}
export interface StreamOptions {
    providerId?: string;
    baseUrl: string;
    apiKey?: string;
    chatPath?: string;
    modelsPath?: string | null;
    query?: Record<string, string>;
    pathParams?: Record<string, string>;
    authHeaderName?: string;
    authPrefix?: string;
    staticModels?: ModelInfo[];
    extraHeaders?: Record<string, string>;
    /** Opt-in capability: send the stable prompt_cache_key field. */
    promptCacheKey?: boolean;
    /** Legacy auth prefix, e.g. "Bearer". Prefer authPrefix for new callers. */
    authHeader?: string;
    reasoning?: "openai" | "openrouter" | "none" | string;
}
export declare function toRequestSpec(opts: StreamOptions): RequestSpec;
export declare function streamChatCompletion(req: any, opts: StreamOptions): AsyncGenerator<{
    delta: any;
    done: boolean;
    suppressPseudoParse: boolean;
    reasoning?: undefined;
    usage?: undefined;
    toolCalls?: undefined;
} | {
    toolCalls?: NativeToolCall[];
    usage?: {
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
        cachedInputTokens?: number;
        cacheCreationInputTokens?: number;
        reasoningTokens?: number;
        costUsd?: number;
        costUnknown?: boolean;
    };
    delta: string;
    done: boolean;
    suppressPseudoParse: boolean;
    reasoning?: undefined;
} | {
    delta: string;
    done: boolean;
    suppressPseudoParse?: undefined;
    reasoning?: undefined;
    usage?: undefined;
    toolCalls?: undefined;
} | {
    delta: string;
    done: boolean;
    reasoning: string;
    suppressPseudoParse?: undefined;
    usage?: undefined;
    toolCalls?: undefined;
} | {
    delta: string;
    done: boolean;
    usage: any;
    toolCalls: NativeToolCall[];
    suppressPseudoParse?: undefined;
    reasoning?: undefined;
} | {
    delta: string;
    done: boolean;
    usage: any;
    suppressPseudoParse?: undefined;
    reasoning?: undefined;
    toolCalls?: undefined;
}, void, unknown>;
export declare function listModelsHttp(opts: StreamOptions): Promise<any>;
