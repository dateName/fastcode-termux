export const TOOL_ERROR_META = {
    ENOENT: { retryable: false, errno: ["ENOENT"] },
    EACCES: { retryable: false, errno: ["EACCES", "EPERM", "EROFS"] },
    EEXIST: { retryable: false, errno: ["EEXIST", "ENOTEMPTY"] },
    ENOTDIR: { retryable: false, errno: ["ENOTDIR"] },
    EISDIR: { retryable: false, errno: ["EISDIR"] },
    EXDEV: { retryable: false, errno: ["EXDEV"] },
    INVALID_ARGS: { retryable: false, errno: [] },
    SANDBOX_DENY: { retryable: false, errno: [] },
    APPROVAL_DENY: { retryable: false, errno: [] },
    EGRESS_DENY: { retryable: false, errno: [] },
    NOT_FOUND: { retryable: false, errno: [] },
    ABORTED: { retryable: false, errno: [] },
    IO_FAILED: { retryable: false, errno: ["EIO"] },
    STORAGE_FULL: { retryable: false, errno: ["ENOSPC", "EDQUOT"] },
    BUSY: { retryable: true, errno: ["EBUSY"] },
    TIMEOUT: { retryable: true, errno: ["ETIMEDOUT"] },
    UNAVAILABLE: { retryable: true, errno: ["EAGAIN", "EMFILE", "ENFILE", "ENOMEM"] },
    UNKNOWN: { retryable: false, errno: [] },
};
export const TOOL_ERROR_CODES = Object.freeze(Object.keys(TOOL_ERROR_META));
const TOOL_ERROR_CODE_SET = new Set(TOOL_ERROR_CODES);
const ERRNO_CODE = new Map(TOOL_ERROR_CODES.flatMap((code) => TOOL_ERROR_META[code].errno.map((errno) => [errno, code])));
export function isToolErrorCode(value) {
    return typeof value === "string" && TOOL_ERROR_CODE_SET.has(value);
}
export function isRetryableToolError(code) {
    return code !== undefined && TOOL_ERROR_META[code].retryable;
}
export function toolErrorCodeFrom(error) {
    const code = String(error?.code ?? "").toUpperCase();
    if (isToolErrorCode(code))
        return code;
    const mapped = ERRNO_CODE.get(code);
    if (mapped)
        return mapped;
    const message = String(error?.message ?? error ?? "");
    if (/outside sandbox/i.test(message))
        return "SANDBOX_DENY";
    if (/not trusted/i.test(message))
        return "APPROVAL_DENY";
    if (/aborted/i.test(message))
        return "ABORTED";
    return "UNKNOWN";
}
export function normalizeToolResult(result) {
    const code = result.code ?? (result.ok ? undefined : "UNKNOWN");
    return {
        ...result,
        ...(code ? { code } : {}),
        retryable: isRetryableToolError(code),
    };
}
