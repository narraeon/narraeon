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
async function setup(root?: string) {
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
    modelFetch: () => {
      throw new Error("Unexpected provider call");
    },
  });
  await runtime.initialize();
  const server = await createServer({
    runtime,
    staticRoot,
    port: 3000,
    logger: false,
  });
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
  return { root, server, submit, command, get, add };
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
    expect((await f.get(list.assets[0]!.assetUrl!)).rawPayload).toEqual(
      png(2050, 12),
    );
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
