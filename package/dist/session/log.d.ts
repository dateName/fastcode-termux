export declare const SESSION_ENTRY_WARN_BYTES = 1000000;
export declare function sessionEntryWarnBytes(): number;
export interface ActiveFile {
    path: string;
    sha1_8: string;
    mtime: string;
}
export interface SessionSummary {
    id: string;
    file: string;
    cwd: string;
    providerId: string;
    model: string;
    turns: number;
    activeFiles: ActiveFile[];
    messages: number;
    lastTs: number;
}
/** Reserved slot for conversation compaction at the exit save point. */
export interface SessionCompactionSlot {
    source?: "local" | "server" | "none";
    summaryRef?: string | null;
    pending?: boolean;
}
export interface SessionCloseInfo {
    reason?: "exit" | "signal" | "fatal" | "close";
    compaction?: SessionCompactionSlot;
}
export interface CheckpointResult {
    ok: boolean;
    readbackVerified: boolean;
    error?: string;
}
export declare function sessionCacheLimitBytes(): number;
export declare function loggingEnabled(): boolean;
export declare function projectionPath(file: string): string;
export declare function fsyncMode(): "on" | "off" | "auto";
export declare function fsyncEnabled(type?: string): boolean;
/** Summary files referenced by older compacted facts in this session. */
export declare function staleSummaryRefs(file: string): string[];
export declare function createSessionLog(meta?: Record<string, any>): {
    id: string;
    file: string;
    append: (entry: Record<string, any>) => number;
    count(): number;
    nextSeq(): number;
    /** True after at least one write failed (or the log is otherwise unreliable). */
    degraded(): boolean;
    lastError(): string;
    largeEntryWarnings(): number;
    checkpoint(): CheckpointResult;
    close(info?: SessionCloseInfo): void;
};
export declare function openSessionLog(file: string, meta?: Record<string, any>): {
    id: string;
    file: string;
    append: (entry: Record<string, any>) => number;
    count(): number;
    nextSeq(): number;
    /** True after at least one write failed (or the log is otherwise unreliable). */
    degraded(): boolean;
    lastError(): string;
    largeEntryWarnings(): number;
    checkpoint(): CheckpointResult;
    close(info?: SessionCloseInfo): void;
};
export declare function listSessions(): {
    id: string;
    file: string;
    bytes: number;
    modified: string;
    messages: number;
    cwd: string;
    model: string;
}[];
export declare function resolveSessionFile(idOrFile: string): string;
/**
 * Resolve a `resume` target without accepting arbitrary files. Only a bare
 * session id (under the sessions directory) or an existing `.jsonl` path inside
 * that directory is allowed; anything else returns undefined.
 */
export declare function resolveResumeFile(idOrFile: string): string | undefined;
export declare function readSession(idOrFile: string): any[];
export type SessionInspection = {
    status: "ok";
    entries: any[];
} | {
    status: "missing";
    entries: [];
} | {
    status: "corrupt";
    entries: any[];
    reason: string;
};
export declare function inspectSession(idOrFile: string): SessionInspection;
export declare function loadSessionMessages(idOrFile: string): {
    role: any;
    content: any;
}[];
export declare function latestSessionFile(): string | undefined;
export declare function findUnclosedSessions(): SessionSummary[];
export declare function latestUnclosedSession(): SessionSummary | undefined;
export declare function pruneSessions(limit?: number): number;
