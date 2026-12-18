import type { NativeToolCall } from "../types.js";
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
export type WireMessagesResult = {
    ok: true;
    messages: WireMessage[];
} | {
    ok: false;
    code: WireMessagesCode;
    error: string;
    index?: number;
};
/** Validate and convert internal ChatMessage[] to a provider-neutral wire shape. */
export declare function toWireMessages(messages: unknown, options?: {
    maxChars?: number;
}): WireMessagesResult;
export declare function requireWireMessages(messages: unknown, options?: {
    maxChars?: number;
    provider?: string;
    allowsAttachments?: boolean;
}): WireMessage[];
