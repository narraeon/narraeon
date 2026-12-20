import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { isDeepStrictEqual } from "node:util";
import { parse } from "yaml";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { parseArguments } from "../../src/runtime/model/ProviderValues.ts";
import { coerceToolArguments } from "../../src/runtime/model/ToolArgumentCoercion.ts";
import { runtimeToolInputSchema } from "../../src/runtime/prompt/FileNativeToolRegistry.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { names, scenario } from "./scenarios.mjs";

const locales = ["en", "zh-CN"];
const providers = [
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
  "google_interactions",
];
const [arm, mode, kind = "all", repeatArg = "1"] = process.argv.slice(2);
const repeats = Number(repeatArg);
const live = mode === "live";
const wire = mode === "wire";
const seed = mode === "seed";
assert(["A", "B", "C"].includes(arm));
assert(["wire", "scripted", "live", "seed"].includes(mode));
assert(Number.isInteger(repeats) && repeats >= 1 && repeats <= 10);
assert(
  kind === "all" ||
    names.includes(kind) ||
    (mode === "scripted" && kind === "accounting"),
);
const v2 = arm === "C";
const maxDispatches = 14;
const maxOutputTokens = 2048;
const modelId = live ? process.env.NARRAEON_543_TEST_MODEL : "synthetic-model";
let testUrl;
let testKey;
if (live) {
  // No fallback to Narraeon's local config, account sessions, or project defaults.
  testUrl = new URL(
    process.env.NARRAEON_543_TEST_URL ?? "https://invalid.invalid/v1",
  );
  testKey = process.env.NARRAEON_543_TEST_KEY;
  assert(
    process.env.NARRAEON_543_LIVE_APPROVED === "yes" && modelId && testKey,
    "Live mode needs an explicitly approved external test connection",
  );
  assert(
    testUrl.protocol === "https:" &&
      !testUrl.username &&
      !testUrl.password &&
      !testUrl.search &&
      !testUrl.hash,
  );
}

const archivePath = (locale) => {
  const dir = process.env.NARRAEON_543_FIXTURES;
  assert(
    dir?.startsWith("/"),
    "Set NARRAEON_543_FIXTURES to a dedicated absolute directory outside the repository",
  );
  return join(dir, locale + ".narraeon-world.zip");
};
const sha = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const emit = (value) => console.log(JSON.stringify({ arm, mode, ...value }));
const syntheticUrl = "https://provider.invalid/v1";
const patchInputSchema = runtimeToolInputSchema("world_patch");
assert(patchInputSchema);

function definition(body, provider) {
  const tools = body.tools.map((t) =>
    provider === "chat_completions" ? t.function : t,
  );
  const found = tools.filter((t) => t?.name === "world_patch");
  assert.equal(found.length, 1, "One world_patch per dispatch");
  const { description, parameters, input_schema } = found[0];
  return { description, schema: parameters ?? input_schema };
}

function describeWire(patch, locale) {
  const branches = patch.schema.properties.edits.items.oneOf;
  const example =
    /"edits"|"locator":|"path":/.test(patch.description) ||
    /"locator":|"path":/.test(patch.schema.properties.edits.description);
  const summary = branches.map((branch) => ({
    ops: branch.properties.op.enum ?? [branch.properties.op.const],
    required: branch.required,
    described: Boolean(branch.description && branch.properties.op.description),
    fields: Object.keys(branch.properties).sort(),
  }));
  assert(branches.length > 1 && summary.every((b) => b.described));
  assert(summary.some((b) => b.ops.includes(v2 ? "set" : "replace")));
  assert.equal(
    summary.some((b) => b.fields.includes("locator")),
    !v2,
  );
  assert.equal(
    summary.some((b) => b.fields.includes("path")),
    v2,
  );
  assert.equal(patch.schema.properties.edits.maxItems, 32);
  return {
    locale,
    schemaShape: sha(
      JSON.parse(
        JSON.stringify(patch.schema, (k, v) =>
          ["description", "examples"].includes(k) ? undefined : v,
        ),
      ),
    ),
    prose: sha(patch),
    explicitExample: example,
    branches: summary,
  };
}

function mockResponse(calls, i, text) {
  return new Response(
    JSON.stringify({
      id: "response-" + i,
      status: "completed",
      output: calls?.map(({ name, arguments: args }, j) => ({
        type: "function_call",
        id: `item-${i}-${j}`,
        call_id: `call-${i}-${j}`,
        name,
        arguments: JSON.stringify(args),
      })) ?? [
        {
          type: "message",
          id: "item-" + i,
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text }],
        },
      ],
    }),
    { headers: { "content-type": "application/json" } },
  );
}

function receiptMetrics(events, calls, receipts) {
  const result = {
    patchCalls: 0,
    editCount: 0,
    failedEdits: 0,
    noOpEdits: 0,
    partialCalls: 0,
    unchangedCalls: 0,
    unclassifiedEdits: 0,
    uncountableBatches: 0,
    repairedCalls: 0,
    repairedFields: 0,
    repairedTopLevelPaths: 0,
    modelRetryCandidates: 0,
    locatorHints: 0,
    scopeHints: 0,
  };
  const seen = new Set();
  const failed = new Set();
  for (const e of events) {
    if (
      e.kind !== "tool_result" ||
      e.replayed ||
      !calls.has(e.callId) ||
      seen.has(e.callId)
    )
      continue;
    seen.add(e.callId);
    // Count the batch as Runtime decodes it; keep the original arguments
    // separate and take repair paths only from the receipt actually sent.
    const { arguments: args } = coerceToolArguments(
      patchInputSchema,
      calls.get(e.callId),
    );
    const receipt = receipts.get(e.callId) ?? "";
    const n = Array.isArray(args?.edits) ? args.edits.length : null;
    const target = args?.target;
    if (/Fix the locator first|先修正定位器/u.test(receipt))
      result.locatorHints++;
    if (/before writing it, then resend|再重发(?:修正后的)?整批/u.test(receipt))
      result.scopeHints++;
    result.patchCalls++;
    if (failed.has(target)) result.modelRetryCandidates++;
    if (n === null) result.uncountableBatches++;
    else result.editCount += n;
    const repairLine =
      receipt
        .split("\n")
        .find((line) =>
          /Runtime (?:note: these arguments|说明：以下参数)/.test(line),
        ) ?? "";
    const repairs = [
      ...new Set(
        [
          ...repairLine.matchAll(/"((?:edits\[\d+\](?:\.[a-z]+)*)|edits)"/gi),
        ].map((match) => match[1]),
      ),
    ];
    if (repairs.length) result.repairedCalls++;
    result.repairedFields += repairs.length;
    result.repairedTopLevelPaths += repairs.filter((path) =>
      /^edits\[\d+\]\.path$/.test(path),
    ).length;
    const noops = new Set(
      [...receipt.matchAll(/(?:edit #(\d+) no-op|第 (\d+) 条编辑无变化)/g)].map(
        (m) => Number(m[1] ?? m[2]),
      ),
    ).size;
    result.noOpEdits += noops;
    if (
      /^@[^\s]+ (?:unchanged|无变化)\b/u.test(receipt) ||
      /^@[^\s]+ 无变化/u.test(receipt)
    )
      result.unchangedCalls++;
    const totals =
      /(?:(\d+)\/(\d+) edits applied|已应用 (\d+)\/(\d+) 条编辑)/u.exec(
        receipt,
      );
    if (e.ok && totals && n !== null && Number(totals[2] ?? totals[4]) === n) {
      const applied = Number(totals[1] ?? totals[3]);
      if (applied > 0 && applied + noops < n) result.partialCalls++;
      if (applied + noops < n) failed.add(target);
      result.failedEdits += Math.max(0, n - applied - noops);
    } else if (
      !e.ok &&
      /zero (?:writes|edits)|零写入|applied none of its edits|编辑均未生效|all edits (?:were )?invalid/iu.test(
        receipt,
      )
    ) {
      result.failedEdits += Math.max(0, (n ?? 0) - noops);
      failed.add(target);
    } else if (!e.ok) {
      result.unclassifiedEdits += n ?? 0;
      failed.add(target);
    }
  }
  return result;
}

async function trial(locale, name, provider, repeat) {
  const root = await mkdtemp(join(tmpdir(), "narraeon-543-"));
  const dataRoot = join(root, "data");
  const configRoot = join(root, "config");
  const config = {
    provider,
    baseUrl: syntheticUrl,
    apiKey: "placeholder",
    modelId,
    id: "test",
    name: "Experiment",
    presetId: "custom",
    contextWindowTokens: 64000,
    maxOutputTokens,
  };
  const task = scenario(name, locale, v2);
  const worlds = new FileNativeWorldStore(dataRoot);
  let worldId,
    dispatches = 0,
    firstWire,
    firstPatchCommitted,
    protectedState,
    missingUsage = 0;
  let problem;
  const usage = Object.fromEntries(
    ["inputTokens", "outputTokens", "cacheReadTokens", "reasoningTokens"].map(
      (k) => [k, 0],
    ),
  );
  const patchArgs = new Map();
  const patchReceipts = new Map();
  let historyCarried = false;
  let oldNativeCallsCarried = false;
  const snapshot = async () => {
    const files = (await worlds.recoverEndpoint(worldId)).state;
    const state = Object.fromEntries(
      files.map(({ path, contents }) => [path, contents]),
    );
    const yamlBody = (path) => {
      const body = parse(state[path]);
      delete body.$document;
      return body;
    };
    const log = state["continuity/dock-log.md"].replace(
      /^---\n[\s\S]*?\n---\n/u,
      "",
    );
    const tracked = new Set([
      "current-situation.yaml",
      "items/cargo.yaml",
      "continuity/dock-log.md",
    ]);
    const untouched = files
      .toSorted((a, b) => a.path.localeCompare(b.path))
      .map(({ path, contents }) => [
        path,
        !tracked.has(path)
          ? contents
          : path.endsWith(".yaml")
            ? parse(contents).$document
            : /^---\n([\s\S]*?)\n---\n/u.exec(contents)?.[1],
      ]);
    const fingerprint = sha(untouched);
    protectedState ??= fingerprint;
    return {
      scene: yamlBody("current-situation.yaml"),
      cargo: yamlBody("items/cargo.yaml"),
      log,
      unrelatedPreserved: fingerprint === protectedState,
    };
  };
  const modelFetch = async (_url, init) => {
    try {
      const body = JSON.parse(init.body);
      if (!Array.isArray(body.tools))
        throw Error("Unexpected dispatch without tool definitions");
      if (dispatches >= maxDispatches)
        throw Error("Experiment dispatch cap reached");
      dispatches++;
      firstWire ??= describeWire(definition(body, provider), locale);
      if (wire)
        return new Response("synthetic preflight stop", { status: 400 });
      const outputs = body.input.filter(
        (item) => item.type === "function_call_output",
      );
      const patches = body.input.filter(
        (item) => item.type === "function_call" && item.name === "world_patch",
      );
      for (const item of patches)
        if (!patchArgs.has(item.call_id))
          patchArgs.set(item.call_id, parseArguments(item.arguments));
      for (const item of outputs)
        if (patchArgs.has(item.call_id) && typeof item.output === "string")
          patchReceipts.set(item.call_id, item.output);
      if (
        patches.length > 0 &&
        outputs.some((item) => item.call_id === patches[0].call_id) &&
        firstPatchCommitted === undefined
      )
        firstPatchCommitted = await snapshot();
      if (name === "upgrade" && dispatches === 1 && !seed) {
        historyCarried = JSON.stringify(body).includes(task.legacyWords);
        oldNativeCallsCarried = body.input.some(
          (item) => item.name === "world_checkpoint",
        );
      }
      if (!live) {
        const calls = seed
          ? dispatches === 1
            ? [{ name: "world_checkpoint", arguments: {} }]
            : undefined
          : task.steps[dispatches - 1];
        return mockResponse(
          calls,
          dispatches,
          seed
            ? "The ferry arrives. A second count begins."
            : task.choose("The ferry is now at rest.", "渡船已经停稳。"),
        );
      }
      const actualUrl = new URL(testUrl.href.replace(/\/$/, "") + "/responses");
      const headers = new Headers(init.headers);
      headers.set("authorization", "Bearer " + testKey);
      return await fetch(actualUrl, { ...init, headers, redirect: "error" });
    } catch (cause) {
      problem = live
        ? cause instanceof Error
          ? cause.name
          : "Error"
        : cause?.stack;
      return Promise.reject(new Error("Experiment transport stopped"));
    }
  };
  try {
    await mkdir(configRoot);
    await writeFile(
      join(configRoot, "model-connections-v1.json"),
      JSON.stringify({
        schemaVersion: 1,
        activeConnectionId: config.id,
        connections: [config],
      }),
      { mode: 0o600 },
    );
    const runtime = new V1Runtime({ configRoot, dataRoot, modelFetch });
    await runtime.initialize();
    const request = async (type, rest = {}) => {
      const response = await runtime.handle({ type, ...rest });
      if (!response.result)
        throw Error(type + " rejected: " + response.error?.code);
      return response.result;
    };
    await request("preferences.save", { locale });
    if (name === "upgrade" && !seed && !wire) {
      const upload = await runtime.worldArchives.upload(
        createReadStream(archivePath(locale)),
      );
      ({
        world: { worldId },
      } = await request("world.archive.import", {
        operationId: "import",
        ...upload,
      }));
      assert.deepEqual(await snapshot(), {
        scene: task.scene,
        cargo: task.cargo,
        log: task.log,
        unrelatedPreserved: true,
      });
    } else {
      const { localId: packageId } = await request("content.create", {
        gameplay: { mode: "interactive-fiction" },
      });
      const { treeRevision: baseTreeRevision } = await request("content.read", {
        packageId,
      });
      await request("content.replace", {
        packageId,
        baseTreeRevision,
        files: task.files,
      });
      ({
        world: { worldId },
      } = await request("world.create", { packageId, operationId: "create" }));
    }
    await snapshot();
    const result = await runtime.handle({
      type: "play.chain.start",
      worldId,
      chainId: "experiment",
      exchangeId: "action",
      playerText: seed ? task.legacyWords : task.player,
    });
    if (problem) throw Error(problem);
    assert(firstWire, "Provider request did not reach the test transport");
    if (wire) {
      assert.equal(dispatches, 1);
      emit({ provider, ...firstWire });
      return;
    }
    assert(result.result, "Runtime play returned no projection");
    const { status, events } = result.result;
    if (seed) {
      assert.equal(status, "ready");
      assert(events.some((e) => e.kind === "assistant" && e.checkpoint));
      await request("world.archive.export", { worldId, operationId: "export" });
      const download = await runtime.worldArchives.download("export");
      try {
        await pipeline(
          download.stream,
          createWriteStream(archivePath(locale), { flags: "wx", mode: 0o600 }),
        );
      } finally {
        await download.cleanup();
      }
      emit({ locale, seeded: true });
      return;
    }
    const final = await snapshot();
    const expected = { ...task.expected, unrelatedPreserved: true };
    const finalFacts = isDeepStrictEqual(final, expected);
    const firstComplete = isDeepStrictEqual(firstPatchCommitted, expected);
    for (const event of events.filter(
      (e) => e.kind === "assistant" && e.status === "completed",
    )) {
      if (
        !Number.isFinite(event.usage?.inputTokens) ||
        !Number.isFinite(event.usage?.outputTokens)
      )
        missingUsage++;
      for (const key of Object.keys(usage)) {
        const value = event.usage?.[key];
        usage[key] =
          usage[key] !== null && Number.isFinite(value)
            ? usage[key] + value
            : null;
      }
    }
    if (!live) {
      assert.equal(status, "ready");
      assert.equal(dispatches, task.steps.length + 1);
      assert.deepEqual(final, {
        ...task.syntheticExpected,
        unrelatedPreserved: true,
      });
      if (name === "accounting")
        assert.deepEqual(firstPatchCommitted, {
          scene: task.scene,
          cargo: task.cargo,
          log: task.log,
          unrelatedPreserved: true,
        });
      if (name === "scope")
        assert.equal(
          firstPatchCommitted.cargo.stock,
          2,
          "Preflight must leave authorized stock unchanged on rejected batch",
        );
      if (name === "upgrade") {
        assert(
          historyCarried,
          "Fresh chain preserves the prior committed player text",
        );
        assert(
          !oldNativeCallsCarried,
          "Fresh chain does not replay the archived native call",
        );
      }
    }
    emit({
      name,
      locale,
      repeat,
      provider,
      modelId,
      maxOutputTokens,
      maxDispatches,
      status,
      pairing: sha([task.files, task.player]),
      ...receiptMetrics(events, patchArgs, patchReceipts),
      dispatches,
      extraDispatches: Math.max(0, dispatches - 2),
      firstComplete,
      finalFacts,
      ...(name === "upgrade" ? { historyCarried, oldNativeCallsCarried } : {}),
      usage:
        live &&
        dispatches <=
          events.filter(
            (e) => e.kind === "assistant" && e.status === "completed",
          ).length &&
        !missingUsage
          ? usage
          : null,
      missingUsage,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (seed)
  assert.equal(
    arm,
    "A",
    "Only the unmodified v1 baseline can generate the legacy fixture",
  );
for (const locale of locales) {
  if (wire) {
    for (const provider of providers) await trial(locale, "batch", provider, 1);
  } else if (seed) {
    await trial(locale, "upgrade", "openai_responses", 1);
  } else {
    for (const name of kind === "all" ? names : [kind]) {
      for (let n = 1; n <= repeats; n++) {
        try {
          await trial(locale, name, "openai_responses", n);
        } catch (error) {
          if (!live) throw error;
          // A live experiment excludes raw errors, endpoint, headers, and conversations.
          emit({
            name,
            locale,
            repeat: n,
            modelId,
            status: "incomplete",
            firstComplete: false,
            finalFacts: false,
          });
        }
      }
    }
  }
}
