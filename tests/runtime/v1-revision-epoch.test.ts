import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  FileNativeWorldRevisionStore,
  type StoredWorldRevisionEpoch,
} from "../../src/runtime/world-revision/FileNativeWorldRevisionStore.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { WorldRevisionWorkspace } from "../../src/runtime/world-revision/WorldRevisionWorkspace.ts";

test("v1.0.0 migrated epochs remain readable beside unconverted revisions; discovery rewrites neither", async () => {
  const root = await mkdtemp(join(tmpdir(), "v100-revision-epochs-"));
  try {
    const directory = join(root, "world-revisions", "epochs");
    await mkdir(directory, { recursive: true });
    const source = await readFile(
      new URL(
        "./fixtures/v1.0.0-authoring/applied-epoch.json",
        import.meta.url,
      ),
      "utf8",
    );
    const epoch = JSON.parse(source) as StoredWorldRevisionEpoch;
    await writeFile(join(directory, epoch.epochId + ".json"), source);
    const store = new FileNativeWorldRevisionStore(root);
    const workspace = new WorldRevisionWorkspace({
      store,
      worlds: new FileNativeWorldStore(root),
    });
    const oldId = store.createEpochId();
    for (const phase of ["state_committed", "control_published"]) {
      const old = JSON.stringify(
        {
          ...epoch,
          epochId: oldId,
          worldId: "unconverted",
          apply: { ...epoch.apply, phase },
        },
        null,
        1,
      );
      const oldPath = join(directory, oldId + ".json");
      await writeFile(oldPath, old);
      await expect(store.readEpoch(oldId)).rejects.toThrow(/v1\.0\.0/u);
      await expect(store.listEpochs("unconverted")).rejects.toThrow(
        /v1\.0\.0/u,
      );
      await expect(
        store.saveEpoch({ ...epoch, epochId: oldId, worldId: "unconverted" }),
      ).rejects.toThrow(/v1\.0\.0/u);
      expect(await store.readEpoch(epoch.epochId)).toEqual(epoch);
      expect(await workspace.sealed(epoch.worldId)).toMatchObject([
        { epochId: epoch.epochId, lifecycle: "applied", appliedHead: "head-1" },
      ]);
      expect(await readdir(directory)).toHaveLength(2);
      expect(await readFile(oldPath, "utf8")).toBe(old);
      expect(
        await readFile(join(directory, epoch.epochId + ".json"), "utf8"),
      ).toBe(source);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
