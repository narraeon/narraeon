import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vitest";

import { prepareDataRoot } from "../../src/runtime/config/dataRootCleanup.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function dataRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "narraeon-data-root-cleanup-"));
  roots.push(root);
  return root;
}

test("preparing an existing data root leaves its files untouched", async () => {
  const root = await dataRoot();
  await mkdir(join(root, "operations"));
  await writeFile(join(root, "server.pid"), "42");
  await writeFile(join(root, "operations", "import.json"), "before");
  await prepareDataRoot(root);
  expect(await readFile(join(root, "server.pid"), "utf8")).toBe("42");
  expect(await readFile(join(root, "operations", "import.json"), "utf8")).toBe(
    "before",
  );
});
