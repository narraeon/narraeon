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

const [locale, lens, output, flag, profileFile, ...extra] =
  process.argv.slice(2);
assert(
  ["en", "zh-CN"].includes(locale) &&
    ["omniscient", "limited"].includes(lens) &&
    output &&
    (flag === undefined
      ? profileFile === undefined
      : flag === "--live" && profileFile) &&
    extra.length === 0,
  "Usage: node scripts/564/run.mjs en|zh-CN omniscient|limited NEW_OUTPUT_DIR [--live EXPLICIT_PROFILE_JSON]",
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
const steps = scenario(locale, lens);
const mode = live ? "live" : "controlled-preflight";
await save("case", {
  stage: "A",
  locale,
  lens,
  mode,
  sampleId: "riverside-market",
  model: model.modelId,
  provider: model.provider,
  instructions: steps.map(({ id, input, fresh, noStateChange }) => ({
    id,
    input,
    fresh,
    noStateChange,
  })),
  note: live
    ? "Manual semantic judgment required."
    : "Synthetic replies and usage are prescribed; no model behavior is measured.",
});
const root = await mkdtemp(join(tmpdir(), "narraeon-564-"));
try {
  const configRoot = join(root, "config"),
    dataRoot = join(root, "data");
  let currentStep,
    dispatches = 0;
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
                      target,
                      edits: [{ op: "set", path, value }],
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
    dispatches++;
    const body = JSON.parse(init.body);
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
    const fresh = chainId === undefined || step.fresh;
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
    stage: "A",
    mode,
    locale,
    lens,
    model: model.modelId,
    completed:
      reports.length === steps.length &&
      reports.every(({ status }) => status === "ready"),
    reports,
    manualJudgment: criteria[lens].map(([id, criterion]) => ({
      id,
      criterion,
      status: "pending_manual_review",
      evidence: [],
    })),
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
