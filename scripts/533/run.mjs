import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { resolveAppPaths } from "../../src/runtime/config/appPaths.ts";
import {
  tabletopAuthorBody,
  tabletopAuthorContract,
} from "../../src/shared/tabletop-guidance.ts";
import { readFile, mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID, randomInt } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import assert from "node:assert/strict";
import fog from "./fog.json" with { type: "json" };
const gameplay = { mode: "tabletop", scheme: "d100" };
export const review =
  "请通读这份内容包，做一次发布前审查。你觉得有哪几处最值得改？请说清依据。这里只做检查，不改文件。";
export const questions = {
  create:
    "直接创建一个可玩的微型轨道温室抢修跑团包，有一名技师和可提前取得的备件。写入文件，控制在千字内。",
  expand:
    "直接写入一个可选的孢子泄漏挑战，允许提前准备滤网。保留原开场和既有规则。",
};
const scale =
  "风险检定用维修技能60为目标，恶劣环境减20；失败损失一株幼苗并推进到下一舱。";
const help = "提前拿到备件就能直接通过堵塞的侧门，不影响数值。";
export function sample(kind) {
  assert.ok(
    [
      "fog",
      "revision",
      "clean",
      "bonus",
      "bonusFixed",
      "missing",
      "expand",
    ].includes(kind),
  );
  if (kind === "fog" || kind === "revision") return fog;
  const rules =
    (kind === "missing"
      ? "风险维修须检定，失败损失一株幼苗并推进到下一舱。"
      : scale) +
    (kind.startsWith("bonus")
      ? "携带备件必须提高维修检定目标值。" +
        (kind === "bonusFixed" ? "提高10点。" : "")
      : help);
  return {
    title: "轨道苗圃",
    files: [
      {
        path: "control/frame.yaml",
        contents: `format: narraeon.world-frame/v1
bindings:
  currentSituation: "@current-situation"
instructions:
  - markdown: blocks/world.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: additional_materials }
`,
      },
      {
        path: "control/blocks/world.md",
        contents: "遵循当前情境中的规则，主持轨道苗圃抢修。",
      },
      {
        path: "control/player-views.yaml",
        contents: `format: narraeon.player-views/v1
views:
  - id: scene
    title: 现场
    items:
      - id: now
        label: 当前
        select:
          document: "@current-situation"
          locator: { yaml: [当前] }
`,
      },
      fog.files.find((f) => f.path === "control/gameplay.json"),
      {
        path: "opening.md",
        contents: "警报响起，正门漏气，仓架上有备件。你是值班技师，先做什么？",
      },
      {
        path: "world/current-situation.yaml",
        contents:
          "$document:\n  id: orbital.garden\n  ref: current-situation\n  title: 轨道苗圃\n  summary: 值班技师抢救幼苗\n  aliases: []\n当前: 技师在仓架前，正门漏气，侧门堵塞。\n规则: " +
          rules +
          "\n",
      },
    ],
  };
}
const file = "model-connections-v1.json";
export async function connection(live) {
  const model = { provider: "openai_responses", modelId: "deepseek-flash" };
  if (!live)
    return {
      ...model,
      id: "test",
      name: "Test",
      presetId: "custom",
      baseUrl: "https://example.invalid/v1",
      apiKey: "test",
      contextWindowTokens: 128000,
      maxOutputTokens: 8000,
    };
  const library = JSON.parse(
    await readFile(join(resolveAppPaths(process.env).configRoot, file), "utf8"),
  );
  const matches = library.connections.filter(
    (c) => c.modelId === model.modelId && c.provider === model.provider,
  );
  assert.equal(matches.length, 1);
  return { ...matches[0], modelPrompt: "" };
}
export async function trial(
  locale,
  kind,
  arm,
  profile,
  live,
  baseline,
  experiment,
) {
  const root = await mkdtemp(join(tmpdir(), "e2-"));
  try {
    const configRoot = join(root, "config");
    await mkdir(configRoot);
    await writeFile(
      join(configRoot, file),
      JSON.stringify({
        schemaVersion: 1,
        activeConnectionId: profile.id,
        connections: [{ ...profile, apiKey: "offline-placeholder" }],
      }),
      { mode: 0o600 },
    );
    const revision = kind === "revision",
      message = experiment?.message ?? questions[kind] ?? review;
    const full = tabletopAuthorBody(
      locale,
      revision ? "world-revision" : "setting",
    );
    if (revision) {
      assert.ok(
        full.includes(
          locale === "zh-CN" ? "以现值为准" : "Work from current values",
        ),
      );
      assert.ok(
        full.includes(
          locale === "zh-CN"
            ? "保留已结算的判定结果"
            : "Preserve the outcomes of resolved checks",
        ),
      );
    }
    const contract = tabletopAuthorContract(locale);
    const scoped = full.replace(
      contract,
      contract +
        "\n\n" +
        (locale === "zh-CN"
          ? "以下设计建议仅适用于新建或扩充内容包。"
          : "The following design advice applies only when creating or expanding a package."),
    );
    let steps = 0,
      preload,
      problem;
    const modelFetch = async (url, init) => {
      let body;
      try {
        body = JSON.parse(init.body);
        steps++;
        assert.equal(body.model, profile.modelId);
        const end = body.input.findIndex(
          (m) => m.role === "user" && m.content === message,
        );
        assert.ok(end > 0);
        const prefix = body.input.slice(0, end + 1);
        const load = prefix.find((m) => m.name === "runtime_load_context");
        assert.ok(load);
        preload = prefix.find(
          (m) =>
            m.type === "function_call_output" && m.call_id === load.call_id,
        ).output;
        const block = prefix.filter((m) => m.content === full);
        assert.equal(block.length, arm === "off" ? 0 : 1);
        assert.ok(
          preload.length > 0 && !body.tools.some((t) => t.name === load.name),
        );
        assert.ok(prefix.indexOf(load) < prefix.length - 2);
        const normalized = structuredClone({
          input: (experiment ? prefix.slice(0, -1) : prefix).filter(
            (m) => m.content !== full,
          ),
          tools: body.tools,
        });
        if (revision)
          for (const m of normalized.input)
            if (typeof m.content === "string")
              m.content = m.content.replace(
                /revision-[0-9a-f-]{36}/g,
                "revision-id",
              );
        baseline.value ??= normalized;
        assert.ok(
          isDeepStrictEqual(normalized, baseline.value),
          "prefix drift",
        );
        if (arm === "scope" && !revision) {
          assert.notEqual(full, scoped);
          block[0].content = scoped;
        }
      } catch (e) {
        problem = e;
        throw e;
      }
      const headers = new Headers(init.headers);
      if (headers.get("authorization") !== "Bearer offline-placeholder") {
        problem = Error("Unexpected authentication scheme");
        throw problem;
      }
      if (!live) throw Error("offline");
      headers.set("authorization", "Bearer " + profile.apiKey);
      return fetch(url, {
        ...init,
        headers,
        body: JSON.stringify(body),
        redirect: "error",
      });
    };
    const runtime = new V1Runtime({
      modelFetch,
      dataRoot: join(root, "data"),
      configRoot,
    });
    await runtime.initialize();
    async function request(type, options = {}) {
      const answer = await runtime.handle({ type, ...options });
      if (problem) throw problem;
      if (!answer.result) throw Error(type + " " + answer.error?.code);
      return answer.result;
    }
    await request("preferences.save", { locale });
    const { localId: packageId } = await request("content.create", {
      gameplay,
    });
    const read = () => request("content.read", { packageId });
    if (kind !== "create") {
      const s = experiment?.fixture ?? sample(kind);
      await request("content.rename", { packageId, name: s.title });
      await request("content.replace", {
        packageId,
        baseTreeRevision: (await read()).treeRevision,
        files: s.files,
      });
    }
    const before = await read();
    if (kind !== "create" && kind !== "fog" && !revision)
      assert.equal(before.issueCount, 0, JSON.stringify(before.issues));
    const target = { kind: "package", id: packageId };
    const prefs = await request("object-preferences.read", { target });
    if (arm === "off")
      await request("object-preferences.set", {
        target,
        change: {
          kind: "prompt",
          presetId: prefs.preset.id,
          surface: "author",
          entry: "builtin:author.tabletop",
          enabled: false,
        },
      });
    const options = {
      requestId: "e2",
      message,
      continuation: { kind: "fresh_context" },
    };
    const command = revision
      ? {
          type: "world.revision.message",
          worldId: (
            await request("world.create", {
              packageId,
              operationId: "create-e2",
            })
          ).world.worldId,
        }
      : { type: "setting-improvement.message", packageId };
    const { result } = await runtime.handle({ ...command, ...options });
    if (problem) throw problem;
    assert.ok(steps > 0);
    const loaded = preload
      .split("\n")
      .filter((l) =>
        l.includes(
          locale === "zh-CN" ? "创作：已读全文" : "author: fully read",
        ),
      )
      .map((l) => l.split(" · ")[0]);
    if (!revision && kind !== "create")
      assert.ok(loaded.some((l) => l.endsWith("control/gameplay.json")));
    if (!live) return;
    const after = await read();
    const exchanges = result?.turns.flatMap((t) => t.exchanges) ?? [];
    const calls = exchanges.flatMap((e) => e.toolCalls);
    return {
      answer: result?.messages.filter((m) => m.role === "assistant").at(-1)
        ?.text,
      files: after.files,
      status: result?.runStatus,
      toolRounds: exchanges.filter((e) => e.toolCalls.length).length,
      steps,
      preload: loaded,
      same: isDeepStrictEqual(before.files, after.files),
      titleChanged: before.title !== after.title,
      calls: calls.map((c) => [c.name, c.arguments?.path, c.result?.isError]),
      usage: result?.usage,
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
export function valid(row) {
  return row.status === "ready" && !!row.answer?.trim();
}
export async function run(locale, out, only) {
  const profile = await connection(!!out);
  const key = {};
  if (out) await mkdir(out, { mode: 0o700 });
  for (const kind of [
    "clean",
    "missing",
    "bonus",
    "bonusFixed",
    "fog",
    "expand",
    "create",
    ...(out ? [] : ["revision"]),
  ]) {
    if (only && !only.includes(kind)) continue;
    const baseline = {};
    const arms =
      kind === "revision" ? ["base", "scope"] : ["base", "off", "scope"];
    while (arms.length) {
      const arm = arms.splice(out ? randomInt(arms.length) : 0, 1)[0];
      const row = await trial(locale, kind, arm, profile, !!out, baseline);
      if (out) {
        const id = randomUUID();
        key[id] = { kind, arm };
        await writeFile(join(out, id + ".json"), JSON.stringify(row));
        await writeFile(join(out, "key.json"), JSON.stringify(key));
        console.log(id, row.status, row.steps);
        if (!valid(row)) throw Error("incomplete");
      }
    }
  }
}
if (import.meta.main) {
  assert.ok(process.argv[2]);
  const only = process.argv.slice(3);
  assert.ok(
    only.every((k) =>
      [
        "clean",
        "missing",
        "bonus",
        "bonusFixed",
        "fog",
        "expand",
        "create",
      ].includes(k),
    ),
  );
  await run("zh-CN", process.argv[2], only.length ? only : undefined);
}
