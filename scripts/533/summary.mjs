// Open the allocation key only after scoring the blind files.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sample } from "./run.mjs";
const read = async (name) =>
  JSON.parse(await readFile(join(process.argv[2], name + ".json"), "utf8"));
for (const [id, { arm, kind }] of Object.entries(await read("key"))) {
  const row = await read(id);
  const covered = new Set(
    row.preload.map((x) => x.replace(/^- (\[special\] )?/, "")),
  );
  for (const [name, path, error] of row.calls)
    if (name === "setting_read" && error === false) covered.add(path);
  const missing =
    kind === "create"
      ? null
      : sample(kind)
          .files.filter(
            (f) =>
              !covered.has(f.path) &&
              !covered.has("@" + f.contents.match(/^ {2}ref: (.+)$/m)?.[1]),
          )
          .map((f) => f.path);
  const other = row.calls.filter(
    ([name]) =>
      !["setting_read", "setting_search", "setting_list"].includes(name),
  );
  console.log(
    JSON.stringify({
      id: id.slice(0, 8),
      kind,
      arm,
      valid: row.status === "ready" && !!row.answer?.trim(),
      preloaded: row.preload.length,
      missing,
      other,
      same: row.same,
      titleChanged: row.titleChanged,
      steps: row.steps,
      toolRounds: row.toolRounds,
      calls: row.calls.length,
      errors: row.calls.filter((c) => c[2]).length,
      usage: row.usage,
    }),
  );
}
