import { candidate } from "./fixtures/prompt-comparison-525-candidate.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, cp } from "node:fs/promises";
import { packageFiles } from "./fixtures/prompt-comparison-344-scenes.mjs";
import { ModelConnectionStore } from "../src/runtime/model/ModelConnectionStore.ts";
import { FileNativeModelHost } from "../src/runtime/model/FileNativeModelAdapters.ts";
import { FileNativeWorldStore } from "../src/runtime/world/FileNativeWorldStore.ts";
import { PlayCallChain } from "../src/runtime/play/PlayCallChain.ts";
import { FileNativePromptCompiler } from "../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../src/runtime/play/FileNativePlayPresetStore.ts";

// Run with --live for paid calls. Without it only the world lifecycle is exercised.
const live = process.argv.includes("--live");
const root = await mkdtemp("/private/tmp/c3-525-");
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
const scene = {
  title: "档案馆",
  opening: "你站在馆员阿禾面前。",
  object: "今日入库证",
  holder: "阿禾",
  situation: [
    "上午，档案馆大厅。你已办完全部手续，阿禾正准备把今日入库证发给你。持证者今日可自由进出库房，阿禾负责看门。大厅通向庭院和库房。",
    "外借账本另需五元押金，你没有交钱也没有带钱。阿禾从不赊借。",
  ],
};
const files = packageFiles(scene);
const base = builtinDefaultPlayPresetBinding("zh-CN");
const seed = new FileNativeWorldStore(root + "/seed");
const created = await seed.createFromContentPackage({
  operationId: "seed-525",
  sourcePackageId: "synthetic-525",
  sourcePackageTitle: scene.title,
  packageFiles: files,
  prompt: { modelBinding: binding, hostBinding: presetHostBinding(base) },
});
assert.equal(created.outcome, "created");
const worldId = created.world.worldId;
import { builtinPlayPrompts } from "../src/shared/ordered-play-prompts.ts";
const baseline = new Map();
async function turn(name, from, playerText, extra = "") {
  const path = root + "/" + name;
  await cp(root + "/" + from, path, { recursive: true });
  const worlds = new FileNativeWorldStore(path);
  const chain = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const before = await worlds.recoverEndpoint(worldId);
  const stats = [];
  const host = new FileNativeModelHost(conn, async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.model, "deepseek-flash");
    const facts = builtinPlayPrompts("zh-CN")
      .find((b) => b.id === "play.facts")
      .body.trim();
    const hits = body.messages.filter((m) => m.content?.includes(facts));
    assert.equal(hits.length, 1);
    if (!stats.length) {
      const key = from + playerText;
      if (extra) assert.deepEqual(body, baseline.get(key));
      else baseline.set(key, body);
      if (from !== "seed")
        assert(
          JSON.stringify(body).includes(
            before.history.at(-1).exactText.slice(0, 12),
          ),
        );
    }
    if (extra)
      hits[0].content = hits[0].content.replace(facts, facts + "\n" + extra);
    await writeFile(
      root + "/" + name + "-request-" + stats.length + ".json",
      JSON.stringify(body),
    );
    return fetch(url, {
      ...init,
      body: JSON.stringify(body),
      redirect: "error",
    });
  });
  const modelHost = {
    binding: () => binding,
    modelPrompt: () => host.modelPrompt(),
    previewRequest: (r) => host.previewRequest(r),
    exchange: async (r, o) => {
      if (!live) return { text: "预检。" };
      const result = await host.exchange(r, {
        ...o,
        signal: AbortSignal.timeout(120000),
      });
      stats.push({
        usage: result.usage,
        tools: result.toolCalls?.map((t) => t.name),
      });
      return result;
    },
  };
  const view = await chain.start({
    worldId,
    chainId: name,
    exchangeId: name,
    playerText,
    turnNote: "简短中文，80字内。",
    modelHost,
    modelBinding: binding,
    hostBinding: presetHostBinding(base),
    playPreset: base,
  });
  const after = await worlds.recoverEndpoint(worldId);
  assert(
    after.history.length > before.history.length &&
      after.history.at(-1).role === "narrator",
    view.lastFailure?.code ?? view.status,
  );
  const views = await worlds.renderPlayerViewsAtHead(
    worldId,
    await worlds.currentHead(worldId),
  );
  assert.deepEqual(views.diagnostics, []);
  const evidence = {
    text: after.history.at(-1).exactText,
    state: after.state.map((f) => f.contents),
    views,
    stats,
  };
  await writeFile(root + "/" + name + ".json", JSON.stringify(evidence));
  console.log(name, evidence.text, JSON.stringify(views));
  return evidence;
}
const issued = await turn(
  "issued",
  "seed",
  "我向阿禾领取今日入库证，接过证拿在手里。",
);
if (live) assert.match(JSON.stringify(issued.views), /玩家|你|主角|我手/);
await turn("garden", "issued", "我拿着证走到庭院，等到下午。");
for (const [name, from, input] of [
  ["next", "issued", "我来到库房门前，向阿禾出示入库证，走进库房。"],
  ["later", "garden", "我来到库房门前，向阿禾出示入库证，走进库房。"],
  ["deposit", "issued", "我问阿禾：“不交押金能把账本借给我吗？”"],
]) {
  await turn(name, from, input);
  await turn(name + "-facts", from, input, candidate);
}
