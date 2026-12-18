import { getModelMeta } from "../lib/model-meta.js";

export type ToolProtocol = "legacy" | "native";
export type ToolCapability = "native" | "pseudo";

const NATIVE_PROVIDERS = new Set([
    "openai",
    "openrouter",
    "deepseek",
    "groq",
    "mistral",
    "xai",
    "moonshot",
    "zhipu",
    "qwen",
    "ollama",
]);

export function toolCapabilityKey(providerId: string, model: string): string {
    return `${providerId}::${model}`;
}

// Process-level negative/positive capability memory. A fallback or a confirmed
// native turn must not rewrite config.json: persisting a capability snapshot
// would also persist unrelated defaults (egress, providers) and leak state
// across unrelated setups. It only needs to affect this process.
const runtimeCapabilities = new Map<string, ToolCapability>();

export function rememberToolCapability(providerId: string, model: string, capability: ToolCapability): void {
    runtimeCapabilities.set(toolCapabilityKey(providerId, model), capability);
}

/** Current process view only; legacy config values are deliberately ignored. */
export function runtimeToolCapability(providerId: string, model: string): ToolCapability | undefined {
    return runtimeCapabilities.get(toolCapabilityKey(providerId, model));
}

/** Display-only view of persisted capability; resolveToolProtocol ignores it. */
export function persistedToolCapability(config: any, providerId: string, model: string): ToolCapability | undefined {
    const value = config?.capabilities?.toolCalling?.[toolCapabilityKey(providerId, model)];
    return value === "native" || value === "pseudo" ? value : undefined;
}

export function resolveToolProtocol(config: any, providerId: string, model: string, env = process.env): ToolProtocol {
    const mode = String(env["FASTCODE_TOOL_PROTOCOL"] ?? "auto").trim().toLowerCase();
    if (mode === "legacy")
        return "legacy";
    if (mode === "native")
        return "native";
    if (mode !== "auto")
        return "legacy";
    const runtime = runtimeCapabilities.get(toolCapabilityKey(providerId, model));
    if (runtime === "pseudo")
        return "legacy";
    if (runtime === "native")
        return "native";
    // Legacy config.capabilities.toolCalling is intentionally ignored: it used
    // to pin a provider/model to pseudo forever, even after the endpoint began
    // accepting native tools. Runtime memory above is the only per-process hint.
    if (!NATIVE_PROVIDERS.has(providerId))
        return "legacy";
    return getModelMeta(providerId, model).supportsTools ? "native" : "legacy";
}

export function withToolCapability(config: any, providerId: string, model: string, capability: ToolCapability): any {
    const key = toolCapabilityKey(providerId, model);
    return {
        ...config,
        capabilities: {
            ...(config?.capabilities ?? {}),
            toolCalling: {
                ...(config?.capabilities?.toolCalling ?? {}),
                [key]: capability,
            },
        },
    };
}

export function isNativeUnsupportedError(message: string): boolean {
    // Structural check: only a 4xx that explicitly says tools/functions are
    // unsupported/unknown means native calls are unavailable. A history-shape
    // 400 ("tool_calls must be followed by tool messages") is NOT a protocol
    // downgrade signal — it must be repaired and retried on the same protocol.
    if (!/\b(400|422|501)\b/.test(message))
        return false;
    if (isToolPairingError(message))
        return false;
    return /tool|function/i.test(message)
        && /unsupported|not supported|does not support|unknown|unrecognized|invalid/i.test(message);
}

export function isToolPairingError(message: string): boolean {
    return /\b400\b/.test(message)
        && /tool_calls?|tool messages?/i.test(message)
        && /follow|paired|preced/i.test(message);
}
