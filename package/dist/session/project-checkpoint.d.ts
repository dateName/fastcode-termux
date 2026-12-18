import type { ActiveFile } from "./log.js";
export declare const PROJECT_CHECKPOINT_VERSION = 1;
export interface ProjectCheckpoint {
    version: 1;
    cwd: string;
    cwdDigest: string;
    sessionFile: string;
    lastFactSeq: number;
    epoch: string;
    activeFiles: ActiveFile[];
    updatedAt: string;
}
export type ProjectCheckpointRead = {
    ok: true;
    checkpoint: ProjectCheckpoint;
} | {
    ok: false;
    error: "missing" | "corrupt" | "version_mismatch" | "path_escape" | "cwd_mismatch" | string;
};
export declare function projectCheckpointPath(cwd: string): string;
export declare function saveProjectCheckpoint(cwd: string, input: {
    sessionFile: string;
    lastFactSeq: number;
    epoch: string;
    activeFiles?: ActiveFile[];
}): ProjectCheckpoint;
export declare function loadProjectCheckpoint(cwd: string): ProjectCheckpointRead;
export declare function clearProjectCheckpoint(cwd: string): void;
