import { createReadStream } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { basename, extname, join, relative, sep } from "node:path";
import readline from "node:readline";
import { createIgnore, isBinaryName } from "../ignore.js";
import { globSafetyError, regexSafetyError } from "../../lib/glob.js";
import { createOutputBuffer } from "../limits.js";
export { globSafetyError };
import { allowedRoots, isInsideAny, realpathOf, sandboxPath } from "./paths.js";

export interface ReadManyFile {
    path: string;
    status: "complete" | "partial" | "skipped" | "not_run";
    returnedBytes: number;
    totalBytes?: number;
    reason?: string;
}

export interface ReadManyResult {
    text: string;
    truncated: boolean;
    totalBytes: number;
    returnedBytes: number;
    filesRead: number;
    filesSkipped: number;
    files: ReadManyFile[];
}

export async function readManyResult(cwd: string, paths: string[], maxBytes = readManyMaxBytes()): Promise<ReadManyResult> {
    const blocks: string[] = [];
    const files: ReadManyFile[] = [];
    let used = 0;
    let totalBytes = 0;
    let filesRead = 0;
    let filesSkipped = 0;
    let truncated = false;
    const statusUpperBound = Buffer.byteLength(`[read_many status: ${paths.map((path) => `${path}=not_run (byte budget exhausted)`).join("; ")}]`, "utf8") + 2;
    const statusReserve = Math.min(Math.floor(maxBytes / 2), statusUpperBound);
    const contentLimit = Math.max(0, maxBytes - statusReserve);
    const pushBlock = (block: string): boolean => {
        const separator = blocks.length > 0 ? 2 : 0;
        const remaining = Math.max(0, contentLimit - used);
        const blockBytes = Buffer.byteLength(block, "utf8");
        if (separator + blockBytes <= remaining) {
            blocks.push(block);
            used += separator + blockBytes;
            return true;
        }
        if (remaining < separator) {
            truncated = true;
            return false;
        }
        const marker = `\n[... read_many budget exhausted at ${contentLimit} bytes ...]`;
        const markerBytes = Buffer.byteLength(marker, "utf8");
        const room = Math.max(0, remaining - separator);
        const clipped = clipUtf8ToBytes(block, Math.max(0, room - markerBytes));
        const text = clipUtf8ToBytes(clipped + marker, room);
        if (text) {
            blocks.push(text);
            used += separator + Buffer.byteLength(text, "utf8");
        }
        truncated = true;
        return false;
    };
    const markNotRun = (start: number, reason: string): void => {
        for (let index = start; index < paths.length; index += 1) {
            files.push({ path: paths[index], status: "not_run", returnedBytes: 0, reason });
            filesSkipped += 1;
        }
        truncated = true;
    };
    for (let index = 0; index < paths.length; index += 1) {
        const path = paths[index];
        if (used >= contentLimit) {
            markNotRun(index, `byte budget exhausted (${maxBytes} bytes)`);
            break;
        }
        let file: string;
        let result: Awaited<ReturnType<typeof readTextFileResult>>;
        try {
            file = sandboxPath(cwd, path);
            result = await readTextFileResult(file, contentLimit - used);
        }
        catch (err: any) {
            if (err?.code === "ABORTED")
                throw err;
            const detail = String(err?.message ?? err).slice(0, 300);
            const block = `### ${path}\n[skipped: ${detail}]`;
            if (!pushBlock(block)) {
                files.push({ path, status: "skipped", returnedBytes: 0, reason: detail });
                filesSkipped += 1;
                markNotRun(index + 1, "byte budget exhausted while reporting a skipped file");
                break;
            }
            files.push({ path, status: "skipped", returnedBytes: 0, reason: detail });
            filesSkipped += 1;
            truncated = true;
            continue;
        }
        totalBytes += result.totalBytes;
        const block = `### ${file}\n${result.text}`;
        if (!pushBlock(block)) {
            files.push({ path, status: "partial", returnedBytes: Math.min(result.returnedBytes, Math.max(0, contentLimit - used)), totalBytes: result.totalBytes, reason: "byte budget exhausted" });
            filesRead += 1;
            markNotRun(index + 1, "byte budget exhausted");
            break;
        }
        filesRead += 1;
        files.push({
            path,
            status: result.truncated ? "partial" : "complete",
            returnedBytes: result.returnedBytes,
            totalBytes: result.totalBytes,
            ...(result.truncated ? { reason: "byte budget exhausted" } : {}),
        });
        if (result.truncated)
            truncated = true;
    }
    if (files.length < paths.length)
        markNotRun(files.length, "not processed");
    if (filesSkipped > 0)
        truncated = true;
    const nonComplete = files.filter((entry) => entry.status !== "complete");
    if (nonComplete.length > 0) {
        const status = `[read_many status: ${files.map((entry) => `${entry.path}=${entry.status}${entry.reason ? ` (${entry.reason})` : ""}`).join("; ")}]`;
        const separator = blocks.length > 0 ? 2 : 0;
        const room = Math.max(0, maxBytes - used - separator);
        if (room > 0) {
            const clipped = clipUtf8ToBytes(status, room);
            if (clipped) {
                blocks.push(clipped);
                used += separator + Buffer.byteLength(clipped, "utf8");
            }
        }
    }
    const text = blocks.join("\n\n");
    return {
        text,
        truncated,
        totalBytes,
        returnedBytes: Buffer.byteLength(text, "utf8"),
        filesRead,
        filesSkipped,
        files,
    };
}

export async function readMany(cwd: string, paths: string[]): Promise<string> {
    return (await readManyResult(cwd, paths)).text;
}

const CODE_EXT = new Set([
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py", ".go", ".rs", ".java",
    ".rb", ".php", ".cs", ".c", ".h", ".cpp", ".hpp", ".kt", ".swift", ".scala",
    ".sh", ".lua", ".ex", ".exs", ".dart", ".vue", ".svelte",
]);

export async function listFiles(sandbox: string, root: string, maxDepth: number, detail: boolean, maxVisited = 5000): Promise<string> {
    const out = createOutputBuffer();
    const entries = new Map<string, { dir: boolean; size: number }>();
    const walk = await walkWithin(sandbox, root, maxDepth, async (file, info) => {
        if (detail) {
            out.line((info.isDirectory() ? "dir " : "file") + " " + file);
            return !out.full;
        }
        const rel = relative(root, file) || ".";
        entries.set(rel, { dir: Boolean(info.isDirectory()), size: Number(info.size ?? 0) });
        return true;
    }, { maxVisited });
    if (detail) {
        if (walk.truncated || out.full)
            out.line(`[... list_files truncated after ${walk.visited} entries; maxVisited=${maxVisited} ...]`);
        return out.value();
    }
    const children = new Map<string, string[]>();
    for (const rel of entries.keys()) {
        if (rel === ".")
            continue;
        const index = rel.lastIndexOf(sep);
        const parent = index >= 0 ? rel.slice(0, index) : ".";
        const list = children.get(parent) ?? [];
        list.push(rel);
        children.set(parent, list);
    }
    for (const list of children.values()) {
        list.sort((a, b) => {
            const left = entries.get(a);
            const right = entries.get(b);
            return Number(Boolean(right?.dir)) - Number(Boolean(left?.dir)) || basename(a).localeCompare(basename(b));
        });
    }
    async function render(rel: string, depth: number, label: string): Promise<void> {
        const node = entries.get(rel);
        const kids = children.get(rel) ?? [];
        const dirs = kids.filter((kid) => entries.get(kid)?.dir);
        const files = kids.filter((kid) => !entries.get(kid)?.dir);
        if (node && !node.dir) {
            out.line(`${indent(depth)}${label}  (${formatSize(node.size)})`);
            return;
        }
        out.line(`${indent(depth)}${label}/  (${files.length} file${files.length === 1 ? "" : "s"}, ${dirs.length} dir${dirs.length === 1 ? "" : "s"})`);
        for (const file of files) {
            const info = entries.get(file);
            if (!info)
                continue;
            let line = `${indent(depth + 1)}${basename(file)}  (${formatSize(info.size)})`;
            const symbols = await fileSymbols(join(root, file), basename(file), info.size);
            if (symbols)
                line += `  — ${symbols}`;
            out.line(line);
            if (out.full)
                return;
        }
        if (depth >= maxDepth)
            return;
        for (const dir of dirs) {
            await render(dir, depth + 1, basename(dir));
            if (out.full)
                return;
        }
    }
    await render(".", 0, basename(root) || ".");
    if (walk.truncated || out.full)
        out.line(`[... list_files truncated after ${walk.visited} entries; maxVisited=${maxVisited} ...]`);
    return out.value();
}

async function fileSymbols(file: string, name: string, size: number): Promise<string> {
    if (size > 256 * 1024 || !CODE_EXT.has(extname(name).toLowerCase()))
        return "";
    try {
        const text = await readTextFile(file, 64 * 1024);
        const names = new Set<string>();
        const patterns = [
            /(?:^|\n)\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|type|enum|struct|trait|impl|def)\s+([A-Za-z_$][\w$]*)/g,
            /(?:^|\n)\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function)/g,
        ];
        for (const pattern of patterns) {
            for (const match of text.matchAll(pattern)) {
                names.add(match[1]);
                if (names.size >= 8)
                    break;
            }
        }
        return Array.from(names).slice(0, 8).join(", ");
    }
    catch {
        return "";
    }
}

function indent(depth: number): string {
    return "  ".repeat(depth);
}

export function formatSize(bytes: number): string {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface GrepOptions {
    pattern: string;
    flags?: string;
    glob?: string;
    context?: number;
    maxResults?: number;
    maxDepth?: number;
    maxVisited?: number;
    signal?: AbortSignal;
}

export interface GrepResult {
    text: string;
    rawText: string;
    truncated: boolean;
    matchCount: number;
    filesScanned: number;
}

/** One very long source line must not dominate a grep result. */
const GREP_LINE_MAX_BYTES = 500;

export async function grepFiles(sandbox: string, root: string, options: GrepOptions): Promise<GrepResult> {
    const unsafe = regexSafetyError(options.pattern);
    if (unsafe)
        throw Object.assign(new Error(unsafe), { code: "INVALID_ARGS" });
    const re = new RegExp(options.pattern, options.flags ?? "i");
    const maxResults = Math.max(1, options.maxResults ?? 200);
    const context = Math.max(0, options.context ?? 0);
    const maxBytes = grepMaxBytes();
    const out = createOutputBuffer();
    const globRe = options.glob ? globToRegExp(options.glob) : undefined;
    let matchCount = 0;
    let filesScanned = 0;
    let truncated = false;
    const walk = await walkWithin(sandbox, root, options.maxDepth ?? 4, async (file, info) => {
        if (options.signal?.aborted)
            throw Object.assign(new Error("grep aborted"), { code: "ABORTED" });
        if (!info.isFile())
            return;
        if (isBinaryName(basename(file)))
            return;
        if (globRe) {
            const rel = relative(root, file).replace(/\\/g, "/");
            const target = options.glob && options.glob.includes("/") ? rel : basename(file);
            if (!globRe.test(target))
                return;
        }
        if (info.size > maxBytes) {
            out.line(`${file}: skipped (${formatSize(info.size)} exceeds ${formatSize(maxBytes)})`);
            return !out.full;
        }
        filesScanned += 1;
        try {
            const result = await readTextFileResult(file, maxBytes);
            if (result.binary)
                return;
            const lines = result.text.split(/\r?\n/);
            const matched: number[] = [];
            let hitMatchLimit = false;
            for (let index = 0; index < lines.length; index += 1) {
                if (!re.test(lines[index]))
                    continue;
                matchCount += 1;
                matched.push(index);
                if (matchCount >= maxResults) {
                    hitMatchLimit = true;
                    break;
                }
            }
            const matchedSet = new Set(matched);
            const printed = new Set<number>();
            for (const index of matched) {
                const start = Math.max(0, index - context);
                const end = Math.min(lines.length - 1, index + context);
                for (let cursor = start; cursor <= end; cursor += 1) {
                    if (printed.has(cursor))
                        continue;
                    printed.add(cursor);
                    const isMatch = matchedSet.has(cursor);
                    const clipped = clipUtf8ToBytes(lines[cursor], GREP_LINE_MAX_BYTES);
                    const shown = clipped === lines[cursor]
                        ? lines[cursor]
                        : clipped + `…[clipped to ${GREP_LINE_MAX_BYTES} bytes]`;
                    out.line(`${file}:${cursor + 1}${isMatch ? ": " : "- "}${shown}`);
                    if (out.full) {
                        truncated = true;
                        return false;
                    }
                }
            }
            if (hitMatchLimit) {
                truncated = true;
                return false;
            }
        }
        catch (error: any) {
            if (error?.code === "ABORTED")
                throw error;
            // Binary or unreadable files are skipped.
        }
        return !out.full;
    }, { maxVisited: options.maxVisited });
    if (out.full || walk.truncated)
        truncated = true;
    const baseText = out.value();
    const text = truncated
        ? `${baseText}${baseText ? "\n" : ""}[... grep truncated: showing ${matchCount} matching line(s) (maxResults=${maxResults}); narrow path/glob or raise maxResults ...]`
        : baseText;
    return { text, rawText: out.fullValue(), truncated, matchCount, filesScanned };
}

function globToRegExp(glob: string): RegExp {
    const unsafe = globSafetyError(glob);
    if (unsafe)
        throw new Error(unsafe);
    let source = "^";
    for (let i = 0; i < glob.length; i += 1) {
        const char = glob[i];
        if (char === "*") {
            if (glob[i + 1] === "*") {
                source += ".*";
                i += 1;
                if (glob[i + 1] === "/")
                    i += 1;
            }
            else {
                source += "[^/]*";
            }
        }
        else if (char === "?") {
            source += "[^/]";
        }
        else if (/[.+^${}()|[\]\\]/.test(char)) {
            source += "\\" + char;
        }
        else {
            source += char;
        }
    }
    return new RegExp(source + "$", "i");
}

export interface ReadTextResult {
    text: string;
    truncated: boolean;
    totalLines?: number;
    returnedLines: number;
    totalBytes: number;
    returnedBytes: number;
    binary: boolean;
}

export async function readTextFileResult(file: string, limit = readMaxBytes()): Promise<ReadTextResult> {
    const info = await stat(file);
    if (!info.isFile())
        throw Object.assign(new Error(`not a file: ${file}`), { code: "EISDIR" });
    const length = Math.min(info.size, limit);
    const handle = await open(file, "r");
    try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, 0);
        const slice = buffer.subarray(0, bytesRead);
        if (slice.subarray(0, Math.min(8192, slice.length)).includes(0)) {
            return {
                text: `[binary file omitted: ${file} (${info.size} bytes)]`,
                truncated: false,
                totalLines: undefined,
                returnedLines: 0,
                totalBytes: info.size,
                returnedBytes: 0,
                binary: true,
            };
        }
        const text = slice.toString("utf8");
        const truncated = info.size > length;
        const returnedLines = text ? text.split(/\r?\n/).length : 0;
        return {
            text,
            truncated,
            totalLines: truncated ? undefined : returnedLines,
            returnedLines,
            totalBytes: info.size,
            returnedBytes: Buffer.byteLength(text, "utf8"),
            binary: false,
        };
    }
    finally {
        await handle.close();
    }
}

export interface ReadRangeResult {
    text: string;
    truncated: boolean;
    totalLines: number;
    returnedLines: number;
    totalBytes: number;
    returnedBytes: number;
    scannedAll: boolean;
    lineTruncated: boolean;
    binary: boolean;
}

export async function readFileRange(file: string, offset: number, limit: number, options: { maxBytes?: number; scanMaxBytes?: number; signal?: AbortSignal } = {}): Promise<ReadRangeResult> {
    const info = await stat(file);
    if (!info.isFile())
        throw Object.assign(new Error(`not a file: ${file}`), { code: "EISDIR" });
    const probe = await readTextFileResult(file, 8192);
    if (probe.binary) {
        return {
            text: probe.text,
            truncated: false,
            totalLines: 0,
            returnedLines: 0,
            totalBytes: info.size,
            returnedBytes: 0,
            scannedAll: true,
            lineTruncated: false,
            binary: true,
        };
    }
    const start = Math.max(1, Math.floor(offset));
    const count = Math.max(1, Math.floor(limit));
    const maxBytes = options.maxBytes ?? readMaxBytes();
    const scanMaxBytes = options.scanMaxBytes ?? readScanMaxBytes();
    const collected: string[] = [];
    let lineNo = 0;
    let returnedBytes = 0;
    let totalBytes = 0;
    let truncated = false;
    let scannedAll = true;
    let lineTruncated = false;
    let sawRange = false;
    const stream = createReadStream(file, { encoding: "utf8" });
    const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
    try {
        for await (const line of lines) {
            if (options.signal?.aborted)
                throw Object.assign(new Error("read aborted"), { code: "ABORTED" });
            lineNo += 1;
            totalBytes += Buffer.byteLength(line, "utf8") + 1;
            if (lineNo >= start && collected.length < count) {
                sawRange = true;
                // Bound the line *before* it enters the result: a single huge
                // line (e.g. a 1.2MB minified blob) must not bypass maxBytes.
                const budget = Math.max(0, maxBytes - returnedBytes - 1);
                const rawBytes = Buffer.byteLength(line, "utf8");
                const clipped = rawBytes > budget ? clipUtf8ToBytes(line, budget) : line;
                collected.push(clipped);
                returnedBytes += Buffer.byteLength(clipped, "utf8") + 1;
                if (clipped !== line) {
                    truncated = true;
                    scannedAll = false;
                    lineTruncated = true;
                    break;
                }
            }
            else if (lineNo > start + count - 1) {
                truncated = true;
            }
            if (totalBytes > scanMaxBytes) {
                truncated = true;
                scannedAll = false;
                break;
            }
        }
    }
    finally {
        lines.close();
        stream.destroy();
    }
    return {
        text: collected.join("\n"),
        truncated,
        totalLines: lineNo,
        returnedLines: sawRange ? collected.length : 0,
        totalBytes: info.size,
        returnedBytes,
        scannedAll,
        lineTruncated,
        binary: false,
    };
}

export async function readTextFile(file: string, limit = readMaxBytes()): Promise<string> {
    const result = await readTextFileResult(file, limit);
    return result.truncated
        ? `${result.text}\n[... truncated at ${result.returnedBytes} of ${result.totalBytes} bytes; use read_file offset/limit, grep, or a narrower file ...]`
        : result.text;
}

/** Cut a UTF-8 string to at most maxBytes without splitting a code point. */
function clipUtf8ToBytes(text: string, maxBytes: number): string {
    if (maxBytes <= 0)
        return "";
    const buffer = Buffer.from(text, "utf8");
    if (buffer.length <= maxBytes)
        return text;
    let end = maxBytes;
    while (end > 0 && (buffer[end] & 0xc0) === 0x80)
        end -= 1;
    return buffer.subarray(0, end).toString("utf8");
}

export function readMaxBytes(): number {
    const raw = Number(process.env["FASTCODE_READ_MAX_BYTES"]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 200_000;
}

export function grepMaxBytes(): number {
    const raw = Number(process.env["FASTCODE_GREP_MAX_BYTES"]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1_000_000;
}

export function readScanMaxBytes(): number {
    const raw = Number(process.env["FASTCODE_READ_SCAN_MAX_BYTES"]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8_000_000;
}

export function readManyMaxBytes(): number {
    const raw = Number(process.env["FASTCODE_READ_MANY_MAX_BYTES"]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 400_000;
}

interface WalkResult {
    visited: number;
    truncated: boolean;
}

async function walkWithin(sandbox: string, root: string, maxDepth: number, visit: (file: string, info: any) => Promise<boolean | void>, options: { maxVisited?: number } = {}): Promise<WalkResult> {
    const roots = allowedRoots(sandbox).map((entry) => realpathOf(entry)).filter(Boolean) as string[];
    const ignore = createIgnore(sandbox);
    const state = { roots, visited: 0, maxVisited: Math.max(1, Math.floor(options.maxVisited ?? 5000)), ignore, truncated: false };
    await walk(root, maxDepth, visit, 0, state, []);
    return { visited: state.visited, truncated: state.truncated };
}

async function walk(node: string, maxDepth: number, visit: (file: string, info: any) => Promise<boolean | void>, depth = 0, state: any, chain: string[] = []): Promise<boolean | void> {
    if (state.visited >= state.maxVisited) {
        state.truncated = true;
        return;
    }
    let info;
    try {
        info = await stat(node);
    }
    catch {
        return;
    }
    let real;
    try {
        real = await realpathOf(node) ?? node;
    }
    catch {
        real = node;
    }
    if (chain.includes(real))
        return;
    state.visited += 1;
    const insideSandbox = !state.roots || state.roots.length === 0 || isInsideAny(real, state.roots);
    if (!insideSandbox)
        return;
    let keepGoing: boolean | void = true;
    try {
        keepGoing = await visit(node, info);
    }
    catch {
        // A visitor failure must not abort the surrounding walk.
    }
    if (keepGoing === false)
        return false;
    if (!info.isDirectory() || depth >= maxDepth)
        return;
    let entries;
    try {
        entries = await readdir(node, { withFileTypes: true });
    }
    catch {
        return;
    }
    const nextChain = chain.concat(real);
    for (const entry of entries) {
        if (state.ignore?.ignored(entry.name, join(node, entry.name), entry.isDirectory()))
            continue;
        if (state.visited >= state.maxVisited) {
            state.truncated = true;
            return;
        }
        try {
            const keepWalking = await walk(join(node, entry.name), maxDepth, visit, depth + 1, state, nextChain);
            if (keepWalking === false)
                return false;
        }
        catch {
            // Keep walking siblings.
        }
    }
}
