import { describe, expect, it } from "vitest";
import { ConversationChanges } from "../../src/runtime/ConversationChanges.ts";

describe("workspace observation publication", () => {
  it("advances the live version without invalidating the core for token updates", () => {
    const changes = new ConversationChanges();
    const initial = changes.stamp("play:world");
    changes.publish("play:world");
    const running = changes.stamp("play:world");
    for (let i = 0; i < 10; i++) changes.publish("play:world", false);
    const streamed = changes.stamp("play:world");
    expect(running).toEqual({
      instance: initial.instance,
      version: initial.version + 1,
      coreRevision: initial.coreRevision + 1,
    });
    expect(streamed).toEqual({
      ...running,
      version: running.version + 10,
    });
    changes.publish("play:world");
    expect(changes.stamp("play:world")).toEqual({
      ...running,
      version: streamed.version + 1,
      coreRevision: running.coreRevision + 1,
    });
  });

  it("invalidates observed configuration dependencies in one process without touching other worlds on normal publication", () => {
    const changes = new ConversationChanges();
    const a = changes.stamp("play:a");
    const b = changes.stamp("play:b");
    changes.publish("play:a");
    expect(changes.stamp("play:b")).toEqual(b);
    expect(changes.stamp("play:a").coreRevision).toBe(a.coreRevision + 1);
    changes.publishKnown();
    expect(changes.stamp("play:a").coreRevision).toBe(a.coreRevision + 2);
    expect(changes.stamp("play:b").coreRevision).toBe(b.coreRevision + 1);
    expect(new ConversationChanges().stamp("play:a").instance).not.toBe(
      a.instance,
    );
  });
});
