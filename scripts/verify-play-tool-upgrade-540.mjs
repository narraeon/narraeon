// Run against the tagged v1.2.0 sources, not a v2 world edited to look old.
// No network or real credentials; all worlds are isolated disposable fixtures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { V1Runtime } from "../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../src/runtime/world/FileNativeWorldStore.ts";

const releaseRevision = "36790895702861b6fd582ff9551230df26747ab7";
const checkout = process.argv[2];
if (
  !checkout ||
  (process.argv[3] !== undefined &&
    process.argv[3] !== "--old-fixtures-only") ||
  process.argv.length > 4
)
  throw new Error(
    "Usage: node scripts/verify-play-tool-upgrade-540.mjs <v1.2.0 checkout> [--old-fixtures-only]",
  );
const legacyRoot = resolve(checkout);
const git = (...args) =>
  execFileSync("git", ["-C", legacyRoot, ...args], {
    encoding: "utf8",
  }).trim();
assert.equal(git("rev-parse", "HEAD"), releaseRevision);
assert.equal(
  git("status", "--porcelain"),
  "",
  "use an unmodified v1.2.0 checkout",
);
const load = (file) => import(pathToFileURL(join(legacyRoot, file)).href);
const [{ archiveModelBinding, worldArchiveFixture }, { ScriptedModelHost }] =
  await Promise.all([
    load("tests/support/worldArchiveFixture.ts"),
    load("src/runtime/model/ModelHost.ts"),
  ]);
const checkpointStory = "Checkpoint: the lantern is at the door.";
const checkpointAction = "The lantern goes by the door.";
const unfinishedAction = "Spend one brass token to enter.";
const initialState = "Brass tokens remaining: three.";
const changedState = "Brass tokens remaining: two.";
const freshAction = "I look for a seat without spending anything.";
const replacementAction = "I wait at the door and keep my brass token.";
const fetchSteps = [];
const requests = [];

const savedRequestBytes = async (root, worldId, chainId) => {
  const requestDir = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update(chainId).digest("hex"),
    "requests",
  );
  const files = (await readdir(requestDir)).filter((file) =>
    file.endsWith(".json"),
  );
  assert.equal(files.length, 1, "one frozen request per context");
  return readFile(join(requestDir, files[0]));
};

for (const effect of ["player-only", "committed-tool"]) {
  const { root, worlds, worldId, chains, story } = await worldArchiveFixture();
  try {
    const scripted = (steps) =>
      new ScriptedModelHost({ binding: archiveModelBinding, steps });
    const checkpoint = await chains.append({
      worldId,
      chainId: story.chainId,
      exchangeId: "release-checkpoint",
      playerText: checkpointAction,
      modelHost: scripted([
        {
          outcome: "response",
          toolCalls: [
            {
              id: "v1-token-balance",
              name: "world_patch",
              arguments: {
                target: "@current-situation",
                edits: [
                  {
                    op: "replace",
                    locator: { yaml: ["情况"] },
                    value: initialState,
                  },
                ],
              },
            },
            {
              id: "release-checkpoint-call",
              name: "world_checkpoint",
              arguments: {},
            },
          ],
        },
        { outcome: "response", text: checkpointStory },
      ]),
    });
    assert.equal(checkpoint.status, "ready");
    const interrupted = await chains.append({
      worldId,
      chainId: story.chainId,
      exchangeId: "release-interrupt",
      playerText: unfinishedAction,
      modelHost: scripted([
        ...(effect === "committed-tool"
          ? [
              {
                outcome: "response",
                toolCalls: [
                  {
                    id: "v1-token-spend",
                    name: "world_patch",
                    arguments: {
                      target: "@current-situation",
                      edits: [
                        {
                          op: "replace",
                          locator: { yaml: ["情况"] },
                          value: changedState,
                        },
                      ],
                    },
                  },
                ],
              },
            ]
          : []),
        {
          outcome: "failure",
          message: "Scripted interruption before narration",
        },
      ]),
    });
    assert.equal(interrupted.status, "interrupted");
    assert.equal(interrupted.canRetry, true);
    const original = await worlds.readAuthorityEndpoint(
      worldId,
      interrupted.parentHead,
    );
    assert.ok(
      await worlds
        .bindPlayCallChain(worldId)
        .then((binding) => binding.narrativeCheckpoint),
    );
    const oldState = await worlds.readSurface(worldId, "state");
    assert.equal(
      JSON.stringify(oldState).includes(changedState),
      effect === "committed-tool",
    );
    const oldFrozen = await savedRequestBytes(root, worldId, story.chainId);
    if (process.argv[3] === "--old-fixtures-only") {
      console.log(`v1.2.0 ${effect}: generated and verified`);
      continue;
    }
    const open = async () => {
      const runtime = new V1Runtime({
        dataRoot: root,
        configRoot: join(root, "disposable-upgrade-config"),
        modelFetch: async (_url, init) => {
          requests.push(JSON.parse(init.body));
          assert.ok(fetchSteps.length > 0, "unexpected Provider dispatch");
          const step = fetchSteps.shift();
          const packet = JSON.stringify({
            choices: [
              { delta: typeof step === "string" ? { content: step } : step },
            ],
          });
          return new Response(`data: ${packet}\n\ndata: [DONE]\n\n`, {
            headers: { "content-type": "text/event-stream" },
          });
        },
      });
      await runtime.initialize();
      return runtime;
    };
    let runtime = await open();
    const command = async (type, fields) =>
      (await runtime.handle({ type, ...fields })).result;
    const exportStory = (id) =>
      command("world.story.export", { worldId: id, format: "markdown" });
    await command("model.save", {
      connection: {
        name: "Disposable upgrade fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "https://upgrade-fixture.invalid/v1",
        apiKey: "fake-upgrade-token",
        modelId: "case-fixture",
        contextWindowTokens: 64_000,
        maxOutputTokens: 4_096,
      },
    });

    const get = (kind, fields = {}) => command(kind, { worldId, ...fields });
    const countBefore = requests.length;
    const head = () => new FileNativeWorldStore(root).currentHead(worldId);
    assert.equal(await head(), original.endpoint);
    const inspected = await get("play.chain.inspect");
    assert.equal(inspected.freshContextReason, "play_tool_protocol_changed");
    assert.equal(inspected.canRetry, false);
    const page = await get("play.timeline.page", { limit: 80 });
    assert.equal(page.activeFreshContextReason, "play_tool_protocol_changed");
    const checkpointEvent = page.items.find(
      (item) =>
        item.kind === "event" &&
        item.event.kind === "assistant" &&
        JSON.stringify(item.event).includes(checkpointStory),
    );
    assert.ok(checkpointEvent, "old checkpoint narration is retained");
    assert.equal(checkpointEvent.event.checkpoint, true);
    const history = await exportStory(worldId);
    assert.ok(JSON.stringify(history).includes(checkpointStory));
    assert.ok(JSON.stringify(history).includes(unfinishedAction));
    const frozen = await get("play.timeline.context", {
      chainId: checkpointEvent.chainId,
      eventId: checkpointEvent.event.id,
    });
    assert.equal(frozen.status, "available");
    if (effect === "committed-tool") {
      const toolCall = page.items.find(
        (item) =>
          item.kind === "event" &&
          item.event.kind === "tool_call" &&
          JSON.stringify(item.event).includes("v1-token-spend"),
      );
      assert.ok(toolCall, "old world_patch call is visible");
      const detail = await get("play.timeline.detail", {
        chainId: toolCall.chainId,
        eventId: toolCall.event.id,
      });
      assert.match(JSON.stringify(detail), /"locator":\{"yaml":\["情况"\]\}/);
    }

    for (const [playerText, recovery] of [
      ["", {}],
      ["This would append to v1.", {}],
      ["", { recovery: "continue_partial" }],
    ]) {
      await assert.rejects(
        get("play.chain.append", {
          chainId: story.chainId,
          exchangeId: "reject-old-context",
          playerText,
          ...recovery,
        }),
        {
          details: {
            recovery: "fresh_context",
            reason: "play_tool_protocol_changed",
          },
        },
      );
    }
    assert.equal(requests.length, countBefore);
    assert.equal(await head(), original.endpoint);
    assert.deepEqual(
      await savedRequestBytes(root, worldId, story.chainId),
      oldFrozen,
    );

    const { world: fork } = await command("world.derive", {
      operationId: "fixture-fork",
      sourceWorldId: worldId,
      sourceHead: original.endpoint,
    });
    assert.equal(
      (await command("play.chain.inspect", { worldId: fork.worldId }))
        .freshContextReason,
      "play_tool_protocol_changed",
    );
    // Locate both saved messages across page boundaries.
    const revisionChoices = async (id) => {
      let cursor;
      let unfinished;
      let earlier;
      do {
        const next = await command("play.timeline.page", {
          worldId: id,
          limit: 1,
          ...(cursor ? { cursor } : {}),
        });
        for (const item of next.items) {
          if (item.kind !== "event" || item.event.kind !== "player") continue;
          if (item.event.text === unfinishedAction) unfinished = item;
          if (item.event.text === checkpointAction) earlier = item;
        }
        cursor = next.nextCursor;
      } while (cursor && (!unfinished || !earlier));
      assert.ok(unfinished && earlier, "both saved player actions are visible");
      assert.equal(unfinished.freshContextReason, "play_tool_protocol_changed");
      assert.equal(earlier.freshContextReason, "play_tool_protocol_changed");
      return { unfinished, earlier };
    };
    const revise = (id, item, text, name, sendAfterRevision = true) =>
      command("play.chain.revise-player", {
        worldId: id,
        chainId: item.chainId,
        eventId: item.event.id,
        operationId: `review-${name}`,
        replacementExchangeId: `review-${name}-player`,
        replacementText: text,
        continuation: "fresh_context",
        sendAfterRevision,
      });
    const sourceChoices = await revisionChoices(worldId);
    const forkChoices = await revisionChoices(fork.worldId);
    const currentState = async (id) =>
      new FileNativeWorldStore(root).recoverEndpoint(id);
    const { world: editFork } = await command("world.derive", {
      operationId: "fixture-edit-fork",
      sourceWorldId: worldId,
      sourceHead: original.endpoint,
    });
    const editChoices = await revisionChoices(editFork.worldId);
    const { world: earlierFork } = await command("world.derive", {
      operationId: "fixture-earlier-fork",
      sourceWorldId: worldId,
      sourceHead: original.endpoint,
    });
    const { earlier } = await revisionChoices(earlierFork.worldId);
    const earlySaved = await revise(
      earlierFork.worldId,
      earlier,
      checkpointAction,
      "completed-no-op",
      false,
    );
    assert.equal(earlySaved.outcome, "revised");
    assert.equal(earlySaved.continuation, "fresh_context");
    assert.equal(requests.length, countBefore);
    assert.equal(
      (await currentState(earlierFork.worldId)).history.at(-1).exactText,
      checkpointAction,
    );

    const { archiveId } = await get("world.archive.export", {
      operationId: "fixture-export",
    });
    const archive = await runtime.worldArchives.download(archiveId);
    try {
      const { world: imported } = await command("world.archive.import", {
        ...(await runtime.worldArchives.upload(archive.stream)),
        operationId: "fixture-import",
      });
      const importedPlay = await command("play.chain.inspect", {
        worldId: imported.worldId,
      });
      assert.equal(importedPlay.requiresFreshContext, true);
      assert.ok(
        JSON.stringify(await exportStory(imported.worldId)).includes(
          unfinishedAction,
        ),
      );
    } finally {
      await archive.cleanup();
    }

    runtime = await open();
    assert.equal(
      (await get("play.chain.inspect")).freshContextReason,
      "play_tool_protocol_changed",
    );
    fetchSteps.push("A chair stands nearby.");
    const latest = await get("play.chain.start", {
      chainId: "fixture-v2",
      exchangeId: "fixture-v2-first",
      playerText: freshAction,
    });
    assert.equal(latest.status, "ready");
    assert.equal(requests.length, countBefore + 1);
    const firstRequest = requests.at(-1);
    const patches = firstRequest.tools.filter(
      ({ function: tool }) => tool.name === "world_patch",
    );
    assert.equal(patches.length, 1);
    const parameters = patches[0].function.parameters;
    assert.deepEqual(Object.keys(parameters.properties), ["documents"]);
    assert.equal(parameters.properties.documents.type, "array");
    const schema = JSON.stringify(parameters);
    assert.match(schema, /"path"/);
    assert.doesNotMatch(schema, /"locator"\s*:/);
    assert.doesNotMatch(
      JSON.stringify(firstRequest.messages),
      /v1-token-spend/,
    );
    assert.ok(JSON.stringify(firstRequest.messages).includes(unfinishedAction));
    assert.ok(JSON.stringify(firstRequest.messages).includes(freshAction));
    const newState = await new FileNativeWorldStore(root).readSurface(
      worldId,
      "state",
    );
    assert.deepEqual(newState, oldState);
    const newBinding = await new FileNativeWorldStore(root).bindPlayCallChain(
      worldId,
    );
    assert.deepEqual(
      newBinding.narrativeCheckpoint,
      (await worlds.bindPlayCallChainAt(worldId, original.endpoint))
        .narrativeCheckpoint,
    );
    assert.deepEqual(
      await savedRequestBytes(root, worldId, story.chainId),
      oldFrozen,
    );
    const after = await exportStory(worldId);
    assert.equal(JSON.stringify(after).split(unfinishedAction).length - 1, 1);
    assert.equal(JSON.stringify(after).split(freshAction).length - 1, 1);

    runtime = await open();
    assert.notEqual(
      (await get("play.chain.inspect")).requiresFreshContext,
      true,
    );
    fetchSteps.push("Nothing else changes.");
    const continued = await get("play.chain.append", {
      chainId: "fixture-v2",
      exchangeId: "fixture-v2-restart",
      playerText: "I sit down.",
    });
    assert.equal(continued.status, "ready");
    assert.equal(requests.length, countBefore + 2);
    // Revise the same old action both after further play and at the fork tip.
    for (const [id, item, name, text] of [
      [worldId, sourceChoices.unfinished, "source-verbatim", unfinishedAction],
      [fork.worldId, forkChoices.unfinished, "fork-verbatim", unfinishedAction],
      [
        editFork.worldId,
        editChoices.unfinished,
        "fork-replacement",
        replacementAction,
      ],
    ]) {
      const beforeDispatches = requests.length;
      const spend = text === unfinishedAction;
      if (spend) {
        fetchSteps.push({
          tool_calls: [
            {
              index: 0,
              id: "v2-token-spend",
              type: "function",
              function: {
                name: "world_patch",
                arguments: JSON.stringify({
                  documents: [
                    {
                      target: "@current-situation",
                      edits: [
                        { op: "set", path: ["情况"], value: changedState },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        });
      }
      fetchSteps.push(spend ? "You enter." : "The token stays in your hand.");
      const revised = await revise(id, item, text, name);
      assert.equal(revised.outcome, "revised");
      assert.equal(revised.continuation, "fresh_context");
      assert.equal(revised.sentAfterRevision, true);
      assert.equal(revised.playCallChain.status, "ready");
      assert.equal(requests.length, beforeDispatches + (spend ? 2 : 1));
      const first = JSON.stringify(requests[beforeDispatches].messages);
      assert.ok(
        first.includes(initialState),
        "rewind must restore three tokens before dispatch",
      );
      assert.ok(!first.includes(changedState));
      assert.doesNotMatch(first, /v1-token-spend/);
      assert.equal(first.split(text).length - 1, 1);
      const current = await currentState(id);
      const inputs = current.history
        .filter(({ role }) => role === "player")
        .map(({ exactText }) => exactText.trim());
      assert.equal(inputs.filter((input) => input === text).length, 1);
      assert.ok(inputs.includes(checkpointAction));
      assert.ok(!inputs.includes(freshAction));
      assert.equal(inputs.includes(unfinishedAction), spend);
      const state = JSON.stringify(current.state);
      assert.equal(state.includes(changedState), spend);
      assert.equal(state.includes(initialState), !spend);
    }
    console.log(
      `v1.2.0 ${effect}: old state and migration verified; fresh revisions verified on source and forks, including one new spend after rewind`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
