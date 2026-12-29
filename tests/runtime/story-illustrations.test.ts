import { createReadStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type {
  ImageOperationView,
  ImageConnectionLibraryView,
} from "../../src/protocol/imageConnections.ts";
import type { MediaLibraryView } from "../../src/protocol/media.ts";
import {
  storyNarrativeMessageId,
  type StoryImageView,
} from "../../src/protocol/storyImages.ts";
import {
  parseV1Envelope,
  v1Protocol,
  type V1PlayCallChainView,
  type V1Request,
} from "../../src/protocol/v1.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC";
const fence = String.fromCharCode(96).repeat(3);
const narrative = "旧场景\n\n" + fence + "image-proposal\n石桥\n" + fence;
const roots: string[] = [];
const runtimes: V1Runtime[] = [];
afterEach(async () => {
  await Promise.allSettled(
    runtimes.splice(0).map((runtime) => runtime.images.close()),
  );
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
async function setup(fetch: typeof globalThis.fetch, root?: string) {
  if (!root) {
    root = await mkdtemp(join(tmpdir(), "narraeon-story-illustrations-"));
    roots.push(root);
  }
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
    modelFetch: fetch,
  });
  runtimes.push(runtime);
  await runtime.initialize();
  const command = async <T>(request: V1Request) =>
    (
      await runtime.handle(
        parseV1Envelope({ protocol: v1Protocol, request }).request,
      )
    ).result as T;
  return { root, runtime, command };
}
async function prepare(command: Awaited<ReturnType<typeof setup>>["command"]) {
  const { localId: packageId } = await command<{ localId: string }>({
    type: "content.create",
  });
  const {
    world: { worldId },
  } = await command<{ world: { worldId: string } }>({
    type: "world.create",
    packageId,
    operationId: "story-world",
  });
  await command({
    type: "model.save",
    connection: {
      name: "Story text",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "https://text.invalid/v1",
      apiKey: "test-only",
      modelId: "mock-text",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  const { selectedConnectionId: connectionId } =
    await command<ImageConnectionLibraryView>({
      type: "image.connections.save",
      connection: {
        name: "Story image",
        provider: "openai_images",
        baseUrl: "https://image.invalid/v1",
        model: "mock-image",
        apiKey: "test-only",
      },
    });
  return { worldId, connectionId: connectionId! };
}
function textResponse() {
  return new Response(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content: narrative } }] }) +
      "\n\ndata: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } },
  );
}
async function narrate(
  command: Awaited<ReturnType<typeof setup>>["command"],
  worldId: string,
  id: string,
) {
  const chain = await command<V1PlayCallChainView>({
    type: "play.chain.start",
    worldId,
    chainId: id,
    exchangeId: id + "-send",
    playerText: "看看。",
  });
  const event = chain.events.findLast(
    (event) => event.kind === "assistant" && event.committedHead !== undefined,
  );
  if (event?.kind !== "assistant")
    throw new Error("Fixture did not commit narrative");
  return {
    head: event.committedHead!,
    target: {
      messageId: storyNarrativeMessageId(event.committedHead)!,
      blockStart: narrative.indexOf(fence),
    },
  };
}
async function untilImage(
  command: Awaited<ReturnType<typeof setup>>["command"],
  operationId: string,
  status: ImageOperationView["status"],
) {
  await expect
    .poll(
      async () =>
        (
          await command<ImageOperationView>({
            type: "image.operation.read",
            operationId,
          })
        ).status,
      { timeout: 5000, interval: 10 },
    )
    .toBe(status);
}
test("a paid proposal is recoverable after restart/local storage failure; fork and archive carry only committed attachments", async () => {
  let submissions = 0;
  const secondGate = Promise.withResolvers<void>();
  const fetch: typeof globalThis.fetch = async (url) => {
    if (new Request(url).url.includes("text.invalid")) return textResponse();
    submissions++;
    if (submissions === 2) await secondGate.promise;
    return Response.json({ data: [{ b64_json: png }] });
  };
  const first = await setup(fetch);
  const { worldId, connectionId } = await prepare(first.command);
  const original = await narrate(first.command, worldId, "first");
  const generate = {
    type: "story-image.start",
    worldId,
    target: original.target,
    operationId: "picture-first",
    connectionId,
    prompt: "石桥",
  } as const;
  const initial = await first.command<StoryImageView>(generate);
  expect(initial).toMatchObject({ status: "running" });
  await first.command(generate);
  await untilImage(first.command, generate.operationId, "succeeded");
  expect(submissions).toBe(1);
  await first.runtime.images.close();

  // Same data root, fresh Runtime: no provider resubmission.
  const restarted = await setup(fetch, first.root);
  const command = restarted.command;
  expect(
    await command<StoryImageView[]>({ type: "story-image.list", worldId }),
  ).toEqual([
    expect.objectContaining({
      status: "succeeded",
      operationId: generate.operationId,
    }),
  ]);
  const finish = {
    type: "story-image.finish",
    worldId,
    target: original.target,
    operationId: generate.operationId,
  } as const;
  const failOnce = vi
    .spyOn(restarted.runtime.media, "add")
    .mockRejectedValueOnce(new Error("Simulated unavailable local storage"));
  expect(await command(finish)).toMatchObject({
    status: "succeeded",
    attachmentError: "Simulated unavailable local storage",
  });
  failOnce.mockRestore();
  const completed = await command<StoryImageView>(finish);
  expect(completed).toHaveProperty("assetId");
  expect(await command(finish)).toEqual(completed);
  expect(await command(generate)).toEqual(completed);
  expect(
    (await command<{ head: string }>({ type: "world.read", worldId })).head,
  ).toBe(original.head);
  expect(submissions).toBe(1);
  const assetId = "assetId" in completed ? completed.assetId : "";
  expect(assetId).not.toBe("");
  const before = await command<MediaLibraryView>({
    type: "media.list",
    owner: { kind: "world", id: worldId },
  });
  expect(before.assets).toEqual([
    expect.objectContaining({ id: assetId, retired: false }),
  ]);

  const later = await narrate(command, worldId, "second");
  const late = {
    type: "story-image.start",
    worldId,
    target: later.target,
    operationId: "picture-late",
    connectionId,
    prompt: "稍后石桥",
  } as const;
  try {
    await command(late);
    await expect.poll(() => submissions).toBe(2);
    const fork = await command<{ world: { worldId: string } }>({
      type: "world.derive",
      sourceWorldId: worldId,
      sourceHead: later.head,
      operationId: "fork-with-images",
    });
    expect(
      await command<StoryImageView[]>({
        type: "story-image.list",
        worldId: fork.world.worldId,
      }),
    ).toEqual([completed]);
    const forkAsset = await command<MediaLibraryView>({
      type: "media.list",
      owner: { kind: "world", id: fork.world.worldId },
    });
    expect(forkAsset.assets[0]?.id).toBe(assetId);

    await restarted.runtime.worldArchives.exportWorld({
      worldId,
      operationId: "illustration-export",
    });
    const zip = join(
      first.root,
      "world-archives",
      "exports",
      "illustration-export",
      "archive.zip",
    );
    const targetRuntime = await setup(() => {
      throw new Error("Portable archive must not call a model");
    });
    const upload = await targetRuntime.runtime.worldArchives.upload(
      createReadStream(zip),
    );
    const imported = await targetRuntime.runtime.worldArchives.importWorld({
      operationId: "illustration-import",
      ...upload,
    });
    const importedId = imported.world.worldId;
    expect(
      await targetRuntime.command<StoryImageView[]>({
        type: "story-image.list",
        worldId: importedId,
      }),
    ).toEqual([completed]);
    const importAssets = await targetRuntime.command<MediaLibraryView>({
      type: "media.list",
      owner: { kind: "world", id: importedId },
    });
    expect(importAssets.assets[0]?.id).toBe(assetId);
    const opened = await targetRuntime.runtime.media.open(
      "world",
      importedId,
      assetId,
    );
    expect(opened).toBeDefined();
    const parts: Buffer[] = [];
    for await (const bytes of opened!.stream as AsyncIterable<Uint8Array>)
      parts.push(Buffer.from(bytes));
    expect(Buffer.concat(parts).toString("base64")).toBe(png);

    const worlds = new FileNativeWorldStore(first.root);
    await worlds.rewindPlayerRevision(worldId, original.head);
    secondGate.resolve();
    await untilImage(command, late.operationId, "succeeded");
    await expect(
      command({
        type: "story-image.finish",
        worldId,
        target: later.target,
        operationId: late.operationId,
      }),
    ).rejects.toThrow(/committed passage/u);
    expect(
      await command<StoryImageView[]>({ type: "story-image.list", worldId }),
    ).toEqual([completed]);
    await worlds.rewindPlayerRevision(worldId, "genesis");
    expect(
      await command<StoryImageView[]>({ type: "story-image.list", worldId }),
    ).toEqual([]);
    expect(
      (
        await command<MediaLibraryView>({
          type: "media.list",
          owner: { kind: "world", id: worldId },
        })
      ).assets[0],
    ).toMatchObject({ id: assetId, retired: true });
    // Fork and imported world are independent, with retained image still active.
    expect(
      (
        await command<MediaLibraryView>({
          type: "media.list",
          owner: { kind: "world", id: fork.world.worldId },
        })
      ).assets[0]?.retired,
    ).toBe(false);
    expect(submissions).toBe(2);
  } finally {
    secondGate.resolve();
  }
});
test("an unknown provider outcome never dispatches again until explicit replacement; uncommitted proposal is rejected", async () => {
  let submissions = 0;
  const fetch: typeof globalThis.fetch = (url) => {
    if (new Request(url).url.includes("text.invalid"))
      return Promise.resolve(textResponse());
    submissions++;
    return Promise.resolve(
      submissions === 1
        ? new Response(null, { status: 503 })
        : Response.json({ data: [{ b64_json: png }] }),
    );
  };
  const { command } = await setup(fetch);
  const { worldId, connectionId } = await prepare(command);
  const original = await narrate(command, worldId, "first");
  const generate = {
    type: "story-image.start",
    worldId,
    target: original.target,
    operationId: "unknown-picture",
    connectionId,
    prompt: "桥",
  } as const;
  await expect(
    command({ ...generate, target: { ...generate.target, blockStart: 0 } }),
  ).rejects.toThrow(/committed passage/u);
  expect(submissions).toBe(0);
  await command(generate);
  await untilImage(command, generate.operationId, "unknown");
  expect(
    await command({
      type: "story-image.resume",
      worldId,
      target: original.target,
      operationId: generate.operationId,
    }),
  ).toMatchObject({ status: "unknown" });
  await expect(
    command({ ...generate, operationId: "new-picture" }),
  ).rejects.toThrow(/original illustration/u);
  expect(submissions).toBe(1);
  await command({
    ...generate,
    operationId: "new-picture",
    replaceOperationId: generate.operationId,
  });
  await untilImage(command, "new-picture", "succeeded");
  await command({
    type: "story-image.finish",
    worldId,
    target: original.target,
    operationId: "new-picture",
  });
  expect(submissions).toBe(2);
});
