import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { connection } from "../533/run.mjs";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";

function offline(id) {
  const text = "离线预检。";
  const event = (data) =>
    "event: " + data.type + "\ndata: " + JSON.stringify(data) + "\n\n";
  return new Response(
    event({
      type: "response.output_text.delta",
      item_id: "m" + id,
      output_index: 0,
      content_index: 0,
      delta: text,
    }) +
      event({
        type: "response.completed",
        response: {
          id: "r" + id,
          status: "completed",
          output: [
            {
              type: "message",
              id: "m" + id,
              role: "assistant",
              status: "completed",
              content: [{ type: "output_text", text }],
            },
          ],
        },
      }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const [file, out, flag, ...extra] = process.argv.slice(2);
assert(file && out && (!flag || flag === "--live") && !extra.length);
const live = flag === "--live";
const task = JSON.parse(await readFile(file, "utf8"));
assert(["fiction", "d100"].includes(task.gameplay));
assert(
  task.id &&
    task.request.trim() &&
    task.turns.length &&
    task.turns.every((t) => t.trim()),
);
const fresh = task.freshTurns ?? [];
assert(
  fresh.every((n) => Number.isInteger(n) && n > 0 && n <= task.turns.length),
);
const profile = await connection(live);
await mkdir(out, { mode: 0o700 });
const save = async (name, value) => {
  const data = JSON.stringify(value, null, 2);
  if (live && data.includes(profile.apiKey))
    throw Error("Unexpected credential in output");
  await writeFile(join(out, name + ".json"), data, { mode: 0o600 });
};
await save("case", {
  task,
  live,
  model: profile.modelId,
  provider: profile.provider,
});
const root = await mkdtemp(join(tmpdir(), "np539-"));
try {
  const configRoot = join(root, "config"),
    dataRoot = join(root, "data");
  await mkdir(configRoot);
  await writeFile(
    join(configRoot, "model-connections-v1.json"),
    JSON.stringify({
      schemaVersion: 1,
      activeConnectionId: profile.id,
      connections: [
        { ...profile, modelPrompt: "", apiKey: "offline-placeholder" },
      ],
    }),
    { mode: 0o600 },
  );
  let phase = "author",
    step = 0,
    problem;
  const modelFetch = async (url, init) => {
    try {
      const body = JSON.parse(init.body);
      assert.equal(body.model, profile.modelId);
      const headers = new Headers(init.headers);
      assert(headers.get("authorization") === "Bearer offline-placeholder");
      const key = phase + "-" + ++step;
      await save(key + "-request", body);
      console.log(key);
      if (!live) return offline(step);
      headers.set("authorization", "Bearer " + profile.apiKey);
      const response = await fetch(url, {
        ...init,
        headers,
        redirect: "error",
      });
      await save(key + "-http", { status: response.status });
      return response;
    } catch (error) {
      problem = error;
      throw error;
    }
  };
  const runtime = new V1Runtime({ modelFetch, dataRoot, configRoot });
  await runtime.initialize();
  async function request(type, options = {}) {
    const answer = await runtime.handle({ type, ...options });
    if (!answer.result) {
      await save(phase + "-error", answer.error);
      throw Error(type + " " + answer.error?.code);
    }
    return answer.result;
  }
  await request("preferences.save", { locale: "zh-CN" });
  const gameplay =
    task.gameplay === "fiction"
      ? { mode: "interactive-fiction" }
      : { mode: "tabletop", scheme: "d100" };
  const { localId: packageId } = await request("content.create", { gameplay });
  const read = () => request("content.read", { packageId });
  if (task.skeleton) {
    await request("content.rename", { packageId, name: task.skeleton.title });
    await request("content.replace", {
      packageId,
      baseTreeRevision: (await read()).treeRevision,
      files: task.skeleton.files,
    });
  }
  const before = await read();
  await save("before", before);
  assert.deepEqual(before.gameplay, gameplay);
  assert.equal(before.issueCount, 0);
  const author = await runtime.handle({
    type: "setting-improvement.message",
    packageId,
    requestId: "author",
    message: task.request,
    continuation: { kind: "fresh_context" },
  });
  await save("author", author);
  await save("after", await read());
  console.log("author", author.result?.runStatus, author.error?.code);
  phase = "create";
  const {
    world: { worldId },
  } = await request("world.create", { packageId, operationId: "create" });
  const store = new FileNativeWorldStore(dataRoot);
  async function snapshot(n) {
    const { state, history } = await store.recoverEndpoint(worldId);
    const { playerViews } = await request("world.read", { worldId });
    await save("snapshot-" + n, { state, history, playerViews });
  }
  await snapshot(0);
  let chainId;
  for (const [i, playerText] of task.turns.entries()) {
    const n = i + 1,
      start = n === 1 || fresh.includes(n);
    phase = "turn-" + n;
    if (start) chainId = "chain-" + n;
    const result = await request(
      start ? "play.chain.start" : "play.chain.append",
      { worldId, chainId, exchangeId: phase, playerText },
    );
    await save(phase, result);
    await snapshot(n);
    console.log(phase, result.status);
    assert.equal(result.status, "ready");
  }
  if (problem) throw problem;
  assert.equal(author.result?.runStatus, "ready");
  assert(step > task.turns.length);
} finally {
  await rm(root, { recursive: true, force: true });
}
