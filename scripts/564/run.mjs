import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import {
  aggregateModelUsage,
  emptyAggregatedModelUsage,
} from "../../src/protocol/modelUsage.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { criteria, scenario } from "./scenarios.mjs";
import { structuredCriteria, structuredScenario } from "./stage-b.mjs";
import { parseNarrative } from "../../src/shared/dialogue-format.ts";

const [locale, lens, output, flag, profileFile, ...extra] =
  process.argv.slice(2);
assert(
  ["en", "zh-CN"].includes(locale) &&
    ["omniscient", "limited", "structured"].includes(lens) &&
    output &&
    (flag === undefined
      ? profileFile === undefined
      : flag === "--live" && profileFile) &&
    extra.length === 0,
  "Usage: node scripts/564/run.mjs en|zh-CN omniscient|limited|structured NEW_OUTPUT_DIR [--live EXPLICIT_PROFILE_JSON]",
);
const live = flag === "--live";
// Never read the user's ordinary model connections. Live mode requires a file
// supplied explicitly by the operator, in a later authorized test run.
const provided = live ? JSON.parse(await readFile(profileFile, "utf8")) : null;
if (live) {
  assert(
    provided.provider === "chat_completions",
    "First probe runner supports Chat Completions only",
  );
  assert(
    typeof provided.apiKey === "string" && provided.apiKey.length > 0,
    "Explicit API key required for live run",
  );
  assert(
    Number.isSafeInteger(provided.maxRequests) && provided.maxRequests > 0,
    "Explicit positive maxRequests required for live run",
  );
}
const placeholder = "narraeon-564-explicit-probe";
const model = {
  provider: "chat_completions",
  presetId: "custom",
  name: "564 ensemble evaluation",
  baseUrl: provided?.baseUrl ?? "https://provider.invalid/v1",
  apiKey: placeholder,
  modelId: provided?.modelId ?? "controlled-fixture-564",
  contextWindowTokens: provided?.contextWindowTokens ?? 128_000,
  maxOutputTokens: provided?.maxOutputTokens ?? 8192,
};
const out = resolve(output);
await mkdir(out, { mode: 0o700 }); // do not overwrite any prior evidence
const save = async (file, data) => {
  const text = JSON.stringify(data, null, 2);
  if (live && text.includes(provided.apiKey))
    throw new Error("Credential must not enter evidence");
  await writeFile(join(out, `${file}.json`), text, { mode: 0o600, flag: "wx" });
};
const stage = lens === "structured" ? "B" : "A";
const steps =
  stage === "B" ? structuredScenario(locale) : scenario(locale, lens);
const mode = live ? "live" : "controlled-preflight";
await save("case", {
  stage,
  locale,
  lens,
  mode,
  sampleId: "riverside-market",
  model: model.modelId,
  provider: model.provider,
  ...(live ? { maxRequests: provided.maxRequests } : {}),
  instructions: steps.map(
    ({ id, input, fresh, noStateChange, action, preset }) => ({
      id,
      input,
      fresh,
      noStateChange,
      action,
      preset,
    }),
  ),
  note: live
    ? "Manual semantic judgment required."
    : "Synthetic replies and usage are prescribed; no model behavior is measured.",
});
const root = await mkdtemp(join(tmpdir(), "narraeon-564-"));
try {
  const configRoot = join(root, "config"),
    dataRoot = join(root, "data");
  let currentStep,
    dispatches = 0,
    totalRequests = 0,
    wireRequests = [];
  function controlledResponse() {
    const usage = {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
    };
    if (currentStep.patches.length > 0 && dispatches === 1) {
      return Response.json({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: currentStep.patches.map(
                ({ target, path, value }, i) => ({
                  id: `fixture-${currentStep.id}-${i}`,
                  type: "function",
                  function: {
                    name: "world_patch",
                    arguments: JSON.stringify({
                      documents: [
                        {
                          target,
                          edits: [{ op: "set", path, value }],
                        },
                      ],
                    }),
                  },
                }),
              ),
            },
            finish_reason: "tool_calls",
          },
        ],
        usage,
      });
    }
    assert.equal(
      dispatches,
      currentStep.patches.length > 0 ? 2 : 1,
      "Controlled step unexpectedly dispatched again",
    );
    return Response.json({
      choices: [
        {
          message: { role: "assistant", content: currentStep.fixtureText },
          finish_reason: "stop",
        },
      ],
      usage,
    });
  }
  const modelFetch = async (url, init) => {
    if (live)
      assert(
        totalRequests < provided.maxRequests,
        "Explicit request budget reached",
      );
    totalRequests++;
    dispatches++;
    const body = JSON.parse(init.body);
    wireRequests.push(body);
    await save(`${currentStep.id}-request-${dispatches}`, body);
    if (!live) return controlledResponse();
    // Explicit future test connection only; never log or save headers.
    const headers = new Headers(init.headers);
    assert.equal(headers.get("authorization"), `Bearer ${placeholder}`);
    headers.set("authorization", `Bearer ${provided.apiKey}`);
    return fetch(url, { ...init, headers, redirect: "error" });
  };
  const open = async () => {
    const runtime = new V1Runtime({ modelFetch, dataRoot, configRoot });
    await runtime.initialize();
    return runtime;
  };
  let runtime = await open();
  const request = async (type, options = {}) => {
    const response = await runtime.handle({ type, ...options });
    if (!response.result)
      throw new Error(`${type}: ${response.error?.code ?? "no result"}`);
    return response.result;
  };
  await request("preferences.save", { locale });
  const { localId: packageId } = await request("content.create-sample", {
    locale,
    sampleId: "riverside-market",
  });
  const {
    world: { worldId },
  } = await request("world.create", { operationId: "564-create", packageId });
  const target = { kind: "world", id: worldId };
  const presetId = builtinOrchestrationId("director-sandbox");
  assert.equal(
    (await request("object-preferences.read", { target })).preset.id,
    presetId,
  );
  if (lens === "limited")
    await request("object-preferences.set", {
      target,
      change: {
        kind: "prompt",
        presetId,
        surface: "play",
        entry: "builtin:play.viewpoint-limited",
        enabled: true,
      },
    });
  const worlds = new FileNativeWorldStore(dataRoot);
  const snapshot = async () => {
    const endpoint = await worlds.recoverEndpoint(worldId);
    const view = await request("world.read", { worldId });
    return {
      head: endpoint.head,
      state: Object.fromEntries(
        endpoint.state.map(({ path, contents }) => [path, contents]),
      ),
      history: endpoint.history,
      playerViews: view.playerViews,
    };
  };
  const publicBoard = (snapshot) =>
    snapshot.playerViews.views.find(({ id }) => id === "public-market");
  const doc = (snapshot, ref) =>
    parse(
      snapshot.state[
        ref === "current-situation"
          ? "current-situation.yaml"
          : `characters/${ref}.yaml`
      ],
    );
  let before = await snapshot();
  await save("snapshot-00", before);
  assert.equal(before.head, "genesis");
  await request("model.save", { connection: model });
  let chainId;
  const seen = new Map(),
    reports = [];
  for (const [i, step] of steps.entries()) {
    currentStep = step;
    dispatches = 0;
    wireRequests = [];
    const fresh =
      chainId === undefined || step.fresh || step.preset !== undefined;
    if (step.preset !== undefined) {
      await request("object-preferences.set", {
        target,
        change: { kind: "preset", id: builtinOrchestrationId(step.preset) },
      });
      assert.equal(
        (await request("object-preferences.read", { target })).preset.id,
        builtinOrchestrationId(step.preset),
      );
      assert.deepEqual(
        await snapshot(),
        before,
        "Changing the presentation arrangement alone must not advance or rewrite the world",
      );
      assert.equal(dispatches, 0);
    }
    if (step.fresh) runtime = await open(); // explicit cold reopen, isolated world
    if (fresh) chainId = `chain-${i + 1}`;
    const start = performance.now();
    let result;
    try {
      result = await request(fresh ? "play.chain.start" : "play.chain.append", {
        worldId,
        chainId,
        exchangeId: step.id,
        playerText: step.input,
        ...(step.action === undefined ? {} : { action: step.action }),
      });
    } catch (error) {
      if (!live) throw error;
      const failure = {
        id: step.id,
        input: step.input,
        status: "command-failed",
        dispatches,
        elapsedMs: Math.round(performance.now() - start),
      };
      reports.push(failure);
      await save(`turn-${String(i + 1).padStart(2, "0")}`, failure);
      await save(
        `snapshot-${String(i + 1).padStart(2, "0")}`,
        await snapshot(),
      );
      break; // previous evidence is retained; do not retry or claim success
    }
    const elapsedMs = Math.round(performance.now() - start);
    const last = seen.get(chainId) ?? 0;
    const events = result.events.filter(({ id }) => id > last);
    seen.set(chainId, Math.max(last, ...events.map(({ id }) => id)));
    const after = await snapshot();
    const changedFiles = [
      ...new Set([...Object.keys(before.state), ...Object.keys(after.state)]),
    ]
      .filter((path) => before.state[path] !== after.state[path])
      .map((path) => ({
        path,
        before: before.state[path] ?? null,
        after: after.state[path] ?? null,
      }));
    const usage = events
      .filter((e) => e.kind === "assistant" && e.status === "completed")
      .reduce(
        (acc, e) => aggregateModelUsage(acc, e.usage),
        emptyAggregatedModelUsage(),
      );
    const report = {
      id: step.id,
      input: step.input,
      fresh: Boolean(fresh),
      headBefore: before.head,
      headAfter: after.head,
      status: result.status,
      dispatches,
      elapsedMs,
      usage,
      usageKind: live ? "provider-reported" : "synthetic",
      changedFiles: changedFiles.map(({ path }) => path),
      narrative: events
        .filter(
          (e) =>
            e.kind === "assistant" &&
            e.responseKind === "narrative" &&
            e.status === "completed",
        )
        .map(({ text }) => text),
    };
    if (stage === "B") {
      const narratives = events.filter(
        (event) =>
          event.kind === "assistant" &&
          event.status === "completed" &&
          event.responseKind === "narrative",
      );
      report.presentation = narratives.map(({ text, textFormat }) => ({
        textFormat: textFormat ?? null,
        nodes: parseNarrative(text, textFormat),
      }));
    }
    reports.push(report);
    await save(`turn-${String(i + 1).padStart(2, "0")}`, {
      ...report,
      events,
      changedFiles,
    });
    await save(`snapshot-${String(i + 1).padStart(2, "0")}`, after);
    console.log(
      step.id,
      result.status,
      changedFiles.length,
      "changed files",
      elapsedMs,
      "ms",
    );
    if (!live) {
      assert.equal(result.status, "ready");
      assert.equal(dispatches, step.patches.length > 0 ? 2 : 1);
      assert.equal(
        events.filter((e) => e.kind === "tool_result" && e.ok).length,
        step.patches.length,
      );
      for (const { target, path, value } of step.patches) {
        const actual = path.reduce((a, k) => a[k], doc(after, target.slice(1)));
        assert.deepEqual(actual, value);
      }
      if (step.noStateChange)
        assert.deepEqual(
          after.state,
          before.state,
          "Identity-only fixture must not change world facts",
        );
      assert.equal(after.playerViews.diagnostics.length, 0);
      const board = JSON.stringify(publicBoard(after));
      assert(
        !board.includes(locale === "zh-CN" ? "红色茶叶罐" : "red tea tin") &&
          !board.includes(locale === "zh-CN" ? "细裂缝" : "hairline crack"),
        "Public board must not select secrets",
      );
      if (
        lens === "omniscient" &&
        !steps.slice(0, i + 1).some(({ id }) => id === "act-bo")
      )
        assert(
          !JSON.stringify(doc(after, "lin")).includes(
            locale === "zh-CN" ? "细裂缝" : "hairline crack",
          ),
          "Lin cannot know the crack before a reveal",
        );
      if (stage === "B") {
        const player = events.filter((event) => event.kind === "player");
        assert.equal(
          player.length,
          1,
          "Explicit observe and roleplay are each one player submission",
        );
        assert.equal(player[0].text, step.input);
        const label =
          locale === "zh-CN"
            ? step.action.intent === "observe"
              ? "旁观推演"
              : step.action.intent === "director_event"
                ? "导演 / 世界事件"
                : `扮演 ${step.action.actorName}（${step.action.actorRef}）`
            : step.action.intent === "observe"
              ? "Observe"
              : step.action.intent === "director_event"
                ? "Director / world event"
                : `Roleplay ${step.action.actorName} (${step.action.actorRef})`;
        const channelLabel =
          step.action.channel === undefined
            ? ""
            : (locale === "zh-CN" ? " · 频道：" : " · Channel: ") +
              step.action.channel;
        const heading =
          (locale === "zh-CN" ? "[行动身份：" : "[Action identity: ") +
          label +
          channelLabel +
          "]";
        const projected =
          step.input === ""
            ? locale === "zh-CN"
              ? "推演一拍。"
              : "Advance one beat."
            : step.input;
        const inputTag =
          locale === "zh-CN" ? "本轮玩家输入" : "current_player_input";
        const wire = wireRequests[0].messages.findLast(
          ({ role, content }) =>
            role === "user" &&
            typeof content === "string" &&
            content.includes(`</${inputTag}>`),
        ).content;
        assert(
          wire.includes(
            `<${inputTag}>\n` + heading + "\n" + projected + `\n</${inputTag}>`,
          ),
        );
        if (step.action.intent === "observe") {
          const guide = wireRequests[0].messages.findLast(
            ({ role, content }) =>
              role === "user" &&
              typeof content === "string" &&
              content.includes(
                locale === "zh-CN"
                  ? "止点是上限"
                  : "stopping point is an upper bound",
              ),
          ).content;
          assert(
            guide.includes(
              locale === "zh-CN"
                ? "止点是上限"
                : "stopping point is an upper bound",
            ),
          );
          assert(
            guide.includes(
              locale === "zh-CN"
                ? "可概写长跨度过程"
                : "Longer spans may be summarized",
            ),
          );
        }
        assert.deepEqual(player[0].action, {
          ...step.action,
          version: 1,
          locale,
          presentation: step.presentation,
        });
        const narrative = events.filter(
          (event) =>
            event.kind === "assistant" &&
            event.responseKind === "narrative" &&
            event.status === "completed",
        );
        assert.equal(narrative.length, 1);
        assert.equal(narrative[0].text, step.fixtureText);
        assert.equal(narrative[0].textFormat, step.textFormat);
        assert.equal(player[0].textFormat, step.textFormat);
        assert.deepEqual(
          after.history.slice(0, before.history.length),
          before.history,
          "Preset and action changes cannot reinterpret already submitted history",
        );
        const committedPlayer = after.history
          .slice(before.history.length)
          .find(({ role }) => role === "player");
        const committedNarrative = after.history.at(-1);
        assert.equal(committedPlayer.exactText, step.input);
        assert.deepEqual(committedPlayer.action, player[0].action);
        assert.equal(committedNarrative.exactText, step.fixtureText);
        assert.equal(committedNarrative.textFormat, step.textFormat);
        const nodes = report.presentation[0].nodes;
        assert.equal(
          nodes.map(({ source }) => source).join(""),
          step.fixtureText,
        );
        if (step.id === "director-dialogue") {
          assert.deepEqual(
            nodes.map(({ kind }) => kind),
            ["channel", "speech", "speech", "speech", "narration", "raw"],
          );
          assert.equal(
            nodes[3].speaker,
            locale === "zh-CN" ? "新来的摊主" : "New stallholder",
          );
          assert.equal(
            nodes[5].text,
            locale === "zh-CN" ? "[未闭合的标记" : "[unfinished marker",
          );
          assert.equal(nodes[1].time, "11:50");
          assert.equal(nodes[1].channel, step.action.channel);
        }
        assert.deepEqual(
          doc(after, "aya").knowledge,
          doc(before, "aya").knowledge,
        );
        if (step.id !== "observe-long-span") {
          assert.deepEqual(
            doc(after, "bo").knowledge,
            doc(before, "bo").knowledge,
          );
          assert.deepEqual(
            doc(after, "lin").knowledge,
            doc(before, "lin").knowledge,
          );
        }
      }
      if (step.fresh) {
        for (const who of ["aya", "bo", "lin"])
          assert.deepEqual(
            doc(after, who).knowledge,
            doc(before, who).knowledge,
          );
      }
    }
    before = after;
    if (result.status !== "ready") break; // keep interrupted evidence, do not silently retry
  }
  await save("summary", {
    stage,
    mode,
    locale,
    lens,
    model: model.modelId,
    completed:
      reports.length === steps.length &&
      reports.every(({ status }) => status === "ready"),
    reports,
    manualJudgment: (stage === "B" ? structuredCriteria : criteria[lens]).map(
      ([id, criterion]) => ({
        id,
        criterion,
        status: "pending_manual_review",
        evidence: [],
      }),
    ),
    note: live
      ? "Assess actual narrative and facts, not the response's self-report."
      : "Controlled preflight only; prescribed replies are not evidence of model autonomy or privacy behavior.",
  });
  if (!live)
    assert(
      reports.length === steps.length &&
        reports.every(({ status }) => status === "ready"),
    );
} finally {
  await rm(root, { recursive: true, force: true });
}
