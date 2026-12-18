/**
 * In-memory session execution ownership for a single session.
 *
 * Only the current owner may interrupt or wake the run. Other callers can
 * observe ownership and await idle without affecting the active owner.
 */
export declare class SessionOwnership {
    private currentOwner;
    private interrupted;
    private readonly idleWaiters;
    private readonly wakeWaiters;
    active(owner?: string): boolean;
    owner(): string | null;
    /** Claim or join the active execution; another owner cannot take over. */
    join(owner: string): boolean;
    /** Wake the owner's run by clearing a pending interrupt. */
    wake(owner: string): boolean;
    /** Request cooperative interruption; non-owners are ignored. */
    interrupt(owner: string): boolean;
    isInterrupted(owner?: string): boolean;
    waitForWake(owner: string): Promise<void>;
    release(owner: string): boolean;
    awaitIdle(): Promise<void>;
}
