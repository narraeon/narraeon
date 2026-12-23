import Fastify from "fastify";
import { afterEach, expect, test, vi } from "vitest";
import { closeConnectionsAfterDrain } from "../../src/server/ServerConnectionDrain.ts";
import { registerConversationStream } from "../../src/server/ConversationStream.ts";
import { checkWebAccess } from "../../src/server/WebAccess.ts";
import { ConversationChanges } from "../../src/runtime/ConversationChanges.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../../src/protocol/conversationObservation.ts";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

for (const kind of ["play", "setting", "revision", "orchestration"] as const) {
  test(`${kind}: real SSE socket survives task changes and reconnects from a snapshot`, async () => {
    const changes = new ConversationChanges();
    let revision = "initial";
    const readConversation = vi.fn(
      async (target: ConversationTarget): Promise<ConversationState> => {
        await Promise.resolve();
        return target.kind === "play"
          ? { kind: "play", value: null }
          : target.kind === "orchestration"
            ? {
                kind: target.kind,
                value: {
                  revision,
                  draftRevision: "draft",
                  currentRevision: "applied",
                  selected: null,
                },
              }
            : { kind: target.kind, value: { revision, selected: null } };
      },
    );
    const server = Fastify();
    closeConnectionsAfterDrain(server);
    registerConversationStream(server, {
      readConversation,
      subscribeConversation: (target, listener) =>
        changes.subscribe(`${target.kind}:${target.id}`, listener),
    });
    cleanup.push(() => server.close());
    const address = await server.listen({ port: 0, host: "127.0.0.1" });
    const connect = async () => {
      const abort = new AbortController();
      cleanup.push(() => {
        abort.abort();
        return Promise.resolve();
      });
      const response = await fetch(
        `${address}/api/runtime/v1/events?kind=${kind}&id=target-one`,
        { method: "POST", signal: abort.signal },
      );
      expect(response.headers.get("content-type")).toContain(
        "text/event-stream",
      );
      expect(response.headers.get("x-accel-buffering")).toBe("no");
      const reader = response.body!.getReader();
      let text = "";
      while (!text.includes("event: observation")) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("SSE ended before observation");
        const bytes: unknown = chunk.value;
        if (!(bytes instanceof Uint8Array))
          throw new Error("Expected SSE bytes");
        text += new TextDecoder().decode(bytes);
      }
      return { abort, reader, text };
    };
    const first = await connect();
    expect(first.text).toContain('"kind":"snapshot"');
    expect(readConversation).toHaveBeenCalledTimes(1);
    first.abort.abort();
    revision = "finished-offline";
    changes.publish(`${kind}:target-one`);
    const second = await connect();
    expect(second.text).toContain(
      kind === "play" ? '"value":null' : "finished-offline",
    );
    expect(/id: ([^\n]+)/.exec(second.text)?.[1]).not.toEqual(
      /id: ([^\n]+)/.exec(first.text)?.[1],
    );
    second.abort.abort();
  });
}

test("an invalidation during an asynchronous initial read is delivered without polling", async () => {
  const server = Fastify();
  closeConnectionsAfterDrain(server);
  const changes = new ConversationChanges();
  let first = true;
  const readConversation = vi.fn(async (): Promise<ConversationState> => {
    if (first) {
      first = false;
      changes.publish("setting:target-one");
      // Invalidation arrives during a read longer than the coalescing delay.
      // A timer that fires while reading must not lose the later publication.
      await new Promise((resolve) => setTimeout(resolve, 65));
      return { kind: "setting", value: { revision: "before", selected: null } };
    }
    return { kind: "setting", value: { revision: "after", selected: null } };
  });
  registerConversationStream(server, {
    readConversation,
    subscribeConversation: (target, listener) =>
      changes.subscribe(`${target.kind}:${target.id}`, listener),
  });
  cleanup.push(() => server.close());
  const address = await server.listen({ port: 0, host: "127.0.0.1" });
  const abort = new AbortController();
  cleanup.push(() => {
    abort.abort();
    return Promise.resolve();
  });
  const response = await fetch(
    `${address}/api/runtime/v1/events?kind=setting&id=target-one`,
    { method: "POST", signal: abort.signal },
  );
  const reader = response.body!.getReader();
  let text = "";
  while (!text.includes('"revision":"after"')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error("SSE ended before observation");
    const bytes: unknown = chunk.value;
    if (!(bytes instanceof Uint8Array)) throw new Error("Expected SSE bytes");
    text += new TextDecoder().decode(bytes);
  }
  expect(text).toContain('"revision":"before"');
  expect(readConversation).toHaveBeenCalledTimes(2);
  // No business reads occur simply because time passes.
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(readConversation).toHaveBeenCalledTimes(2);
  abort.abort();
});

test("observation failures are recorded and sent to the page with their reason", async () => {
  const server = Fastify({ logger: false });
  closeConnectionsAfterDrain(server);
  const recordConversationFailure = vi.fn(() => Promise.resolve());
  registerConversationStream(server, {
    readConversation: () => Promise.reject(new Error("World does not exist")),
    subscribeConversation: () => () => undefined,
    recordConversationFailure,
  });
  cleanup.push(() => server.close());
  const address = await server.listen({ port: 0, host: "127.0.0.1" });
  const response = await fetch(
    `${address}/api/runtime/v1/events?kind=play&id=world-missing`,
  );
  const text = await response.text();
  expect(text).toContain(
    `event: failure\ndata: ${JSON.stringify({ message: "World does not exist" })}`,
  );
  expect(recordConversationFailure).toHaveBeenCalledWith(
    { kind: "play", id: "world-missing" },
    expect.objectContaining({ message: "World does not exist" }),
  );
});

test("first-party POST stream and ordinary read propagate validated Origin access independently", async () => {
  const changes = new ConversationChanges();
  const server = Fastify();
  closeConnectionsAfterDrain(server);
  let port = 0;
  server.addHook("onRequest", async (request, reply) => {
    await checkWebAccess(port, []).call(server, request, reply);
  });
  let revision = "initial";
  const readConversation = vi.fn(
    (
      _target: ConversationTarget,
      _previous?: ConversationState,
      access = false,
    ): Promise<ConversationState> =>
      Promise.resolve({
        kind: "setting",
        value: {
          revision: `${revision}:${access ? "authorized" : "native"}`,
          selected: null,
        },
      }),
  );
  registerConversationStream(server, {
    readConversation,
    subscribeConversation: (target, listener) =>
      changes.subscribe(`${target.kind}:${target.id}`, listener),
  });
  cleanup.push(() => server.close());
  const address = await server.listen({ port: 0, host: "127.0.0.1" });
  port = Number(new URL(address).port);
  const eventUrl = `${address}/api/runtime/v1/events?kind=setting&id=target-one`;
  const snapshotUrl = `${address}/api/runtime/v1/observation?kind=setting&id=target-one`;

  for (const url of [eventUrl, snapshotUrl]) {
    const denied = await fetch(url, {
      method: "POST",
      headers: { origin: "https://untrusted.example" },
    });
    expect(denied.status).toBe(403);
    const hostDenied = await server.inject({
      method: "POST",
      url: new URL(url).pathname + new URL(url).search,
      headers: { host: "untrusted.example", origin: address },
    });
    expect(hostDenied.statusCode).toBe(403);
  }
  expect(readConversation).not.toHaveBeenCalled();
  const connect = async (method: "GET" | "POST", origin?: string) => {
    const abort = new AbortController();
    cleanup.push(() => {
      abort.abort();
      return Promise.resolve();
    });
    const response = await fetch(eventUrl, {
      signal: abort.signal,
      method,
      ...(origin === undefined ? {} : { headers: { origin } }),
    });
    expect(response.status).toBe(200);
    return { abort, reader: response.body!.getReader() };
  };
  const readUntil = async (
    reader: ReadableStreamDefaultReader<Uint8Array>,
    marker: string,
  ) => {
    let text = "";
    const decoder = new TextDecoder();
    while (!text.includes(marker)) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("Stream closed");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text;
  };

  const first = await connect("POST", address);
  expect(await readUntil(first.reader, "initial:authorized")).toContain(
    '"kind":"snapshot"',
  );
  const nativePost = await connect("POST");
  expect(await readUntil(nativePost.reader, "initial:native")).toContain(
    '"kind":"snapshot"',
  );
  const legacy = await connect("GET", address);
  expect(await readUntil(legacy.reader, "initial:native")).toContain(
    '"kind":"snapshot"',
  );
  const authorizedSnapshot = await fetch(snapshotUrl, {
    method: "POST",
    headers: { origin: address },
  });
  expect(await authorizedSnapshot.json()).toMatchObject({
    result: { value: { revision: "initial:authorized" } },
  });
  const nativeSnapshot = await fetch(snapshotUrl, { method: "POST" });
  expect(await nativeSnapshot.json()).toMatchObject({
    result: { value: { revision: "initial:native" } },
  });
  // The notification is dispatched outside every original HTTP request's
  // async context. Each connection must retain only its own access.
  revision = "changed";
  changes.publish("setting:target-one");
  await readUntil(first.reader, "changed:authorized");
  await readUntil(legacy.reader, "changed:native");
  await readUntil(nativePost.reader, "changed:native");
  first.abort.abort();
  const second = await connect("POST", address);
  await readUntil(second.reader, "changed:authorized");
  // preClose aborts observation streams without waiting for clients to leave.
  await server.close();
});
