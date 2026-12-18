export interface ContextRefInput {
    kind: "path" | "uri";
    target: string;
    label?: string;
}
export interface ContextRefRecord extends ContextRefInput {
    id: number;
    digest: string;
}
export interface ContextRefBundle {
    refs: ContextRefRecord[];
    text: string;
    hash: string;
    /** Context refs render metadata only; they never read or embed file contents. */
    readFiles: false;
}
export type ContextRefCode = "INVALID_REF" | "TOO_MANY" | "TOO_LONG" | "PATH_ESCAPE" | "UNSAFE_URI";
export type ContextRefResult = {
    ok: true;
    bundle: ContextRefBundle;
} | {
    ok: false;
    code: ContextRefCode;
    error: string;
    index?: number;
};
export interface ContextRefOptions {
    maxRefs?: number;
    maxTargetChars?: number;
    maxLabelChars?: number;
}
/**
 * Validate and render explicit context references. Only metadata is inserted
 * into prompt text; file/URI targets are never opened or attached here.
 */
export declare function buildContextRefs(input: unknown, options?: ContextRefOptions): ContextRefResult;
