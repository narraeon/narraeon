import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const release = "5bab88d8701009de3c675426661cb149769a1237";
if (!process.argv[2])
  throw new Error("Pass the path to a clean v1.0.0 checkout");
const source = resolve(process.argv[2]);
if (
  execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: source,
    encoding: "utf8",
  }).trim() !== release
)
  throw new Error("Expected the v1.0.0 release commit");
const fixturePath =
  "tests/runtime/fixtures/released-v056-checkpoint/storage.json.gz";
execFileSync("git", ["diff", "--quiet", "HEAD", "--", "src", fixturePath], {
  cwd: source,
});

const { FileNativeWorldStore } = await import(
  pathToFileURL(join(source, "src/runtime/world/FileNativeWorldStore.ts")).href
);
const fixture = JSON.parse(
  gunzipSync(await readFile(join(source, fixturePath))).toString("utf8"),
);
const root = await mkdtemp(join(tmpdir(), "narraeon-upgraded-checkpoints-"));
try {
  for (const [name, contents] of Object.entries(fixture.files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  const worlds = new FileNativeWorldStore(root);
  for (const { worldId } of fixture.scenarios)
    await worlds.ensureCurrentStorage(worldId);
  const files = {};
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isFile()) {
      const file = join(entry.parentPath, entry.name);
      files[relative(root, file).split("\\").join("/")] = await readFile(
        file,
        "utf8",
      );
    }
  }
  await writeFile(
    new URL(
      "../tests/runtime/fixtures/storage-v100/upgraded-checkpoints.json.gz",
      import.meta.url,
    ),
    gzipSync(JSON.stringify({ ...fixture, upgradedBy: release, files }), {
      level: 9,
    }),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
