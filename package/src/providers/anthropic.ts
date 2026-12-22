import { streamSSE } from "../lib/http.js";
import { IncompleteStreamError } from "../lib/net.js";
import { requireWireMessages } from "../agent/wire-messages.js";
const STATIC_MODELS = [
    { id: "claude-sonnet-5.5", label: "Claude Sonnet 5.5", contextWindow: 1000000, pricing: { inputUsdPerM: 3, outputUsdPerM: 15 } },
    { id: "claude-opus-5.5", label: "Claude Opus 5.5", contextWindow: 1000000, pricing: { inputUsdPerM: 15, outputUsdPerM: 75 } },
    { id: "claude-haiku-5.5", label: "Claude Haiku 5.5", contextWindow: 200000, pricing: { inputUsdPerM: 0.8, outputUsdPerM: 4 } },
    { id: "claude-sonnet-5", label: "Claude Sonnet 5" },
    { id: "claude-opus-5", label: "Claude Opus 5" },
    { id: "claude-sonnet-4.6", label: "Claude Sonnet 4.6" },
    { id: "claude-opus-4.6", label: "Claude Opus 4.6" },
    { id: "claude-haiku-4.5", label: "Claude Haiku 4.5" },
];
const BASE = "https://api.anthropic.com/v1";
const THINKING_BUDGETS = { low: 1024, medium: 4096, high: 8192, max: 16000 };
export const anthropicProvider = {
    id: "anthropic",
    label: "Anthropic (Claude)",
    authEnv: ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY"],
    baseUrl: BASE,
    defaultModel: "claude-sonnet-5.5",
    supportsReasoning() {
        return true;
    },
    async listModels(apiKey) {
        // Query the live model list; fall back to the built-in list offline.
        if (apiKey) {
            try {
                const res = await fetch(BASE + "/models", {
                    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
                });
                if (res.ok) {
                    const json: any = await res.json();
                    const ids = (json.data ?? [])
                        .map((m) => m.id)
                        .filter((id) => typeof id === "string" && id.length > 0);
                    if (ids.length > 0) {
                        const known = new Map(STATIC_MODELS.map((m) => [m.id, m]));
                        return ids.map((id) => known.get(id) ?? { id });
                    }
                }
            }
            catch {
                // network/auth issue → fall through to the static list
            }
        }
        return STATIC_MODELS;
    },
    async *stream(req, apiKey) {
        if (!apiKey) {
            throw new Error("Missing ANTHROPIC_API_KEY. Bind one with /login anthropic <model> <key>, or set the env var.");
        }
        const wireMessages = requireWireMessages(req.messages ?? [], { provider: "anthropic" });
        const messages = wireMessages.map((m) => ({ role: m.role, content: m.content }));
        const body: any = {
            model: req.model,
            messages,
            ...(req.system ? {
                system: req.promptCacheKey
                    ? [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }]
                    : req.system,
            } : {}),
            stream: true,
            max_tokens: req.maxOutputTokens ?? 4096,
            ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
        };
        if (req.reasoningEffort && req.reasoningEffort !== "auto") {
            const budget = THINKING_BUDGETS[req.reasoningEffort] ?? THINKING_BUDGETS.medium;
            body.thinking = { type: "enabled", budget_tokens: budget };
            // max_tokens must exceed the thinking budget.
            body.max_tokens = Math.max(body.max_tokens, budget + 1024);
            // Extended thinking is incompatible with a custom temperature.
            delete body.temperature;
        }
        const res = await fetch(BASE + "/messages", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-api-key": apiKey,
                "anthropic-version": "2023-06-01",
                accept: "text/event-stream",
            },
            body: JSON.stringify(body),
            signal: req.signal,
        });
        let usageInput = 0;
        let usageOutput = 0;
        let usageCacheRead = 0;
        let usageCacheCreation = 0;
        let partialText = "";
        let sawStop = false;
        for await (const ev of streamSSE(res, { idleTimeoutMs: req.idleTimeoutMs })) {
            let data;
            try {
                data = JSON.parse(ev.data);
            }
            catch {
                continue;
            }
            const t = data.type;
            if (t === "content_block_delta") {
                const delta = data.delta?.text;
                if (delta) {
                    partialText += delta;
                    yield { delta, done: false };
                }
            }
            else if (t === "message_start") {
                const u = data.message?.usage;
                if (u?.input_tokens)
                    usageInput = u.input_tokens;
                if (typeof u?.cache_read_input_tokens === "number")
                    usageCacheRead = u.cache_read_input_tokens;
                if (typeof u?.cache_creation_input_tokens === "number")
                    usageCacheCreation = u.cache_creation_input_tokens;
            }
            else if (t === "message_delta") {
                const u = data.usage;
                if (u?.output_tokens)
                    usageOutput = u.output_tokens;
                if (typeof u?.cache_read_input_tokens === "number")
                    usageCacheRead = u.cache_read_input_tokens;
                if (typeof u?.cache_creation_input_tokens === "number")
                    usageCacheCreation = u.cache_creation_input_tokens;
            }
            else if (t === "message_stop") {
                sawStop = true;
                break;
            }
        }
        if (!sawStop)
            throw new IncompleteStreamError("Anthropic stream ended without message_stop", partialText);
        const cost = priceFor(req.model, usageInput, usageOutput);
        yield {
            delta: "",
            done: true,
            usage: {
                inputTokens: usageInput,
                outputTokens: usageOutput,
                ...(usageCacheRead > 0 ? { cachedInputTokens: usageCacheRead } : {}),
                ...(usageCacheCreation > 0 ? { cacheCreationInputTokens: usageCacheCreation } : {}),
                ...(cost !== undefined ? { costUsd: cost } : { costUnknown: true }),
            },
        };
    },
};
function priceFor(modelId, input, output) {
    const m = STATIC_MODELS.find((x) => x.id === modelId);
    const p = m?.pricing;
    if (!p?.inputUsdPerM || !p.outputUsdPerM)
        return undefined;
    return (input / 1000000) * p.inputUsdPerM + (output / 1000000) * p.outputUsdPerM;
}
