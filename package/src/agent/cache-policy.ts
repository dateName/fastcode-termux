import { createHash } from "node:crypto";

export type CachePolicyMode = "auto" | "none";

export type CacheBreakpointKind = "tools" | "system" | "tail" | "manual";

export interface CacheBreakpoint {
    kind: CacheBreakpointKind;
    /** Stable position within the kind (tool index / system part / message index). */
    index: number;
    label?: string;
}

export interface CachePolicyInput {
    toolCount: number;
    systemParts?: string[];
    messageCount: number;
    manualHints?: CacheBreakpoint[];
}

export interface CachePolicyOptions {
    mode?: CachePolicyMode;
    maxBreakpoints?: number;
    ttl?: string;
}

export interface CachePolicyResult {
    mode: CachePolicyMode;
    maxBreakpoints: number;
    ttl?: string;
    breakpoints: CacheBreakpoint[];
    droppedManual: number;
    droppedAuto: number;
    warnings: string[];
}

export interface PromptCacheKeyInput {
    providerId?: string;
    model?: string;
    system?: string;
    toolNames?: string[];
}

export function promptCachingEnabled(): boolean {
    const raw = (process.env["FASTCODE_PROMPT_CACHE"] ?? "").trim().toLowerCase();
    return !["0", "false", "no", "off"].includes(raw);
}

/**
 * Stable route hint for providers that support prompt_cache_key. It depends
 * only on the stable request prefix (provider/model/system/tool names), never
 * on request ids, timestamps, or per-turn message content.
 */
export function promptCacheKeyFor(input: PromptCacheKeyInput): string {
    const canonical = JSON.stringify({
        providerId: input.providerId ?? "",
        model: input.model ?? "",
        system: input.system ?? "",
        toolNames: input.toolNames ?? [],
    });
    const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 16);
    return `fc:${input.providerId ?? "unknown"}:${input.model ?? "unknown"}:${digest}`;
}

function nonNegativeInt(value: unknown, fallback: number): number {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function keyOf(bp: CacheBreakpoint): string {
    return `${bp.kind}:${bp.index}`;
}

/**
 * Deterministic cache-breakpoint policy.
 *
 * Manual hints are kept first and count against the budget. Auto breakpoints
 * are then added in a fixed order: last tool definition, first/last distinct
 * system part, and conversation tail. The default budget is four.
 */
export function buildCacheBreakpoints(input: CachePolicyInput, options: CachePolicyOptions = {}): CachePolicyResult {
    const mode: CachePolicyMode = options.mode === "none" ? "none" : "auto";
    const maxBreakpoints = Math.max(0, nonNegativeInt(options.maxBreakpoints, 4));
    const warnings: string[] = [];
    const manual: CacheBreakpoint[] = [];
    const seen = new Set<string>();
    for (const hint of input.manualHints ?? []) {
        if (!hint || !Number.isFinite(hint.index) || hint.index < 0) {
            warnings.push("Ignored an invalid manual cache hint (index must be a non-negative number).");
            continue;
        }
        const key = keyOf(hint);
        if (seen.has(key)) {
            warnings.push(`Ignored duplicate manual cache hint ${key}.`);
            continue;
        }
        seen.add(key);
        manual.push({ ...hint });
    }
    let droppedManual = 0;
    let keptManual = manual;
    if (keptManual.length > maxBreakpoints) {
        droppedManual = keptManual.length - maxBreakpoints;
        warnings.push(`Manual cache hints exceeded the ${maxBreakpoints}-breakpoint budget; dropped ${droppedManual}.`);
        keptManual = keptManual.slice(0, maxBreakpoints);
    }
    if (mode === "none") {
        return {
            mode,
            maxBreakpoints,
            ...(options.ttl ? { ttl: options.ttl } : {}),
            breakpoints: keptManual,
            droppedManual,
            droppedAuto: 0,
            warnings,
        };
    }
    const autoCandidates: CacheBreakpoint[] = [];
    if (input.toolCount > 0)
        autoCandidates.push({ kind: "tools", index: input.toolCount - 1, label: "last tool definition" });
    const systemParts = input.systemParts ?? [];
    if (systemParts.length > 0) {
        autoCandidates.push({ kind: "system", index: 0, label: "first system part" });
        if (systemParts.length > 1 && systemParts[systemParts.length - 1] !== systemParts[0])
            autoCandidates.push({ kind: "system", index: systemParts.length - 1, label: "last system part" });
    }
    if (input.messageCount > 0)
        autoCandidates.push({ kind: "tail", index: input.messageCount - 1, label: "conversation tail" });
    const breakpoints = [...keptManual];
    let droppedAuto = 0;
    for (const bp of autoCandidates) {
        if (seen.has(keyOf(bp))) {
            continue;
        }
        if (breakpoints.length >= maxBreakpoints) {
            droppedAuto += 1;
            continue;
        }
        seen.add(keyOf(bp));
        breakpoints.push(bp);
    }
    return {
        mode,
        maxBreakpoints,
        ...(options.ttl ? { ttl: options.ttl } : {}),
        breakpoints,
        droppedManual,
        droppedAuto,
        warnings,
    };
}
