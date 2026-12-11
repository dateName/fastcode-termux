import type { ToolCall } from "./tools/types.js";
export type ToolArgValidation = {
    ok: true;
} | {
    ok: false;
    output: string;
    hint?: string;
};
export declare function validateToolArgs(call: ToolCall): ToolArgValidation;
