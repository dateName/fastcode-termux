export declare const CHECKPOINT_SCHEMA_VERSION = 1;
export declare const MAX_CHECKPOINT_FACT_BYTES: number;
export declare const MAX_CHECKPOINT_ACTIVE_FILES = 200;
export interface RecoveryValidation {
    ok: boolean;
    schemaVersion: number;
    errors: string[];
    warnings: string[];
    completed: boolean;
    checkpointCount: number;
    requestCheckpointCount: number;
}
export declare function validateRecoveryFacts(facts: any[], cwd: string): RecoveryValidation;
