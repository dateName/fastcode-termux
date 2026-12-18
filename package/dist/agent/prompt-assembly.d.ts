export type PromptAssemblyCode = "INVALID_SECTION" | "DUPLICATE_SECTION" | "UNRESOLVED_VARIABLE" | "TOO_LARGE";
export interface PromptSection {
    id: string;
    content: string;
}
export interface PromptAssemblyInput {
    opener?: string;
    runtime?: string;
    persona?: string;
    instructions?: string;
    plugins?: string;
    skills?: string;
    extra?: PromptSection[];
}
export type PromptAssemblyResult = {
    ok: true;
    text: string;
    sectionIds: string[];
} | {
    ok: false;
    code: PromptAssemblyCode;
    error: string;
    detail?: string;
};
export declare const MAX_SYSTEM_PROMPT_CHARS = 2000000;
export declare function validatePromptText(text: string, options?: {
    maxChars?: number;
}): {
    ok: true;
} | {
    ok: false;
    code: PromptAssemblyCode;
    error: string;
    detail?: string;
};
/**
 * Deterministic system prompt assembly. Known sections always render in the
 * same order; extra sections are sorted by id. Invalid/duplicate sections and
 * unresolved variables fail before any provider request is made.
 */
export declare function assembleSystemPrompt(input: PromptAssemblyInput, options?: {
    maxChars?: number;
}): PromptAssemblyResult;
