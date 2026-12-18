import { globSafetyError } from "../../lib/glob.js";
export { globSafetyError };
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
export declare function readManyResult(cwd: string, paths: string[], maxBytes?: number): Promise<ReadManyResult>;
export declare function readMany(cwd: string, paths: string[]): Promise<string>;
export declare function listFiles(sandbox: string, root: string, maxDepth: number, detail: boolean, maxVisited?: number): Promise<string>;
export declare function formatSize(bytes: number): string;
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
export declare function grepFiles(sandbox: string, root: string, options: GrepOptions): Promise<GrepResult>;
export interface ReadTextResult {
    text: string;
    truncated: boolean;
    totalLines?: number;
    returnedLines: number;
    totalBytes: number;
    returnedBytes: number;
    binary: boolean;
}
export declare function readTextFileResult(file: string, limit?: number): Promise<ReadTextResult>;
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
export declare function readFileRange(file: string, offset: number, limit: number, options?: {
    maxBytes?: number;
    scanMaxBytes?: number;
    signal?: AbortSignal;
}): Promise<ReadRangeResult>;
export declare function readTextFile(file: string, limit?: number): Promise<string>;
export declare function readMaxBytes(): number;
export declare function grepMaxBytes(): number;
export declare function readScanMaxBytes(): number;
export declare function readManyMaxBytes(): number;
