export declare const CONTEXT_LEDGER_VERSION = 1;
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
export declare function emptyContextLedger(): ContextLedger;
/**
 * Incrementally fold append-only session facts into a structured working
 * ledger. Facts already covered by `ledger.coveredSeq` are ignored, so
 * replaying/retrying a fold never duplicates entries. The ledger is an
 * auxiliary summary only; facts remain the sole source of truth.
 */
export declare function applyContextLedger(facts: any[], ledger?: ContextLedger): ContextLedger;
export declare function deriveContextLedger(facts: any[]): ContextLedger;
export declare function contextLedgerForCheckpoint(facts: any[]): ContextLedger;
