import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type {
  ImageOperationView,
  ImageConnectionLibraryView,
} from "../../src/protocol/imageConnections.ts";
import {
  maxMediaIndexBytes,
  type MediaAssetView,
  type MediaLibraryView,
} from "../../src/protocol/media.ts";
import { readStoryImageAttachments } from "../../src/runtime/image/StoryImageAttachments.ts";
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
const narrative = "旧场景\n\n![石桥](@img-story)";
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
    messageId: storyNarrativeMessageId(event.committedHead)!,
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
test("manual illustration shares a planned media identity across history, fork and ZIP; rewinding removes the association only", async () => {
  let submissions = 0;
  const gate = Promise.withResolvers<void>();
  const fetch: typeof globalThis.fetch = async (url) => {
    if (new Request(url).url.includes("text.invalid")) return textResponse();
    submissions++;
    await gate.promise;
    return Response.json({ data: [{ b64_json: png }] });
  };
  const first = await setup(fetch);
  const { worldId, connectionId } = await prepare(first.command);
  const command = first.command;
  const owner = { kind: "world", id: worldId } as const;
  const asset = await command<MediaAssetView>({
    type: "media.propose",
    owner,
    ref: "img-story",
    title: "石桥",
    description: "旧城石桥",
    prompt: "清晨的石桥",
  });
  expect(asset.state).toBe("planned");
  expect(submissions).toBe(0);
  const original = await narrate(command, worldId, "first");
  const attach = {
    type: "story-image.attach",
    worldId,
    messageId: original.messageId,
    assetId: asset.id,
  } as const;
  const firstRecord = await command<StoryImageView>(attach);
  expect(firstRecord).toEqual({
    messageId: original.messageId,
    assetId: asset.id,
  });
  expect(await command(attach)).toEqual(firstRecord);
  const later = await narrate(command, worldId, "second");
  const secondRecord = await command<StoryImageView>({
    ...attach,
    messageId: later.messageId,
  });
  expect(await command({ type: "story-image.list", worldId })).toEqual([
    firstRecord,
    secondRecord,
  ]);
  expect(submissions).toBe(0);
  const generation = {
    type: "media.generate.start",
    owner,
    id: asset.id,
    operationId: "shared-picture",
    connectionId,
    prompt: "清晨的石桥",
  } as const;
  try {
    await command(generation);
    await expect.poll(() => submissions).toBe(1);
    const fork = await command<{ world: { worldId: string } }>({
      type: "world.derive",
      sourceWorldId: worldId,
      sourceHead: later.head,
      operationId: "fork-with-images",
    });
    expect(
      await command({ type: "story-image.list", worldId: fork.world.worldId }),
    ).toEqual([firstRecord, secondRecord]);
    const forkAsset = (
      await command<MediaLibraryView>({
        type: "media.list",
        owner: { kind: "world", id: fork.world.worldId },
      })
    ).assets[0];
    expect(forkAsset).toMatchObject({
      id: asset.id,
      ref: asset.ref,
      state: "planned",
      retired: false,
    });
    expect(forkAsset).not.toHaveProperty("generationBinding");
    expect(forkAsset).not.toHaveProperty("generation");

    const worlds = new FileNativeWorldStore(first.root);
    await worlds.rewindPlayerRevision(worldId, original.head);
    expect(await command({ type: "story-image.list", worldId })).toEqual([
      firstRecord,
    ]);
    gate.resolve();
    await untilImage(command, generation.operationId, "succeeded");
    const completed = await command<MediaAssetView>({
      type: "media.generate.finish",
      owner,
      id: asset.id,
      operationId: generation.operationId,
    });
    expect(completed).toMatchObject({
      id: asset.id,
      ref: asset.ref,
      state: "ready",
      retired: false,
    });
    expect(await command({ type: "story-image.list", worldId })).toEqual([
      firstRecord,
    ]);
    expect(
      (await command<{ head: string }>({ type: "world.read", worldId })).head,
    ).toBe(original.head);
    await first.runtime.images.close();
    const restarted = await setup(fetch, first.root);
    expect(
      await restarted.command({ type: "story-image.list", worldId }),
    ).toEqual([firstRecord]);
    expect(submissions).toBe(1);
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
      await targetRuntime.command({
        type: "story-image.list",
        worldId: importedId,
      }),
    ).toEqual([firstRecord]);
    const copied = (
      await targetRuntime.command<MediaLibraryView>({
        type: "media.list",
        owner: { kind: "world", id: importedId },
      })
    ).assets[0];
    expect(copied).toMatchObject({
      id: asset.id,
      ref: asset.ref,
      state: "ready",
    });
    const opened = await targetRuntime.runtime.media.open(
      "world",
      importedId,
      asset.id,
    );
    const parts: Buffer[] = [];
    for await (const bytes of opened!.stream as AsyncIterable<Uint8Array>)
      parts.push(Buffer.from(bytes));
    expect(Buffer.concat(parts).toString("base64")).toBe(png);
    await worlds.rewindPlayerRevision(worldId, "genesis");
    expect(
      await restarted.command({ type: "story-image.list", worldId }),
    ).toEqual([]);
    const retained = (
      await restarted.command<MediaLibraryView>({ type: "media.list", owner })
    ).assets[0];
    expect(retained).toMatchObject({
      id: asset.id,
      state: "ready",
      retired: false,
    });
    expect(submissions).toBe(1);
  } finally {
    gate.resolve();
  }
});

test("manual association cannot bind an uncommitted passage or a missing asset, and never calls the image provider", async () => {
  let submissions = 0;
  const fetch: typeof globalThis.fetch = (url) => {
    if (new Request(url).url.includes("text.invalid"))
      return Promise.resolve(textResponse());
    submissions++;
    return Promise.resolve(Response.json({ data: [{ b64_json: png }] }));
  };
  const { command } = await setup(fetch);
  const { worldId } = await prepare(command);
  const owner = { kind: "world", id: worldId } as const;
  const asset = await command<MediaAssetView>({
    type: "media.propose",
    owner,
    ref: "img-story",
    title: "桥",
    description: "桥",
    prompt: "桥",
  });
  const attach = {
    type: "story-image.attach",
    worldId,
    messageId: "message.999.1.narrator",
    assetId: asset.id,
  } as const;
  await expect(command(attach)).rejects.toThrow(/story passage/u);
  const original = await narrate(command, worldId, "first");
  await expect(
    command({ ...attach, messageId: original.messageId, assetId: "unknown" }),
  ).rejects.toThrow(/selected image/u);
  expect(await command({ type: "story-image.list", worldId })).toEqual([]);
  expect(submissions).toBe(0);
});

test("oversized story illustration manifests are rejected before parsing", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-illustration-limit-"));
  roots.push(root);
  await mkdir(join(root, "media"));
  const path = join(root, "media", "story-illustrations.json");
  await writeFile(path, '{"version":1,"entries":[]}');
  await truncate(path, maxMediaIndexBytes + 1);
  await expect(readStoryImageAttachments(root)).rejects.toThrow(
    "Invalid story illustration manifest",
  );
});
