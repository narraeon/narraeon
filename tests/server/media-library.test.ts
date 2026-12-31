import { createZip } from "../support/createZip.ts";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import type { FastifyInstance } from "fastify";
import type {
  ImageConnectionLibraryView,
  ImageOperationView,
} from "../../src/protocol/imageConnections.ts";
import { MediaStore } from "../../src/runtime/image/MediaStore.ts";
import { proposeMediaAsset } from "../../src/runtime/image/MediaLibrary.ts";
import type {
  MediaAssetView,
  MediaLibraryView,
  MediaOwner,
} from "../../src/protocol/media.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { createServer } from "../../src/server/createServer.ts";
import {
  backgroundPath,
  imageId,
} from "../../src/runtime/image/BackgroundFiles.ts";
import { v1Protocol, type V1Request } from "../../src/protocol/v1.ts";

const roots: string[] = [];
const servers: FastifyInstance[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
function png(side: number, color: number) {
  function chunk(name: string, body: Buffer) {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length);
    out.write(name, 4, 4, "ascii");
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
    return out;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const pixels = Buffer.alloc(side * (1 + 3 * side), color);
  for (let row = 0; row < side; row++) pixels[row * (1 + 3 * side)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(pixels, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
async function setup(root?: string, modelFetch?: typeof fetch) {
  if (!root) {
    root = await mkdtemp(join(tmpdir(), "narraeon-managed-media-"));
    roots.push(root);
  }
  const staticRoot = join(root, "static");
  await mkdir(staticRoot, { recursive: true });
  await writeFile(join(staticRoot, "index.html"), "<main>Narraeon</main>");
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
    modelFetch:
      modelFetch ??
      (() => {
        throw new Error("Unexpected provider call");
      }),
  });
  await runtime.initialize();
  const server = await createServer({
    runtime,
    staticRoot,
    port: 3000,
    logger: false,
  });
  server.addHook("onClose", () => runtime.images.close());
  servers.push(server);
  const submit = (request: V1Request) =>
    server.inject({
      authority: "127.0.0.1:3000",
      method: "POST",
      url: "/api/runtime/v1",
      payload: { protocol: v1Protocol, request },
    });
  async function command<T>(request: V1Request): Promise<T> {
    const r = await submit(request);
    expect(r.statusCode, r.body.slice(0, 500)).toBe(200);
    return r.json<{ result: T }>().result;
  }
  const get = (path: string) => server.inject(`http://127.0.0.1:3000${path}`);
  const add = (owner: MediaOwner, bytes: Buffer, title: string, ref?: string) =>
    command<Extract<MediaAssetView, { state: "ready" }>>({
      type: "media.add",
      owner,
      title,
      description: "Portable picture",
      source: { kind: "upload", base64: bytes.toString("base64") },
      ...(ref === undefined ? {} : { ref }),
    });
  return { root, runtime, server, submit, command, get, add };
}
test("managed pictures persist immutable identities outside package JSON and world head, with retired historical bytes", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const p = { kind: "package" as const, id: localId };
  const bytes = png(3, 61),
    a = await f.add(p, bytes, "Window", "img-window");
  expect(a).toMatchObject({
    width: 3,
    height: 3,
    ref: "img-window",
    retired: false,
    blobId: imageId(bytes),
  });
  expect(a.id).not.toBe(a.ref);
  const path = join(f.root, "content/packages", localId);
  expect(await readFile(join(path, "current-tree.json"), "utf8")).not.toContain(
    bytes.toString("base64"),
  );
  expect((await stat(join(path, "media/blobs", a.blobId))).size).toBe(
    bytes.length,
  );
  const forbidden = await f.submit({
    type: "media.add",
    owner: p,
    title: "collision",
    ref: "current-situation",
    source: { kind: "upload", base64: bytes.toString("base64") },
  });
  expect(forbidden.statusCode).toBe(400);
  await f.command({
    type: "media.visual-style.set",
    owner: p,
    visualStyle: "Watercolor",
  });
  const { world } = await f.command<{ world: { worldId: string } }>({
    type: "world.create",
    operationId: "media-world",
    packageId: localId,
  });
  const owner = { kind: "world" as const, id: world.worldId };
  const current = await f.command<{ head: string }>({
    type: "world.read",
    worldId: owner.id,
  });
  const inherited = await f.command<MediaLibraryView>({
    type: "media.list",
    owner,
  });
  expect(inherited.visualStyle).toBe("Watercolor");
  expect(inherited.assets[0]?.id).toBe(a.id);
  const changed = await f.command<Extract<MediaAssetView, { state: "ready" }>>({
    type: "media.update",
    owner,
    id: a.id,
    title: "Renamed",
    description: "new description",
    focalPoint: { x: 0.2, y: 0.8 },
    retired: true,
  });
  expect(changed).toMatchObject({
    id: a.id,
    ref: a.ref,
    title: "Renamed",
    retired: true,
  });
  expect((await f.get(changed.assetUrl)).rawPayload).toEqual(bytes);
  const b = await f.add(owner, png(2, 80), "Next picture");
  expect(b.ref).toBe("img");
  expect(b.ref).not.toBe(b.id);
  const duplicate = await f.submit({
    type: "media.add",
    owner,
    title: "reuse",
    ref: a.ref,
    source: { kind: "upload", base64: bytes.toString("base64") },
  });
  expect(duplicate.statusCode).toBe(400);
  expect(
    (
      await f.command<{ head: string }>({
        type: "world.read",
        worldId: owner.id,
      })
    ).head,
  ).toBe(current.head);
  expect(
    (await f.command<MediaLibraryView>({ type: "media.list", owner: p }))
      .assets[0],
  ).toMatchObject({ title: "Window", retired: false });
  const invalid = await f.submit({
    type: "media.update",
    owner,
    id: a.id,
    focalPoint: { x: 2, y: 0 },
  });
  expect(invalid.statusCode).toBe(400);
  const oversized = png(1, 10);
  oversized.writeUInt32BE(100_000, 16);
  oversized.writeUInt32BE(100_000, 20);
  oversized.writeUInt32BE(crc32(oversized.subarray(12, 29)), 29);
  const rejected = await f.submit({
    type: "media.add",
    owner,
    title: "Oversized image",
    source: { kind: "upload", base64: oversized.toString("base64") },
  });
  expect(rejected.statusCode).toBe(400);
});

test(
  "streaming content ZIP roundtrips a gallery larger than the old text/JSON limit",
  { timeout: 60_000 },
  async () => {
    const f = await setup();
    const { localId } = await f.command<{ localId: string }>({
      type: "content.create",
    });
    const owner = { kind: "package" as const, id: localId };
    // Three independently imported 12+ MiB files exceed the prior 32 MiB package limit.
    const first = await f.add(owner, png(2050, 12), "First");
    await f.add(owner, png(2050, 13), "Second");
    await f.add(owner, png(2050, 14), "Third");
    const metadata = await f.command<{ archiveId: string; bytes: number }>({
      type: "content.archive.export",
      packageId: localId,
    });
    expect(metadata.bytes).toBeGreaterThan(32 * 1024 * 1024);
    const path = `/api/runtime/v1/content-archives/${metadata.archiveId}`;
    expect((await f.get(`${path}/check`)).statusCode).toBe(204);
    const download = await f.get(path);
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.length).toBe(metadata.bytes);
    const imported = await f.server.inject({
      authority: "127.0.0.1:3000",
      method: "POST",
      url: "/api/runtime/v1/content-archives?title=Imported",
      headers: { "content-type": "application/zip" },
      payload: download.rawPayload,
    });
    expect(imported.statusCode, imported.body.slice(0, 500)).toBe(200);
    const newOwner = {
      kind: "package" as const,
      id: imported.json<{ localId: string }>().localId,
    };
    const list = await f.command<MediaLibraryView>({
      type: "media.list",
      owner: newOwner,
    });
    expect(list.assets.map((x) => x.id)).toContain(first.id);
    expect(list.assets.length).toBe(3);
    // Compare every byte without Vitest's per-element deep equality over 12+ MiB.
    expect(
      (await f.get(list.assets[0]!.assetUrl!)).rawPayload.equals(png(2050, 12)),
    ).toBe(true);
    const persisted = await readFile(
      join(f.root, "content/packages", newOwner.id, "current-tree.json"),
      "utf8",
    );
    expect(persisted.length).toBeLessThan(1024 * 1024);
  },
);

test("cold legacy gallery migration preserves background identity, avatar alias and text, without binary JSON", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const old = join(f.root, "content/packages", localId, "current-tree.json");
  const contents = JSON.parse(await readFile(old, "utf8")) as {
    files: { path: string; contents: string; encoding?: string }[];
  };
  const bytes = png(2, 22),
    avatar = png(2, 32),
    hash = imageId(bytes);
  contents.files.push(
    {
      path: backgroundPath(hash, "Old background", "image/png"),
      contents: bytes.toString("base64"),
      encoding: "base64",
    },
    {
      path: "control/assets/avatars/Ada.png",
      contents: avatar.toString("base64"),
      encoding: "base64",
    },
    {
      path: "control/assets/avatars/Ada.gif",
      contents: "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
      encoding: "base64",
    },
  );
  await writeFile(old, JSON.stringify(contents));
  const cold = await setup(f.root);
  const owner = { kind: "package" as const, id: localId };
  const list = await cold.command<MediaLibraryView>({
    type: "media.list",
    owner,
  });
  expect(list.assets).toHaveLength(3);
  expect(list.assets.filter((a) => a.legacyAvatarName === "Ada")).toHaveLength(
    1,
  );
  const image = list.assets.find((a) => a.legacyBackgroundId === hash)!;
  expect((await cold.get(image.assetUrl!)).rawPayload).toEqual(bytes);
  expect(await readFile(old, "utf8")).not.toContain(bytes.toString("base64"));
  const restarted = await setup(f.root);
  expect(
    (
      await restarted.command<MediaLibraryView>({ type: "media.list", owner })
    ).assets.map((a) => a.id),
  ).toEqual(list.assets.map((a) => a.id));
});

test("legacy world background migration does not advance the world head", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const { world } = await f.command<{ world: { worldId: string } }>({
    type: "world.create",
    operationId: "old-background-world",
    packageId: localId,
  });
  const root = join(f.root, "worlds-file-native", world.worldId);
  const bytes = png(2, 31),
    hash = imageId(bytes);
  const path = join(
    root,
    backgroundPath(hash, "Legacy background", "image/png"),
  );
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  const cold = await setup(f.root);
  const owner = { kind: "world" as const, id: world.worldId };
  const before = await cold.command<{ head: string }>({
    type: "world.read",
    worldId: owner.id,
  });
  const assets = await cold.command<MediaLibraryView>({
    type: "media.list",
    owner,
  });
  const migrated = assets.assets.find((a) => a.legacyBackgroundId === hash)!;
  expect(migrated).toBeDefined();
  expect((await cold.get(migrated.assetUrl!)).rawPayload).toEqual(bytes);
  expect(await readFile(path)).toEqual(bytes);
  expect(
    (
      await cold.command<{ head: string }>({
        type: "world.read",
        worldId: owner.id,
      })
    ).head,
  ).toBe(before.head);
});

test("stream package import retains legacy ./ path normalization but rejects duplicate and parent paths", async () => {
  const f = await setup();
  const rezip = createZip([
    { path: "./opening.md", contents: "A draft" },
    { path: "./control//blocks/world.md", contents: "# Setting" },
  ]);
  const legacy = await f.submit({
    type: "content.import",
    archiveBase64: rezip.toString("base64"),
    title: "Legacy transport",
  });
  expect(legacy.statusCode).toBe(200);
  const upload = (data: Buffer) =>
    f.server.inject({
      authority: "127.0.0.1:3000",
      method: "POST",
      url: "/api/runtime/v1/content-archives?title=Repacked",
      headers: { "content-type": "application/zip" },
      payload: data,
    });
  const imported = await upload(rezip);
  expect(imported.statusCode, imported.body).toBe(200);
  const pkg = await f.command<{ files: { path: string; contents: string }[] }>({
    type: "content.read",
    packageId: imported.json<{ localId: string }>().localId,
  });
  expect(pkg.files.map((x) => x.path)).toContain("opening.md");
  expect(pkg.files.map((x) => x.path)).toContain("control/blocks/world.md");
  for (const files of [
    [
      { path: "./opening.md", contents: "First" },
      { path: "opening.md", contents: "Duplicate" },
    ],
    [{ path: "world/../opening.md", contents: "Traversal" }],
  ]) {
    const denied = await upload(createZip(files));
    expect(denied.statusCode).toBe(400);
    expect(denied.json<{ error: { code: string } }>().error.code).toBe(
      "unsafe_path",
    );
  }
});

test("planned refs are valid document targets and survive independent package/world copies before one immutable fill", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const proposal = {
    type: "media.propose" as const,
    owner,
    ref: "night-market",
    title: "Night market",
    description: "Wet stalls under red lanterns",
    prompt: "Paint a market in rain",
    aspect: "3:2",
  };
  const planned = await f.command<MediaAssetView>(proposal);
  expect(planned).toMatchObject({
    state: "planned",
    ref: proposal.ref,
    title: proposal.title,
    description: proposal.description,
    prompt: proposal.prompt,
    aspect: "3:2",
  });
  expect(planned.assetUrl).toBeUndefined();
  expect(planned.blobId).toBeUndefined();
  expect((await f.submit(proposal)).statusCode).toBe(400);
  const p = await f.command<{
    treeRevision: string;
    files: { path: string; contents: string }[];
  }>({ type: "content.read", packageId: localId });
  const doc = {
    path: "world/market.yaml",
    contents: `$document:
  id: place.market
  ref: market
  title: The market
  summary: A market
  aliases: []
picture: { $ref: ${planned.id} }
`,
  };
  const edited = await f.command<{ status: string }>({
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: p.treeRevision,
    files: [...p.files, doc],
  });
  expect(edited.status).toBe("usable");
  const { archiveId } = await f.command<{ archiveId: string }>({
    type: "content.archive.export",
    packageId: localId,
  });
  const download = await f.get("/api/runtime/v1/content-archives/" + archiveId);
  expect(download.statusCode).toBe(200);
  const uploaded = await f.server.inject({
    authority: "127.0.0.1:3000",
    method: "POST",
    url: "/api/runtime/v1/content-archives?title=Planned",
    headers: { "content-type": "application/zip" },
    payload: download.rawPayload,
  });
  expect(uploaded.statusCode).toBe(200);
  const copiedOwner = {
    kind: "package" as const,
    id: uploaded.json<{ localId: string }>().localId,
  };
  expect(
    (
      await f.command<MediaLibraryView>({
        type: "media.list",
        owner: copiedOwner,
      })
    ).assets,
  ).toEqual([planned]);

  const { world } = await f.command<{ world: { worldId: string } }>({
    type: "world.create",
    operationId: "planned-world",
    packageId: localId,
  });
  const worldOwner = { kind: "world" as const, id: world.worldId };
  expect(
    (
      await f.command<MediaLibraryView>({
        type: "media.list",
        owner: worldOwner,
      })
    ).assets,
  ).toEqual([planned]);
  const { head } = await f.command<{ head: string }>({
    type: "world.read",
    worldId: world.worldId,
  });
  const fork = await f.command<{ world: { worldId: string } }>({
    type: "world.derive",
    sourceWorldId: world.worldId,
    sourceHead: head,
    operationId: "fork-planned",
  });
  expect(
    (
      await f.command<MediaLibraryView>({
        type: "media.list",
        owner: { kind: "world", id: fork.world.worldId },
      })
    ).assets,
  ).toEqual([planned]);
  const source = {
    kind: "upload" as const,
    base64: png(5, 120).toString("base64"),
  };
  const ready = await f.command<MediaAssetView>({
    type: "media.fill",
    owner: worldOwner,
    id: planned.id,
    source,
  });
  expect(ready).toMatchObject({
    state: "ready",
    id: planned.id,
    ref: planned.ref,
    title: planned.title,
    description: planned.description,
    prompt: planned.prompt,
    aspect: planned.aspect,
  });
  expect((await f.get(ready.assetUrl!)).rawPayload).toEqual(png(5, 120));
  expect(
    await f.command({
      type: "media.fill",
      owner: worldOwner,
      id: planned.id,
      source,
    }),
  ).toEqual(ready);
  expect(
    (
      await f.submit({
        type: "media.fill",
        owner: worldOwner,
        id: planned.id,
        source: { kind: "upload", base64: png(1, 0).toString("base64") },
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await f.command<{ head: string }>({
        type: "world.read",
        worldId: world.worldId,
      })
    ).head,
  ).toBe(head);
  expect(
    (await f.command<MediaLibraryView>({ type: "media.list", owner })).assets,
  ).toEqual([planned]);
  await rm(
    join(
      f.root,
      "worlds-file-native",
      world.worldId,
      "media/blobs",
      ready.blobId!,
    ),
  );
  expect(
    (
      await f.submit({
        type: "world.derive",
        sourceWorldId: world.worldId,
        sourceHead: head,
        operationId: "bad-media-fork",
      })
    ).statusCode,
  ).not.toBe(200);
  expect(
    (
      await f.submit({
        type: "world.archive.export",
        worldId: world.worldId,
        operationId: "bad-media-export",
      })
    ).statusCode,
  ).not.toBe(200);
});

test("one paid asset-bound generation survives a restart and copies forget the pending operation", async () => {
  const gate = Promise.withResolvers<void>();
  let calls = 0;
  const f = await setup(undefined, async (url, options) => {
    const request = new Request(url, options);
    expect(request.url).toContain("/images/generations");
    expect(await request.json()).toMatchObject({
      prompt: "Exact player-approved prompt",
    });
    calls++;
    await gate.promise;
    return Response.json({
      data: [{ b64_json: png(4, 82).toString("base64") }],
    });
  });
  try {
    const { localId } = await f.command<{ localId: string }>({
      type: "content.create",
    });
    const owner = { kind: "package" as const, id: localId };
    const asset = await f.command<MediaAssetView>({
      type: "media.propose",
      owner,
      title: "Copper tower",
      description: "Tower",
      prompt: "Paint a copper tower",
      ref: "tower-picture",
    });
    expect(calls).toBe(0);
    const start = {
      type: "media.generate.start" as const,
      owner,
      id: asset.id,
      operationId: "asset-order",
      connectionId: "missing",
      prompt: "Exact player-approved prompt",
    };
    expect((await f.submit(start)).statusCode).toBe(400);
    const noOrder = (
      await f.command<MediaLibraryView>({ type: "media.list", owner })
    ).assets[0]!;
    expect(noOrder.state).toBe("planned");
    expect(noOrder).not.toHaveProperty("generationBinding");
    expect(calls).toBe(0);
    const { selectedConnectionId } =
      await f.command<ImageConnectionLibraryView>({
        type: "image.connections.save",
        connection: {
          name: "Mock",
          provider: "openai_images",
          model: "fixture",
          baseUrl: "https://example.test/v1",
          apiKey: "fixture",
        },
      });
    const confirmed = { ...start, connectionId: selectedConnectionId! };
    const first = await f.command<MediaAssetView>(confirmed);
    expect(first).toMatchObject({
      state: "planned",
      generation: { operationId: confirmed.operationId, status: "running" },
    });
    expect(await f.command(confirmed)).toEqual(first);
    expect(
      (await f.submit({ ...confirmed, operationId: "other-attempt" }))
        .statusCode,
    ).toBe(400);
    const { localId: copyId } = await f.command<{ localId: string }>({
      type: "content.copy",
      packageId: localId,
    });
    const copied = (
      await f.command<MediaLibraryView>({
        type: "media.list",
        owner: { kind: "package", id: copyId },
      })
    ).assets[0]!;
    expect(copied).toEqual(asset);
    const changes: boolean[] = [];
    const unsubscribe = f.runtime.subscribeConversation(
      { kind: "setting", id: localId },
      (durable) => changes.push(durable),
    );
    try {
      // Simulate closing the dialog: never call media.list or finish. Only
      // inspect persisted data, so the server's completion must fill itself.
      gate.resolve();
      const persisted = new MediaStore(
        join(f.root, "content/packages", localId),
      );
      await expect
        .poll(async () => (await persisted.read()).assets[0]?.state, {
          timeout: 6000,
        })
        .toBe("ready");
      await expect.poll(() => changes, { timeout: 6000 }).toEqual([true]);
    } finally {
      unsubscribe();
    }
    await f.server.close();
    const cold = await setup(f.root);
    const completed = await cold.command<MediaAssetView>({
      type: "media.generate.finish",
      owner,
      id: asset.id,
      operationId: "asset-order",
    });
    expect(completed).toMatchObject({
      state: "ready",
      id: asset.id,
      ref: asset.ref,
      generatedOperationId: "asset-order",
    });
    expect((await cold.get(completed.assetUrl!)).rawPayload).toEqual(
      png(4, 82),
    );
    expect(
      await cold.command({
        type: "media.generate.finish",
        owner,
        id: asset.id,
        operationId: "asset-order",
      }),
    ).toEqual(completed);
    expect(calls).toBe(1);
  } finally {
    gate.resolve();
  }
});

test("unrelated broken document refs do not prevent media proposals; retry of the same tool identity is exact", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const pkg = await f.command<{
    treeRevision: string;
    files: { path: string; contents: string }[];
  }>({ type: "content.read", packageId: localId });
  const broken = (id: string) => ({
    path: "world/" + id + ".yaml",
    contents: `$document:
  id: ${id}
  ref: duplicate
  title: Duplicate
  summary: duplicate
  aliases: []
`,
  });
  await f.command({
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: pkg.treeRevision,
    files: [...pkg.files, broken("doc-a"), broken("doc-b")],
  });
  const proposal = {
    type: "media.propose" as const,
    owner,
    ref: "photo",
    title: "Photo",
    description: "A quiet lake",
    prompt: "Draw a quiet lake",
  };
  await f.command(proposal);
  expect((await f.submit({ ...proposal, ref: "duplicate" })).statusCode).toBe(
    400,
  );
  // Simulate crash between metadata write and committed tool receipt using the
  // same persistent operation identity.
  const store = new MediaStore(join(f.root, "content/packages", localId));
  const input = {
    ref: "photo-b",
    title: "Second",
    description: "Dusk",
    prompt: "Draw dusk",
  };
  const first = await store.propose(input, () => undefined, "stable-tool-key");
  expect(
    await store.propose(input, () => undefined, "stable-tool-key"),
  ).toEqual(first);
  await expect(
    store.propose(
      { ...input, prompt: "different" },
      () => undefined,
      "stable-tool-key",
    ),
  ).rejects.toThrow(/different arguments/u);
});

test("manual image allocation respects a saved revision draft without complex locking", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const { world } = await f.command<{ world: { worldId: string } }>({
    type: "world.create",
    packageId: localId,
    operationId: "draft-gallery",
  });
  const worldId = world.worldId;
  const owner = { kind: "world" as const, id: worldId };
  const { epoch } = await f.command<{
    epoch: {
      epochId: string;
      revision: string;
      files: { path: string; contents: string }[];
    };
  }>({ type: "world.revision.open", worldId });
  await f.command({
    type: "world.revision.files.replace",
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: [
      ...epoch.files,
      {
        path: "state/draft.yaml",
        contents: `$document:
  id: draft
  ref: img
  title: Draft
  summary: Draft
  aliases: []
body: Draft
`,
      },
    ],
  });
  const proposal = {
    type: "media.propose" as const,
    owner,
    title: "Planned",
    description: "Forest",
    prompt: "Draw a forest",
  };
  expect((await f.submit({ ...proposal, ref: "img" })).statusCode).toBe(400);
  const planned = await f.command<MediaAssetView>(proposal);
  expect(planned.ref).toBe("img-2");
  const ready = await f.add(owner, png(3, 3), "Another");
  expect(ready.ref).toBe("img-3");
});

test("unknown asset-bound order never starts another operation without explicit confirmation", async () => {
  let attempts = 0;
  const f = await setup(undefined, () => {
    attempts++;
    return Promise.reject(new TypeError("synthetic disconnected provider"));
  });
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const image = await f.command<MediaAssetView>({
    type: "media.propose",
    owner,
    title: "Placeholder",
    description: "Sea",
    prompt: "Draw the sea",
    ref: "sea",
  });
  const { selectedConnectionId } = await f.command<ImageConnectionLibraryView>({
    type: "image.connections.save",
    connection: {
      name: "Mock",
      provider: "openai_images",
      model: "fixture",
      baseUrl: "https://example.test/v1",
      apiKey: "fixture",
    },
  });
  const start = {
    type: "media.generate.start" as const,
    owner,
    id: image.id,
    operationId: "unknown-one",
    connectionId: selectedConnectionId!,
    prompt: "Draw the sea",
  };
  await f.command(start);
  await expect
    .poll(
      async () => {
        const list = await f.command<MediaLibraryView>({
          type: "media.list",
          owner,
        });
        return list.assets[0]?.state === "planned"
          ? list.assets[0].generation?.status
          : undefined;
      },
      { timeout: 6000 },
    )
    .toBe("unknown");
  const cold = await setup(f.root, () => {
    attempts++;
    return Promise.reject(new TypeError("synthetic disconnected provider"));
  });
  await cold.command(start);
  await cold.command({
    type: "media.generate.resume",
    owner,
    id: image.id,
    operationId: "unknown-one",
  });
  expect(
    (await cold.submit({ ...start, operationId: "unknown-two" })).statusCode,
  ).toBe(400);
  expect(
    (
      await cold.submit({
        type: "media.generate.finish",
        owner,
        id: image.id,
        operationId: "unknown-one",
      })
    ).statusCode,
  ).toBe(400);
  expect(attempts).toBe(1);
  await cold.command({
    ...start,
    operationId: "unknown-two",
    replaceOperationId: "unknown-one",
  });
  await expect.poll(() => attempts, { timeout: 6000 }).toBe(2);
  expect(
    (
      await cold.submit({
        type: "media.generate.finish",
        owner,
        id: image.id,
        operationId: "unknown-one",
      })
    ).statusCode,
  ).toBe(400);
});

test("a cold unrecorded asset binding can change connection and prompt without an extra provider call", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const planned = await f.command<MediaAssetView>({
    type: "media.propose",
    owner,
    ref: "quiet-garden",
    title: "Garden",
    description: "Quiet garden",
    prompt: "Paint the garden",
  });
  const saveConnection = async (name: string, baseUrl: string) =>
    (
      await f.command<ImageConnectionLibraryView>({
        type: "image.connections.save",
        connection: {
          name,
          provider: "openai_images",
          model: name,
          baseUrl,
          apiKey: "fixture",
        },
      })
    ).selectedConnectionId!;
  const previous = {
    operationId: "unrecorded-before-dispatch",
    connectionId: await saveConnection("old", "https://old.example.test/v1"),
    prompt: "Paint the garden",
  };
  const replacementConnection = await saveConnection(
    "new",
    "https://new.example.test/v1",
  );
  // Exact crash window: the owner association is durable, but no image
  // operation was recorded and no image provider was called.
  const store = new MediaStore(join(f.root, "content/packages", localId));
  await store.bindGeneration(planned.id, previous);
  await f.server.close();
  const requests: { url: string; body: unknown }[] = [];
  const cold = await setup(f.root, async (url, options) => {
    const request = new Request(url, options);
    requests.push({ url: request.url, body: await request.json() });
    return Response.json({
      data: [{ b64_json: png(2, 105).toString("base64") }],
    });
  });
  expect(
    (await cold.command<MediaLibraryView>({ type: "media.list", owner }))
      .assets[0],
  ).toMatchObject({
    state: "planned",
    id: planned.id,
    generation: { ...previous, status: "not_recorded" },
  });
  expect(requests).toEqual([]);
  const next = {
    type: "media.generate.start" as const,
    owner,
    id: planned.id,
    operationId: "unrecorded-replacement",
    connectionId: replacementConnection,
    prompt: "Paint the garden at dawn",
  };
  // The caller still must explicitly identify which binding to replace.
  expect((await cold.submit(next)).statusCode).toBe(400);
  expect(requests).toEqual([]);
  const replacement = { ...next, replaceOperationId: previous.operationId };
  await cold.command(replacement);
  await cold.command(replacement);
  await expect
    .poll(async () => (await store.read()).assets[0]?.state, { timeout: 6000 })
    .toBe("ready");
  const ready = (
    await cold.command<MediaLibraryView>({ type: "media.list", owner })
  ).assets[0]!;
  expect(ready).toMatchObject({
    id: planned.id,
    ref: planned.ref,
    state: "ready",
    generatedOperationId: replacement.operationId,
  });
  expect((await cold.get(ready.assetUrl!)).rawPayload).toEqual(png(2, 105));
  expect(
    await cold.command({
      type: "image.operation.read",
      operationId: previous.operationId,
    }),
  ).toBeNull();
  expect(
    (
      await cold.submit({
        type: "media.generate.resume",
        owner,
        id: planned.id,
        operationId: previous.operationId,
      })
    ).statusCode,
  ).toBe(400);
  expect(requests).toMatchObject([
    {
      url: "https://new.example.test/v1/images/generations",
      body: { model: "new", prompt: next.prompt },
    },
  ]);
});

test("cold gallery lazily fills a durable succeeded paid image without provider calls", async () => {
  let submissions = 0;
  const f = await setup(undefined, () => {
    submissions++;
    return Promise.resolve(
      Response.json({ data: [{ b64_json: png(2, 190).toString("base64") }] }),
    );
  });
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const planned = await f.command<MediaAssetView>({
    type: "media.propose",
    owner,
    ref: "rain",
    title: "Rain",
    description: "Garden rain",
    prompt: "Draw the rain",
  });
  const { selectedConnectionId } = await f.command<ImageConnectionLibraryView>({
    type: "image.connections.save",
    connection: {
      name: "Mock",
      provider: "openai_images",
      model: "fixture",
      baseUrl: "https://example.test/v1",
      apiKey: "fixture",
    },
  });
  const binding = {
    operationId: "asset-cold-recovery",
    connectionId: selectedConnectionId!,
    prompt: "Draw the rain",
  };
  // Simulate a process stopping between a successfully paid provider result and
  // Runtime's local first-fill callback. Persist exactly the same association.
  const store = new MediaStore(join(f.root, "content/packages", localId));
  await store.bindGeneration(planned.id, binding);
  await f.command({ type: "image.generate", ...binding });
  await expect
    .poll(
      async () =>
        (
          await f.command<ImageOperationView>({
            type: "image.operation.read",
            operationId: binding.operationId,
          })
        ).status,
      { timeout: 6000 },
    )
    .toBe("succeeded");
  expect((await store.read()).assets[0]?.state).toBe("planned");
  await f.server.close();
  const cold = await setup(f.root);
  const ready = (
    await cold.command<MediaLibraryView>({ type: "media.list", owner })
  ).assets[0]!;
  expect(ready).toMatchObject({
    state: "ready",
    id: planned.id,
    ref: planned.ref,
    generatedOperationId: binding.operationId,
  });
  expect((await cold.get(ready.assetUrl!)).rawPayload).toEqual(png(2, 190));
  expect(submissions).toBe(1);
});

test("model semantic ref hints allocate suffixes across ordinary docs and retired media, with exact cold tool replay", async () => {
  const f = await setup();
  const { localId } = await f.command<{ localId: string }>({
    type: "content.create",
  });
  const owner = { kind: "package" as const, id: localId };
  const store = new MediaStore(join(f.root, "content/packages", localId));
  const original = await f.command<MediaAssetView>({
    type: "media.propose",
    owner,
    ref: "night-inn",
    title: "Old inn",
    description: "Old shutters",
    prompt: "Paint old shutters",
  });
  await f.command({
    type: "media.update",
    owner,
    id: original.id,
    retired: true,
  });
  const docs = [
    {
      path: "world/inn.yaml",
      contents: `$document:
  id: place.inn
  ref: night-inn-2
  title: Another inn
  summary: Another inn
  aliases: []
`,
    },
  ];
  const proposal = {
    ref: "night-inn",
    title: "New inn",
    description: "Bright shutters",
    prompt: "Draw bright shutters",
  };
  const first = await proposeMediaAsset(
    store,
    owner,
    docs,
    proposal,
    "model-proposal-key",
  );
  expect(first.ref).toBe("night-inn-3");
  const reopened = new MediaStore(join(f.root, "content/packages", localId));
  expect(
    await proposeMediaAsset(
      reopened,
      owner,
      docs,
      proposal,
      "model-proposal-key",
    ),
  ).toEqual(first);
  const second = await proposeMediaAsset(
    reopened,
    owner,
    docs,
    proposal,
    "second-proposal-key",
  );
  expect(second.ref).toBe("night-inn-4");
  await expect(
    proposeMediaAsset(
      reopened,
      owner,
      docs,
      { ...proposal, prompt: "Different prompt" },
      "model-proposal-key",
    ),
  ).rejects.toThrow("different arguments");
  expect(
    (await reopened.read()).assets.find((a) => a.id === original.id),
  ).toMatchObject({ ref: "night-inn", retired: true, title: "Old inn" });
  expect((await reopened.read()).assets).toHaveLength(3);
});
