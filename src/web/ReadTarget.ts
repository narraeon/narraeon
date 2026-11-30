import { RuntimeRequestError } from "./RuntimeResponse.ts";

interface ReadTargetOptions<T> {
  load: () => Promise<T>;
  apply: (value: T) => void;
  onSyncFailure: (failed: boolean, reason?: unknown) => void;
}

/** A page's read-only recovery boundary. Commands and their receipts stay with the caller. */
export class ReadTarget<T> {
  private version = 0;
  private lifetime = 0;
  private disposed = false;
  private inFlight: Promise<T | null> | null = null;
  private recoveryNeeded = false;
  private automaticRecoveryNeeded = false;
  private wakeRecovery: (() => void) | undefined;

  private readonly options: ReadTargetOptions<T>;

  constructor(options: ReadTargetOptions<T>) {
    this.options = options;
  }

  /** Ordinary reads get one automatic recovery if they fail. */
  read(): Promise<T | null> {
    return this.inFlight ?? this.start(false);
  }

  /** A fault must be followed by a read begun after that fault. Overlapping demands coalesce. */
  recover(): Promise<T | null> {
    if (this.disposed) return Promise.resolve(null);
    if (this.inFlight !== null) {
      this.recoveryNeeded = true;
      this.automaticRecoveryNeeded = false;
      this.wakeRecovery?.();
      return this.inFlight;
    }
    return this.start(true);
  }

  /** Background invalidations may retry a transient transport failure once. */
  refresh(): Promise<T | null> {
    if (this.disposed) return Promise.resolve(null);
    // A scheduled post-fault read already covers another background invalidation.
    if (this.wakeRecovery !== undefined && this.inFlight !== null)
      return this.inFlight;
    if (this.inFlight !== null) {
      this.recoveryNeeded = true;
      this.automaticRecoveryNeeded = true;
      return this.inFlight;
    }
    return this.start(false, true);
  }

  /** Supersede older reads and failures. A partial receipt still needs a full in-flight read replaced. */
  accept({ complete = true }: { complete?: boolean } = {}): void {
    if (this.disposed) return;
    this.version++;
    if (complete) {
      this.recoveryNeeded = false;
      this.automaticRecoveryNeeded = false;
      this.wakeRecovery?.();
      this.options.onSyncFailure(false);
    } else if (this.inFlight !== null) this.recoveryNeeded = true;
  }

  /** Retire this scope without closing the boundary shared by its callers. */
  retarget(): void {
    if (this.disposed) return;
    this.dispose();
    this.activate();
    this.options.onSyncFailure(false);
  }

  /** Reattach after disposal or leave a live target's already queued reads intact. */
  activate(): void {
    this.disposed = false;
  }

  dispose(): void {
    this.disposed = true;
    this.wakeRecovery?.();
    this.lifetime++;
    this.version++;
    this.inFlight = null;
    this.recoveryNeeded = false;
    this.automaticRecoveryNeeded = false;
  }

  async command<R>(send: () => Promise<R>): Promise<R> {
    try {
      return await send();
    } catch (error) {
      await this.recover();
      throw error;
    }
  }

  private pauseRecovery(): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        if (this.wakeRecovery === finish) this.wakeRecovery = undefined;
        resolve();
      };
      const timer = setTimeout(finish, 450);
      this.wakeRecovery = finish;
    });
  }

  private start(recovery: boolean, background = false): Promise<T | null> {
    if (this.disposed) return Promise.resolve(null);
    // Defer the loader until inFlight is assigned, even for a synchronous throw.
    const lifetime = this.lifetime;
    const current = () => !this.disposed && lifetime === this.lifetime;
    const run = async (): Promise<T | null> => {
      let result: T | null;
      let recovering = recovery;
      try {
        do {
          if (!current()) return null;
          result = null;
          this.recoveryNeeded = false;
          const version = this.version;
          try {
            const value = await this.options.load();
            if (current() && version === this.version) {
              this.options.apply(value);
              this.options.onSyncFailure(false);
              result = value;
            }
          } catch (reason) {
            if (current() && version === this.version) {
              if (recovering || (background && !isTransientReadFailure(reason)))
                this.options.onSyncFailure(true, reason);
              else {
                this.recoveryNeeded = true;
                // The post-failure read also serves any queued background invalidation.
                this.automaticRecoveryNeeded = false;
                if (isTransientReadFailure(reason)) await this.pauseRecovery();
              }
            }
          }
          recovering = !this.automaticRecoveryNeeded;
          if (this.automaticRecoveryNeeded) background = true;
          this.automaticRecoveryNeeded = false;
        } while (current() && this.recoveryNeeded);
        return result;
      } finally {
        // Release synchronously with the last iteration, before promise settlement
        // can deliver another fault that would otherwise join an already-ended loop.
        if (this.inFlight === pending) this.inFlight = null;
      }
    };
    const pending = Promise.resolve().then(run);
    this.inFlight = pending;
    return pending;
  }
}

function isTransientReadFailure(reason: unknown): boolean {
  return (
    reason instanceof RuntimeRequestError &&
    (reason.kind === "connection" ||
      (reason.kind === "unreadable_response" &&
        reason.reason === "body_interrupted") ||
      ((reason.kind === "http" || reason.kind === "unreadable_response") &&
        (reason.status === 502 ||
          reason.status === 503 ||
          reason.status === 504)))
  );
}
