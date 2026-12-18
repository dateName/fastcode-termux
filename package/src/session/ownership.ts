/**
 * In-memory session execution ownership for a single session.
 *
 * Only the current owner may interrupt or wake the run. Other callers can
 * observe ownership and await idle without affecting the active owner.
 */
export class SessionOwnership {
    private currentOwner: string | null = null;
    private interrupted = false;
    private readonly idleWaiters: Array<() => void> = [];
    private readonly wakeWaiters = new Set<() => void>();

    active(owner?: string): boolean {
        if (owner === undefined)
            return this.currentOwner !== null;
        return this.currentOwner === owner;
    }

    owner(): string | null {
        return this.currentOwner;
    }

    /** Claim or join the active execution; another owner cannot take over. */
    join(owner: string): boolean {
        if (typeof owner !== "string" || !owner.trim())
            return false;
        if (this.currentOwner && this.currentOwner !== owner)
            return false;
        this.currentOwner = owner;
        return true;
    }

    /** Wake the owner's run by clearing a pending interrupt. */
    wake(owner: string): boolean {
        if (this.currentOwner !== owner)
            return false;
        this.interrupted = false;
        for (const resolve of Array.from(this.wakeWaiters)) {
            this.wakeWaiters.delete(resolve);
            resolve();
        }
        return true;
    }

    /** Request cooperative interruption; non-owners are ignored. */
    interrupt(owner: string): boolean {
        if (this.currentOwner !== owner)
            return false;
        this.interrupted = true;
        return true;
    }

    isInterrupted(owner?: string): boolean {
        if (!this.currentOwner)
            return false;
        if (owner !== undefined && owner !== this.currentOwner)
            return false;
        return this.interrupted;
    }

    waitForWake(owner: string): Promise<void> {
        if (this.currentOwner === owner && !this.interrupted)
            return Promise.resolve();
        return new Promise((resolve) => {
            this.wakeWaiters.add(resolve);
        });
    }

    release(owner: string): boolean {
        if (this.currentOwner !== owner)
            return false;
        this.currentOwner = null;
        this.interrupted = false;
        while (this.idleWaiters.length > 0)
            this.idleWaiters.shift()?.();
        return true;
    }

    awaitIdle(): Promise<void> {
        if (!this.currentOwner)
            return Promise.resolve();
        return new Promise((resolve) => {
            this.idleWaiters.push(resolve);
        });
    }
}
