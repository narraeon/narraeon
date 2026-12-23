import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { WorldCommands } from "../../src/runtime/commands/WorldCommands.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import type { V1Request } from "../../src/protocol/v1.ts";

test("play snapshot materializes core once for ten live fragments and retains exact continuation identity", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-workspace-core-"));
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  const encoder = new TextEncoder();
  const send = (text: string) =>
    controller!.enqueue(
      encoder.encode(
        `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
      ),
    );
  const end = () => {
    controller!.enqueue(
      encoder.encode(
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ),
    );
    controller!.close();
    controller = undefined;
  };
  const modelFetch = vi.fn(() =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            controller = stream;
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
    ),
  );
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
    modelFetch,
  });
  const readCore = vi.spyOn(WorldCommands.prototype, "readWorld");
  let generation: Promise<unknown> | undefined;
  try {
    await runtime.initialize();
    const rpc = async <T>(request: V1Request) =>
      (await runtime.handle(request)).result as T;
    await rpc({
      type: "model.save",
      connection: {
        provider: "chat_completions",
        name: "synthetic fixture",
        presetId: "custom",
        baseUrl: "https://example.test/v1",
        apiKey: "fixture",
        modelId: "controlled",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const { localId: packageId } = await rpc<{ localId: string }>({
      type: "content.create-sample",
      locale: "en",
    });
    const {
      world: { worldId },
    } = await rpc<{ world: { worldId: string } }>({
      type: "world.create",
      operationId: "core-world",
      packageId,
    });
    const target = { kind: "play" as const, id: worldId };
    const read = async () => {
      const observation = await runtime.readConversation(target);
      if (observation.kind !== "play") throw Error("Expected play view");
      return observation;
    };
    const initial = await read();
    expect(initial.workspace?.core.model.configured).toBe(true);
    expect(initial.workspace?.core.playTimeline.activeChainId).toBeNull();
    generation = rpc({
      type: "play.chain.start",
      worldId,
      chainId: "first",
      exchangeId: "first-exchange",
      playerText: "Ask about the door.",
    });
    await vi.waitFor(() => expect(controller).toBeDefined());
    const running = await read();
    expect(running.workspace?.core.playTimeline.activeStatus).toBe("running");
    const coreStamp = running.workspace?.stamp.coreRevision;
    const built = readCore.mock.calls.length;
    let text = "";
    for (let i = 0; i < 10; i++) {
      const fragment = ` line${i}`;
      text += fragment;
      send(fragment);
      await vi.waitFor(async () => {
        const next = await read();
        expect(next.value?.events.at(-1)).toMatchObject({
          kind: "assistant",
          text,
        });
        expect(next.workspace?.stamp.coreRevision).toBe(coreStamp);
      });
    }
    expect(readCore.mock.calls.length).toBe(built);
    end();
    await generation;
    generation = undefined;
    const finished = await read();
    expect(finished.workspace?.core.playTimeline.activeStatus).toBe("ready");
    expect(finished.workspace?.core.freshContextReason).toBeUndefined();
    expect(finished.workspace?.core.recentCommand).toMatchObject({
      id: "first-exchange",
      status: "ready",
    });
    expect(readCore.mock.calls.length).toBeGreaterThan(built);

    generation = rpc({
      type: "play.chain.append",
      worldId,
      chainId: "first",
      exchangeId: "continue-exchange",
      playerText: "",
    });
    await vi.waitFor(() => expect(controller).toBeDefined());
    send("A continuation with no player action.");
    end();
    await generation;
    generation = undefined;
    const continued = await read();
    expect(continued.workspace?.core.recentCommand).toMatchObject({
      id: "continue-exchange",
      status: "ready",
    });
    expect(
      continued.workspace?.core.playTimeline.items.filter(
        (item) =>
          item.kind === "event" &&
          item.event.kind === "assistant" &&
          item.event.generationStart?.exchangeId === "continue-exchange",
      ),
    ).toHaveLength(1);
    expect(modelFetch).toHaveBeenCalledTimes(2);
  } finally {
    controller?.close();
    await generation?.catch(() => undefined);
    await runtime.images.close();
    readCore.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

test("a cold play observation displays an open world revision without attempting a play mutation", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-workspace-revision-"));
  const options = {
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
  };
  const runtime = new V1Runtime(options);
  let reopened: V1Runtime | undefined;
  try {
    await runtime.initialize();
    const rpc = async <T>(request: V1Request) =>
      (await runtime.handle(request)).result as T;
    const { localId: packageId } = await rpc<{ localId: string }>({
      type: "content.create-sample",
      locale: "en",
    });
    const {
      world: { worldId },
    } = await rpc<{ world: { worldId: string } }>({
      type: "world.create",
      operationId: "revision-world",
      packageId,
    });
    await rpc({ type: "world.revision.open", worldId });
    reopened = new V1Runtime(options);
    await reopened.initialize();
    const observation = await reopened.readConversation({
      kind: "play",
      id: worldId,
    });
    expect(observation.kind).toBe("play");
    if (observation.kind !== "play") throw Error("Expected play observation");
    expect(observation.workspace?.core.worldRevision?.locked).toBe(true);
    expect(observation.workspace?.core.playTimeline.activeChainId).toBeNull();
  } finally {
    await reopened?.images.close();
    await runtime.images.close();
    await rm(root, { recursive: true, force: true });
  }
});
