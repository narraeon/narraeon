// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { v1Protocol, type V1PlayCallChainView } from "../../src/protocol/v1.ts";
import {
  conversationUpdate,
  type ConversationState,
  type ConversationUpdate,
} from "../../src/protocol/conversationObservation.ts";
import { RuntimeClient } from "../../src/web/runtimeClient.ts";

class Source {
  readonly url: string;
  readonly signal: AbortSignal;
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  readonly response: Response;
  constructor(url: string, signal: AbortSignal) {
    this.url = url;
    this.signal = signal;
    this.response = new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => {
          this.controller = controller;
          signal.addEventListener(
            "abort",
            () => {
              try {
                controller.error(new Error("aborted"));
              } catch {
                // Already closed by a terminal frame or network disconnect.
              }
            },
            { once: true },
          );
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  }
  text(frame: string): void {
    if (!this.signal.aborted)
      this.controller.enqueue(new TextEncoder().encode(frame));
  }
  update(id: string, update: ConversationUpdate): void {
    this.text(
      `id: ${id}\nevent: observation\ndata: ${JSON.stringify({ protocol: v1Protocol, update })}\n\n`,
    );
  }
  end(): void {
    this.controller.close();
  }
}

const sources: Source[] = [];
const fetchMock = vi.fn<typeof fetch>();
const closeAll: (() => void)[] = [];
beforeEach(() => {
  fetchMock.mockReset().mockImplementation((input, init) => {
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("accept")).toBe("text/event-stream");
    const source = new Source(
      input instanceof Request ? input.url : input.toString(),
      init!.signal!,
    );
    sources.push(source);
    return Promise.resolve(source.response);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  for (const close of closeAll.splice(0)) close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sources.length = 0;
});
async function flush(): Promise<void> {
  // A fetch response, reader.read and the delivery promise consume microtasks.
  for (let turn = 0; turn < 12; turn++) await Promise.resolve();
}
function observe(
  receive: Parameters<RuntimeClient["observeConversation"]>[1],
  connection?: Parameters<RuntimeClient["observeConversation"]>[2],
  target: Parameters<RuntimeClient["observeConversation"]>[0] = {
    kind: "play",
    id: "world-one",
  },
): () => void {
  const close = new RuntimeClient().observeConversation(
    target,
    receive,
    connection,
  );
  closeAll.push(close);
  return close;
}
const first: ConversationState = {
  kind: "play",
  value: chainView("running", ""),
};
const next: ConversationState = {
  kind: "play",
  value: chainView("running", "片段"),
};
const snapshot = (value: ConversationState): ConversationUpdate => ({
  kind: "snapshot",
  value,
});
const delta = conversationUpdate(first, next);

test("POST SSE reconstructs append-only deltas, rejects duplicates, and tolerates split frames", async () => {
  const receive = vi.fn();
  const close = observe(receive);
  const source = sources[0]!;
  const frame = `id: first:1\nevent: observation\ndata: ${JSON.stringify({ protocol: v1Protocol, update: snapshot(first) })}\n\n`;
  source.text(frame.slice(0, 31));
  await flush();
  expect(receive).not.toHaveBeenCalled();
  source.text(frame.slice(31));
  await flush();
  expect(delta.kind).toBe("play_delta");
  expect(JSON.stringify(delta)).not.toContain("I signal Alex");
  source.update("first:2", delta);
  source.update("first:2", delta);
  await flush();
  expect(receive).toHaveBeenCalledTimes(2);
  expect(receive.mock.calls.at(-1)?.[0]).toEqual(next);
  close();
  expect(source.signal.aborted).toBe(true);
});

test("a delta without its expected snapshot closes the stream and backs off until a full snapshot", async () => {
  vi.useFakeTimers();
  const receive = vi.fn();
  observe(receive);
  sources[0]!.update("epoch:1", snapshot(first));
  await flush();
  sources[0]!.update("epoch:3", delta);
  await flush();
  expect(sources[0]!.signal.aborted).toBe(true);
  expect(sources).toHaveLength(1);
  for (const delay of [200, 400, 800, 1600, 3200, 5000]) {
    const count = sources.length;
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(sources).toHaveLength(count);
    await vi.advanceTimersByTimeAsync(1);
    expect(sources).toHaveLength(count + 1);
    sources.at(-1)!.update("new:2", delta);
    await flush();
  }
  await vi.advanceTimersByTimeAsync(5000);
  sources.at(-1)!.update("recovered:1", snapshot(next));
  await flush();
  expect(receive.mock.calls.at(-1)?.[0]).toEqual(next);
  sources.at(-1)!.update("recovered:3", delta);
  await flush();
  const count = sources.length;
  await vi.advanceTimersByTimeAsync(200);
  expect(sources).toHaveLength(count + 1);
});

test("idle EOF reconnects and visibility restores an apparently healthy but silent stream", async () => {
  vi.useFakeTimers();
  const status = vi.fn();
  const receive = vi.fn();
  observe(receive, status);
  sources[0]!.update("epoch:1", snapshot(first));
  await flush();
  sources[0]!.end();
  await flush();
  expect(status).toHaveBeenLastCalledWith("reconnecting");
  await vi.advanceTimersByTimeAsync(200);
  sources[1]!.update("second:1", snapshot(first));
  await flush();
  expect(status).toHaveBeenLastCalledWith("connected");
  const visibility = vi.spyOn(document, "visibilityState", "get");
  visibility.mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange"));
  expect(sources).toHaveLength(2);
  visibility.mockReturnValue("visible");
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(sources[1]!.signal.aborted).toBe(true);
  expect(sources).toHaveLength(3);
  sources[2]!.update("resume:1", snapshot(next));
  await flush();
  expect(receive.mock.calls.at(-1)?.[0]).toEqual(next);
});

test("named heartbeats keep a silent model observable without driving business updates", async () => {
  vi.useFakeTimers();
  const receive = vi.fn();
  observe(receive);
  sources[0]!.update("epoch:1", snapshot(first));
  await flush();
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(15_000);
    sources[0]!.text("event: heartbeat\ndata: {}\n\n");
    await flush();
  }
  expect(receive).toHaveBeenCalledTimes(1);
  expect(sources).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(45_000 + 200);
  expect(sources).toHaveLength(2);
});

test("async projection callbacks no longer block newer progress and old failures are ignored", async () => {
  let reject!: (error: Error) => void;
  let earlierCurrent!: () => boolean;
  const connection = vi.fn();
  const receive = vi.fn(
    (_state: ConversationState, _changed: boolean, current?: () => boolean) => {
      if (!reject) {
        earlierCurrent = current!;
        return new Promise<void>((_resolve, fail) => {
          reject = fail;
        });
      }
      return Promise.resolve();
    },
  );
  observe(receive, connection);
  sources[0]!.update("epoch:1", snapshot(first));
  await flush();
  expect(earlierCurrent()).toBe(true);
  sources[0]!.update("epoch:2", delta);
  await flush();
  expect(receive).toHaveBeenCalledTimes(2);
  expect(receive.mock.calls.at(-1)?.[0]).toEqual(next);
  expect(earlierCurrent()).toBe(false);
  reject(new Error("old projection"));
  await flush();
  expect(connection.mock.calls).toEqual([["connected"]]);
});

test("a failed synchronous projection is reported, and a later valid frame clears it", async () => {
  const connection = vi.fn();
  const changes: boolean[] = [];
  observe(
    (_state, changed) => {
      changes.push(changed);
      if (changes.length === 1) throw new Error("temporary read failure");
    },
    connection,
    { kind: "revision", id: "world-one" },
  );
  const value = snapshot({
    kind: "revision",
    value: { revision: "same", selected: null },
  });
  sources[0]!.update("epoch:1", value);
  await flush();
  sources[0]!.update("epoch:2", value);
  await flush();
  expect(changes).toEqual([true, true]);
  expect(connection.mock.calls).toEqual([
    ["connected"],
    ["projection_failed", "temporary read failure"],
    ["synchronized"],
  ]);
});

test("4xx and explicit terminal errors never reconnect blindly", async () => {
  vi.useFakeTimers();
  fetchMock.mockResolvedValueOnce(
    Response.json({ error: "Untrusted Runtime origin" }, { status: 403 }),
  );
  const connection = vi.fn();
  const close = observe(vi.fn(), connection);
  await flush();
  expect(connection.mock.calls.at(-1)?.[0]).toBe("failed");
  await vi.advanceTimersByTimeAsync(50_000);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  close();
  observe(vi.fn(), connection);
  sources[0]!.text(
    'event: failure\ndata: {"message":"World does not exist"}\n\n',
  );
  await flush();
  expect(connection.mock.calls.at(-1)?.[0]).toBe("failed");
  await vi.advanceTimersByTimeAsync(50_000);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("switching targets cancels pending backoff and ignores old delivery", async () => {
  vi.useFakeTimers();
  const receive = vi.fn();
  const close = observe(receive);
  sources[0]!.update("epoch:2", delta);
  await flush();
  close();
  const receiveNext = vi.fn();
  observe(receiveNext, undefined, {
    kind: "setting",
    id: "package-one",
    sessionId: "old-session",
  });
  expect(sources[1]!.url).toContain("sessionId=old-session");
  sources[1]!.update(
    "new:1",
    snapshot({ kind: "setting", value: { revision: "new", selected: null } }),
  );
  await flush();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sources).toHaveLength(2);
  expect(receive).not.toHaveBeenCalled();
  expect(receiveNext).toHaveBeenCalledTimes(1);
});

function chainView(
  status: V1PlayCallChainView["status"],
  text: string,
): V1PlayCallChainView {
  return {
    chainId: "chain-one",
    worldId: "world-one",
    baselineHead: "genesis",
    parentHead: status === "ready" ? "commit:2" : "commit:1",
    playPreset: { id: "preset", name: "默认", revision: "revision" },
    status,
    canRetry: false,
    previousContexts: [],
    events: [
      {
        id: 1,
        kind: "player",
        exchangeId: "exchange-one",
        text: "I signal Alex to open the door.",
        context: "fresh",
        committedHead: "commit:1",
      },
      {
        id: 2,
        kind: "assistant",
        text,
        status: status === "ready" ? "completed" : "streaming",
        exchange: 1,
        attempt: 1,
        ...(status === "ready" ? { committedHead: "commit:2" } : {}),
      },
    ],
    changedDocuments: [],
    lastFailure: null,
    updatedAt: status === "ready" ? 3 : 1,
  };
}
