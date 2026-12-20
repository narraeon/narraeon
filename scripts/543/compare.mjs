import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert(
  paths.length >= 2 && paths.length <= 3,
  "Pass matching A B [C] reports.",
);
const groups = paths.map((p) =>
  readFileSync(p, "utf8").trim().split("\n").map(JSON.parse),
);
const arms = ["A", "B", "C"];
for (const [i, rows] of groups.entries()) {
  assert(rows.length > 0);
  assert(rows.every((r) => r.arm === arms[i] && r.mode === groups[0][0].mode));
  assert.equal(rows.length, groups[0].length);
}
if (groups[0][0].mode === "wire") {
  assert.equal(groups[0].length, 8);
  for (const [i, a] of groups[0].entries()) {
    const b = groups[1][i];
    const c = groups[2]?.[i];
    assert.deepEqual([a.provider, a.locale], [b.provider, b.locale]);
    assert.equal(
      a.schemaShape,
      b.schemaShape,
      "B must not change the validation shape",
    );
    assert.notEqual(a.prose, b.prose, "B must improve descriptions");
    assert(b.explicitExample);
    if (c) {
      assert.deepEqual([a.provider, a.locale], [c.provider, c.locale]);
      assert.notEqual(a.schemaShape, c.schemaShape);
    }
  }
  console.log(
    JSON.stringify({
      mode: "wire",
      combinations: groups[0].length,
      verifiedArms: arms.slice(0, groups.length),
    }),
  );
} else {
  for (const [i, a] of groups[0].entries())
    for (const rows of groups.slice(1)) {
      const value = rows[i];
      assert.deepEqual(
        [a.name, a.locale, a.repeat, a.modelId],
        [value.name, value.locale, value.repeat, value.modelId],
      );
      if (a.pairing && value.pairing) assert.equal(a.pairing, value.pairing);
    }
  if (groups[0][0].mode === "scripted") {
    // A and B have the same deterministic inputs and outcomes by construction.
    const mechanical = (report) => {
      const rest = { ...report };
      delete rest.arm;
      delete rest.locatorHints;
      return rest;
    };
    assert.deepEqual(groups[0].map(mechanical), groups[1].map(mechanical));
  }
  const summary = groups.map((rows, i) => {
    const count = (key) =>
      rows.reduce((total, row) => total + (row[key] ?? 0), 0);
    const missedFirst = rows.filter((r) => !r.firstComplete);
    const attemptedRecovery = missedFirst.filter(
      (r) => r.modelRetryCandidates > 0,
    );
    const tokens = (key) =>
      rows.every((r) => Number.isFinite(r.usage?.[key]))
        ? rows.reduce((total, r) => total + r.usage[key], 0)
        : null;
    return {
      arm: arms[i],
      attempted: rows.length,
      ready: rows.filter((r) => r.status === "ready").length,
      firstComplete: [count("firstComplete"), rows.length],
      failedEdits: [count("failedEdits"), count("editCount")],
      unclassifiedEdits: count("unclassifiedEdits"),
      uncountableBatches: count("uncountableBatches"),
      recoveryOfAttempted: [
        attemptedRecovery.filter((r) => r.finalFacts).length,
        attemptedRecovery.length,
      ],
      finalFacts: [count("finalFacts"), rows.length],
      dispatches: count("dispatches"),
      extraDispatches: count("extraDispatches"),
      repairedCalls: count("repairedCalls"),
      repairedFields: count("repairedFields"),
      repairedTopLevelPaths: count("repairedTopLevelPaths"),
      modelRetryCandidates: count("modelRetryCandidates"),
      noOpEdits: count("noOpEdits"),
      unchangedCalls: count("unchangedCalls"),
      partialCalls: count("partialCalls"),
      locatorHints: count("locatorHints"),
      scopeHints: count("scopeHints"),
      inputTokens: tokens("inputTokens"),
      outputTokens: tokens("outputTokens"),
      cacheReadTokens: tokens("cacheReadTokens"),
      reasoningTokens: tokens("reasoningTokens"),
    };
  });
  console.log(JSON.stringify({ mode: groups[0][0].mode, summary }, null, 2));
}
