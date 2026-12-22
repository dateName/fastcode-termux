import { estTokens } from "../lib/model-meta.js";

export const DEFAULT_TOOL_RESULT_TOKEN_LIMIT = 50_000;
export const DEFAULT_PREVIEW_HEAD_LINES = 5;
export const DEFAULT_PREVIEW_TAIL_LINES = 5;
export const DEFAULT_PREVIEW_LINE_CHARS = 1_000;

export interface ContextBudgetConfig {
    toolResultTokenLimit: number;
    previewHeadLines: number;
    previewTailLines: number;
    previewLineChars: number;
}

export const DEFAULT_CONTEXT_BUDGET_CONFIG: ContextBudgetConfig = {
    toolResultTokenLimit: DEFAULT_TOOL_RESULT_TOKEN_LIMIT,
    previewHeadLines: DEFAULT_PREVIEW_HEAD_LINES,
    previewTailLines: DEFAULT_PREVIEW_TAIL_LINES,
    previewLineChars: DEFAULT_PREVIEW_LINE_CHARS,
};

function positiveIntEnv(name: string, fallback: number): number {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

export function contextBudgetConfigFromEnv(): ContextBudgetConfig {
    const previewLines = positiveIntEnv("FASTCODE_TOOL_RESULT_PREVIEW_LINES", DEFAULT_PREVIEW_HEAD_LINES);
    return {
        toolResultTokenLimit: positiveIntEnv("FASTCODE_TOOL_RESULT_TOKEN_LIMIT", DEFAULT_TOOL_RESULT_TOKEN_LIMIT),
        previewHeadLines: previewLines,
        previewTailLines: previewLines,
        previewLineChars: positiveIntEnv("FASTCODE_TOOL_RESULT_PREVIEW_LINE_CHARS", DEFAULT_PREVIEW_LINE_CHARS),
    };
}

export function estimateToolResultTokens(text: string, options: { providerId?: string; model?: string } = {}): number {
    return estTokens(text ?? "", options);
}

export function shouldEvictToolResult(
    text: string,
    config: ContextBudgetConfig = DEFAULT_CONTEXT_BUDGET_CONFIG,
    options: { providerId?: string; model?: string } = {},
): boolean {
    return estimateToolResultTokens(text, options) > config.toolResultTokenLimit;
}

function clipLine(line: string, maxChars: number): { text: string; omitted: number } {
    if (line.length <= maxChars)
        return { text: line, omitted: 0 };
    const omitted = line.length - maxChars;
    return {
        text: `${line.slice(0, maxChars)} [... ${omitted} chars omitted from line ...]`,
        omitted,
    };
}

/**
 * Bounded head/tail preview for oversized tool output. The caller is
 * responsible for saving the full output and appending the rawRef hint.
 */
export function buildToolResultPreview(
    text: string,
    config: ContextBudgetConfig = DEFAULT_CONTEXT_BUDGET_CONFIG,
): string {
    const source = String(text ?? "");
    if (!source)
        return "";
    const lines = source.split(/\r?\n/);
    const headCount = Math.max(0, config.previewHeadLines);
    const tailCount = Math.max(0, config.previewTailLines);
    const maxChars = Math.max(1, config.previewLineChars);
    let semanticOmitted = 0;
    const render = (line: string) => {
        const clipped = clipLine(line, maxChars);
        semanticOmitted += clipped.omitted;
        return clipped.text;
    };
    if (lines.length <= headCount + tailCount) {
        const all = lines.map(render);
        if (semanticOmitted > 0)
            all.push(`[... ${semanticOmitted} chars omitted from long lines; full output in rawRef ...]`);
        return all.join("\n");
    }
    const headLines = lines.slice(0, headCount);
    const tailLines = tailCount > 0 ? lines.slice(-tailCount) : [];
    const lineOmitted = Math.max(0, lines.length - headLines.length - tailLines.length);
    const omittedChars = Math.max(0, source.length - headLines.join("\n").length - tailLines.join("\n").length);
    const head = headLines.map(render);
    const tail = tailLines.map(render);
    const markers = [`[... ${lineOmitted} lines / ${omittedChars} chars omitted; full output in rawRef ...]`];
    if (semanticOmitted > 0)
        markers.push(`[... ${semanticOmitted} chars omitted from long lines ...]`);
    return [...head, ...markers, ...tail].join("\n");
}
