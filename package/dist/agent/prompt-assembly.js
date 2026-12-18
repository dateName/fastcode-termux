export const MAX_SYSTEM_PROMPT_CHARS = 2_000_000;
const FIXED_ORDER = ["opener", "runtime", "persona", "instructions", "plugins", "skills"];
export function validatePromptText(text, options = {}) {
    if (typeof text !== "string")
        return { ok: false, code: "INVALID_SECTION", error: "system prompt must be a string" };
    if (text.includes("\0"))
        return { ok: false, code: "INVALID_SECTION", error: "system prompt contains a NUL byte" };
    const unresolved = /\{\{\s*([A-Za-z_][A-Za-z0-9_.-]*)\s*\}\}/.exec(text);
    if (unresolved)
        return { ok: false, code: "UNRESOLVED_VARIABLE", error: `unresolved prompt variable "${unresolved[1]}"`, detail: unresolved[0] };
    const maxChars = options.maxChars !== undefined && Number.isFinite(options.maxChars) && options.maxChars > 0
        ? Math.floor(options.maxChars)
        : MAX_SYSTEM_PROMPT_CHARS;
    if (text.length > maxChars)
        return { ok: false, code: "TOO_LARGE", error: `system prompt is ${text.length} chars (limit ${maxChars})` };
    return { ok: true };
}
/**
 * Deterministic system prompt assembly. Known sections always render in the
 * same order; extra sections are sorted by id. Invalid/duplicate sections and
 * unresolved variables fail before any provider request is made.
 */
export function assembleSystemPrompt(input, options = {}) {
    const sections = [];
    const seen = new Set();
    const add = (id, content) => {
        if (content === undefined)
            return { ok: true };
        if (typeof content !== "string")
            return { ok: false, code: "INVALID_SECTION", error: `prompt section "${id}" must be a string` };
        if (!content.trim())
            return { ok: true };
        if (seen.has(id))
            return { ok: false, code: "DUPLICATE_SECTION", error: `duplicate prompt section "${id}"` };
        seen.add(id);
        sections.push({ id, content });
        return { ok: true };
    };
    for (const id of FIXED_ORDER) {
        const result = add(id, input[id]);
        if (result.ok === false)
            return { ok: false, code: result.code, error: result.error };
    }
    const extras = [...(input.extra ?? [])].sort((a, b) => String(a?.id ?? "").localeCompare(String(b?.id ?? "")));
    for (const section of extras) {
        if (!section || typeof section.id !== "string" || !section.id.trim())
            return { ok: false, code: "INVALID_SECTION", error: "prompt section id must be a non-empty string" };
        const result = add(section.id, section.content);
        if (result.ok === false)
            return { ok: false, code: result.code, error: result.error };
    }
    const text = sections.map((section) => section.content).join("\n\n");
    const validation = validatePromptText(text, options);
    if (validation.ok === false)
        return { ok: false, code: validation.code, error: validation.error, ...(validation.detail ? { detail: validation.detail } : {}) };
    return { ok: true, text, sectionIds: sections.map((section) => section.id) };
}
