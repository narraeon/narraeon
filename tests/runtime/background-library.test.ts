import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import { ContentWorkspace } from "../../src/runtime/content/ContentWorkspace.ts";
import { BackgroundLibrary } from "../../src/runtime/image/BackgroundLibrary.ts";
import {
  backgroundPath,
  imageId,
} from "../../src/runtime/image/BackgroundFiles.ts";
import type {
  ImageConnectionLibraryView,
  ImageOperationView,
} from "../../src/protocol/imageConnections.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldRevisionStore } from "../../src/runtime/world-revision/FileNativeWorldRevisionStore.ts";
import { WorldRevisionWorkspace } from "../../src/runtime/world-revision/WorldRevisionWorkspace.ts";
import { archiveStores } from "../support/worldArchiveFixture.ts";
import { createZip } from "../support/createZip.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

function makePng(side: number, color: number): Buffer {
  function chunk(name: string, data: Buffer) {
    const chunk = Buffer.alloc(12 + data.length);
    chunk.writeUInt32BE(data.length);
    chunk.write(name, 4, 4, "ascii");
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    return chunk;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8;
  header[9] = 2;
  const pixels = Buffer.alloc(side * (1 + 3 * side), color);
  for (let y = 0; y < side; y++) pixels[y * (1 + 3 * side)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function setup(
  modelFetch: typeof fetch = () => {
    throw new Error("Unexpected external request");
  },
) {
  const root = await mkdtemp(join(tmpdir(), "narraeon-backgrounds-"));
  roots.push(root);
  const services = archiveStores(root);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
    modelFetch,
  });
  await runtime.initialize();
  const content = new ContentWorkspace(root);
  const media = new BackgroundLibrary(content, services.worlds, runtime.images);
  return { ...services, runtime, content, media };
}

type Fixture = Awaited<ReturnType<typeof setup>>;
async function createWorld(
  { runtime }: Fixture,
  packageId: string,
  operationId: string,
): Promise<string> {
  const response = await runtime.handle({
    type: "world.create",
    operationId,
    packageId,
  });
  return (response.result as { world: { worldId: string } }).world.worldId;
}

test("authoring edits preserve the gallery; package copy, portable ZIP, world fork and archive keep independent bytes", async () => {
  const f = await setup();
  const { content, media, worlds } = f;
  const { localId } = await content.createCurrentTreeContentPackage();
  const old = await createWorld(f, localId, "old-world");
  expect(await media.listWorld(old)).toEqual([]);
  const draft = await content.readCurrentTreeContentPackage(localId);
  const red = makePng(3, 255),
    blue = makePng(3, 56);
  const title = "江南春雨里灯影与纸伞在石板桥边的第二次相遇";
  const add = (bytes: Buffer) =>
    media.add(localId, title, {
      kind: "upload",
      base64: bytes.toString("base64"),
    });
  await Promise.all([add(red), add(blue)]);
  const views = await add(red);
  expect(views).toHaveLength(2);
  expect(views.map((file) => file.title)).toEqual([title, title]);
  const redId = imageId(red);
  const original = views.find((file) => file.id === redId)!;
  expect(original.assetUrl).toBe(
    "/api/runtime/v1/backgrounds/package/" + localId + "/" + redId,
  );
  expect((await media.open("package", localId, redId))?.bytes).toEqual(red);
  const editable = await content.readCurrentTreeContentPackage(localId);
  expect(editable.files).toEqual(draft.files);
  expect(editable.treeRevision).toBe(draft.treeRevision);
  const edited = editable.files.map((file) =>
    file.path === "opening.md" ? { ...file, contents: "新的开场。" } : file,
  );
  await content.replaceCurrentTreeContentPackage(localId, edited, {
    baseTreeRevision: draft.treeRevision,
  });
  const lease = await content.beginCurrentTreeContentPackageOperation(localId);
  try {
    expect(
      lease.package.files.every(
        ({ path }) => !path.startsWith("control/backgrounds/"),
      ),
    ).toBe(true);
    await lease.replace(
      lease.package.files.map((file) =>
        file.path === "opening.md"
          ? { ...file, contents: "设定完善后的正文。" }
          : file,
      ),
    );
  } finally {
    lease.release();
  }

  const copy = await content.copyCurrentTreeContentPackage(localId);
  const exported = await content.exportCurrentTreeContentPackage(localId);
  const imported = await content.importPortableContentPackageArchive(
    exported.archive,
  );
  expect(copy.files).toEqual(imported.files);
  for (const id of [copy.localId, imported.localId]) {
    expect(await media.listPackage(id)).toHaveLength(2);
    expect((await media.open("package", id, redId))?.bytes).toEqual(red);
  }
  const worldId = await createWorld(f, localId, "illustrated-world");
  await media.remove(localId, redId);
  expect(await media.open("package", localId, redId)).toBeUndefined();
  expect(await media.listWorld(worldId)).toHaveLength(2);
  expect((await media.open("world", worldId, redId))?.bytes).toEqual(red);
  expect((await media.open("package", copy.localId, redId))?.bytes).toEqual(
    red,
  );
  for (const mode of ["control", "revision", "runtime"] as const) {
    const response = await f.runtime.handle({
      type: "world.surface.read",
      worldId,
      surface: mode,
    });
    expect(JSON.stringify(response)).not.toContain("backgrounds/");
  }
  const binding = await worlds.bindPlayCallChain(worldId);
  expect(
    Object.keys(binding.files).some((path) =>
      path.startsWith("control/backgrounds/"),
    ),
  ).toBe(false);
  const control = await worlds.readSurface(worldId, "control");
  const alias = backgroundPath(redId, title, "image/png")
    .slice("control/".length)
    .replace("backgrounds/", "Backgrounds/")
    .replace(redId, redId.toUpperCase());
  await expect(
    worlds.saveControlDraft(worldId, [
      ...control,
      { path: alias, contents: "overwrite" },
    ]),
  ).rejects.toThrow(/只读/u);
  const revision = new WorldRevisionWorkspace({
    store: new FileNativeWorldRevisionStore(f.root),
    worlds,
  });
  const epoch = await revision.open(worldId);
  const changed = await revision.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: epoch.files.map((file) =>
      file.path === "control/blocks/world.md"
        ? { ...file, contents: file.contents + "\n继续旅行。\n" }
        : file,
    ),
  });
  await revision.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: changed.revision,
  });
  expect((await media.open("world", worldId, redId))?.bytes).toEqual(red);
  const fork = await f.chains.deriveWorld({
    sourceWorldId: worldId,
    sourceHead: "genesis",
    operationId: "branch",
    hostPresetId: "host",
  });
  expect((await media.open("world", fork.world.worldId, redId))?.bytes).toEqual(
    red,
  );
  const archive = await f.archives.exportWorld({
    worldId,
    operationId: "background-export",
  });
  const downloaded = await f.archives.download(archive.archiveId);
  const target = await setup();
  const upload = await target.archives.upload(downloaded.stream);
  const restored = await target.archives.importWorld({
    ...upload,
    operationId: "background-import",
  });
  expect(await target.media.listWorld(restored.world.worldId)).toHaveLength(2);
  expect(
    (await target.media.open("world", restored.world.worldId, redId))?.bytes,
  ).toEqual(red);
  expect(await media.open("world", "../escape", redId)).toBeUndefined();
  expect(await media.open("package", "../escape", redId)).toBeUndefined();
  const file = join(
    f.root,
    "worlds-file-native",
    worldId,
    "media/blobs",
    redId,
  );
  if (process.platform !== "win32")
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  await writeFile(file, blue);
  expect(await media.open("world", worldId, redId)).toBeUndefined();
});

test("a generated image over 4 MiB stays within package limits and round-trips through a deflated ZIP", async () => {
  const bytes = makePng(1200, 134);
  expect(bytes.length).toBeGreaterThan(4 * 1024 * 1024);
  let submits = 0;
  const f = await setup(() => {
    submits++;
    return Promise.resolve(
      Response.json({ data: [{ b64_json: bytes.toString("base64") }] }),
    );
  });
  const { localId } = await f.content.createCurrentTreeContentPackage();
  const library = (await f.runtime.images.handle({
    type: "image.connections.save",
    connection: {
      name: "Test Studio",
      provider: "openai_images",
      model: "test",
      baseUrl: "https://example.test/v1",
      apiKey: "test-secret",
    },
  })) as ImageConnectionLibraryView;
  await f.runtime.images.handle({
    type: "image.generate",
    operationId: "background-render",
    connectionId: library.selectedConnectionId!,
    prompt: "mist",
  });
  await expect
    .poll(
      async () =>
        (
          (await f.runtime.images.handle({
            type: "image.operation.read",
            operationId: "background-render",
          })) as ImageOperationView
        ).status,
    )
    .toBe("succeeded");
  const [image] = await f.media.add(localId, "大图", {
    kind: "generated",
    operationId: "background-render",
  });
  expect(submits).toBe(1);
  const exported = await f.content.exportCurrentTreeContentPackage(localId);
  const copy = await f.content.importPortableContentPackageArchive(
    exported.archive,
  );
  expect(
    (await f.media.open("package", copy.localId, image!.id))?.bytes.equals(
      bytes,
    ),
  ).toBe(true);
  const filePath = backgroundPath(image!.id, "大图", "image/png");
  const portable = await f.content.importPortableContentPackageArchive(
    createZip([{ path: filePath, contents: bytes, compression: "deflate" }]),
  );
  expect(
    (await f.media.open("package", portable.localId, image!.id))?.bytes.equals(
      bytes,
    ),
  ).toBe(true);
  const empty = new ContentWorkspace(f.root, {
    limits: { maxFileBytes: 1000, maxTotalBytes: 1200 },
  });
  const small = await empty.importPortableContentPackageArchive(
    createZip([{ path: "opening.md", contents: "draft" }]),
  );
  const capped = new BackgroundLibrary(empty, f.worlds, f.runtime.images);
  // Media capacity is independent of the package's text-tree size limit.
  expect(
    await capped.add(small.localId, "超额", {
      kind: "generated",
      operationId: "background-render",
    }),
  ).toHaveLength(1);
  await expect(
    f.content.importPortableContentPackageArchive(
      createZip([
        { path: "control/large.bin", contents: bytes, compression: "deflate" },
      ]),
    ),
  ).rejects.toThrow(/size limit/iu);
  expect(submits).toBe(1);
});

test("older ordinary files named control/backgrounds stay editable and portable without becoming gallery images", async () => {
  const { content, media, worlds, runtime, root, archives } = await setup();
  const { localId } = await content.createCurrentTreeContentPackage();
  const initial = await content.readCurrentTreeContentPackage(localId);
  const legacy = [
    { path: "control/backgrounds/notes.md", contents: "旧包资源" },
    {
      path: "control/backgrounds/photo.png",
      encoding: "base64" as const,
      contents: makePng(2, 19).toString("base64"),
    },
  ];
  await content.replaceCurrentTreeContentPackage(
    localId,
    [...initial.files, ...legacy],
    { baseTreeRevision: initial.treeRevision },
  );
  const portable = await content.exportCurrentTreeContentPackage(localId);
  const imported = await content.importPortableContentPackageArchive(
    portable.archive,
  );
  expect(imported.files).toEqual(expect.arrayContaining(legacy));
  expect(await media.listPackage(imported.localId)).toEqual([]);
  const result = await runtime.handle({
    type: "world.create",
    operationId: "legacy-assets",
    packageId: imported.localId,
  });
  const worldId = (result.result as { world: { worldId: string } }).world
    .worldId;
  expect(await media.listWorld(worldId)).toEqual([]);
  expect(await worlds.readSurface(worldId, "control")).toEqual(
    expect.arrayContaining(
      legacy.map((file) => ({
        ...file,
        path: file.path.slice("control/".length),
      })),
    ),
  );
  expect(
    await readFile(
      join(root, "worlds-file-native", worldId, "control/backgrounds/notes.md"),
      "utf8",
    ),
  ).toBe("旧包资源");
  const backup = await archives.exportWorld({
    worldId,
    operationId: "legacy-backup",
  });
  const target = await setup();
  const upload = await target.archives.upload(
    (await archives.download(backup.archiveId)).stream,
  );
  const restored = await target.archives.importWorld({
    ...upload,
    operationId: "legacy-restore",
  });
  expect(await target.media.listWorld(restored.world.worldId)).toEqual([]);
  expect(
    await target.worlds.readSurface(restored.world.worldId, "control"),
  ).toEqual(
    expect.arrayContaining([
      {
        path: "backgrounds/photo.png",
        encoding: "base64",
        contents: legacy[1]!.contents,
      },
    ]),
  );
});

test("listing and reading saved text skips gallery byte validation while actual image reads verify it", async () => {
  const { content, media, root } = await setup();
  const { localId } = await content.createCurrentTreeContentPackage();
  const bytes = makePng(2, 0);
  const [view] = await media.add(localId, "桥", {
    kind: "upload",
    base64: bytes.toString("base64"),
  });
  const currentTree = join(
    root,
    "content/packages",
    localId,
    "current-tree.json",
  );
  const original = await readFile(currentTree, "utf8");
  expect(original).not.toContain(bytes.toString("base64"));
  await writeFile(
    join(root, "content/packages", localId, "media/blobs", view!.id),
    makePng(2, 1),
  );
  expect(await content.listCurrentTreeContentPackages()).toMatchObject([
    { localId },
  ]);
  expect(
    (await content.readCurrentTreeContentPackage(localId)).files.some(
      (file) => file.path === "opening.md",
    ),
  ).toBe(true);
  expect(await media.open("package", localId, view!.id)).toBeUndefined();
});

test("rejects forged content IDs, wrong extensions and invalid uploads; package reads and ordinary writes cannot introduce new backgrounds", async () => {
  const { content, media } = await setup();
  const bytes = makePng(1, 130);
  const id = imageId(bytes);
  const path = backgroundPath(id, "小桥", "image/png");
  const { localId } = await content.createCurrentTreeContentPackage();
  await expect(
    media.add(localId, "x", {
      kind: "upload",
      base64: Buffer.from("<html>").toString("base64"),
    }),
  ).rejects.toThrow();
  await expect(
    media.add(localId, "长".repeat(33), {
      kind: "upload",
      base64: bytes.toString("base64"),
    }),
  ).rejects.toThrow(/96/u);
  await expect(
    media.add(localId, "x", { kind: "generated", operationId: "missing" }),
  ).rejects.toThrow(/生成/u);
  for (const bad of [
    path.replace(id, "0".repeat(64)),
    path.replace("backgrounds/", "BACKGROUNDS/"),
    path.replace(/\.png$/u, ".jpg"),
    path.replace(/\.png$/u, ".txt"),
  ])
    await expect(
      content.importPortableContentPackageArchive(
        createZip([{ path: bad, contents: bytes }]),
      ),
    ).rejects.toThrow();
  const current = await content.readCurrentTreeContentPackage(localId);
  await expect(
    content.replaceCurrentTreeContentPackage(
      localId,
      [
        ...current.files,
        { path, encoding: "base64", contents: bytes.toString("base64") },
      ],
      { baseTreeRevision: current.treeRevision },
    ),
  ).rejects.toThrow();
  expect(await media.listPackage(localId)).toEqual([]);
});
