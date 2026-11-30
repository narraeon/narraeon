import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";

import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { FileNativeArtifactStore } from "../../src/runtime/artifact/FileNativeArtifactStore.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const worldId = "world-released";
const worldPath = "worlds-file-native/" + worldId;
const runtime = worldPath + "/runtime/";
const externalArtifacts =
  "artifact-store/worlds/" +
  createHash("sha256").update(worldId).digest("hex") +
  "/events/00000002.json";
const guidance = /v1\.0\.0.*便携备份/u;
test.each([
  ["Authority V1", "play-authority.json", false],
  ["Authority V2", "play-authority-head.json", false],
  ["Authority V3", "authority-v3/continuity-head.json", false],
  ["shared play requests", "play-requests/old.json", true],
  ["unmarked play contexts", "play-contexts/old/state.json", true],
  ["released advance records", "play-advances/old/current.json", true],
  ["pending artifact fork", "artifact-fork.json", true],
  ["external artifact records", externalArtifacts, true],
] as const)(
  "%s rejects access and leaves all bytes intact",
  async (_name, oldFile, ledger) => {
    const root = await mkdtemp(join(tmpdir(), "pre-one-world-"));
    roots.push(root);
    const oldPath = oldFile === externalArtifacts ? oldFile : runtime + oldFile;
    const files: Record<string, string> = {
      [worldPath + "/publication.json"]: JSON.stringify({
        worldId,
        title: "旧世界",
        parentEndpoint: "genesis",
      }),
      [oldPath]: '{"old":true}\n',
    };
    // An unrelated JSON file at the old marker path cannot certify a conversion.
    if (oldFile.startsWith("play-requests"))
      files[runtime + "play-timeline-layout.json"] = "{}";
    if (oldFile.startsWith("play-advances"))
      files[runtime + "play-advance-layout.json"] = "null";
    if (ledger) files[runtime + "head.json"] = '{"sequence":0}\n';
    for (const [relative, bytes] of Object.entries(files)) {
      const path = join(root, relative);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    }
    const worlds = new FileNativeWorldStore(root);
    expect(await worlds.listWorlds()).toMatchObject([
      { worldId, pendingUpgrade: true },
    ]);
    await expect(worlds.currentHead(worldId)).rejects.toThrow(guidance);
    await expect(worlds.openHistoryQuery(worldId)).rejects.toThrow(guidance);
    await expect(worlds.renameWorld(worldId, "Changed")).rejects.toThrow(
      guidance,
    );
    if (oldFile === "artifact-fork.json" || oldFile === externalArtifacts)
      await expect(
        new FileNativeArtifactStore(root).readDebug(worldId),
      ).rejects.toThrow(guidance);
    const actual: Record<string, string> = {};
    for (const entry of await readdir(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isFile()) {
        const path = join(entry.parentPath, entry.name);
        actual[path.slice(root.length + 1)] = await readFile(path, "utf8");
      }
    }
    expect(actual).toEqual(files);
  },
);
