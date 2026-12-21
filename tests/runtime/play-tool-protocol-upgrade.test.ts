import { createHash } from "node:crypto";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

import type { V1PlayTimelinePage } from "../../src/protocol/v1.ts";
import {
  ModelHostOutcomeUnknownError,
  ScriptedModelHost,
  type ModelHost,
} from "../../src/runtime/model/ModelHost.ts";
import { presetHostBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { runtimeToolInputSchema } from "../../src/runtime/prompt/FileNativeToolRegistry.ts";
import {
  archiveModelBinding,
  archiveStores,
  worldArchiveFixture,
} from "../support/worldArchiveFixture.ts";

const protocol = vi.hoisted(() => ({ current: 1 }));
vi.mock("../../src/runtime/play/PlayToolProtocol.ts", () => ({
  get PLAY_TOOL_PROTOCOL_VERSION() {
    return protocol.current;
  },
}));

const roots: string[] = [];
afterEach(async () => {
  protocol.current = 1;
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test.each([false, true])(
  "an upgrade seals an unfinished round without replay (tool state committed: %s)",
  async (toolCommitted) => {
    const { root, worldId, worlds, chains, preset, story } =
      await worldArchiveFixture();
    roots.push(root);
    const playerText = "我要消费一份补给。";
    // Keep this gate test independent of the production tool grammar change.
    const legacySchema = JSON.stringify(
      runtimeToolInputSchema("world_patch"),
    ).includes('"locator":');
    const edit = legacySchema
      ? { op: "replace", locator: { yaml: ["补给"] }, value: 2 }
      : { op: "set", path: ["补给"], value: 2 };
    const patch = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "consume-once",
              name: "world_patch",
              arguments: { target: "@current-situation", edits: [edit] },
            },
          ],
        },
      ],
    });
    let dispatched = 0;
    const interruptedHost: ModelHost = {
      binding: () => archiveModelBinding,
      exchange(request, observer) {
        if (dispatched++ === 0 && toolCommitted)
          return patch.exchange(request, observer);
        observer?.onDelta?.({ kind: "text", text: "这段旧回复没有完成" });
        return Promise.reject(new ModelHostOutcomeUnknownError("stream cut"));
      },
    };
    const interrupted = await chains.append({
      worldId,
      chainId: story.chainId,
      exchangeId: "interrupted",
      playerText,
      modelHost: interruptedHost,
    });
    const recordedPlayer = interrupted.events.findLast(
      (event) => event.kind === "player",
    )!;
    expect(interrupted).toMatchObject({
      status: "interrupted",
      canRetry: true,
    });
    expect(typeof interrupted.acceptablePartialEventId).toBe("number");
    const endpointBefore = await worlds.recoverEndpoint(worldId);
    expect(
      endpointBefore.state.some(({ contents }) => contents.includes("补给: 2")),
    ).toBe(toolCommitted);
    expect(
      interrupted.events.some(
        (event) =>
          event.kind === "tool_result" &&
          event.callId === "consume-once" &&
          event.ok,
      ),
    ).toBe(toolCommitted);

    const indexRoot = join(
      root,
      "worlds-file-native",
      worldId,
      "runtime",
      "play-contexts",
      createHash("sha256").update(story.chainId).digest("hex"),
    );
    const indexBefore = await readFile(join(indexRoot, "index.json"));
    expect(JSON.parse(indexBefore.toString())).toMatchObject({
      playToolProtocolVersion: 1,
    });
    // Reproduce the older on-disk state projection without a latest-narrative marker.
    const statePath = join(indexRoot, "state.json");
    const legacyState = JSON.parse(await readFile(statePath, "utf8")) as Record<
      string,
      unknown
    >;
    delete legacyState.latestCommittedNarrativeEventId;
    const legacyStateText = JSON.stringify(legacyState);
    await writeFile(statePath, legacyStateText);

    const requestDir = join(indexRoot, "requests");
    const [requestFile] = await readdir(requestDir);
    const before = await readFile(join(requestDir, requestFile!));

    protocol.current = 2;
    const restarted = archiveStores(root);
    expect(await restarted.chains.inspectWorld(worldId)).toMatchObject({
      requiresFreshContext: true,
      freshContextReason: "play_tool_protocol_changed",
      status: "interrupted",
      canRetry: false,
      canContinuePartial: false,
    });
    const { activeAcceptablePartialEventId, ...page } =
      await restarted.worlds.playTimeline.readPage(worldId, 40);
    expect(activeAcceptablePartialEventId).toBeUndefined();
    expect(page).toMatchObject({
      activeFreshContextReason: "play_tool_protocol_changed",
      activeCanRetry: false,
      activeCanContinuePartial: false,
    });
    expect(page.items).toContainEqual(
      expect.objectContaining({
        chainId: story.chainId,
        freshContextReason: "play_tool_protocol_changed",
        event: { ...recordedPlayer, requireChangedPlayerText: true },
      }),
    );
    const earlier = story.events.find(
      (event) => event.kind === "player" && event.committedHead !== undefined,
    )!;
    const projectedPlayers = async (
      targetWorldId: string,
    ): Promise<Map<number, boolean>> => {
      const result = new Map<number, boolean>();
      let cursor: string | null = null;
      do {
        const page: V1PlayTimelinePage =
          await restarted.worlds.playTimeline.readPage(
            targetWorldId,
            1,
            cursor ?? undefined,
          );
        for (const item of page.items)
          if (item.kind === "event" && item.event.kind === "player")
            result.set(
              item.event.id,
              item.event.requireChangedPlayerText === true,
            );
        cursor = page.nextCursor;
      } while (cursor !== null);
      return result;
    };
    const expectedPlayers = new Map([
      [recordedPlayer.id, true],
      [earlier.id, false],
    ]);
    expect(await projectedPlayers(worldId)).toEqual(expectedPlayers);
    expect(await readFile(statePath, "utf8")).toBe(legacyStateText);
    expect(await restarted.worlds.archiveNeedsFreshContext(worldId)).toBe(
      false,
    );

    const host = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [
        { outcome: "response", text: "走廊里很安静。" },
        { outcome: "response", text: "你的脚步声逐渐消失。" },
      ],
    });
    const blocked = {
      details: {
        recovery: "fresh_context",
        reason: "play_tool_protocol_changed",
      },
    };
    for (const fields of [
      { playerText: "" },
      { playerText: "", recovery: "continue_partial" as const },
      { playerText: "试图追加旧请求" },
    ])
      await expect(
        restarted.chains.append({
          worldId,
          chainId: story.chainId,
          exchangeId: "blocked",
          modelHost: host,
          ...fields,
        }),
      ).rejects.toMatchObject(blocked);
    await expect(
      restarted.chains.acceptPartial({
        worldId,
        chainId: story.chainId,
        eventId: interrupted.acceptablePartialEventId!,
        expectedHead: endpointBefore.head,
      }),
    ).rejects.toMatchObject(blocked);
    await expect(
      restarted.chains.revisePlayer({
        worldId,
        operationId: "blocked-revision",
        chainId: story.chainId,
        eventId: recordedPlayer.id,
        replacementExchangeId: "blocked-exchange",
        replacementText: "试图改用旧上下文",
        continuation: "continue_context",
      }),
    ).rejects.toMatchObject(blocked);
    const originalRevision = {
      worldId,
      chainId: story.chainId,
      eventId: recordedPlayer.id,
      continuation: "fresh_context" as const,
      freshContext: {
        modelBinding: archiveModelBinding,
        hostBinding: presetHostBinding(preset),
        playPreset: preset,
      },
    };
    await expect(
      restarted.chains.reviseAndAppend(
        {
          ...originalRevision,
          operationId: "blocked-redo",
          replacementExchangeId: "blocked-redo-exchange",
          replacementText: playerText,
        },
        host,
        undefined,
      ),
    ).rejects.toMatchObject(blocked);
    expect(host.requests).toHaveLength(0);
    expect(await restarted.worlds.recoverEndpoint(worldId)).toEqual(
      endpointBefore,
    );
    expect(await readFile(join(indexRoot, "index.json"))).toEqual(indexBefore);
    expect(await readFile(join(requestDir, requestFile!))).toEqual(before);

    const fork = await restarted.chains.deriveWorld({
      operationId: "fork-incomplete",
      sourceWorldId: worldId,
      sourceHead: endpointBefore.head,
      hostPresetId: preset.id,
    });
    const forkId = fork.world.worldId;
    const forkStory = (await restarted.chains.inspectWorld(forkId))!;
    expect(forkStory).toMatchObject({
      status: "ready",
      freshContextReason: "play_tool_protocol_changed",
    });
    expect(forkStory.events).toContainEqual({
      ...recordedPlayer,
      requireChangedPlayerText: true,
    });
    expect(await projectedPlayers(forkId)).toEqual(expectedPlayers);
    const forkEndpointBefore = await restarted.worlds.recoverEndpoint(forkId);
    expect(forkEndpointBefore.state).toEqual(endpointBefore.state);
    const forkHost = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [{ outcome: "response", text: "你留在原地，没有动用补给。" }],
    });
    const forkRevision = {
      worldId: forkId,
      chainId: forkStory.chainId,
      eventId: recordedPlayer.id,
      continuation: "fresh_context" as const,
      freshContext: {
        modelBinding: archiveModelBinding,
        hostBinding: presetHostBinding(preset),
        playPreset: preset,
      },
    };
    await expect(
      restarted.chains.reviseAndAppend(
        {
          ...forkRevision,
          operationId: "fork-unchanged",
          replacementExchangeId: "fork-unchanged-input",
          replacementText: playerText,
        },
        forkHost,
        undefined,
      ),
    ).rejects.toMatchObject(blocked);
    expect(forkHost.requests).toHaveLength(0);
    expect(await restarted.worlds.recoverEndpoint(forkId)).toEqual(
      forkEndpointBefore,
    );
    const editedText = "我把补给留在包里。";
    await expect(
      restarted.chains.reviseAndAppend(
        {
          ...forkRevision,
          operationId: "fork-edited",
          replacementExchangeId: "fork-edited-input",
          replacementText: editedText,
        },
        forkHost,
        undefined,
      ),
    ).resolves.toMatchObject({
      playCallChain: { status: "ready" },
      sentAfterRevision: true,
    });
    expect(forkHost.requests).toHaveLength(1);
    expect(
      forkHost.requests[0]?.appended.map(({ kind }) => kind),
    ).not.toContain("assistant");
    expect(
      (await restarted.worlds.recoverEndpoint(forkId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toContain(editedText);
    expect(await restarted.worlds.recoverEndpoint(worldId)).toEqual(
      endpointBefore,
    );

    const earlyFork = await restarted.chains.deriveWorld({
      operationId: "fork-earlier-revision",
      sourceWorldId: worldId,
      sourceHead: endpointBefore.head,
      hostPresetId: preset.id,
    });
    const earlyForkId = earlyFork.world.worldId;
    const earlyForkStory = (await restarted.chains.inspectWorld(earlyForkId))!;
    if (earlier.kind !== "player") throw new Error("Missing earlier action");
    await expect(
      restarted.chains.revisePlayer({
        ...forkRevision,
        worldId: earlyForkId,
        chainId: earlyForkStory.chainId,
        operationId: "earlier-unchanged",
        eventId: earlier.id,
        replacementExchangeId: "earlier-unchanged-input",
        replacementText: earlier.text,
      }),
    ).resolves.toMatchObject({ outcome: "revised" });
    expect(await restarted.worlds.recoverEndpoint(worldId)).toEqual(
      endpointBefore,
    );

    const fresh = await restarted.chains.start({
      worldId,
      chainId: "fresh-v2",
      exchangeId: "fresh-exchange",
      playerText: "我换条路走。",
      playPreset: preset,
      hostBinding: presetHostBinding(preset),
      modelHost: host,
      modelBinding: archiveModelBinding,
    });
    expect(fresh).toMatchObject({ chainId: "fresh-v2", status: "ready" });
    expect(host.requests[0]?.appended.map(({ kind }) => kind)).not.toContain(
      "assistant",
    );
    expect(
      (await restarted.worlds.playTimeline.readCurrent(worldId))?.value
        .playToolProtocolVersion,
    ).toBe(2);
    expect(await readFile(join(requestDir, requestFile!))).toEqual(before);
    const endpointAfter = await restarted.worlds.recoverEndpoint(worldId);
    expect(endpointAfter.state).toEqual(endpointBefore.state);
    expect(endpointAfter.history.map(({ exactText }) => exactText)).toEqual([
      ...endpointBefore.history.map(({ exactText }) => exactText),
      "我换条路走。",
      "走廊里很安静。",
    ]);
    await expect(
      archiveStores(root).chains.append({
        worldId,
        chainId: "fresh-v2",
        exchangeId: "resume-v2",
        playerText: "再往前走。",
        modelHost: host,
      }),
    ).resolves.toMatchObject({ status: "ready" });
    expect(host.requests).toHaveLength(2);

    const originalHost = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [{ outcome: "response", text: "你退回了门边。" }],
    });
    await expect(
      restarted.chains.reviseAndAppend(
        {
          ...originalRevision,
          operationId: "original-edited",
          replacementExchangeId: "original-edited-input",
          replacementText: "我原路返回。",
        },
        originalHost,
        undefined,
      ),
    ).resolves.toMatchObject({
      playCallChain: { status: "ready" },
      sentAfterRevision: true,
    });
    expect(originalHost.requests).toHaveLength(1);
    expect(
      originalHost.requests[0]?.appended.map(({ kind }) => kind),
    ).not.toContain("assistant");
  },
);

test("forking a sealed context preserves its version and never exposes frozen prose rewrite", async () => {
  const { root, worldId, worlds, story, preset } = await worldArchiveFixture();
  roots.push(root);
  protocol.current = 2;
  const { chains } = archiveStores(root);
  const lastNarrative = story.events.findLast(
    (event) => event.kind === "assistant" && event.status === "completed",
  )!;
  const host = new ScriptedModelHost({
    binding: archiveModelBinding,
    steps: [],
  });
  await expect(
    chains.regenerateNarrative({
      operationId: "sealed-rewrite",
      worldId,
      chainId: story.chainId,
      eventId: lastNarrative.id,
      modelHost: host,
    }),
  ).rejects.toMatchObject({ details: { recovery: "fresh_context" } });
  expect(await worlds.currentHead(worldId)).toBe(story.parentHead);

  const fork = await chains.deriveWorld({
    operationId: "sealed-fork",
    sourceWorldId: worldId,
    sourceHead: story.parentHead,
    hostPresetId: preset.id,
  });
  const derived = await worlds.playTimeline.readCurrent(fork.world.worldId);
  expect(derived?.value.playToolProtocolVersion).toBe(1);
  expect(await chains.inspectWorld(fork.world.worldId)).toMatchObject({
    freshContextReason: "play_tool_protocol_changed",
  });
  await expect(
    chains.append({
      worldId: fork.world.worldId,
      chainId: derived!.value.chainId,
      exchangeId: "sealed-fork-resume",
      playerText: "",
      modelHost: host,
    }),
  ).rejects.toMatchObject({ details: { recovery: "fresh_context" } });
  expect(host.requests).toHaveLength(0);
});

test("upgrading with a pending edit in a historical context does not rewind the active world", async () => {
  const { root, worldId, worlds, chains, story, preset } =
    await worldArchiveFixture();
  roots.push(root);
  const latest = await chains.start({
    worldId,
    chainId: "later-current",
    exchangeId: "later",
    playerText: "我住进旅店了。",
    modelHost: new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [{ outcome: "response", text: "天很快就黑了。" }],
    }),
    modelBinding: archiveModelBinding,
    hostBinding: presetHostBinding(preset),
    playPreset: preset,
  });
  expect(latest.parentHead).not.toBe(story.parentHead);
  const sourcePlayer = story.events.find((event) => event.kind === "player")!;
  const before = await worlds.recoverEndpoint(worldId);
  // Simulate an older Runtime exiting after writing its intent, before any rewind.
  await worlds.writePlayerRevisionIntent(worldId, {
    schemaVersion: 1,
    kind: "player_revision_intent",
    operationId: "older-recorded-edit",
    worldId,
    chainId: story.chainId,
    eventId: sourcePlayer.id,
    replacementExchangeId: "not-yet-published",
    replacementText: "我离开旅店。",
    continuation: "continue_context",
    restoresHead: story.baselineHead,
    discardChainIds: [story.chainId, latest.chainId],
  });

  protocol.current = 2;
  await expect(
    archiveStores(root).chains.inspectWorld(worldId),
  ).resolves.toMatchObject({
    chainId: latest.chainId,
    freshContextReason: "play_tool_protocol_changed",
  });
  expect(await worlds.recoverEndpoint(worldId)).toEqual(before);
  expect(await worlds.readPlayerRevisionIntent(worldId)).toBe(null);
  expect(await worlds.playTimeline.readAllContexts(worldId)).toHaveLength(2);
});

test("a same-v2 interrupted reply keeps retry and adoption after cold restart", async () => {
  protocol.current = 2;
  const { root, worldId, worlds, chains, story } = await worldArchiveFixture();
  roots.push(root);
  const failed = await chains.append({
    worldId,
    chainId: story.chainId,
    exchangeId: "same-protocol-interrupted",
    playerText: "我留在原地。",
    modelHost: {
      binding: () => archiveModelBinding,
      exchange(_request, observer) {
        observer?.onDelta?.({ kind: "text", text: "半段仍可采用的叙事" });
        return Promise.reject(new ModelHostOutcomeUnknownError("stream cut"));
      },
    },
  });
  expect(failed).toMatchObject({ status: "interrupted", canRetry: true });
  expect(typeof failed.acceptablePartialEventId).toBe("number");
  const previous = await worlds.recoverEndpoint(worldId);
  const restarted = archiveStores(root);
  const page = await restarted.worlds.playTimeline.readPage(worldId, 40);
  expect(page.activeFreshContextReason).toBeUndefined();
  expect(page.activeCanRetry).toBe(true);
  expect(page.activeAcceptablePartialEventId).toBe(
    failed.acceptablePartialEventId,
  );
  const cold = await restarted.chains.inspectWorld(worldId);
  expect(cold).toMatchObject({
    status: "interrupted",
    canRetry: true,
    acceptablePartialEventId: failed.acceptablePartialEventId,
  });
  const host = new ScriptedModelHost({
    binding: archiveModelBinding,
    steps: [{ outcome: "response", text: "你留在昏暗的走廊中。" }],
  });
  await expect(
    restarted.chains.append({
      worldId,
      chainId: story.chainId,
      exchangeId: "same-protocol-retry",
      playerText: "",
      modelHost: host,
    }),
  ).resolves.toMatchObject({ status: "ready", chainId: story.chainId });
  expect(host.requests).toHaveLength(1);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    ...previous.history.map(({ exactText }) => exactText),
    "你留在昏暗的走廊中。",
  ]);
});
