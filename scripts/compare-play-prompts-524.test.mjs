import test from "node:test";
import assert from "node:assert/strict";
import { prompt } from "./compare-play-prompts-524.mjs";
test("candidate preserves the baseline except for its own instruction", () => {
  const trial = { target: "play.npc", candidate: "唯一候选" };
  const base = prompt(trial, false);
  assert.match(base, /NPC 有自己的生活/);
  assert.equal(prompt(trial, true).replace("\n唯一候选", ""), base);
});
