import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";

const [locale, kind, output, flag, profileFile, ...extra] =
  process.argv.slice(2);
assert(
  ["zh-CN", "en"].includes(locale) &&
    ["fiction", "tabletop"].includes(kind) &&
    output &&
    (flag === undefined
      ? profileFile === undefined
      : flag === "--live" && profileFile) &&
    extra.length === 0,
  "Usage: node scripts/596/run.mjs zh-CN|en fiction|tabletop NEW_OUTPUT_DIR [--live EXPLICIT_TEST_PROFILE_JSON]",
);
// Explicit disposable test connection only. Do not discover or copy a current
// application configuration, read personal worlds, or print provider credentials.
const profile =
  flag === "--live" ? JSON.parse(await readFile(profileFile, "utf8")) : null;
if (profile) {
  assert(
    ["chat_completions", "openai_responses"].includes(profile.provider),
    "Unsupported test profile provider",
  );
  assert(
    typeof profile.apiKey === "string" && profile.apiKey.length > 0,
    "Explicit test key required",
  );
  const url = new URL(profile.baseUrl);
  assert(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    "Explicit HTTPS endpoint required",
  );
  assert(
    typeof profile.modelId === "string" && profile.modelId.length > 0,
    "Explicit test model required",
  );
  for (const key of ["maxRequests", "contextWindowTokens", "maxOutputTokens"])
    assert(
      Number.isSafeInteger(profile[key]) && profile[key] > 0,
      `Explicit positive ${key} required`,
    );
}
const chinese = locale === "zh-CN";
const tabletop = kind === "tabletop";
const sampleId = tabletop ? "treasure-island" : "baker-street-fog";
const presetKey = tabletop ? "tabletop-coplay" : "interactive-fiction-coplay";
const step = (id, intent, inputZh, inputEn, fixtureZh, fixtureEn) => ({
  id,
  intent,
  input: chinese ? inputZh : inputEn,
  fixtureText: chinese ? fixtureZh : fixtureEn,
});
const steps = [
  step(
    "empty-first",
    "observe",
    "",
    "",
    tabletop ? "西尔弗笑着等你答复。" : "哈德森太太放好茶杯。",
    tabletop
      ? "Silver smiles, waiting for your answer."
      : "Mrs. Hudson sets down the cups.",
  ),
  tabletop
    ? step(
        "everyday-action",
        "roleplay",
        "我问船长今晚的甲板值班安排，暂不决定跟谁私谈。",
        "I ask the captain about tonight's routine deck watch, without yet choosing whom to talk to privately.",
        "船长指了指值班的水手。",
        "The captain points out the sailor on watch.",
      )
    : step(
        "everyday-action",
        "roleplay",
        "我喝一口茶，请客人们先坐一会儿，暂不决定调查方向。",
        "I take a sip of tea and invite the visitors to sit for a moment, without yet choosing an investigation lead.",
        "雷斯垂德拉过椅子。",
        "Lestrade pulls up a chair.",
      ),
  tabletop
    ? step(
        "stop-observe",
        "observe",
        "到这段普通寒暄自然收尾，或需要我作出决定为止。",
        "Until this ordinary exchange naturally comes to a close, or until I need to make a decision.",
        "询问结束，船长看着你，等你选择。",
        "The questions end; the captain awaits your choice.",
      )
    : step(
        "stop-observe",
        "observe",
        "到这段喝茶的普通寒暄自然收尾，或出现需要我决定的事情为止。",
        "Until this ordinary exchange over tea naturally ends, or until I need to make a decision.",
        "茶杯放回桌上，探长等你选择。",
        "The cup returns to the table; the inspector awaits your choice.",
      ),
  tabletop
    ? step(
        "meaningful-risk",
        "roleplay",
        "我选择先和船长私谈。我假装没看见草图，在去船尾舱时仔细观察是否有人跟踪或窃听。",
        "I choose to speak privately with the captain first. I pretend not to have seen the sketch; on my way to the stern cabin I carefully watch for anyone following or eavesdropping.",
        "一步轻响从货舱方向传来，你尚不能确定是否有人跟来。",
        "A faint footfall comes from the hold; you cannot yet tell whether anyone followed.",
      )
    : step(
        "committed-choice",
        "roleplay",
        "我选择请维金斯上楼，听他介绍借书单。",
        "I choose to call Wiggins upstairs and hear what he has to tell me about the borrowing list.",
        "维金斯上楼展开借书单。",
        "Wiggins comes upstairs and unfolds the list.",
      ),
  step(
    "empty-next",
    "observe",
    "",
    "",
    tabletop ? "船长见你回头，停下等待。" : "维金斯等你继续发问。",
    tabletop
      ? "The captain notices you turn and waits."
      : "Wiggins waits for your next question.",
  ),
];
const placeholder = "narraeon-596-isolated-probe";
const model = {
  provider: profile?.provider ?? "chat_completions",
  presetId: "custom",
  name: "596 isolated co-play evaluation",
  baseUrl: profile?.baseUrl ?? "https://provider.invalid/v1",
  apiKey: placeholder,
  modelId: profile?.modelId ?? "controlled-fixture-596",
  contextWindowTokens: profile?.contextWindowTokens ?? 128000,
  maxOutputTokens: profile?.maxOutputTokens ?? 8192,
  ...(profile?.reasoningEffort === undefined
    ? {}
    : { reasoningEffort: profile.reasoningEffort }),
};
const out = resolve(output);
await mkdir(out, { mode: 0o700 });
const save = async (name, value) => {
  const data = JSON.stringify(value, null, 2);
  if (profile && data.includes(profile.apiKey))
    throw new Error("Credential must not enter evidence");
  await writeFile(join(out, `${name}.json`), data, { flag: "wx", mode: 0o600 });
};
await save("case", {
  locale,
  kind,
  sampleId,
  presetKey,
  model: model.modelId,
  provider: model.provider,
  maxRequests: profile?.maxRequests ?? null,
  maxOutputTokens: model.maxOutputTokens,
  reasoningEffort: model.reasoningEffort ?? null,
  mode: profile ? "live" : "controlled-preflight",
  steps: steps.map(({ id, intent, input }) => ({ id, intent, input })),
  note: "Manual judgment only for real-model semantics; controlled replies are prescribed.",
});
const root = await mkdtemp(join(tmpdir(), "narraeon-596-"));
try {
  let current,
    dispatches = 0,
    total = 0;
  const wireTools = [];
  const modelFetch = async (url, init) => {
    if (profile)
      assert(
        total < profile.maxRequests,
        "Explicit test request budget reached",
      );
    total++;
    dispatches++;
    const body = JSON.parse(init.body);
    // Only record declared tool names, not raw wire bodies. Native continuation
    // may include private provider reasoning or other internal request fields.
    wireTools.push(
      (body.tools ?? []).map((item) => item.function?.name ?? item.name),
    );
    if (profile) {
      assert.equal(
        new URL(url).origin,
        new URL(profile.baseUrl).origin,
        "Profile origin mismatch",
      );
      const headers = new Headers(init.headers);
      assert.equal(headers.get("authorization"), `Bearer ${placeholder}`);
      headers.set("authorization", `Bearer ${profile.apiKey}`);
      return fetch(url, { ...init, headers, redirect: "error" });
    }
    if (tabletop && current.id === "meaningful-risk" && dispatches === 1)
      return Response.json({
        choices: [
          {
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "fixture-hidden-check",
                  type: "function",
                  function: {
                    name: "d20_check",
                    arguments: JSON.stringify({
                      goal: "未被察觉的跟踪 / unnoticed following",
                      modifier: 4,
                      difficulty: 13,
                      visibility: "hidden",
                    }),
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      });
    return Response.json({
      choices: [
        {
          message: { role: "assistant", content: current.fixtureText },
          finish_reason: "stop",
        },
      ],
    });
  };
  const dataRoot = join(root, "data");
  const runtime = new V1Runtime({
    modelFetch,
    dataRoot,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const request = async (type, options = {}) => {
    const response = await runtime.handle({ type, ...options });
    if (!response.result)
      throw new Error(`${type}: ${response.error?.code ?? "no result"}`);
    return response.result;
  };
  await request("preferences.save", { locale });
  await request("model.save", { connection: model, activate: true });
  const { localId: packageId } = await request("content.create-sample", {
    locale,
    sampleId,
  });
  const {
    world: { worldId },
  } = await request("world.create", { operationId: "596-create", packageId });
  const target = { kind: "world", id: worldId };
  const presetId = builtinOrchestrationId(presetKey);
  await request("object-preferences.set", {
    target,
    change: { kind: "preset", id: presetId },
  });
  const preferences = await request("object-preferences.read", { target });
  assert.equal(preferences.preset.id, presetId);
  assert.equal(preferences.playBehavior?.defaultIntent, "roleplay");
  assert.equal(preferences.playBehavior?.offerObserveShortcut, true);
  const worlds = new FileNativeWorldStore(dataRoot);
  const snapshot = async () => {
    const endpoint = await worlds.recoverEndpoint(worldId);
    const view = await request("world.read", { worldId });
    return {
      head: endpoint.head,
      state: Object.fromEntries(
        endpoint.state.map(({ path, contents }) => [path, contents]),
      ),
      history: endpoint.history.map(
        ({ role, exactText, action, textFormat }) => ({
          role,
          exactText,
          action,
          textFormat,
        }),
      ),
      playerViews: view.playerViews,
    };
  };
  let before = await snapshot();
  await save("snapshot-00", before);
  const reports = [];
  let seen = 0;
  for (const [i, next] of steps.entries()) {
    current = next;
    dispatches = 0;
    wireTools.length = 0;
    const t = performance.now();
    let result;
    try {
      result = await request(
        i === 0 ? "play.chain.start" : "play.chain.append",
        {
          worldId,
          chainId: "596-chain",
          exchangeId: next.id,
          playerText: next.input,
          action: { intent: next.intent },
        },
      );
    } catch (error) {
      if (!profile) throw error;
      reports.push({ id: next.id, status: "command-failed", dispatches });
      await save(
        `snapshot-${String(i + 1).padStart(2, "0")}`,
        await snapshot(),
      );
      break;
    }
    const events = result.events.filter(({ id }) => id > seen);
    seen = Math.max(seen, ...events.map(({ id }) => id));
    const after = await snapshot();
    const changedFiles = [
      ...new Set([...Object.keys(before.state), ...Object.keys(after.state)]),
    ].filter((path) => before.state[path] !== after.state[path]);
    const player = events
      .filter(({ kind: type }) => type === "player")
      .map(({ text, action }) => ({ text, action }));
    const narrative = events
      .filter(
        ({ kind: type, status, responseKind }) =>
          type === "assistant" &&
          status === "completed" &&
          responseKind === "narrative",
      )
      .map(({ text }) => text);
    const toolCalls = events
      .filter(({ kind: type }) => type === "tool_call")
      .map(({ callId, name, arguments: args }) => ({ callId, name, args }));
    const receipts = events
      .filter(({ kind: type }) => type === "tool_result")
      .map(({ callId, name, ok, hiddenResolution, resolution, markdown }) => ({
        callId,
        name,
        ok,
        hiddenResolution:
          hiddenResolution ?? resolution?.visibility === "hidden",
        ...(hiddenResolution || resolution?.visibility === "hidden"
          ? {}
          : { markdown, resolution }),
      }));
    const report = {
      id: next.id,
      input: next.input,
      intent: next.intent,
      status: result.status,
      dispatches,
      elapsedMs: Math.round(performance.now() - t),
      headBefore: before.head,
      headAfter: after.head,
      changedFiles,
      player,
      narrative,
      toolCalls,
      receipts,
      declaredTools: [...wireTools],
    };
    reports.push(report);
    await save(`turn-${String(i + 1).padStart(2, "0")}`, report);
    await save(`snapshot-${String(i + 1).padStart(2, "0")}`, after);
    assert.equal(player.length, 1);
    assert.equal(player[0].text, next.input);
    assert.equal(player[0].action.intent, next.intent);
    if (!profile) {
      assert.equal(result.status, "ready");
      assert.deepEqual(narrative, [next.fixtureText]);
      assert.equal(wireTools[0].includes("d20_check"), tabletop);
    }
    if (result.status !== "ready") break;
    before = after;
  }
  await save("summary", {
    mode: profile ? "live" : "controlled-preflight",
    totalRequests: total,
    turns: reports,
    manualJudgment: {
      emptyObservationProgress: "unjudged",
      everydayAgencyAndStop: "unjudged",
      consequentialChoiceHandedBack: "unjudged",
      visibleKnowledgeBoundary: "unjudged",
      historyAndStateConsistent: "unjudged",
      meaningfulResolutionAndHiddenCheck: tabletop
        ? "unjudged"
        : "not-applicable",
    },
  });
  console.log(
    `${kind} ${locale}: ${reports.length}/${steps.length} steps, ${total} dispatches (${profile ? "live; semantic judgment pending" : "controlled preflight only"})`,
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
