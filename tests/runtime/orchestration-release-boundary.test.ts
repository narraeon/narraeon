import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import {
  defaultPlayPresetFiles,
  FileNativePlayPresetStore,
  isPlayPresetBinding,
  revisionForPlayPresetFiles,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";

const original = "file-native-play-presets.json";
const published = "file-native-orchestrations.json";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots
      .splice(0)
      .map((root) => fs.rm(root, { recursive: true, force: true })),
  );
});
async function temporaryRoot() {
  const root = await fs.mkdtemp(
    join(tmpdir(), "narraeon-orchestration-boundary-"),
  );
  roots.push(root);
  return root;
}
async function releaseFile(name: string) {
  return gunzipSync(
    await fs.readFile(new URL("../fixtures/" + name, import.meta.url)),
  ).toString("utf8");
}

test.each(["released", "damaged"])(
  "a %s pre-1.0 library stays byte-for-byte untouched on open, retry and create",
  async (kind) => {
    const root = await temporaryRoot();
    const { library } = JSON.parse(
      await releaseFile("orchestrations-v090-preview3.json.gz"),
    ) as { library: string };
    const bytes =
      kind === "released" ? Buffer.from(library) : Buffer.from([0xff, 0x00]);
    await fs.writeFile(join(root, original), bytes);
    const store = new FileNativePlayPresetStore(root);
    for (const operation of [
      () => store.initialize(),
      () => store.list(),
      () => store.create("new"),
    ]) {
      await expect(operation()).rejects.toThrow(/v1\.0\.0/u);
      expect(await fs.readdir(root)).toEqual([original]);
      expect(await fs.readFile(join(root, original))).toEqual(bytes);
    }
  },
);

test("new inputs reject retired call chains, including attempts to change the fixed entry path", async () => {
  const root = await temporaryRoot();
  const store = new FileNativePlayPresetStore(root, { locale: () => "en" });
  await store.initialize();
  const previous = await fs.readFile(join(root, published));
  const files = {
    ...defaultPlayPresetFiles,
    "call-chain.yaml":
      "format: narraeon.play-call-chain/v1\nnarrative: []\nfollowups: []",
  };
  await expect(store.importPortable({ name: "old", files })).rejects.toThrow(
    /v1\.0\.0/u,
  );
  const alternate = {
    ...defaultPlayPresetFiles,
    "orchestration.yaml": defaultPlayPresetFiles["orchestration.yaml"]!.replace(
      "call-chain.yaml",
      "assets/chain.yaml",
    ),
    "assets/chain.yaml": files["call-chain.yaml"],
  };
  await expect(
    store.importPortable({ name: "alternate", files: alternate }),
  ).rejects.toMatchObject({ code: "call_chain_path_invalid" });
  expect(await fs.readFile(join(root, published))).toEqual(previous);
  const withExtraAsset = {
    ...defaultPlayPresetFiles,
    "assets/notes.yaml": files["call-chain.yaml"],
  };
  await expect(
    store.importPortable({ name: "asset", files: withExtraAsset }),
  ).resolves.toMatchObject({ preset: { files: withExtraAsset } });
});

test("the library published by v1.0.0 opens with its drafts, immutable archives and retained pre-upgrade source", async () => {
  const root = await temporaryRoot();
  const release = JSON.parse(
    await releaseFile("orchestrations-v100.json.gz"),
  ) as {
    files: Record<string, string>;
    id: string;
    repairId: string;
    current: string;
    draft: string;
  };
  const previous = JSON.parse(
    await releaseFile("orchestrations-v090-preview3.json.gz"),
  ) as { library: string };
  await fs.writeFile(join(root, original), previous.library);
  for (const [path, bytes] of Object.entries(release.files)) {
    await fs.mkdir(dirname(join(root, path)), { recursive: true });
    await fs.writeFile(join(root, path), bytes);
  }
  const store = new FileNativePlayPresetStore(root, { locale: () => "en" });
  await store.initialize();
  const library = await store.list();
  expect(library).not.toHaveProperty("currentPresetId");
  expect(
    library.presets.find(({ id }) => id === release.repairId)?.draft?.validation
      .status,
  ).toBe("invalid");
  for (const rev of [release.current, release.draft]) {
    const frozen = await store.readRevision(release.id, rev);
    expect(isPlayPresetBinding(frozen)).toBe(true);
    expect(frozen.files["preset.yaml"]).toBeDefined();
    await expect(
      store.importPortable({ name: "historical input", files: frozen.files }),
    ).rejects.toThrow(/v1\.0\.0/u);
  }
  const initialized = JSON.parse(
    await fs.readFile(join(root, published), "utf8"),
  ) as {
    schemaVersion: number;
    orchestrations: { id: string; enabled?: boolean }[];
  };
  expect(initialized.schemaVersion).toBe(2);
  expect(initialized).not.toHaveProperty("currentOrchestrationId");
  expect(
    initialized.orchestrations.every((item) => !Object.hasOwn(item, "enabled")),
  ).toBe(true);
  expect(initialized.orchestrations.some(({ id }) => id === release.id)).toBe(
    true,
  );
  const { preset } = await store.apply(release.id);
  const copy = await store.copy(preset.id);
  const roundTrip = await store.importPortable({
    name: "round trip",
    files: await store.exportPortable(copy.preset.id),
  });
  expect(roundTrip.preset.files).toEqual(
    (await store.bindApplied(preset.id)).files,
  );
  expect(await fs.readFile(join(root, original), "utf8")).toBe(
    previous.library,
  );
});

test("a frame-based endpoint retained by v1.0.0 remains usable and can be shortened and saved explicitly", async () => {
  const root = await temporaryRoot();
  const bytes = await releaseFile("orchestrations-v100-retained.json.gz");
  await fs.writeFile(join(root, published), bytes);
  const store = new FileNativePlayPresetStore(root, {
    limits: { maxFileBytes: 8000 },
  });
  await store.initialize();
  const binding = await store.bindApplied(
    (await store.list()).presets.find(({ name }) => name === "Released custom")!
      .id,
  );
  expect(isPlayPresetBinding(binding)).toBe(true);
  expect(binding.files["preset.yaml"]).toBeDefined();
  const preset = (await store.list()).presets.find(
    ({ id }) => id === binding.id,
  )!;
  const structure = preset.structure!;
  expect(structure.migrationNotice).toBeTruthy();
  for (const item of [...structure.playPrompts!, ...structure.authorPrompts!])
    if (item.kind === "user") item.body = "Shortened prompt.";
  await store.save({
    presetId: binding.id,
    name: preset.name,
    files: binding.files,
    structure,
  });
  await store.apply(binding.id);

  const current = await store.bindApplied(binding.id);
  expect(current.files["orchestration.yaml"]).toContain("Shortened prompt.");
  expect(
    (await store.readRevision(binding.id, binding.revision)).files,
  ).toEqual(binding.files);
  expect(revisionForPlayPresetFiles(current.files)).toBe(current.revision);
  const imported = await store.importPortable({
    name: "round trip",
    files: await store.exportPortable(binding.id),
  });
  expect(imported.preset.files).toEqual(current.files);
});

test("export refuses valid text whose JSON exceeds the HTTP import request limit", async () => {
  const store = new FileNativePlayPresetStore(await temporaryRoot());
  const escaped = "\u0001".repeat(4_000_000);
  const { preset } = await store.create("Escaped assets", {
    ...defaultPlayPresetFiles,
    "assets/one.txt": escaped,
    "assets/two.txt": escaped,
  });
  expect(preset.validation.status).toBe("valid");
  await expect(store.exportPortable(preset.id)).rejects.toMatchObject({
    code: "orchestration_export_too_large",
  });
});
