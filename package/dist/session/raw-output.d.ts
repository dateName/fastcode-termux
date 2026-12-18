export declare const RAW_OUTPUT_THRESHOLD_CHARS = 30000;
export declare const RAW_FILE_MAX_CHARS = 1000000;
export declare const RAW_SESSION_MAX_CHARS = 50000000;
export interface CollectionMeta {
    rawRef?: string;
    sha1_8?: string;
    outputChars: number;
    droppedChars: number;
    redacted: number;
    rulesetVersion: string;
    error?: "too_large" | "quota" | "write_failed";
}
export type RawArtifactVerification = {
    ok: true;
    sha1_8: string;
} | {
    ok: false;
    error: "missing" | "meta_missing" | "meta_corrupt" | "hash_mismatch" | "path_escape";
};
export declare function sessionOutputId(sessionFile: string): string;
/** Persist the full tool output for a fact; redaction applies only to this file. */
export declare function saveRawOutput(sessionFile: string, seq: number, content: string, droppedChars?: number): CollectionMeta;
/** Model-facing hint for a successful spill or a structured spill failure. */
export declare function rawCollectionHint(meta: CollectionMeta | undefined): string;
export declare function readRawOutput(sessionFile: string, rawRef: string): string | undefined;
/** Read only a file under this session's own outputs/ directory. */
export declare function readSessionRawOutput(sessionFile: string, rawRef: string): string | undefined;
/** Verify an offloaded artifact against its sidecar handle and sha1_8. */
export declare function verifyRawOutputArtifact(sessionFile: string, rawRef: string): RawArtifactVerification;
export declare function removeRawOutputsForSession(sessionFile: string): void;
