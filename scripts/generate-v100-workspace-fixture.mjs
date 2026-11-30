// node scripts/generate-v100-workspace-fixture.mjs <clean v1.0.0 checkout> <output.json.gz>
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const [source, output] = process.argv.slice(2);
const commit = "5bab88d8701009de3c675426661cb149769a1237";
if (!source || !output)
  throw new Error("Expected source checkout and output file");
const git = (...args) =>
  execFileSync("git", ["-C", source, ...args], { encoding: "utf8" }).trim();
if (
  git("rev-parse", "HEAD") !== commit ||
  git("status", "--porcelain", "--", "src")
)
  throw new Error("Expected clean v1.0.0 Runtime sources");
const { V1Runtime } = await import(
  pathToFileURL(resolve(source, "src/runtime/V1Runtime.ts")).href
);
const root = await mkdtemp(join(tmpdir(), "narraeon-release-fixture-"));
try {
  let reply;
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
    modelFetch: async () =>
      Response.json({
        choices: [
          {
            message: { role: "assistant", content: reply },
            finish_reason: "stop",
          },
        ],
      }),
  });
  await runtime.initialize();
  const send = async (request) => (await runtime.handle(request)).result;
  const model = {
    provider: "chat_completions",
    modelId: "fixture",
    contextWindowTokens: 128000,
    maxOutputTokens: 2048,
  };
  await send({
    type: "model.save",
    connection: {
      ...model,
      name: "Release fixture",
      presetId: "custom",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "fixture-only",
    },
  });
  const { localId: packageId } = await send({
    type: "content.create",
    locale: "en",
  });
  await send({ type: "content.rename", packageId, name: "Released workspace" });
  const {
    preset: { id: presetId },
  } = await send({ type: "play.create", name: "Released orchestration" });
  await send({ type: "play.select", presetId });
  const {
    world: { worldId },
  } = await send({
    type: "world.create",
    operationId: "create-release-fixture",
    packageId,
    model,
  });
  reply = "The clock rang once.";
  const turn = await send({
    type: "play.chain.start",
    worldId,
    chainId: "release-turn",
    exchangeId: "first",
    playerText: "Listen.",
  });
  if (turn.status !== "ready")
    throw new Error(JSON.stringify(turn.problem ?? turn.status));
  reply = "The clock is in the tower.";
  const setting = await send({
    type: "setting-improvement.message",
    packageId,
    message: "Where is the clock?",
    requestId: "location",
    continuation: { kind: "fresh_context" },
  });
  reply = "The tower is open.";
  const revision = await send({
    type: "world.revision.message",
    worldId,
    message: "Is the tower open?",
    requestId: "tower",
    continuation: { kind: "fresh_context" },
  });
  for (const session of [setting, revision]) {
    if (!session.sessionId || session.runStatus !== "ready")
      throw new Error(
        JSON.stringify({
          keys: Object.keys(session),
          status: session.runStatus,
          failure: session.lastFailure,
        }),
      );
  }
  const files = {};
  for (const entry of await readdir(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path.slice(root.length + 1)] = await readFile(path, "utf8");
  }
  await writeFile(
    output,
    gzipSync(
      JSON.stringify({
        commit,
        packageId,
        presetId,
        worldId,
        settingId: setting.sessionId,
        revisionId: revision.sessionId,
        files,
      }),
    ),
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
