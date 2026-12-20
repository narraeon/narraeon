import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("counts decoded patches and explicit zero-write rejections in both locales", () => {
  const output = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("./run.mjs", import.meta.url)),
      "C",
      "scripted",
      "accounting",
    ],
    { encoding: "utf8" },
  );
  const results = output.trim().split("\n").map(JSON.parse);
  assert.deepEqual(
    results.map(({ locale }) => locale),
    ["en", "zh-CN"],
  );
  for (const row of results) {
    // Runtime receives two rejected native edit entries, two undecodable
    // batches, then two valid entries recovered from a stringified array.
    assert.equal(row.patchCalls, 4, row.locale);
    assert.equal(row.editCount, 4, row.locale);
    assert.equal(row.failedEdits, 2, row.locale);
    assert.equal(row.unclassifiedEdits, 0, row.locale);
    assert.equal(row.uncountableBatches, 2, row.locale);
    assert.equal(row.repairedCalls, 1, row.locale);
    assert.equal(row.repairedFields, 1, row.locale);
    assert.equal(row.repairedTopLevelPaths, 0, row.locale);
    assert.equal(row.firstComplete, false, row.locale);
    assert.equal(row.finalFacts, true, row.locale);
  }
});
