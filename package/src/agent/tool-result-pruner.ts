import { estTokens } from "../lib/model-meta.js";
import type { ChatMessage } from "../types.js";
import { redactSensitive } from "./policy/sensitive.js";

export interface ToolResultPruneConfig {
    enabled: boolean;
    keepRecent: number;
    minTokens: number;
}

export interface PrunedToolResultEntry {
    toolCallId: string;
    toolName: string;
    placeholder: string;
    originalChars: number;
    originalTokens: number;
}

export interface ToolResultPruneResult {
    messages: ChatMessage[];
    entries: PrunedToolResultEntry[];
    changed: boolean;
}

const DEFAULT_KEEP_RECENT = 5;
const DEFAULT_MIN_TOKENS = 2_000;
const DIFF_PROTECTED_TOOLS = new Set(["write_file", "append_file", "replace_in_file", "apply_patch"]);
const PLACEHOLDER_PREFIX = "[cleared:";

export function toolResultPruneConfigFromEnv(): ToolResultPruneConfig {
    const disabled = (process.env["FASTCODE_L1_CLEANUP"] ?? "").trim().toLowerCase();
    const keep = Number(process.env["FASTCODE_L1_CLEANUP_KEEP_RECENT"]);
    const min = Number(process.env["FASTCODE_L1_CLEANUP_MIN_TOKENS"]);
    return {
        enabled: !["0", "false", "no", "off"].includes(disabled),
        keepRecent: Number.isFinite(keep) && keep >= 0 ? Math.floor(keep) : DEFAULT_KEEP_RECENT,
        minTokens: Number.isFinite(min) && min > 0 ? Math.floor(min) : DEFAULT_MIN_TOKENS,
    };
}

function isLegacyToolResultMessage(message: ChatMessage | undefined): boolean {
    return message?.role === "user" && typeof message.content === "string" &&
        message.content.startsWith("FastCode executed the requested local tools.");
}

function toolCallMap(messages: ChatMessage[]): Map<string, { name: string; args?: any }> {
    const calls = new Map<string, { name: string; args?: any }>();
    for (const message of messages) {
        if (message.role !== "assistant" || !Array.isArray(message.toolCalls))
            continue;
        for (const call of message.toolCalls) {
            let args: any;
            try {
                args = JSON.parse(String(call.arguments ?? "{}"));
            }
            catch {
                args = undefined;
            }
            calls.set(call.id, { name: String(call.name ?? "tool"), args });
        }
    }
    return calls;
}

function targetOf(args: any): string {
    if (!args || typeof args !== "object")
        return "";
    const value = args.path ?? args.command ?? args.pattern ?? args.from ?? args.to;
    return typeof value === "string" ? redactSensitive(value).text.slice(0, 120) : "";
}

function rawRefOf(content: string): string | undefined {
    const match = content.match(/rawRef=([A-Za-z0-9._/-]+\.txt)/);
    return match?.[1];
}

function placeholderFor(call: { name: string; args?: any } | undefined, content: string): string {
    const toolName = call?.name ?? "tool";
    const target = targetOf(call?.args);
    const rawRef = rawRefOf(content);
    const details = [
        toolName,
        target ? `target=${target}` : "",
        `${content.length} chars`,
        rawRef ? `rawRef=${rawRef}` : "",
        "original preserved in session facts",
    ].filter(Boolean).join("; ");
    return `${PLACEHOLDER_PREFIX} ${details}]`;
}

/**
 * L1 no-model cleanup of old oversized native tool results. Only tool
 * messages before the latest human user message are eligible; recent tool
 * results and edit/write-style tools are always preserved. The original
 * facts remain append-only and the returned entries are persisted as
 * `tool_result_cleared` facts by the caller.
 */
export function pruneOldToolResults(
    messages: ChatMessage[],
    config: ToolResultPruneConfig = toolResultPruneConfigFromEnv(),
    options: { providerId?: string; model?: string } = {},
): ToolResultPruneResult {
    if (!config.enabled || config.keepRecent === undefined || config.minTokens <= 0)
        return { messages, entries: [], changed: false };
    let lastUserIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index]?.role === "user" && !isLegacyToolResultMessage(messages[index])) {
            lastUserIndex = index;
            break;
        }
    }
    if (lastUserIndex <= 0)
        return { messages, entries: [], changed: false };
    const toolIndexes: number[] = [];
    for (let index = 0; index < messages.length; index += 1) {
        if (messages[index]?.role === "tool")
            toolIndexes.push(index);
    }
    const recentToolIndexes = new Set(toolIndexes.slice(-Math.max(0, config.keepRecent)));
    const calls = toolCallMap(messages);
    const entries: PrunedToolResultEntry[] = [];
    const next = [...messages];
    for (let index = 0; index < lastUserIndex; index += 1) {
        const message = messages[index];
        if (message?.role !== "tool" || recentToolIndexes.has(index))
            continue;
        const content = String(message.content ?? "");
        if (!content || content.startsWith(PLACEHOLDER_PREFIX))
            continue;
        const toolCallId = String(message.toolCallId ?? "");
        const call = calls.get(toolCallId);
        if (call && DIFF_PROTECTED_TOOLS.has(call.name))
            continue;
        const tokens = estTokens(content, options);
        if (tokens < config.minTokens)
            continue;
        const placeholder = placeholderFor(call, content);
        next[index] = { ...message, content: placeholder };
        entries.push({
            toolCallId,
            toolName: call?.name ?? "tool",
            placeholder,
            originalChars: content.length,
            originalTokens: tokens,
        });
    }
    return { messages: next, entries, changed: entries.length > 0 };
}
