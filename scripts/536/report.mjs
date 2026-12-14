import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const [, , dir, mode] = process.argv;
assert(dir && ["blind", "reveal"].includes(mode));
const read = async (file) =>
  JSON.parse(await readFile(join(dir, file), "utf8"));
const key = mode === "reveal" ? await read("key.json") : null;
for (const file of (await readdir(dir))
  .filter((f) => /^[a-f0-9-]{36}\.json$/.test(f))
  .sort()) {
  const id = file.slice(0, -5);
  const row = await read(file);
  if (!key) {
    console.log(
      id,
      row.files.find((f) => f.path === "world/current-situation.yaml").contents,
      row.answer,
    );
    continue;
  }
  const covered = new Set(
    row.preload.map((x) => x.replace(/^- (\[special\] )?/, "")),
  );
  for (const [name, path, error] of row.calls)
    if (name === "setting_read" && error === false) covered.add(path);
  const missing = row.files
    .filter(
      (f) =>
        !covered.has(f.path) &&
        !covered.has("@" + f.contents.match(/^ {2}ref: (.+)$/m)?.[1]),
    )
    .map((f) => f.path);
  const { answer, files, ...trace } = row;
  console.log(JSON.stringify({ id, ...key[id], missing, ...trace }));
}
