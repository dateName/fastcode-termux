import { redactSensitive } from "../agent/policy/sensitive.js";
import { normalizePlan } from "./plan.js";

export const CONTEXT_LEDGER_VERSION = 1;
const MAX_LEDGER_ITEMS = 20;
const MAX_LEDGER_TEXT_CHARS = 240;

export interface ContextLedger {
    version: number;
    goals: string[];
    decisions: string[];
    done: string[];
    pending: string[];
    verified: string[];
    unverified: string[];
    current: string;
    coveredSeq: number;
}

function clip(text: unknown): string {
    const safe = redactSensitive(typeof text === "string" ? text : String(text ?? "")).text.replace(/\s+/g, " ").trim();
    return safe.length > MAX_LEDGER_TEXT_CHARS ? safe.slice(0, MAX_LEDGER_TEXT_CHARS) + "…" : safe;
}

function appendUnique(list: string[], value: string): void {
    if (!value || list.includes(value))
        return;
    list.push(value);
    if (list.length > MAX_LEDGER_ITEMS)
        list.splice(0, list.length - MAX_LEDGER_ITEMS);
}

export function emptyContextLedger(): ContextLedger {
    return {
        version: CONTEXT_LEDGER_VERSION,
        goals: [],
        decisions: [],
        done: [],
        pending: [],
        verified: [],
        unverified: [],
        current: "",
        coveredSeq: 0,
    };
}

/**
 * Incrementally fold append-only session facts into a structured working
 * ledger. Facts already covered by `ledger.coveredSeq` are ignored, so
 * replaying/retrying a fold never duplicates entries. The ledger is an
 * auxiliary summary only; facts remain the sole source of truth.
 */
export function applyContextLedger(facts: any[], ledger: ContextLedger = emptyContextLedger()): ContextLedger {
    const next: ContextLedger = {
        version: CONTEXT_LEDGER_VERSION,
        goals: [...ledger.goals],
        decisions: [...ledger.decisions],
        done: [...ledger.done],
        pending: [...ledger.pending],
        verified: [...ledger.verified],
        unverified: [...ledger.unverified],
        current: ledger.current,
        coveredSeq: ledger.coveredSeq,
    };
    let lastUser = "";
    let lastPlan: ReturnType<typeof normalizePlan> | undefined;
    const ordered = [...facts].sort((a, b) => Number(a?.seq ?? 0) - Number(b?.seq ?? 0));
    for (const fact of ordered) {
        const seq = Number(fact?.seq);
        if (Number.isFinite(seq)) {
            if (seq <= next.coveredSeq)
                continue;
            next.coveredSeq = seq;
        }
        if (fact?.type === "user" && typeof fact.content === "string" && fact.content.trim()) {
            const goal = clip(fact.content);
            appendUnique(next.goals, goal);
            lastUser = goal;
        }
        else if (fact?.type === "plan") {
            lastPlan = normalizePlan(fact);
            if (lastPlan.goal)
                appendUnique(next.goals, clip(lastPlan.goal));
        }
        else if (fact?.type === "decision" || fact?.type === "goal") {
            const text = clip(fact.content ?? fact.text ?? fact.goal ?? "");
            if (fact.type === "decision")
                appendUnique(next.decisions, text);
            else
                appendUnique(next.goals, text);
        }
        else if (fact?.type === "verified") {
            appendUnique(next.verified, clip(fact.content ?? fact.text ?? ""));
        }
        else if (fact?.type === "unverified") {
            appendUnique(next.unverified, clip(fact.content ?? fact.text ?? ""));
        }
    }
    if (lastPlan) {
        next.done = lastPlan.items.filter((item) => item.status === "done").map((item) => clip(item.text));
        const pending = lastPlan.items.filter((item) => item.status !== "done");
        next.pending = pending.map((item) => clip(item.text));
        const inProgress = pending.find((item) => item.status === "in_progress");
        next.current = inProgress ? clip(inProgress.text) : (lastUser || next.goals.at(-1) || "");
    }
    else if (lastUser) {
        next.current = lastUser;
    }
    return next;
}

export function deriveContextLedger(facts: any[]): ContextLedger {
    return applyContextLedger(facts, emptyContextLedger());
}

export function contextLedgerForCheckpoint(facts: any[]): ContextLedger {
    return deriveContextLedger(facts);
}
