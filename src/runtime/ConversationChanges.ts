import { randomUUID } from "node:crypto";

/** Observation failure never participates in a Runtime mutation. */
export class ConversationChanges {
  readonly #instance = randomUUID();
  #publication = 0;
  #configurationVersion = 0;
  readonly #versions = new Map<
    string,
    { version: number; coreRevision: number }
  >();

  stamp(scope: string): {
    instance: string;
    version: number;
    coreRevision: number;
  } {
    let stamp = this.#versions.get(scope);
    if (stamp === undefined) {
      stamp = { version: this.#publication, coreRevision: 0 };
      this.#versions.set(scope, stamp);
    }
    return { instance: this.#instance, ...stamp };
  }

  configurationStamp(): { instance: string; version: number } {
    return { instance: this.#instance, version: this.#configurationVersion };
  }

  /** Configuration changes affect only targets this process has observed/read. */
  publishKnown(): void {
    const version = ++this.#publication;
    this.#configurationVersion = version;
    for (const scope of new Set([
      ...this.#versions.keys(),
      ...this.#listeners.keys(),
    ]))
      this.#publish(scope, true, version);
  }

  readonly #listeners = new Map<string, Set<(durable: boolean) => void>>();

  subscribe(scope: string, listener: (durable: boolean) => void): () => void {
    const listeners =
      this.#listeners.get(scope) ?? new Set<(durable: boolean) => void>();
    listeners.add(listener);
    this.#listeners.set(scope, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.#listeners.delete(scope);
    };
  }

  publish(scope: string, durable = true): void {
    this.#publish(scope, durable, ++this.#publication);
  }

  #publish(scope: string, durable: boolean, version: number): void {
    const { coreRevision } = this.stamp(scope);
    this.#versions.set(scope, {
      version,
      coreRevision: coreRevision + (durable ? 1 : 0),
    });
    for (const listener of this.#listeners.get(scope) ?? []) {
      try {
        listener(durable);
      } catch {
        /* Observers cannot affect settlement. */
      }
    }
  }
}
