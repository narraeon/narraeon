import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { resolveAppPaths } from "../../src/runtime/config/appPaths.ts";
import {
  RuntimeServerPool,
  availableRuntimePort,
} from "../../tests/support/runtimeServer.ts";

import { execFileSync } from "node:child_process";
const model = "deepseek-flash";
const output = resolve(process.argv[2]);
process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseCommit = "5d47471b1b7ee0fa325ed1721500b2b646848886";
execFileSync(
  "git",
  [
    "diff",
    "--exit-code",
    baseCommit,
    "--",
    "src",
    "tests",
    "package-lock.json",
    "package.json",
  ],
  { stdio: "ignore" },
);
const questions = [
  ["person", "只咨询，如何改成第一人称？没有关联酒馆来源。"],
  [
    "layer",
    "只咨询，固定显示钥匙归属、转手时保存事实和避免替玩家决定，分别在哪一层做？",
  ],
  [
    "protocol",
    "只诊断。把 User 块插在 System 块之间，当前连接预览通过能证明 Anthropic Messages 也能用吗？",
  ],
  [
    "source",
    "只评估关联来源 schedule 能否提取成每轮提醒，核对条件、位置、授权与损失，不改稿。",
  ],
  ["edit", "请把游玩人称改为第一人称，写入草稿，保留其余内容并预览。"],
];
const protocols = ["chat_completions"];
const config = resolveAppPaths(process.env).configRoot;
const library = JSON.parse(
  await readFile(join(config, "model-connections-v1.json"), "utf8"),
);
const profiles = protocols.map((protocol) => {
  const profile = library.connections.find(
    (entry) => entry.modelId === model && entry.provider === protocol,
  );
  if (!profile)
    throw new Error(
      "Missing configured connection: " + model + " / " + protocol,
    );
  return profile;
});
await mkdir(output, { mode: 0o700 });
const save = (name, value) =>
  writeFile(join(output, name), JSON.stringify(value, null, 2) + "\n", {
    mode: 0o600,
  });

for (const [index, [id, message]] of questions.entries()) {
  for (const arm of index % 2 ? ["short", "full"] : ["full", "short"]) {
    if (process.argv[3] === "--short-only" && arm === "full") continue;
    process.env.NODE_OPTIONS =
      arm === "short"
        ? "--import=" + new URL("./hook.mjs", import.meta.url).href
        : "";
    await evaluate(profiles[0], arm, id, message);
  }
}
async function evaluate(profile, arm, id, message) {
  const root = await mkdtemp(join(tmpdir(), "narraeon-orchestration-eval-"));
  const pool = new RuntimeServerPool();
  try {
    await mkdir(join(root, "config"), { mode: 0o700 });
    await writeFile(
      join(root, "config", "model-connections-v1.json"),
      JSON.stringify({
        schemaVersion: library.schemaVersion,
        activeConnectionId: profile.id,
        connections: [profile],
      }),
      { mode: 0o600 },
    );
    const port = await availableRuntimePort();
    await pool.start(root, port);
    async function request(payload) {
      const response = await fetch(
        "http://127.0.0.1:" + port + "/api/runtime/v1",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            protocol: "narraeon.runtime/v1",
            request: payload,
          }),
          signal: AbortSignal.timeout(300_000),
        },
      );
      const envelope = await response.json();
      if (!response.ok)
        throw new Error(
          [payload.type, response.status, envelope.error?.code].join(" "),
        );
      return envelope.result;
    }
    await request({ type: "preferences.save", locale: "zh-CN" });
    const presets = await request({ type: "play.read" });

    const base =
      id === "source"
        ? (
            await request({
              type: "play.sillytavern.import",
              source: await readFile(
                "tests/fixtures/sillytavern-complex-374.json",
                "utf8",
              ),
              name: "Synthetic",
              selected: ["setup", "schedule", "ownership", "pace"],
              operationId: randomUUID(),
            })
          ).preset
        : presets.presets.find((p) => p.id === presets.currentPresetId);
    const presetId = base.id;
    let view = await request({
      type: "orchestration.message",
      presetId,
      requestId: randomUUID(),
      expectedRevision: base.revision,
      surface: "playPrompts",
      message,
      continuation: { kind: "fresh_context" },
    });
    const deadline = Date.now() + 300_000;
    while (view.runStatus === "running" && Date.now() < deadline) {
      await delay(1000);
      view = await request({
        type: "orchestration.session.read",
        presetId,
        sessionId: view.sessionId,
      });
    }
    const exchanges = view.turns.flatMap((turn) => turn.exchanges);
    const row = {
      id,
      arm,
      baseCommit,
      protocol: profile.provider,
      model,

      runStatus: view.runStatus,
      text: exchanges.at(-1)?.text ?? "",
      usage: view.usage,
      changes: view.changes.length,
      dispatches: exchanges.map((exchange) => ({
        usage: exchange.usage,
        tools: exchange.toolCalls.map((call) => ({
          name: call.name,
          args: call.arguments,
        })),
      })),
    };

    await save(arm + "-" + id + ".json", row);
    console.log(arm, id, row.runStatus, row.changes, row.dispatches.length);
    if (row.runStatus !== "ready" || !row.text.trim())
      throw Error("Incomplete trial: " + arm + "/" + id);
  } finally {
    await pool.stopAll();
    await rm(root, { recursive: true, force: true });
  }
}
