import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { FileNativeArtifactStore } from "../../src/runtime/artifact/FileNativeArtifactStore.ts";

async function readAll(store: FileNativeArtifactStore, worldId: string) {
  return {
    activeProjection: await store.readActiveProjection(worldId),
    extensionSummaries: await store.readExtensionSummaries(worldId),
    debug: await store.readDebug(worldId),
  };
}

test("reopening v1.0.0-upgraded artifacts preserves all statuses and fork projections", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-artifacts-v100-"));
  try {
    const released = JSON.parse(
      gunzipSync(
        await readFile(
          new URL(
            "./fixtures/storage-v100/upgraded-artifacts.json.gz",
            import.meta.url,
          ),
        ),
      ).toString("utf8"),
    ) as {
      files: { path: string; text: string }[];
      expected: Record<string, Awaited<ReturnType<typeof readAll>>>;
    };
    for (const file of released.files) {
      const path = join(root, file.path);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, file.text);
    }
    const store = new FileNativeArtifactStore(root);
    for (const [worldId, expected] of Object.entries(released.expected))
      expect(await readAll(store, worldId)).toEqual(expected);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
