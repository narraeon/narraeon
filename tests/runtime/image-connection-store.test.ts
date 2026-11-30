import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { SaveImageConnectionInput } from "../../src/protocol/imageConnections.ts";
import { ImageConnectionStore } from "../../src/runtime/image/ImageConnectionStore.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "narraeon-image-settings-"));
  roots.push(root);
  return { store: new ImageConnectionStore(root), root };
}

const cloud: SaveImageConnectionInput = {
  name: "Studio",
  provider: "openai_images",
  baseUrl: "https://studio.example/v1",
  model: "gpt-image-1",
};
const local: SaveImageConnectionInput = {
  name: "Local",
  provider: "sd_webui",
  baseUrl: "http://127.0.0.1:7860",
  model: "",
};

test("simultaneous saves preserve both connections and persist selection without returning secrets", async () => {
  const { store, root } = await setup();
  const [first, second] = await Promise.all([
    store.save({ ...cloud, apiKey: "private-image-key" }),
    store.save(local),
  ]);
  const cloudId = first.connections[0]!.connectionId;
  const localId = second.connections[1]!.connectionId;
  expect(first.selectedConnectionId).toBe(cloudId);
  expect(second.selectedConnectionId).toBe(localId);
  expect(second.connections.map((c) => c.hasApiKey)).toEqual([true, false]);
  expect(JSON.stringify(second)).not.toContain("private-image-key");
  expect(JSON.stringify(second)).not.toContain('"apiKey"');
  const path = join(root, "image-connections", "library.json");
  if (process.platform !== "win32")
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  await store.select(cloudId);
  expect(
    (await store.save({ ...local, connectionId: localId, name: "Edited" }))
      .selectedConnectionId,
  ).toBe(cloudId);
  const reopened = new ImageConnectionStore(root);
  expect((await reopened.view()).selectedConnectionId).toBe(cloudId);
  expect(await reopened.remove(cloudId)).toMatchObject({
    selectedConnectionId: localId,
    connections: [{ name: "Edited" }],
  });
  expect(await reopened.remove(localId)).toEqual({
    selectedConnectionId: null,
    connections: [],
  });
});

test("reuses an image credential on the same origin and requires a new credential on another origin", async () => {
  const { store } = await setup();
  const initial = await store.save({ ...cloud, apiKey: "first-key" });
  const connectionId = initial.connections[0]!.connectionId;
  await store.save({
    ...cloud,
    connectionId,
    baseUrl: "https://studio.example/v2/",
  });
  expect(await store.resolve(connectionId)).toMatchObject({
    baseUrl: "https://studio.example/v2",
    apiKey: "first-key",
  });
  const changedProtocol = {
    ...cloud,
    connectionId,
    provider: "openai_responses_image",
  } as const;
  await expect(store.save(changedProtocol)).rejects.toThrow(/key/iu);
  expect(await store.resolve(connectionId)).toMatchObject({
    provider: "openai_images",
    apiKey: "first-key",
  });
  const other = { ...cloud, connectionId, baseUrl: "https://other.example/v1" };
  await expect(store.save(other)).rejects.toThrow(/key/iu);
  expect(await store.resolve(connectionId)).toMatchObject({
    baseUrl: "https://studio.example/v2",
    apiKey: "first-key",
  });
  await store.save({ ...other, apiKey: "replacement" });
  expect(await store.resolve(connectionId)).toMatchObject({
    baseUrl: other.baseUrl,
    apiKey: "replacement",
  });
  await store.save({ ...local, connectionId });
  expect(await store.resolve(connectionId)).not.toHaveProperty("apiKey");
  await store.save({ ...local, connectionId, apiKey: "name:password" });
  await store.save({ ...local, connectionId, apiKey: "" });
  expect(await store.resolve(connectionId)).not.toHaveProperty("apiKey");
});

test("validates the ComfyUI API graph before storing a reusable prompt and a selected output", async () => {
  const { store } = await setup();
  const connection: SaveImageConnectionInput = {
    ...local,
    provider: "comfyui",
    comfy: {
      workflow: {
        "4": { class_type: "CLIPTextEncode", inputs: { text: "old" } },
        "8": { class_type: "SaveImage", inputs: { images: ["3", 0] } },
      },
      promptNode: "4",
      promptInput: "text",
      outputNode: "8",
    },
  };
  const comfy = connection.comfy!;
  await expect(
    store.save({ ...connection, comfy: { ...comfy, promptInput: "missing" } }),
  ).rejects.toThrow(/text input/iu);
  await expect(
    store.save({ ...connection, comfy: { ...comfy, outputNode: "missing" } }),
  ).rejects.toThrow(/output node/iu);
  expect(await store.save(connection)).toMatchObject({
    connections: [{ provider: "comfyui", hasApiKey: false, comfy }],
  });
});

test("a corrupt library is never replaced by an edit", async () => {
  const { store, root } = await setup();
  await store.save(local);
  const path = join(root, "image-connections", "library.json");
  const damaged =
    '{"schemaVersion":1,"connections":[],"selectedConnectionId":"missing"}';
  await writeFile(path, damaged);
  await expect(store.save(local)).rejects.toThrow(/missing/iu);
  expect(await readFile(path, "utf8")).toBe(damaged);
  await writeFile(path, "private-corrupt-credential");
  await expect(store.view()).rejects.toThrow(
    /^The local image record contains invalid JSON\.$/u,
  );
});
