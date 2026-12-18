import { type PermissionPolicy } from "./policy/permissions.js";
/**
 * Dangerous-command guard.
 *
 * Blocks destructive shell patterns before execution. Word-boundary escapes
 * are written as character classes so the intent is identical without
 * boundary syntax.
 *
 * Overrides:
 *   FASTCODE_ALLOW_DANGEROUS=1        bypass the deny list (reported in output)
 *   FASTCODE_SHELL_ALLOWLIST=a;b      only commands matching these regexes run
 *   FASTCODE_SHELL_DENY_EXTRA=x;y     extra regexes to deny
 *   FASTCODE_RESTRICT_TO_WORKSPACE=1  also reject ../ and .. escapes
 */
export declare const DEFAULT_DENY_PATTERNS: string[];
export declare const FORK_BOMB_MARKERS: string[];
export type ShellGuardAction = "allow" | "hard_block" | "soft_gate";
export interface ShellGuardOptions {
    cwd?: string;
    permissions?: PermissionPolicy;
}
export interface ShellGuardVerdict {
    allow: boolean;
    action: ShellGuardAction;
    code: string;
    target?: string;
    reason?: string;
    alternatives?: string[];
    output?: string;
    pattern?: string;
    bypassed?: boolean;
}
/**
 * Decide whether a shell command may run.
 * Returns { allow: true } or { allow: false, output: explanation }.
 */
/** Multi-command/pipeline scripts are fail-closed as a whole: any hard-block segment prevents all execution. */
export declare function evaluateShellCommand(command: any, options?: ShellGuardOptions): ShellGuardVerdict;
export declare const READ_ONLY_TOOLS: Set<string>;
export declare function splitCommandSegments(command: any): any[];
export declare function isSharedStoragePath(target: string): boolean;
export declare function isCriticalReadTarget(target: string): boolean;
export declare function isSensitiveTarget(target: string): boolean;
export declare function isReadOnlyCommand(command: any): boolean;
export declare function isReadOnlyToolCall(call: any): boolean;
export declare function loopExemptTools(): Set<string>;
export declare function isLoopExempt(tool: any): boolean;
export declare function stableStringify(value: any): any;
export declare function toolCallFingerprint(call: any, cwd?: string): string;
