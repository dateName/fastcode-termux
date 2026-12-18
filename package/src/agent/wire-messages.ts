import type { ChatAttachment, ChatMessage, NativeToolCall } from "../types.js";

export type WireRole = "system" | "user" | "assistant" | "tool";

export interface WireAttachment {
    path?: string;
    uri?: string;
    mediaType: string;
}

export interface WireMessage {
    role: WireRole;
    content: string;
    toolCallId?: string;
    toolCalls?: NativeToolCall[];
    attachments?: WireAttachment[];
}

export type WireMessagesCode = "INVALID_MESSAGE" | "INVALID_TOOL_CALL" | "INVALID_TOOL_RESULT" | "INVALID_ATTACHMENT" | "TOO_LARGE" | "UNSUPPORTED_ATTACHMENT";

const ALLOWED_MEDIA_TYPES = new Set([
    "text/plain",
    "text/markdown",
    "application/json",
    "image/png",
    "image/jpeg",
    "image/webp",
    "application/pdf",
]);

export type WireMessagesResult =
    | { ok: true; messages: WireMessage[] }
    | { ok: false; code: WireMessagesCode; error: string; index?: number };

const ROLES = new Set<WireRole>(["system", "user", "assistant", "tool"]);

function fail(code: WireMessagesCode, error: string, index?: number): WireMessagesResult {
    return { ok: false, code, error, ...(index !== undefined ? { index } : {}) };
}

function convertAttachments(raw: unknown, index: number): { ok: true; attachments: WireAttachment[] } | { ok: false; code: WireMessagesCode; error: string; index: number } {
    if (!Array.isArray(raw))
        return { ok: false, code: "INVALID_ATTACHMENT", error: "attachments must be an array", index };
    if (raw.length > 8)
        return { ok: false, code: "INVALID_ATTACHMENT", error: "too many attachments (limit 8)", index };
    const attachments: WireAttachment[] = [];
    for (let attachmentIndex = 0; attachmentIndex < raw.length; attachmentIndex += 1) {
        const item = raw[attachmentIndex] as ChatAttachment | null | undefined;
        if (!item || typeof item !== "object")
            return { ok: false, code: "INVALID_ATTACHMENT", error: `attachment ${attachmentIndex} must be an object`, index };
        const mediaType = typeof item.mediaType === "string" ? item.mediaType.trim().toLowerCase() : "";
        if (!ALLOWED_MEDIA_TYPES.has(mediaType))
            return { ok: false, code: "INVALID_ATTACHMENT", error: `attachment ${attachmentIndex} has unsupported mediaType "${String(item.mediaType)}"`, index };
        const hasPath = item.path !== undefined;
        const hasUri = item.uri !== undefined;
        if (hasPath === hasUri)
            return { ok: false, code: "INVALID_ATTACHMENT", error: `attachment ${attachmentIndex} requires exactly one of path or uri`, index };
        if (hasPath) {
            if (typeof item.path !== "string" || !item.path.trim() || item.path.includes("\0") || item.path.split(/[\\/]+/).includes(".."))
                return { ok: false, code: "INVALID_ATTACHMENT", error: `attachment ${attachmentIndex} has an invalid path`, index };
            attachments.push({ path: item.path, mediaType });
        }
        else {
            if (typeof item.uri !== "string" || !/^(file|https?):\/\//i.test(item.uri) || item.uri.includes("\0"))
                return { ok: false, code: "INVALID_ATTACHMENT", error: `attachment ${attachmentIndex} has an invalid uri`, index };
            attachments.push({ uri: item.uri, mediaType });
        }
    }
    return { ok: true, attachments };
}

/** Validate and convert internal ChatMessage[] to a provider-neutral wire shape. */
export function toWireMessages(messages: unknown, options: { maxChars?: number } = {}): WireMessagesResult {
    if (!Array.isArray(messages))
        return fail("INVALID_MESSAGE", "messages must be an array");
    const maxChars = options.maxChars !== undefined && Number.isFinite(options.maxChars) && options.maxChars > 0
        ? Math.floor(options.maxChars)
        : 2_000_000;
    const wire: WireMessage[] = [];
    for (let index = 0; index < messages.length; index += 1) {
        const raw = messages[index] as ChatMessage | null | undefined;
        if (!raw || typeof raw !== "object")
            return fail("INVALID_MESSAGE", "message must be an object", index);
        if (typeof raw.role !== "string" || !ROLES.has(raw.role as WireRole))
            return fail("INVALID_MESSAGE", `invalid role "${String(raw.role)}"`, index);
        if (typeof raw.content !== "string")
            return fail("INVALID_MESSAGE", "message content must be a string", index);
        if (raw.content.length > maxChars)
            return fail("TOO_LARGE", `message content is ${raw.content.length} chars (limit ${maxChars})`, index);
        let attachments: WireAttachment[] | undefined;
        if (raw.attachments !== undefined) {
            const converted = convertAttachments(raw.attachments, index);
            if (converted.ok === false)
                return fail(converted.code, converted.error, converted.index);
            if (converted.attachments.length > 0)
                attachments = converted.attachments;
        }
        if (raw.role === "tool") {
            if (typeof raw.toolCallId !== "string" || !raw.toolCallId.trim())
                return fail("INVALID_TOOL_RESULT", "tool message requires a non-empty toolCallId", index);
            if (raw.toolCalls !== undefined)
                return fail("INVALID_TOOL_RESULT", "tool message cannot carry toolCalls", index);
            wire.push({ role: "tool", content: raw.content, toolCallId: raw.toolCallId, ...(attachments ? { attachments } : {}) });
            continue;
        }
        if (raw.toolCallId !== undefined)
            return fail("INVALID_MESSAGE", "only tool messages may carry toolCallId", index);
        if (raw.toolCalls !== undefined) {
            if (raw.role !== "assistant")
                return fail("INVALID_TOOL_CALL", "only assistant messages may carry toolCalls", index);
            if (!Array.isArray(raw.toolCalls))
                return fail("INVALID_TOOL_CALL", "toolCalls must be an array", index);
            const toolCalls: NativeToolCall[] = [];
            for (const call of raw.toolCalls) {
                if (!call || typeof call !== "object" ||
                    typeof call.id !== "string" || !call.id.trim() ||
                    typeof call.name !== "string" || !call.name.trim() ||
                    typeof call.arguments !== "string") {
                    return fail("INVALID_TOOL_CALL", "each tool call requires id, name and string arguments", index);
                }
                toolCalls.push({ id: call.id, name: call.name, arguments: call.arguments });
            }
            wire.push({ role: "assistant", content: raw.content, ...(toolCalls.length > 0 ? { toolCalls } : {}), ...(attachments ? { attachments } : {}) });
            continue;
        }
        wire.push({ role: raw.role as WireRole, content: raw.content, ...(attachments ? { attachments } : {}) });
    }
    return { ok: true, messages: wire };
}

export function requireWireMessages(messages: unknown, options: { maxChars?: number; provider?: string; allowsAttachments?: boolean } = {}): WireMessage[] {
    const result = toWireMessages(messages, options);
    if (result.ok === false) {
        const at = result.index !== undefined ? ` at index ${result.index}` : "";
        throw new Error(`Refusing to send invalid messages (${result.code}${at}): ${result.error}`);
    }
    if (!options.allowsAttachments) {
        const attached = result.messages.findIndex((message) => Boolean(message.attachments?.length));
        if (attached >= 0)
            throw new Error(`Refusing to send invalid messages (UNSUPPORTED_ATTACHMENT at index ${attached}): provider ${options.provider ?? "adapter"} does not support attachments`);
    }
    return result.messages;
}
