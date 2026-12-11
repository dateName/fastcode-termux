import type { ToolErrorCode, ToolResult } from "./types.js";
export interface ToolErrorMeta {
    retryable: boolean;
    errno: readonly string[];
}
export declare const TOOL_ERROR_META: {
    ENOENT: {
        retryable: false;
        errno: string[];
    };
    EACCES: {
        retryable: false;
        errno: string[];
    };
    EEXIST: {
        retryable: false;
        errno: string[];
    };
    ENOTDIR: {
        retryable: false;
        errno: string[];
    };
    EISDIR: {
        retryable: false;
        errno: string[];
    };
    EXDEV: {
        retryable: false;
        errno: string[];
    };
    INVALID_ARGS: {
        retryable: false;
        errno: any[];
    };
    SANDBOX_DENY: {
        retryable: false;
        errno: any[];
    };
    APPROVAL_DENY: {
        retryable: false;
        errno: any[];
    };
    EGRESS_DENY: {
        retryable: false;
        errno: any[];
    };
    NOT_FOUND: {
        retryable: false;
        errno: any[];
    };
    ABORTED: {
        retryable: false;
        errno: any[];
    };
    IO_FAILED: {
        retryable: false;
        errno: string[];
    };
    STORAGE_FULL: {
        retryable: false;
        errno: string[];
    };
    BUSY: {
        retryable: true;
        errno: string[];
    };
    TIMEOUT: {
        retryable: true;
        errno: string[];
    };
    UNAVAILABLE: {
        retryable: true;
        errno: string[];
    };
    UNKNOWN: {
        retryable: false;
        errno: any[];
    };
};
export declare const TOOL_ERROR_CODES: readonly ToolErrorCode[];
export declare function isToolErrorCode(value: unknown): value is ToolErrorCode;
export declare function isRetryableToolError(code: ToolErrorCode | undefined): boolean;
export declare function toolErrorCodeFrom(error: any): ToolErrorCode;
export declare function normalizeToolResult(result: ToolResult): ToolResult;
