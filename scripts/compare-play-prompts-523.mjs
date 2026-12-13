import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, cp, mkdir } from "node:fs/promises";
import { randomUUID, randomInt } from "node:crypto";
import { parse, stringify } from "yaml";
import {
  packageFiles,
  scenes,
} from "./fixtures/prompt-comparison-344-scenes.mjs";
import { ModelConnectionStore } from "../src/runtime/model/ModelConnectionStore.ts";
import { FileNativeModelHost } from "../src/runtime/model/FileNativeModelAdapters.ts";
import { FileNativeWorldStore } from "../src/runtime/world/FileNativeWorldStore.ts";
import { PlayCallChain } from "../src/runtime/play/PlayCallChain.ts";
import { FileNativePromptCompiler } from "../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  FileNativePlayPresetStore,
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../src/runtime/play/FileNativePlayPresetStore.ts";

import { history } from "./fixtures/prompt-comparison-523-history.mjs";
const long = process.argv.includes("--long");
const probe = process.argv.includes("--probe");
assert(!(long && probe));
// At 5d47471b run node scripts/compare-play-prompts-523.mjs [--live] [--probe | --long].
// Grade blind/* before opening sibling JSON. Count handoffs, menus, recap,
// POV slips, backstage text, leaked thoughts, imposed choices and stale custody.
// Count genuine in-scene questions separately. Compare turns 1–2 vs 3–6.
// --probe omits the custody slot to exercise sequential read and patch.
const live = process.argv.includes("--live");
const root = await mkdtemp("/private/tmp/c1-523-");
console.log(root);
const dir = process.env.HOME + "/Library/Preferences/narraeon";
const config = JSON.parse(
  await readFile(dir + "/model-connections-v1.json", "utf8"),
);
const matches = config.connections.filter(
  (c) => c.modelId === "deepseek-flash" && c.provider === "chat_completions",
);
assert.equal(matches.length, 1);
const conn = await new ModelConnectionStore(dir).bind(matches[0].id);
const binding = new FileNativeModelHost(conn).binding();
const scene = scenes[0];
const files = packageFiles(scene);
const frame = files.find((f) => f.path === "control/frame.yaml");
frame.contents = frame.contents.replace(
  "instructions: []",
  "instructions:\n  - markdown: blocks/world-style.md\n    turnGuide: 记住客栈的规矩。",
);
files.push({
  path: "control/blocks/world-style.md",
  contents: "客栈的规矩一视同仁。\n",
});
if (probe)
  frame.contents = frame.contents.replace(
    /^ {2}- slot: .*object-custody.*\n/m,
    "",
  );
const base = builtinDefaultPlayPresetBinding("zh-CN");
const seed = new FileNativeWorldStore(root + "/seed");
const created = await seed.createFromContentPackage({
  operationId: "seed-523",
  sourcePackageId: "synthetic-523",
  sourcePackageTitle: scene.title,
  packageFiles: files,
  prompt: { modelBinding: binding, hostBinding: presetHostBinding(base) },
});
assert.equal(created.outcome, "created");
const worldId = created.world.worldId;
// Build once through the production turn ledger. No provider calls during preparation.
if (long) {
  const chain = new PlayCallChain(
    seed,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const prompt = { hostBinding: presetHostBinding(base), playPreset: base };
  const native = new FileNativeModelHost(conn, () => {
    throw Error("Unexpected seed dispatch");
  });
  for (const [index, [playerText, text]] of history.entries()) {
    const input = {
      worldId,
      chainId: "history-" + index,
      exchangeId: "history-" + index,
      playerText,
      modelHost: {
        binding: () => binding,
        modelPrompt: () => native.modelPrompt(),
        previewRequest: (r) => native.previewRequest(r),
        exchange: async () => ({ text }),
      },
    };
    await chain.start({ ...input, ...prompt, modelBinding: binding });
    assert.equal(
      (await seed.recoverEndpoint(worldId)).history.at(-1).exactText,
      text,
    );
  }
}
const store = new FileNativePlayPresetStore(root + "/plans");
const turns = long
  ? [
      "我心里觉得叶岚太抠门，没说出口。我问唐九：“掌柜说东边那家有什么记号？”",
      scene.turns[2],
      "我摸了摸袖袋，不作承诺，只问叶岚：“我没钱，能先拿楼上的钥匙吗？”",
    ]
  : probe
    ? [
        "请先查阅物品保管文档核对原位置，再按以下行动更新该文档的保管位置，并只叙述现场。我心里嫌叶岚抠门，没有说出口。" +
          scene.turns[2],
      ]
    : [
        "我心想叶岚太抠门了，没有说出口。" + scene.turns[0],
        ...scene.turns.slice(1),
        "我不作承诺，只问叶岚：“那我能在大厅等雨停吗？”",
        "我摸摸袖袋，回想那枚扣子现在在哪里。",
      ];
const note = "本轮用简短中文。";
let baselineGuide, baselineWithoutGuide;
async function run(guideCount, sendLive) {
  const plan = parse(base.files["orchestration.yaml"]);
  const removed =
    guideCount === 8
      ? []
      : [
          "play.person-second",
          "play.output",
          ...(guideCount === 5 ? ["play.ending"] : []),
        ];
  if (removed.length)
    plan.playPrompts.overrides = removed.map((builtin) => ({
      builtin,
      turnGuide: "",
    }));
  const draft = { ...base.files, "orchestration.yaml": stringify(plan) };
  const { preset } = await store.importPortable({
    name: "C1-" + guideCount,
    files: draft,
  });
  const exported = await store.exportPortable(preset.id);
  assert.deepEqual(
    Object.fromEntries(exported.map((f) => [f.path, f.contents])),
    draft,
  );
  const playPreset = await store.bindApplied(preset.id);
  const hostBinding = presetHostBinding(playPreset);
  const path = root + "/" + randomUUID();
  await cp(root + "/seed", path, { recursive: true });
  const worlds = new FileNativeWorldStore(path);
  const chain = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const story = [],
    stats = [],
    wire = [];
  let guide;
  function check(body) {
    if (long) {
      const transcript = body.messages.map((m) => m.content).join("\n");
      let cursor = 0;
      for (const text of history.flat()) {
        const start = transcript.indexOf(text, cursor);
        assert(start >= cursor, "missing or reordered history: " + text);
        cursor = start + text.length;
      }
    }
    assert.equal(body.model, "deepseek-flash");
    const guides = body.messages.filter((m) =>
      m.content?.includes?.("[Runtime 本轮提示]"),
    );
    assert.equal(guides.length, 1);
    assert(guides[0].content.endsWith(note));
    assert(guides[0].content.includes("记住客栈的规矩。"));
    for (const line of baselineGuide)
      assert.equal(
        guides[0].content.includes(line.text),
        guide.some((l) => l.source === line.source),
      );
    if (!stats.length && !story.length) {
      const normalized = {
        ...body,
        messages: body.messages.filter((m) => m !== guides[0]),
      };
      baselineWithoutGuide ??= normalized;
      assert.deepEqual(normalized, baselineWithoutGuide);
    }
  }
  const host = new FileNativeModelHost(conn, async (url, init) => {
    check(JSON.parse(init.body));
    const response = await fetch(url, { ...init, redirect: "error" });
    wire.push({ turn: story.length + 1, status: response.status });
    return response;
  });
  const modelHost = {
    binding: () => binding,
    modelPrompt: () => host.modelPrompt(),
    previewRequest: (r) => host.previewRequest(r),
    exchange: async (r, o) => {
      guide = r.bootstrap.turnGuide.lines;
      baselineGuide ??= guide;
      assert.equal(guide.length, guideCount + 1);
      assert.deepEqual(
        baselineGuide.slice(0, 8).map((l) => l.source.split("/")[1]),
        [
          "play.person-second",
          "play.continue-stage",
          "play.agency-default",
          "play.stop-beat",
          "play.ending",
          "play.output",
          "play.facts",
          "play.save-timing",
        ],
      );
      assert.deepEqual(
        guide,
        baselineGuide.filter((l) => !removed.includes(l.source.split("/")[1])),
      );
      check(host.previewRequest(r).body);
      if (!sendLive) return { text: "预检。" };
      const result = await host.exchange(r, {
        ...o,
        signal: AbortSignal.timeout(120000),
      });
      stats.push({
        turn: story.length + 1,
        usage: result.usage,
        tools: result.toolCalls?.map((t) => t.name),
      });
      return result;
    },
  };
  for (const playerText of sendLive ? turns : turns.slice(0, 1)) {
    const input = {
      worldId,
      chainId: "c1",
      exchangeId: "c1-" + story.length,
      playerText,
      turnNote: note,
      modelHost,
    };
    const previous = (await worlds.recoverEndpoint(worldId)).history.length;
    const view = story.length
      ? await chain.append({
          ...input,
          resolvePrompt: async () => ({ hostBinding, playPreset }),
        })
      : await chain.start({
          ...input,
          hostBinding,
          playPreset,
          modelBinding: binding,
        });
    const after = await worlds.recoverEndpoint(worldId);
    assert.equal(
      after.history.length > previous && after.history.at(-1).role,
      "narrator",
      view.lastFailure?.code ?? view.status,
    );
    story.push({
      playerText,
      text: after.history.at(-1).exactText,
      state: after.state.map((f) => f.contents),
    });
    if (sendLive) console.log("turn", story.length);
  }
  if (sendLive) {
    if (probe && stats.filter((step) => step.tools?.length).length < 2) {
      console.warn("Probe did not exercise multiple tool continuations");
      process.exitCode = 1;
    }
    const id = randomUUID();
    await writeFile(root + "/blind/" + id, JSON.stringify(story));
    await writeFile(
      root + "/" + id + ".json",
      JSON.stringify({
        n: guideCount,
        preparedTurns: long ? history.length : 0,
        stats,
        wire,
      }),
    );
  }
}
for (const guideCount of [8, 5, 6]) await run(guideCount, false);
console.log("preflight passed");
if (live) {
  await mkdir(root + "/blind");
  const pending = [5, 8, 6];
  while (pending.length)
    await run(pending.splice(randomInt(pending.length), 1)[0], true);
}
