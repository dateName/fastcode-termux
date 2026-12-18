import { type SessionPlan } from "./plan.js";
export interface RecoveryFingerprint {
    toolCatalogHash: string;
    modelId: string;
    cwdDigest: string;
}
export type RecoveryDivergenceLevel = "continue" | "revalidate" | "rerun" | "refuse";
export interface RecoveryFileDiff {
    path: string;
    status: "same" | "changed" | "missing" | "large";
    expectedSha1_8: string;
    actualSha1_8?: string;
}
export interface RecoveryDivergence {
    level: RecoveryDivergenceLevel;
    reasons: string[];
    files: RecoveryFileDiff[];
    schemaChanged: boolean;
    modelChanged: boolean;
    cwdChanged: boolean;
    plan: {
        done: number;
        pending: number;
        in_progress: number;
    } | null;
}
export interface PlanCursorDecision {
    items: Array<{
        id: number;
        status: "pending" | "in_progress" | "done";
        action: "run" | "revalidate" | "reopen" | "skip_verified";
    }>;
    canSkipDone: boolean;
}
export type RecoveryActionClass = "skip" | "revalidate" | "reexecute";
export declare function classifyRecoveryAction(status: "pending" | "in_progress" | "done", level: RecoveryDivergenceLevel): RecoveryActionClass;
export declare function bindPlanCursor(plan: SessionPlan | undefined, divergence: RecoveryDivergence): PlanCursorDecision;
export declare function buildRecoveryDiff(facts: any[], stored: RecoveryFingerprint | undefined, expected: RecoveryFingerprint): RecoveryDivergence;
