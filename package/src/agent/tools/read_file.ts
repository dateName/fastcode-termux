import { readFileRange, readTextFileResult } from "./readers.js";
import { resolvePath } from "./paths.js";
import { readSessionRawOutput } from "../../session/raw-output.js";
import type { Tool } from "./types.js";
import { clampInt, invalid, optionalNumber, preparePath, requiredString } from "./validate.js";

const MAX_READ_LINES = 2000;

export const readFileTool: Tool = {
    name: "read_file",
    stateScope: "call",
    revalidate: ["sandboxRoots"],
    prepare(call, ctx) {
        let path: string;
        try {
            path = requiredString(call, "path");
            if (path.startsWith("raw://")) {
                if (!ctx.sessionFile)
                    return invalid("raw output is only available when session logging is enabled");
                return { ok: true };
            }
            const offset = optionalNumber(call, "offset");
            const limit = optionalNumber(call, "limit");
            if (offset !== undefined && offset < 1)
                return invalid("offset must be >= 1");
            if (limit !== undefined && limit < 1)
                return invalid("limit must be >= 1");
            if (limit !== undefined && limit > MAX_READ_LINES)
                return invalid(`limit must be <= ${MAX_READ_LINES}`);
        }
        catch (err: any) {
            return invalid(err.message);
        }
        return preparePath(ctx.cwd, path);
    },
    async execute(call, ctx) {
        const rawPath = requiredString(call, "path");
        const offset = optionalNumber(call, "offset");
        const limit = optionalNumber(call, "limit");
        if (rawPath.startsWith("raw://")) {
            const rawRef = rawPath.slice("raw://".length);
            const content = ctx.sessionFile ? readSessionRawOutput(ctx.sessionFile, rawRef) : undefined;
            if (content === undefined) {
                return {
                    ok: false,
                    output: `raw output not found: ${rawRef}`,
                    code: "NOT_FOUND",
                    hint: "Use the rawRef from the tool result, prefixed with raw://.",
                };
            }
            const lines = content.split(/\r?\n/);
            const start = offset === undefined ? 1 : clampInt(offset, 1, 1, 1_000_000);
            const count = limit === undefined ? lines.length : clampInt(limit, MAX_READ_LINES, 1, MAX_READ_LINES);
            if (start > lines.length) {
                return {
                    ok: false,
                    output: `offset ${start} is beyond the end of raw output ${rawRef} (${lines.length} lines)`,
                    code: "NOT_FOUND",
                    totalLines: lines.length,
                    returnedLines: 0,
                };
            }
            const selected = lines.slice(start - 1, start - 1 + count);
            const text = selected.join("\n");
            const returnedLines = selected.length;
            const end = start + returnedLines - 1;
            const truncated = start - 1 + returnedLines < lines.length;
            return {
                ok: true,
                output: `[raw ${rawRef} lines ${start}-${end} of ${lines.length}]\n${text}`,
                truncated,
                totalLines: lines.length,
                returnedLines,
                totalBytes: Buffer.byteLength(content, "utf8"),
                returnedBytes: Buffer.byteLength(text, "utf8"),
            };
        }
        const file = resolvePath(ctx.cwd, call);
        if (offset === undefined && limit === undefined) {
            const result = await readTextFileResult(file);
            const output = result.truncated
                ? `${result.text}\n[... truncated at ${result.returnedBytes} of ${result.totalBytes} bytes; use offset/limit, grep, or a narrower file ...]`
                : result.text;
            return {
                ok: true,
                output,
                truncated: result.truncated,
                totalLines: result.totalLines,
                returnedLines: result.returnedLines,
                totalBytes: result.totalBytes,
                returnedBytes: result.returnedBytes,
            };
        }
        const start = clampInt(offset, 1, 1, 1_000_000);
        const count = clampInt(limit, MAX_READ_LINES, 1, MAX_READ_LINES);
        const result = await readFileRange(file, start, count, { signal: ctx.signal });
        if (result.binary) {
            return {
                ok: true,
                output: result.text,
                truncated: false,
                totalLines: 0,
                returnedLines: 0,
                totalBytes: result.totalBytes,
                returnedBytes: 0,
            };
        }
        if (result.returnedLines === 0 && start > result.totalLines) {
            return {
                ok: false,
                output: `offset ${start} is beyond the end of ${file} (${result.totalLines} lines)`,
                code: "NOT_FOUND",
                hint: "Use a smaller offset or read without offset.",
                totalLines: result.totalLines,
                returnedLines: 0,
            };
        }
        const end = start + result.returnedLines - 1;
        const header = `[lines ${start}-${end} of ${result.totalLines}${result.scannedAll ? "" : "+"}]\n`;
        const marker = result.lineTruncated
            ? `\n[... last returned line clipped at ${result.returnedBytes} bytes; use grep or raise FASTCODE_READ_MAX_BYTES ...]`
            : "";
        const hint = result.lineTruncated
            ? "The returned line was clipped at FASTCODE_READ_MAX_BYTES; totalLines is a lower bound."
            : result.scannedAll
                ? undefined
                : "totalLines is a lower bound; the file scan hit FASTCODE_READ_SCAN_MAX_BYTES.";
        return {
            ok: true,
            output: header + result.text + marker,
            truncated: result.truncated,
            hint,
            totalLines: result.totalLines,
            returnedLines: result.returnedLines,
            totalBytes: result.totalBytes,
            returnedBytes: result.returnedBytes,
        };
    },
};
