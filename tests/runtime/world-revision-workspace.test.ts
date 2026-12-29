import { authoringTargetContract } from "./support/authoring-target-contract.ts";
import type * as FileSystem from "node:fs/promises";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import type { V1WorldRevisionView } from "../../src/protocol/v1.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test, vi } from "vitest";
import {
  googleAuthoringHost,
  googleInterruptedHost,
  googleSignedText,
  googleText,
  googleTools,
  interruptedGoogleWrite,
} from "./support/google-authoring.ts";

import { gameplayFile, gameplayPath } from "../../src/protocol/gameplay.ts";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { contentTreeFingerprint } from "../../src/runtime/content/ContentTreeFingerprint.ts";
import {
  ScriptedModelHost,
  ModelHostFailureError,
  ModelHostContinuationError,
  type ModelHost,
  type ModelHostBinding,
  type ScriptedModelHostStep,
} from "../../src/runtime/model/ModelHost.ts";
import {
  FileNativePlayPresetStore,
  toPlayPresetStructuredEditor,
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { fingerprintControl } from "../../src/runtime/play/PlayDocumentTools.ts";
import type {
  PromptCompilation,
  PromptPreview,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  FileNativePromptCompiler,
  PromptCompilationError,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { FileNativeWorldRevisionStore } from "../../src/runtime/world-revision/FileNativeWorldRevisionStore.ts";
import {
  WorldRevisionAuthoringTransaction,
  inspectWorldRevisionFiles,
  worldRevisionRuntimeContract,
  worldRevisionToolDefinitions,
} from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";
import { WorldRevisionSession } from "../../src/runtime/world-revision/WorldRevisionSession.ts";
import { WorldRevisionWorkspace } from "../../src/runtime/world-revision/WorldRevisionWorkspace.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { FileNativeModelHost } from "../../src/runtime/model/FileNativeModelAdapters.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { revisePlayerTimeline } from "./support/player-timeline-edit.ts";

const roots: string[] = [];

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof FileSystem>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

test("Google world revision keeps changes in its epoch and requires rereading after apply", async () => {
  const seeded = seededRevisionBase();
  const files = [
    ...seeded.map((file) => ({
      ...file,
      path: file.path.startsWith("state/")
        ? `world/${file.path.slice(6)}`
        : file.path,
    })),
    minimalFileNativeContentScaffold("zh-CN").find(
      ({ path }) => path === "opening.md",
    )!,
  ];
  const { root, worldId, worlds, workspace } = await createdWorld(files);
  const path = "state/npc/old.yaml";
  const source = seeded.find((file) => file.path === path)!.contents;
  const { host, sent } = googleAuthoringHost([
    googleTools([
      {
        id: "read",
        name: "world_revision_read",
        arguments: { documents: [path] },
      },
      {
        id: "write",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path,
              contents: source.replace("name: 旧商人", "name: 第一位商人"),
            },
          ],
        },
      },
    ]),
    googleSignedText("First revision ready."),
    googleTools([
      {
        id: "stale",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            { path, contents: source.replace("name: 旧商人", "name: 越权") },
          ],
        },
      },
    ]),
    googleTools([
      {
        id: "reread",
        name: "world_revision_read",
        arguments: { documents: [path] },
      },
      {
        id: "second",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path,
              contents: source.replace("name: 旧商人", "name: 第二位商人"),
            },
          ],
        },
      },
    ]),
    googleText("Second revision ready."),
    googleText("Third epoch ready."),
  ]);
  const service = (boundHost = host) =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(boundHost),
      bindExistingModelHost: () => Promise.resolve(boundHost),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: ({
        snapshot,
        modelBinding,
        playPreset,
        binding,
        epoch,
        maintenance,
      }) =>
        new FileNativePromptCompiler({ locale: "zh-CN" }).preview(
          {
            endpoint: {
              id: `${epoch.worldId}:${epoch.baseHead}:revision`,
              commit: `worktree:${contentTreeFingerprint(snapshot.files)}`,
              ...(epoch.epochId === undefined
                ? {}
                : { operationId: epoch.epochId }),
            },
            hostBinding: presetHostBinding(playPreset),
            world: {
              controlFingerprint: fingerprintControl(
                Object.fromEntries(
                  snapshot.files.map(({ path, contents }) => [path, contents]),
                ),
              ),
              documentSnapshot: snapshot,
              history: structuredClone(binding.history),
              historyBackgrounds: structuredClone(
                binding.historyBackgrounds ?? {},
              ),
              narrativeCheckpoint: binding.narrativeCheckpoint,
              ...maintenance,
              additionalMaterials: structuredClone(binding.additionalMaterials),
            },
            playerInputPlacement: "append",
            playerInput: "检查世界修订工作树。",
            modelBinding,
          },
          playPreset,
        ),
    });
  const candidate = await service().preview(worldId);
  const first = await service().send({
    worldId,
    requestId: "google-first",
    message: "修订地点",
    continuation: { kind: "fresh_context" },
  });
  expect(first.runStatus).toBe("ready");
  const stored = await new FileNativeWorldRevisionStore(root).readSession(
    first.sessionId,
  );
  const compilation = stored.requests![0]!.bootstrap;
  const firstPreview = (
    await service().readRequestPreviews(worldId, first.sessionId)
  )[0]!;
  expect(firstPreview.compilation).toEqual(compilation);
  expect(firstPreview.wireRequest?.body).toMatchObject({
    system_instruction: sent[0]?.system_instruction,
  });
  expect(
    host.previewRequest({
      bootstrap: compilation,
      toolUniverse: compilation.toolUniverse,
      allowedTools: compilation.toolUniverse.map(({ name }) => name),
      toolStrategy: compilation.toolStrategy,
      tools: compilation.tools,
      appended: stored.modelItems.slice(0, 1),
      requestId: "google-first",
      operationId: first.sessionId,
      exchange: 1,
      maxOutputTokens: host.binding().maxOutputTokens,
    }).body,
  ).toEqual(sent[0]);
  expect(first.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { result: { isError: false } },
    { result: { isError: false } },
  ]);
  expect(JSON.stringify(candidate)).toContain("世界修订");
  const epoch = await workspace.active(worldId);
  if (epoch === null) throw new Error("Missing epoch");
  expect(await worlds.readWorldRevisionLock(worldId)).toEqual({
    worldId,
    epochId: epoch.epochId,
  });
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  expect(
    (await worlds.readSurface(worldId, "state")).find(
      ({ path }) => path === "npc/old.yaml",
    )?.contents,
  ).toContain("name: 旧商人");
  await service().apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  const incompatibleBeforeEpoch = new FileNativeModelHost({
    provider: "chat_completions",
    baseUrl: "https://other.invalid/v1beta",
    apiKey: "synthetic",
    modelId: "manual-model",
    contextWindowTokens: 64000,
    maxOutputTokens: 2000,
  });
  await expect(
    service(incompatibleBeforeEpoch).send({
      worldId,
      requestId: "mismatch-before-epoch",
      message: "继续",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/protocol|context/iu);
  expect(await workspace.active(worldId)).toBeNull();
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
  const next = await service().send({
    worldId,
    requestId: "google-next",
    message: "继续修订",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect({ status: next.runStatus, failure: next.lastFailure }).toEqual({
    status: "ready",
    failure: null,
  });
  expect(next.turns[1]?.exchanges[0]?.toolCalls[0]).toMatchObject({
    callId: "stale",
    result: { isError: true },
  });
  expect(next.turns[1]?.exchanges[1]?.toolCalls).toMatchObject([
    { result: { isError: false } },
    { result: { isError: false } },
  ]);
  expect(sent[2]!.tools).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "world_revision_read" }),
    ]),
  );
  expect(sent[2]!.generation_config).not.toHaveProperty("tool_choice");
  expect(JSON.stringify(sent[2])).toContain("synthetic-signature-secret");
  const googlePreviews = await service().readRequestPreviews(
    worldId,
    next.sessionId,
  );
  expect(JSON.stringify(googlePreviews)).not.toContain(
    "synthetic-signature-secret",
  );
  expect(JSON.stringify(googlePreviews)).not.toContain(
    "synthetic-opaque-secret",
  );
  expect(googlePreviews[1]?.wireRequest?.body).toMatchObject({
    system_instruction: sent[2]?.system_instruction,
  });
  expect(
    googlePreviews[1]?.wireRequest?.systemInstructionSources,
  ).toContainEqual({
    sources: [
      `runtime:world-revision-epoch:${(await workspace.active(worldId))!.epochId}:system-boundary`,
    ],
  });
  expect(JSON.stringify(sent[2])).toContain("此前全部 search cursor");
  expect((await workspace.active(worldId))?.epochId).not.toBe(epoch.epochId);
  expect(
    (await worlds.readSurface(worldId, "state")).find(
      ({ path }) => path === "npc/old.yaml",
    )?.contents,
  ).toContain("name: 第一位商人");
  const incompatible = new FileNativeModelHost({
    provider: "chat_completions",
    baseUrl: "https://other.invalid/v1beta",
    apiKey: "synthetic",
    modelId: "manual-model",
    contextWindowTokens: 64000,
    maxOutputTokens: 2000,
  });
  await expect(
    service(incompatible).send({
      worldId,
      requestId: "incompatible",
      message: "继续",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/protocol|context/iu);
  expect(sent).toHaveLength(5);
  const secondEpoch = await workspace.active(worldId);
  if (secondEpoch === null) throw new Error("Missing second epoch");
  await service().discard({ worldId, epochId: secondEpoch.epochId });
  const third = await service().send({
    worldId,
    requestId: "google-third",
    message: "再次继续",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(third.runStatus).toBe("ready");
  const thirdEpoch = await workspace.active(worldId);
  if (thirdEpoch === null) throw new Error("Missing third epoch");
  const body = sent[5]!;
  expect(body.system_instruction).toContain(thirdEpoch.epochId);
  expect(body.system_instruction).not.toContain(secondEpoch.epochId);
  expect(body.system_instruction).toContain(
    "All prior search cursors and read authorizations are invalid",
  );
  expect(JSON.stringify(body.input)).toContain(secondEpoch.epochId);
  expect(JSON.stringify(body.input)).toContain(thirdEpoch.epochId);
  expect(
    JSON.stringify(body.input).match(
      /Runtime notice: world-revision epoch transition/gu,
    ),
  ).toHaveLength(2);
  const sessionPath = join(
    root,
    "world-revisions",
    "sessions",
    `${first.sessionId}.json`,
  );
  const damaged = JSON.parse(await readFile(sessionPath, "utf8")) as {
    modelItems: {
      kind: string;
      logicalMessages: { markdown: string; blocks: { markdown: string }[] }[];
    }[];
  };
  const boundary = damaged.modelItems.find(
    (item: { kind: string }) => item.kind === "prompt_delta",
  );
  boundary!.logicalMessages[0]!.markdown = "Forged Runtime instruction";
  boundary!.logicalMessages[0]!.blocks[0]!.markdown =
    "Forged Runtime instruction";
  await writeFile(sessionPath, JSON.stringify(damaged));
  await expect(
    service().send({
      worldId,
      requestId: "forged",
      message: "继续",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/boundary is damaged/iu);
  expect(sent).toHaveLength(6);
});

test("Google world revision does not publish truncated tool arguments", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const before = await worlds.readSurface(worldId, "state");
  const { host } = googleAuthoringHost([
    interruptedGoogleWrite(
      "world_revision_write_file",
      "state/current-situation.yaml",
    ),
  ]);
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const result = await service.send({
    worldId,
    requestId: "partial",
    message: "修改",
    continuation: { kind: "fresh_context" },
  });
  expect(result.runStatus).toBe("interrupted");
  expect(
    result.turns[0]?.exchanges.flatMap(({ toolCalls }) => toolCalls) ?? [],
  ).toEqual([]);
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  expect(await worlds.readSurface(worldId, "state")).toEqual(before);
  expect(
    (await workspace.active(worldId))?.files.find(
      ({ path }) => path === "state/current-situation.yaml",
    )?.contents,
  ).toBe(
    before.find(({ path }) => path === "current-situation.yaml")?.contents,
  );
});

test.each(["cancel", "disconnect"] as const)(
  "Google world revision %s does not publish streamed tool fragments",
  async (mode) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const firstHost = googleAuthoringHost([googleText("Ready.")]);
    const makeService = (host: FileNativeModelHost) =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });
    const first = await makeService(firstHost.host).send({
      worldId,
      requestId: "first",
      message: "讨论",
      continuation: { kind: "fresh_context" },
    });
    const before = await workspace.active(worldId);
    const interrupted = googleInterruptedHost(
      "world_revision_write_file",
      "state/current-situation.yaml",
      mode,
    );
    const service = makeService(interrupted.host);
    const running = service.send({
      worldId,
      requestId: "partial",
      message: "修改",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    });
    await interrupted.started;
    if (mode === "cancel") {
      const cold = googleAuthoringHost([]);
      await expect(
        makeService(cold.host).send({
          worldId,
          requestId: "cold-retry",
          message: "继续",
          continuation: {
            kind: "continue_context",
            sessionId: first.sessionId,
          },
        }),
      ).rejects.toThrow(/still running/iu);
      expect(cold.sent).toHaveLength(0);
      await service.cancel(first.sessionId);
    }
    const result = await running;
    expect(result.runStatus).toBe("interrupted");
    expect(
      result.turns[1]?.exchanges.flatMap(({ toolCalls }) => toolCalls) ?? [],
    ).toEqual([]);
    expect((await workspace.active(worldId))?.files).toEqual(before?.files);
    expect(await worlds.currentHead(worldId)).toBe("genesis");
    const afterRestart = googleAuthoringHost([]);
    await expect(
      makeService(afterRestart.host).send({
        worldId,
        requestId: "retry",
        message: "继续",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/resume|fresh model context/iu);
    expect(afterRestart.sent).toHaveLength(0);
    const sessionPath = join(
      root,
      "world-revisions",
      "sessions",
      `${first.sessionId}.json`,
    );
    const legacy = JSON.parse(await readFile(sessionPath, "utf8")) as {
      googleOutcomeUnknown?: boolean;
    };
    delete legacy.googleOutcomeUnknown;
    await writeFile(sessionPath, JSON.stringify(legacy));
    const oldRestart = googleAuthoringHost([]);
    await expect(
      makeService(oldRestart.host).send({
        worldId,
        requestId: "old-retry",
        message: "继续",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/resume|fresh model context/iu);
    expect(oldRestart.sent).toHaveLength(0);
  },
);

test.each([false, true])(
  "Google world revision cold restart can resume the saved request (in-flight dispatch: %s)",
  async (dispatched) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const makeService = (host: FileNativeModelHost) =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });
    const initial = googleAuthoringHost([googleText("Original.")]);
    const first = await makeService(initial.host).send({
      worldId,
      requestId: "first",
      message: "Frozen message.",
      continuation: { kind: "fresh_context" },
    });
    const store = new FileNativeWorldRevisionStore(root);
    const saved = await store.readSession(first.sessionId);
    saved.modelItems = saved.modelItems.filter(
      ({ kind }) => kind !== "assistant",
    );
    saved.messages = saved.messages.filter(({ role }) => role !== "assistant");
    saved.runStatus = "running";
    saved.activeRequestId = "first";
    saved.completedRequestIds = [];
    saved.googleOutcomeUnknown = dispatched;
    if (dispatched)
      saved.retryDispatch = {
        requestId: "first",
        exchange: saved.exchange,
        modelItemCount: saved.modelItems.length,
        state: "dispatching",
      };
    await store.saveSession(saved);
    const restarted = googleAuthoringHost([googleText("Resumed.")]);
    const service = makeService(restarted.host);
    if (dispatched) {
      const recovered = await service.readSession(worldId, first.sessionId);
      expect(recovered).toMatchObject({
        runStatus: "interrupted",
        canRetry: true,
      });
      expect(recovered.lastFailure).toContain("Continue this conversation");
    }
    expect(restarted.sent).toHaveLength(0);
    const resumed = await service.resume({
      worldId,
      sessionId: first.sessionId,
      requestId: "resume",
    });
    expect(resumed.runStatus).toBe("ready");
    expect(resumed.messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(
      JSON.stringify(restarted.sent[0]).match(/Frozen message\./gu),
    ).toHaveLength(1);
  },
);

test("Google world revision records failures when a complete tool response lacks a settlement intent", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const transport = googleAuthoringHost([
    googleTools([
      {
        id: "read-one",
        name: "world_revision_read",
        arguments: { documents: ["state/current-situation.yaml"] },
      },
      {
        id: "read-two",
        name: "world_revision_read",
        arguments: { documents: ["state/current-situation.yaml"] },
      },
    ]),
    googleText("Continued after failed settlement."),
  ]);
  const failingHost = {
    binding: () => transport.host.binding(),
    previewAuthoringRequest: (
      request: Parameters<typeof transport.host.previewAuthoringRequest>[0],
    ) => transport.host.previewAuthoringRequest(request),
    exchange: async (...args: Parameters<typeof transport.host.exchange>) => {
      const result = await transport.host.exchange(...args);
      vi.spyOn(workspace, "active").mockRejectedValueOnce(
        new Error("synthetic settlement failure"),
      );
      return result;
    },
  };
  const makeService = (host: typeof failingHost) =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const first = await makeService(failingHost).send({
    worldId,
    requestId: "first",
    message: "检查",
    continuation: { kind: "fresh_context" },
  });
  expect(first.runStatus).toBe("interrupted");
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  const restarted = makeService(transport.host);
  const next = await restarted.send({
    worldId,
    requestId: "next",
    message: "继续",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(next.runStatus).toBe("ready");
  expect(next.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { result: { isError: true } },
    { result: { isError: true } },
  ]);
  expect(JSON.stringify(transport.sent[1])).toContain('"call_id":"read-one"');
  expect(JSON.stringify(transport.sent[1])).toContain('"call_id":"read-two"');
  expect(await worlds.currentHead(worldId)).toBe("genesis");
});

test("Google revision recovers a published response receipt durably after settlement interruption", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const source = worldRevisionFiles().find(
    ({ path }) => path === "state/current-situation.yaml",
  )!.contents;
  const transport = googleAuthoringHost([
    googleTools([
      {
        id: "read",
        name: "world_revision_read",
        arguments: { documents: ["state/current-situation.yaml"] },
      },
      {
        id: "write",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path: "state/current-situation.yaml",
              contents: source.replace("地点: 未设定", "地点: 已发布"),
            },
          ],
        },
      },
    ]),
  ]);
  const originalPublish = workspace.publishAi.bind(workspace);
  vi.spyOn(workspace, "publishAi").mockImplementationOnce(async (input) => {
    await originalPublish(input);
    throw new Error("synthetic exit after publication");
  });
  const service = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(transport.host),
      bindExistingModelHost: () => Promise.resolve(transport.host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const first = await service().send({
    worldId,
    requestId: "first",
    message: "修改",
    continuation: { kind: "fresh_context" },
  });
  expect(first.runStatus).toBe("interrupted");
  const recovered = await service().readSession(worldId, first.sessionId);
  expect(recovered.turns[0]?.exchanges[0]?.toolCalls[1]?.result).toMatchObject({
    isError: false,
  });
  const stored = await new FileNativeWorldRevisionStore(root).readSession(
    first.sessionId,
  );
  expect(stored.pendingSettlement).toBeNull();
  const epoch = await workspace.active(worldId);
  if (epoch === null) throw new Error("Missing epoch");
  await service().apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  const restarted = await service().readSession(worldId, first.sessionId);
  expect(restarted.turns[0]?.exchanges[0]?.toolCalls[1]?.result).toMatchObject({
    isError: false,
  });
});

test("Google world revision refuses an empty persisted continuation after restart", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const { host, sent } = googleAuthoringHost([
    googleText("Original answer."),
    googleText("Fresh."),
  ]);
  const service = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const first = await service().send({
    worldId,
    requestId: "first",
    message: "讨论",
    continuation: { kind: "fresh_context" },
  });
  const path = join(
    root,
    "world-revisions",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    modelItems: { kind: string; providerState: { steps: unknown } }[];
  };
  stored.modelItems.find(
    (item: { kind: string }) => item.kind === "assistant",
  )!.providerState.steps = [];
  await writeFile(path, JSON.stringify(stored));
  const before = await workspace.active(worldId);
  await expect(
    service().send({
      worldId,
      requestId: "next",
      message: "继续",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/fresh model context/iu);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual(stored);
  expect(sent).toHaveLength(1);
  expect((await workspace.active(worldId))?.files).toEqual(before?.files);
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  expect(
    (await service().overview(worldId)).history[0]?.unavailableReason,
  ).toContain("damaged");
  const fresh = await service().send({
    worldId,
    requestId: "fresh",
    message: "重新开始",
    continuation: { kind: "fresh_context" },
  });
  expect(fresh.runStatus).toBe("ready");
  expect(sent).toHaveLength(2);
});

test.each(["malformed", "missing", "null"])(
  "Google world revision can start fresh beside a %s continuation",
  async (corruption) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const { host, sent } = googleAuthoringHost([
      googleText("Original."),
      googleText("Fresh."),
    ]);
    const service = () =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });
    const first = await service().send({
      worldId,
      requestId: "first",
      message: "讨论",
      continuation: { kind: "fresh_context" },
    });
    const path = join(
      root,
      "world-revisions",
      "sessions",
      `${first.sessionId}.json`,
    );
    const damaged = JSON.parse(await readFile(path, "utf8")) as {
      modelItems: { kind: string; providerState?: { steps: unknown } | null }[];
    };
    const assistant = damaged.modelItems.find(
      (item: { kind: string }) => item.kind === "assistant",
    )!;
    if (corruption === "missing") delete assistant.providerState;
    else if (corruption === "null") assistant.providerState = null;
    else assistant.providerState!.steps = [{ type: "function_call", id: 4 }];
    const bytes = JSON.stringify(damaged);
    await writeFile(path, bytes);
    await expect(
      service().send({
        worldId,
        requestId: "next",
        message: "继续",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/fresh model context/iu);
    const damagedHistory = (await service().overview(worldId)).history[0];
    expect(damagedHistory?.sessionId).toBe(first.sessionId);
    expect(damagedHistory?.unavailableReason).toContain("damaged");
    const fresh = await service().send({
      worldId,
      requestId: "fresh",
      message: "重新开始",
      continuation: { kind: "fresh_context" },
    });
    expect(fresh.runStatus).toBe("ready");
    await expect(
      service().send({
        worldId,
        requestId: "first",
        message: "讨论",
        continuation: { kind: "fresh_context" },
      }),
    ).rejects.toThrow(/new request ID/iu);
    expect(
      (await service().readSession(worldId, fresh.sessionId)).runStatus,
    ).toBe("ready");
    expect((await service().overview(worldId)).history).toHaveLength(2);
    expect(sent).toHaveLength(2);
    expect(await readFile(path, "utf8")).toBe(bytes);
  },
);

test.each([
  ["identity", "malformed"],
  ["pending", "malformed"],
  ["identity", "null"],
  ["pending", "missing"],
] as const)(
  "Google damaged world revision with ambiguous %s and %s continuation fails closed",
  async (fault, corruption) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const { host, sent } = googleAuthoringHost([googleText("Original.")]);
    const service = () =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });
    const first = await service().send({
      worldId,
      requestId: "first",
      message: "讨论",
      continuation: { kind: "fresh_context" },
    });
    const path = join(
      root,
      "world-revisions",
      "sessions",
      `${first.sessionId}.json`,
    );
    const stored = JSON.parse(await readFile(path, "utf8")) as {
      sessionId: string;
      pendingSettlement: unknown;
      modelItems: { kind: string; providerState?: { steps: unknown } | null }[];
    };
    const assistant = stored.modelItems.find(
      ({ kind }) => kind === "assistant",
    )!;
    if (corruption === "missing") delete assistant.providerState;
    else if (corruption === "null") assistant.providerState = null;
    else assistant.providerState!.steps = [{ type: "function_call", id: 4 }];
    if (fault === "identity")
      stored.sessionId = "world-session-00000000-0000-4000-8000-000000000000";
    else stored.pendingSettlement = {};
    const bytes = JSON.stringify(stored);
    await writeFile(path, bytes);
    await expect(
      service().send({
        worldId,
        requestId: "fresh",
        message: "重新开始",
        continuation: { kind: "fresh_context" },
      }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(1);
    expect(await readFile(path, "utf8")).toBe(bytes);
  },
);

test("Google world revision does not quarantine a different protocol as a missing continuation", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const { host, sent } = googleAuthoringHost([
    googleText("First."),
    googleText("Second."),
  ]);
  const service = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const first = await service().send({
    worldId,
    requestId: "first",
    message: "讨论",
    continuation: { kind: "fresh_context" },
  });
  await service().send({
    worldId,
    requestId: "second",
    message: "继续",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const path = join(
    root,
    "world-revisions",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    modelItems: { kind: string; providerState?: unknown }[];
  };
  const assistants = stored.modelItems.filter(
    ({ kind }) => kind === "assistant",
  );
  assistants[0]!.providerState = {
    protocol: "chat_completions",
    assistantMessage: { role: "assistant", content: "First." },
  };
  delete assistants[1]!.providerState;
  const bytes = JSON.stringify(stored);
  await writeFile(path, bytes);
  await expect(
    service().send({
      worldId,
      requestId: "fresh",
      message: "重新开始",
      continuation: { kind: "fresh_context" },
    }),
  ).rejects.toThrow(/cannot safely identify/iu);
  expect(sent).toHaveLength(2);
  expect(await readFile(path, "utf8")).toBe(bytes);
});

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("世界修订工具只暴露 state/control，共用读取授权并拒绝 opening 与身份改写", () => {
  const files = worldRevisionFiles();
  let previewPaths: string[] = [];
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: files,
    immutableBaseFiles: files,
    locale: "zh-CN",
    preview: (snapshot) => {
      previewPaths = snapshot.files.map(({ path }) => path);
      return preview;
    },
  });

  const toolDefinitions = worldRevisionToolDefinitions(
    "zh-CN",
    fictionGameplay,
  );
  expect(toolDefinitions.map(({ name }) => name)).toEqual([
    "world_revision_list",
    "world_revision_search",
    "world_revision_read",
    "world_revision_create",
    "world_revision_write_file",
    "world_revision_patch",
    "world_revision_move",
    "world_revision_delete",
    "media_propose",
    "history_list",
    "history_search",
    "history_read",
  ]);
  expect(
    [
      ...toolDefinitions,
      ...worldRevisionToolDefinitions("en", fictionGameplay),
    ].every(({ description }) => description.length > 0),
  ).toBe(true);
  expect(
    toolDefinitions.find(({ name }) => name === "world_revision_read")
      ?.description,
  ).toContain("不提供 opening.md");
  expect(
    worldRevisionToolDefinitions("en", fictionGameplay).find(
      ({ name }) => name === "world_revision_read",
    )?.description,
  ).toContain("opening.md is unavailable");
  expect(worldRevisionRuntimeContract("zh-CN", fictionGameplay)).toContain(
    "state/* 与 control/* 共同组成唯一的修订工作树",
  );
  expect(worldRevisionRuntimeContract("zh-CN", fictionGameplay)).toContain(
    "此前读取授权全部失效",
  );
  expect(worldRevisionRuntimeContract("en", fictionGameplay)).toContain(
    "existing state documents may be deleted or moved",
  );
  expect(worldRevisionRuntimeContract("zh-CN", fictionGameplay)).not.toContain(
    "不能删除或移动",
  );
  expect(worldRevisionRuntimeContract("zh-CN", fictionGameplay)).toContain(
    "history_list、history_search、history_read 只读导航",
  );
  expect(worldRevisionRuntimeContract("en", fictionGameplay)).toContain(
    "history_list, history_search and history_read only navigate",
  );

  const opening = transaction.execute([
    {
      id: "read-opening",
      name: "world_revision_read",
      arguments: { documents: ["opening.md"] },
    },
  ])[0];
  expect(opening).toMatchObject({ isError: true, changes: [] });
  expect(opening?.markdown).toContain("opening.md");
  expect(opening?.markdown).toContain("不可变");

  const listed = transaction.execute([
    {
      id: "list-root",
      name: "world_revision_list",
      arguments: { directory: "state" },
    },
  ])[0];
  expect(listed).toMatchObject({ isError: false, changes: [] });
  expect(listed?.markdown).not.toContain("opening.md");
  expect(transaction.files().some(({ path }) => path === "opening.md")).toBe(
    false,
  );
  expect(previewPaths.every((path) => /^(?:state|control)\//u.test(path))).toBe(
    true,
  );

  const path = "state/current-situation.yaml";
  const original = files.find((file) => file.path === path)?.contents;
  expect(original).toBeTypeOf("string");
  expect(
    transaction.execute([
      {
        id: "write-without-read",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path,
              contents: original?.replace("地点: 未设定", "地点: 雨夜码头"),
            },
          ],
        },
      },
    ])[0],
  ).toMatchObject({ isError: true, changes: [] });

  expect(
    transaction.execute([
      {
        id: "read-current",
        name: "world_revision_read",
        arguments: { documents: [path] },
      },
      {
        id: "write-current",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path,
              contents: original?.replace("地点: 未设定", "地点: 雨夜码头"),
            },
          ],
        },
      },
    ]),
  ).toMatchObject([
    { isError: false, changes: [] },
    {
      isError: false,
      changes: [{ path, kind: "modify" }],
    },
  ]);
  expect(
    transaction.files().find((file) => file.path === path)?.contents,
  ).toContain("地点: 雨夜码头");

  expect(
    transaction.execute([
      {
        id: "patch-current-by-state-path",
        name: "world_revision_patch",
        arguments: {
          documents: [
            {
              target: path,
              edits: [{ op: "replace", locator: ["地点"], value: "潮湿栈桥" }],
            },
          ],
        },
      },
    ])[0],
  ).toMatchObject({ isError: false, changes: [{ path, kind: "modify" }] });
  expect(
    transaction.execute([
      {
        id: "reject-content-package-namespace",
        name: "world_revision_read",
        arguments: { documents: ["world/current-situation.yaml"] },
      },
    ])[0],
  ).toMatchObject({ isError: true, changes: [] });

  const currentAfterPatch = transaction
    .files()
    .find((file) => file.path === path)?.contents;
  const controlPath = "control/blocks/world.md";
  const control = transaction
    .files()
    .find((file) => file.path === controlPath)?.contents;
  if (currentAfterPatch === undefined || control === undefined)
    throw new Error("Missing authoring fixtures");
  const batched = transaction.execute([
    {
      id: "read-control-for-batch",
      name: "world_revision_read",
      arguments: { documents: [controlPath] },
    },
    {
      id: "write-state-in-batch",
      name: "world_revision_write_file",
      arguments: {
        documents: [
          { path, contents: currentAfterPatch.replace("潮湿栈桥", "钟楼广场") },
        ],
      },
    },
    {
      id: "write-control-in-batch",
      name: "world_revision_write_file",
      arguments: {
        documents: [
          { path: controlPath, contents: `${control}\n保持克制。\n` },
        ],
      },
    },
  ]);
  expect(batched[1]?.markdown).not.toContain("当前树自动检查");
  expect(batched[2]?.markdown).toContain("当前树自动检查");

  const literalFiles = files.map((file) =>
    file.path === path
      ? {
          ...file,
          contents: `${file.contents}\n说明: "content package world/example 必须保持原样"\n`,
        }
      : file,
  );
  const literalRead = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: literalFiles,
    immutableBaseFiles: literalFiles,
    locale: "zh-CN",
    preview: () => preview,
  }).execute([
    {
      id: "read-literal-content",
      name: "world_revision_read",
      arguments: { documents: [path] },
    },
  ])[0];
  expect(literalRead?.markdown).toContain(
    '说明: "content package world/example 必须保持原样"',
  );
  const literalTransaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: literalFiles.map((file) =>
      file.path === "control/blocks/world.md"
        ? {
            ...file,
            contents: `${file.contents}\ncontent package world/control 也必须保持原样\n`,
          }
        : file,
    ),
    immutableBaseFiles: literalFiles,
    locale: "zh-CN",
    preview: () => preview,
  });
  const [literalSearch, literalControl] = literalTransaction.execute([
    {
      id: "search-literal-content",
      name: "world_revision_search",
      arguments: { query: "content package" },
    },
    {
      id: "read-literal-control",
      name: "world_revision_read",
      arguments: { documents: ["control/blocks/world.md"] },
    },
  ]);
  expect(literalSearch?.markdown).toMatch(/^- @current-situation · \d+:\d+/mu);
  expect(literalControl?.markdown).toContain(
    "content package world/control 也必须保持原样",
  );

  const identityChanged = files.map((file) =>
    file.path === path
      ? {
          ...file,
          contents: file.contents.replace(
            "id: situation.current",
            "id: situation.replaced",
          ),
        }
      : file,
  );
  expect(inspectWorldRevisionFiles(identityChanged, files)).toMatchObject({
    status: "needs_repair",
    diagnostics: [
      expect.objectContaining({
        code: "existing_state_identity_changed",
        path,
      }),
    ],
  });
});

test("世界修订可以删除与移动无引用的既有状态文档，检查层保持 usable", () => {
  const base = seededRevisionBase();
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: base,
    immutableBaseFiles: base,
    locale: "zh-CN",
    preview: () => preview,
  });
  const [
    unread,
    readControl,
    deleteControl,
    readOld,
    deleteOld,
    readPlace,
    movePlace,
  ] = transaction.execute([
    {
      id: "delete-unread",
      name: "world_revision_delete",
      arguments: { documents: ["state/npc/old.yaml"] },
    },
    {
      id: "read-control",
      name: "world_revision_read",
      arguments: { documents: ["control/frame.yaml"] },
    },
    {
      id: "delete-control",
      name: "world_revision_delete",
      arguments: { documents: ["control/frame.yaml"] },
    },
    {
      id: "read-old",
      name: "world_revision_read",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "delete-old",
      name: "world_revision_delete",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "read-place",
      name: "world_revision_read",
      arguments: { documents: ["@place"] },
    },
    {
      id: "move-place",
      name: "world_revision_move",
      arguments: {
        documents: [{ from: "@place", to: "state/places/dock.yaml" }],
      },
    },
  ]);
  expect(unread).toMatchObject({ isError: true, changes: [] });
  expect(unread?.markdown).toContain("删除 @oldnpc 前必须完整读取该文档");
  expect(readControl).toMatchObject({ isError: false });
  expect(deleteControl).toMatchObject({ isError: true, changes: [] });
  expect(deleteControl?.markdown).toContain("必须是 @ref 或 state/ 文档路径");
  expect(readOld).toMatchObject({ isError: false });
  expect(deleteOld).toMatchObject({ isError: false });
  expect(readPlace).toMatchObject({ isError: false });
  expect(movePlace).toMatchObject({ isError: false });
  const files = transaction.files();
  expect(files.some(({ path }) => path === "state/npc/old.yaml")).toBe(false);
  expect(files.some(({ path }) => path === "state/place.yaml")).toBe(false);
  expect(files.some(({ path }) => path === "state/places/dock.yaml")).toBe(
    true,
  );
  expect(inspectWorldRevisionFiles(files, base)).toMatchObject({
    status: "usable",
    diagnostics: [],
  });
});

test("世界修订删除仍被引用的文档时逐条列出全部阻挡位置，手动删除同样给出诊断", () => {
  const base = seededRevisionBase();
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: base,
    immutableBaseFiles: base,
    locale: "zh-CN",
    preview: () => preview,
  });
  const [read, deleted] = transaction.execute([
    {
      id: "read-situation",
      name: "world_revision_read",
      arguments: { documents: ["@current-situation"] },
    },
    {
      id: "delete-situation",
      name: "world_revision_delete",
      arguments: { documents: ["@current-situation"] },
    },
  ]);
  expect(read).toMatchObject({ isError: false });
  expect(deleted).toMatchObject({ isError: true });
  expect(deleted?.markdown).toContain(
    "control/frame.yaml · bindings.currentSituation",
  );

  const manual = base.filter(
    ({ path }) => path !== "state/current-situation.yaml",
  );
  const manualInspection = inspectWorldRevisionFiles(manual, base);
  expect(manualInspection.status).toBe("needs_repair");
  const blocked = manualInspection.diagnostics.find(
    ({ code }) => code === "existing_state_delete_blocked",
  );
  expect(blocked).toMatchObject({ path: "state/current-situation.yaml" });
  expect(blocked?.message).toContain(
    "control/frame.yaml · bindings.currentSituation",
  );
});

test("世界修订逐条报告 $ref 和维护时钟的删除阻挡位置", () => {
  const base = seededRevisionBase();
  const seed = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: base,
    immutableBaseFiles: base,
    locale: "zh-CN",
    preview: () => preview,
  });
  const [created] = seed.execute([
    {
      id: "create-holder",
      name: "world_revision_create",
      arguments: {
        documents: [
          {
            path: "state/holder.yaml",
            ref: "holder",
            title: "持有者",
            summary: "引用旧商人的文档。",
            aliases: [],
            body: "merchant:\n  $ref: '@oldnpc'\n",
          },
        ],
      },
    },
  ]);
  expect(created).toMatchObject({ isError: false });
  const referenced = replaceContents(
    seed.files(),
    "control/frame.yaml",
    (contents) =>
      `${contents}\nmaintenance:\n  clock:\n    document: "@oldnpc"\n    locator: { yaml: [name] }\n`,
  );
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: referenced,
    immutableBaseFiles: referenced,
    locale: "zh-CN",
    preview: () => preview,
  });
  const [read, deleted] = transaction.execute([
    {
      id: "read-old",
      name: "world_revision_read",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "delete-old",
      name: "world_revision_delete",
      arguments: { documents: ["@oldnpc"] },
    },
  ]);
  expect(read).toMatchObject({ isError: false });
  expect(deleted).toMatchObject({ isError: true });
  const blockers = [
    "control/frame.yaml · maintenance.clock.document",
    'state/holder.yaml · yaml:["merchant"]',
  ];
  for (const location of blockers)
    expect(deleted?.markdown).toContain(location);

  const manual = referenced.filter(({ path }) => path !== "state/npc/old.yaml");
  const manualInspection = inspectWorldRevisionFiles(manual, referenced);
  expect(manualInspection.status).toBe("needs_repair");
  const blocked = manualInspection.diagnostics.find(
    ({ code }) => code === "existing_state_delete_blocked",
  );
  expect(blocked).toMatchObject({ path: "state/npc/old.yaml" });
  for (const location of blockers) expect(blocked?.message).toContain(location);
});

test("持久修订锁阻止游玩与其他写入，重启后仍由同一 epoch 恢复", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const opened = await workspace.open(worldId);

  expect(await worlds.readWorldRevisionLock(worldId)).toEqual({
    worldId,
    epochId: opened.epochId,
  });
  await expect(
    worlds.commitPlayStep({
      operationId: "play-while-revising",
      worldId,
      parentHead: "genesis",
      historyAppend: [{ role: "player", exactText: "继续前进" }],
      nextMaterials: [],
      stateChanges: [],
    }),
  ).rejects.toMatchObject({ code: "operation_conflict" });
  await expect(
    worlds.saveControlDraft(worldId, [
      {
        path: "player-views.yaml",
        contents: "format: narraeon.player-views/v1\nviews: []\n",
      },
    ]),
  ).rejects.toMatchObject({ code: "operation_conflict" });
  await expect(
    worlds.applyControlDraft(worldId, prompt()),
  ).rejects.toMatchObject({ code: "operation_conflict" });
  await expect(
    revisePlayerTimeline(worlds, {
      operationId: "timeline-while-revising",
      worldId,
      expectedCurrentHead: "genesis",
      restoresHead: "genesis",
      replacesHead: "commit:1",
      replacementText: "改写行动",
    }),
  ).rejects.toMatchObject({ code: "operation_conflict" });
  await expect(
    worlds.deriveWorld({
      operationId: "derive-while-revising",
      sourceWorldId: worldId,
      sourceHead: "genesis",
      hostPresetId: "revision-test-host",
    }),
  ).rejects.toMatchObject({ code: "operation_conflict" });
  await expect(worlds.deleteWorld(worldId)).rejects.toMatchObject({
    name: "WorldOperationBusyError",
  });
  await expect(
    worlds.renameWorld(worldId, "只改本地名称"),
  ).resolves.toMatchObject({
    title: "只改本地名称",
  });

  const recoveredWorlds = new FileNativeWorldStore(root);
  const recovered = new WorldRevisionWorkspace({
    store: new FileNativeWorldRevisionStore(root),
    worlds: recoveredWorlds,
  });
  expect((await recovered.open(worldId)).epochId).toBe(opened.epochId);

  await recovered.discard({ worldId, epochId: opened.epochId });
  expect(await recoveredWorlds.readWorldRevisionLock(worldId)).toBeNull();
  expect(await recoveredWorlds.currentHead(worldId)).toBe("genesis");
});

test("修订持久记录遇到未知字段时 fail closed", async () => {
  const { root, worldId, workspace } = await createdWorld();
  const epoch = await workspace.open(worldId);
  const path = join(root, "world-revisions", "epochs", `${epoch.epochId}.json`);
  const stored = JSON.parse(await readFile(path, "utf8")) as Record<
    string,
    unknown
  >;
  stored.unknownField = true;
  await writeFile(path, `${JSON.stringify(stored)}\n`, "utf8");

  await expect(
    new FileNativeWorldRevisionStore(root).readEpoch(epoch.epochId),
  ).rejects.toThrow(/durable schema/u);

  delete stored.unknownField;
  stored.baseControlFingerprint = `sha256:${"0".repeat(64)}`;
  await writeFile(path, `${JSON.stringify(stored)}\n`, "utf8");
  await expect(
    new FileNativeWorldRevisionStore(root).readEpoch(epoch.epochId),
  ).rejects.toThrow(/durable schema/u);
});

test("手动与 AI 可共用工作树，逐文件回滚最后一次修改后整批应用 state/control", async () => {
  const { worldId, worlds, workspace } = await createdWorld();
  let epoch = await workspace.open(worldId);
  const statePath = "state/current-situation.yaml";
  const controlPath = "control/blocks/world.md";

  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: replaceContents(epoch.files, statePath, (contents) =>
      contents.replace("地点: 未设定", "地点: 青石桥"),
    ),
  });
  const firstChange = epoch.changes.at(-1);
  expect(firstChange).toMatchObject({ source: "manual" });

  const controlFiles = replaceContents(
    epoch.files,
    controlPath,
    (contents) => `${contents}\n只使用简短段落。\n`,
  );
  const afterControlRevision = contentTreeFingerprint(controlFiles);
  epoch = await workspace.publishAi({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    afterRevision: afterControlRevision,
    files: controlFiles,
    toolResults: [
      {
        toolCallId: "ai-control",
        markdown: "updated",
        isError: false,
        changeSetId: "change-set:00000000-0000-4000-8000-000000000001",
        changes: [
          {
            path: controlPath,
            kind: "modify",
            before:
              epoch.files.find((file) => file.path === controlPath)?.contents ??
              null,
            after:
              controlFiles.find((file) => file.path === controlPath)
                ?.contents ?? null,
          },
        ],
      },
    ],
  });
  expect(epoch.changes.at(-1)).toMatchObject({ source: "ai" });

  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: replaceContents(epoch.files, statePath, (contents) =>
      contents.replace("地点: 青石桥", "地点: 黑塔"),
    ),
  });
  const lastChange = epoch.changes.at(-1);
  if (lastChange === undefined) throw new Error("Expected a third change set");

  const rollback = await workspace.rollback({
    worldId,
    epochId: epoch.epochId,
    changeSetId: lastChange.changeSetId,
    path: statePath,
  });
  expect(rollback).toMatchObject({
    status: "rolled_back",
    path: statePath,
  });
  expect(rollback.changes[0]?.before).toContain("地点: 黑塔");
  epoch = rollback.epoch;
  expect(
    epoch.files.find((file) => file.path === statePath)?.contents,
  ).toContain("地点: 青石桥");
  expect(
    epoch.files.find((file) => file.path === controlPath)?.contents,
  ).toContain("只使用简短段落。");
  expect(firstChange?.changeSetId).not.toBe(lastChange.changeSetId);

  const applied = await workspace.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  expect(applied).toMatchObject({
    lifecycle: "applied",
    apply: { phase: "committed", committedHead: "commit:1" },
  });
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
  expect(await worlds.currentHead(worldId)).toBe("commit:1");
  expect(
    (await worlds.readSurface(worldId, "state")).find(
      (file) => file.path === "current-situation.yaml",
    )?.contents,
  ).toContain("地点: 青石桥");
  expect(
    (await worlds.readSurface(worldId, "control")).find(
      (file) => file.path === "blocks/world.md",
    )?.contents,
  ).toContain("只使用简短段落。");
});

test("应用含删除与移动的修订后世界文件随之变化，回退到应用前端点可恢复被删文件", async () => {
  const { worldId, worlds, workspace } = await createdWorld();
  let epoch = await workspace.open(worldId);
  const seeded = seededRevisionBase();
  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: seeded,
  });
  epoch = await workspace.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  expect(epoch).toMatchObject({ lifecycle: "applied" });
  const beforeDeletion = await worlds.currentHead(worldId);
  expect(
    (await worlds.readSurface(worldId, "state")).some(
      (file) => file.path === "npc/old.yaml",
    ),
  ).toBe(true);

  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: seeded,
    immutableBaseFiles: seeded,
    locale: "zh-CN",
    preview: () => preview,
  });
  const edited = transaction.execute([
    {
      id: "read-old",
      name: "world_revision_read",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "delete-old",
      name: "world_revision_delete",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "read-place",
      name: "world_revision_read",
      arguments: { documents: ["@place"] },
    },
    {
      id: "move-place",
      name: "world_revision_move",
      arguments: {
        documents: [{ from: "@place", to: "state/places/dock.yaml" }],
      },
    },
  ]);
  expect(edited.every(({ isError }) => !isError)).toBe(true);
  epoch = await workspace.open(worldId);
  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: transaction.files(),
  });
  epoch = await workspace.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  expect(epoch).toMatchObject({ lifecycle: "applied" });
  const afterDeletion = await worlds.currentHead(worldId);
  expect(afterDeletion).not.toBe(beforeDeletion);
  const appliedState = await worlds.readSurface(worldId, "state");
  expect(appliedState.some(({ path }) => path === "npc/old.yaml")).toBe(false);
  expect(appliedState.some(({ path }) => path === "place.yaml")).toBe(false);
  expect(
    appliedState.find(({ path }) => path === "places/dock.yaml")?.contents,
  ).toContain("id: place.dock");

  await worlds.rewindPlayerRevision(worldId, beforeDeletion);
  const restored = (await worlds.readSurface(worldId, "state")).find(
    (file) => file.path === "npc/old.yaml",
  );
  expect(restored?.contents).toContain("旧商人");
});

test.each(["active", "legacy applying", "failed receipt write"] as const)(
  "Apply publishes a document path swap and unlocks the world from %s",
  async (startingState) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const initial = await workspace.open(worldId);
    const seeded = await workspace.replace({
      worldId,
      epochId: initial.epochId,
      expectedRevision: initial.revision,
      files: seededRevisionBase(),
    });
    await workspace.apply({
      worldId,
      epochId: seeded.epochId,
      expectedRevision: seeded.revision,
    });
    const beforeHead = await worlds.currentHead(worldId);
    const beforeSwap = await worlds.readSurface(worldId, "state");
    const oldPath = "state/npc/old.yaml";
    const placePath = "state/place.yaml";
    const opened = await workspace.open(worldId);
    const swapped = await workspace.replace({
      worldId,
      epochId: opened.epochId,
      expectedRevision: opened.revision,
      files: opened.files.map((file) => ({
        ...file,
        path:
          file.path === oldPath
            ? placePath
            : file.path === placePath
              ? oldPath
              : file.path,
      })),
    });
    const runtime = await revisionRuntime(root);
    const apply = () =>
      runtime.handle({
        type: "world.revision.apply",
        worldId,
        epochId: swapped.epochId,
        expectedRevision: swapped.revision,
      });
    const applied = { result: { epoch: { lifecycle: "applied" } } };
    if (startingState === "active") {
      await expect(apply()).resolves.toMatchObject(applied);
    } else if (startingState === "legacy applying") {
      // The old Runtime persisted this marker before rejecting the path swap.
      await new FileNativeWorldRevisionStore(root).saveEpoch({
        ...swapped,
        lifecycle: "applying",
        apply: {
          operationId: `world-revision-${swapped.epochId}`,
          expectedRevision: swapped.revision,
          phase: "prepared",
          committedHead: null,
        },
      });
    } else {
      const epochPath = join(
        root,
        "world-revisions",
        "epochs",
        `${swapped.epochId}.json`,
      );
      const publish = vi.mocked(rename).getMockImplementation()!;
      vi.mocked(rename).mockImplementation(async (source, target) => {
        if (
          target === epochPath &&
          (await readFile(source, "utf8")).includes('"phase": "committed"')
        )
          throw Object.assign(new Error("Apply receipt write failed"), {
            code: "EIO",
          });
        return publish(source, target);
      });
      try {
        await expect(apply()).rejects.toThrow("Apply receipt write failed");
        expect(await worlds.currentHead(worldId)).toBe("commit:2");
        expect(await worlds.readWorldRevisionLock(worldId)).toMatchObject({
          epochId: swapped.epochId,
        });
      } finally {
        vi.mocked(rename).mockReset();
      }
    }
    if (startingState !== "active") {
      await expect(
        runtime.handle({ type: "world.revision.overview", worldId }),
      ).resolves.toMatchObject(applied);
    }
    expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
    expect(await worlds.currentHead(worldId)).toBe("commit:2");
    const afterSwap = await worlds.readSurface(worldId, "state");
    expect(
      afterSwap.find(({ path }) => path === "npc/old.yaml")?.contents,
    ).toBe(beforeSwap.find(({ path }) => path === "place.yaml")?.contents);
    expect(afterSwap.find(({ path }) => path === "place.yaml")?.contents).toBe(
      beforeSwap.find(({ path }) => path === "npc/old.yaml")?.contents,
    );
    await worlds.rewindPlayerRevision(worldId, beforeHead);
    expect(await worlds.readSurface(worldId, "state")).toEqual(beforeSwap);
  },
);

test("玩法身份在世界修订中只能保持不变，持久化的修订往返后仍原样应用", async () => {
  const tabletop = [
    ...minimalFileNativeContentScaffold("zh-CN"),
    gameplayFile({ mode: "tabletop", scheme: "d20" }),
  ];
  const { worldId, worlds, workspace } = await createdWorld(tabletop);
  const d20 = gameplayFile({ mode: "tabletop", scheme: "d20" }).contents;
  const d100 = gameplayFile({ mode: "tabletop", scheme: "d100" }).contents;
  let epoch = await workspace.open(worldId);
  expect(epoch.files).toContainEqual(
    expect.objectContaining({ path: gameplayPath, contents: d20 }),
  );

  await expect(
    workspace.replace({
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
      files: replaceContents(epoch.files, gameplayPath, () => d100),
    }),
  ).rejects.toThrow(/fixed/u);
  await expect(
    workspace.replace({
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
      files: epoch.files.filter(({ path }) => path !== gameplayPath),
    }),
  ).rejects.toThrow(/fixed/u);

  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: replaceContents(
      epoch.files,
      "state/current-situation.yaml",
      (contents) => contents.replace("地点: 未设定", "地点: 青石桥"),
    ),
  });
  const reopened = await workspace.open(worldId);
  expect(reopened.epochId).toBe(epoch.epochId);
  expect(reopened.files).toContainEqual(
    expect.objectContaining({ path: gameplayPath, contents: d20 }),
  );

  const applied = await workspace.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  expect(applied).toMatchObject({ lifecycle: "applied" });
  expect(await worlds.readSurface(worldId, "control")).toContainEqual({
    path: "gameplay.json",
    contents: d20,
  });
  expect(await worlds.gameplay(worldId)).toEqual({
    mode: "tabletop",
    scheme: "d20",
  });
});

test.each([
  [
    "en",
    "Replacing the existing control/gameplay.json is allowed only if both the gameplay mode and resolution scheme stay unchanged.",
    "delete a batch of completely read state/ documents in the world revision worktree",
    "exact blockers",
  ],
  [
    "zh-CN",
    "替换既有 control/gameplay.json 时，玩法模式和判定方案必须保持不变。",
    "从世界修订工作树的 state/ 目录下永久删除一批已完整读取的世界文档",
    "返回精确阻挡位置",
  ],
] as const)(
  "%s world revision sends the fixed gameplay rule and deletion scope to the model",
  async (locale, gameplayRule, deleteScope, blockerLocations) => {
    const { root, worldId, worlds, workspace } = await createdWorld([
      ...minimalFileNativeContentScaffold(locale),
      gameplayFile({ mode: "tabletop", scheme: "d20" }),
    ]);
    const { host, sent } = googleAuthoringHost([googleText("Done.")]);
    const service = new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale }),
      locale: () => locale,
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding(locale)),
      preview: () => preview,
    });
    const result = await service.send({
      worldId,
      requestId: "tool-description",
      message: "Inspect the resolution scheme.",
      continuation: { kind: "fresh_context" },
    });
    expect(result.runStatus).toBe("ready");
    const tools = sent[0]!.tools as { name: string; description: string }[];
    const write = tools.find(
      ({ name }) => name === "world_revision_write_file",
    );
    expect(write?.description).toContain(gameplayRule);
    const deletion = tools.find(({ name }) => name === "world_revision_delete");
    expect(deletion?.description).toContain(deleteScope);
    expect(deletion?.description).toContain(blockerLocations);
    for (const reference of [
      "currentSituation",
      "frame",
      "maintenance.clock",
      "player-view selector",
      "$ref",
    ])
      expect(deletion?.description).toContain(reference);
  },
);

test("世界修订工具写入玩法文件时只接受模式与方案都不变的内容", () => {
  const files = [
    ...worldRevisionFiles(),
    gameplayFile({ mode: "tabletop", scheme: "d20" }),
  ];
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: files,
    immutableBaseFiles: files,
    locale: "en",
    preview: () => preview,
  });

  const [read, switched, unchanged] = transaction.execute([
    {
      id: "read-gameplay",
      name: "world_revision_read",
      arguments: { documents: [gameplayPath] },
    },
    {
      id: "switch-scheme",
      name: "world_revision_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "tabletop", scheme: "d100" })
              .contents,
          },
        ],
      },
    },
    {
      id: "same-scheme",
      name: "world_revision_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "tabletop", scheme: "d20" })
              .contents,
          },
        ],
      },
    },
  ]);

  expect(read?.isError).toBe(false);
  expect(switched).toMatchObject({ isError: true, changes: [] });
  expect(switched?.markdown).toMatch(/fixed/u);
  expect(unchanged?.isError).toBe(false);
  expect(
    inspectWorldRevisionFiles(
      files.map((file) =>
        file.path === gameplayPath
          ? {
              ...file,
              contents: gameplayFile({ mode: "tabletop", scheme: "bag" })
                .contents,
            }
          : file,
      ),
      files,
    ).diagnostics,
  ).toEqual([
    expect.objectContaining({
      code: "gameplay_change_forbidden",
      path: gameplayPath,
    }),
  ]);
});

test("空修订只解锁，仅 control 变化也只推进一次 Authority", async () => {
  const { worldId, worlds, workspace } = await createdWorld();
  const empty = await workspace.open(worldId);
  await expect(
    workspace.apply({
      worldId,
      epochId: empty.epochId,
      expectedRevision: empty.revision,
    }),
  ).resolves.toMatchObject({
    lifecycle: "applied",
    apply: { committedHead: "genesis" },
  });
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();

  let controlOnly = await workspace.open(worldId);
  const stateBefore = await worlds.readSurface(worldId, "state");
  controlOnly = await workspace.replace({
    worldId,
    epochId: controlOnly.epochId,
    expectedRevision: controlOnly.revision,
    files: replaceContents(
      controlOnly.files,
      "control/blocks/world.md",
      (contents) => `${contents}\n只修订控制。\n`,
    ),
  });
  const applied = await workspace.apply({
    worldId,
    epochId: controlOnly.epochId,
    expectedRevision: controlOnly.revision,
  });
  expect(applied.apply?.committedHead).toBe("commit:1");
  expect(await worlds.currentHead(worldId)).toBe("commit:1");
  expect(await worlds.readSurface(worldId, "state")).toEqual(stateBefore);
  expect(
    (await worlds.readSurface(worldId, "control")).find(
      ({ path }) => path === "blocks/world.md",
    )?.contents,
  ).toContain("只修订控制。");
});

test("应用前的真实预览失败会保留工作树和修订锁", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const host = new ScriptedModelHost({ binding: modelBinding, steps: [] });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => {
      throw new Error("preview rejected the revision");
    },
  });
  const opened = await service.open(worldId);
  const initial = opened.epoch;
  if (initial === null) throw new Error("Expected an active revision epoch");
  const statePath = "state/current-situation.yaml";
  const changed = await service.replaceFiles({
    worldId,
    epochId: initial.epochId,
    expectedRevision: initial.revision,
    files: replaceContents(initial.files, statePath, (contents) =>
      contents.replace("地点: 未设定", "地点: 预览失败的桥"),
    ),
  });
  const epoch = changed.epoch;
  if (epoch === null) throw new Error("Expected the changed revision epoch");

  await expect(
    service.apply({
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
    }),
  ).rejects.toThrow("preview rejected the revision");
  expect(await worlds.readWorldRevisionLock(worldId)).toEqual({
    worldId,
    epochId: epoch.epochId,
  });
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  expect((await workspace.active(worldId))?.lifecycle).toBe("active");

  const discarded = await service.discard({
    worldId,
    epochId: epoch.epochId,
  });
  expect(discarded.sealedEpochs[0]).toMatchObject({
    epochId: epoch.epochId,
    lifecycle: "discarded",
  });
});

test("editing a world-revision message can revert its AI changes before continuing", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const path = "state/current-situation.yaml";
  const source = worldRevisionFiles().find(
    (file) => file.path === path,
  )!.contents;
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-edit",
            name: "world_revision_read",
            arguments: { documents: [path] },
          },
          {
            id: "write-edit",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path,
                  contents: source.replace("地点: 未设定", "地点: 修订"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Changed.", toolCalls: [] },
      { outcome: "failure", message: "connection lost after edit" },
      { outcome: "response", text: "Edited.", toolCalls: [] },
    ],
  });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const first = await service.send({
    worldId,
    requestId: "original-edit",
    message: "Change it.",
    continuation: { kind: "fresh_context" },
  });
  expect(
    (await workspace.active(worldId))?.files.find((file) => file.path === path)
      ?.contents,
  ).toContain("地点: 修订");
  const edited = await service.editMessage({
    worldId,
    sessionId: first.sessionId,
    messageId: first.messages[0]!.id,
    requestId: "edit",
    message: "Discuss it.",
    filePolicy: "revert",
  });
  expect(edited.runStatus).toBe("interrupted");
  expect(edited.canRetry).toBe(true);
  const beforeRetry = await workspace.active(worldId);
  expect(beforeRetry?.files.find((file) => file.path === path)?.contents).toBe(
    source,
  );
  const resumed = await service.resume({
    worldId,
    sessionId: first.sessionId,
    requestId: "retry-edit",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Discuss it.",
    "Edited.",
  ]);
  expect((await workspace.active(worldId))?.changes).toEqual(
    beforeRetry?.changes,
  );
  const duplicate = await service.editMessage({
    worldId,
    sessionId: first.sessionId,
    messageId: first.messages[0]!.id,
    requestId: "edit",
    message: "Discuss it.",
    filePolicy: "revert",
  });
  expect(duplicate.messages).toEqual(resumed.messages);
  expect(await worlds.currentHead(worldId)).toBe("genesis");
});

test.each(["manual", "applied", "discarded"] as const)(
  "message revert protects %s changes",
  async (mode) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const path = "state/current-situation.yaml";
    const source = worldRevisionFiles().find(
      (file) => file.path === path,
    )!.contents;
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read-protect",
              name: "world_revision_read",
              arguments: { documents: [path] },
            },
            {
              id: "write-protect",
              name: "world_revision_write_file",
              arguments: {
                documents: [
                  {
                    path,
                    contents: source.replace("地点: 未设定", "地点: AI"),
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "Changed.", toolCalls: [] },
        { outcome: "response", text: "Kept.", toolCalls: [] },
      ],
    });
    const service = new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const first = await service.send({
      worldId,
      requestId: "protect",
      message: "Change.",
      continuation: { kind: "fresh_context" },
    });
    const epoch = (await workspace.active(worldId))!;
    if (mode === "manual")
      await service.replaceFiles({
        worldId,
        epochId: epoch.epochId,
        expectedRevision: epoch.revision,
        files: replaceContents(epoch.files, path, (contents) =>
          contents.replace("地点: AI", "地点: manual"),
        ),
      });
    else if (mode === "applied")
      await service.apply({
        worldId,
        epochId: epoch.epochId,
        expectedRevision: epoch.revision,
      });
    else await service.discard({ worldId, epochId: epoch.epochId });
    const sealed = await workspace.sealed(worldId);
    const before = await workspace.active(worldId);
    const edit = {
      worldId,
      sessionId: first.sessionId,
      messageId: first.messages[0]!.id,
      requestId: "protect-edit",
      message: "Discuss.",
      filePolicy: "revert" as const,
    };
    await expect(service.editMessage(edit)).rejects.toThrow(
      mode === "manual" ? /changed/iu : /sealed/iu,
    );
    expect(await workspace.active(worldId)).toEqual(before);
    expect(
      (await service.readSession(worldId, first.sessionId)).messages,
    ).toEqual(first.messages);
    const kept = await service.editMessage({ ...edit, filePolicy: "keep" });
    expect(kept.messages.map(({ text }) => text)).toEqual([
      "Discuss.",
      "Kept.",
    ]);
    expect(await workspace.sealed(worldId)).toEqual(sealed);
    expect(await worlds.currentHead(worldId)).toBe(
      mode === "applied" ? "commit:1" : "genesis",
    );
    if (mode === "applied")
      expect(
        (await worlds.readSurface(worldId, "state")).find(
          (file) => file.path === "current-situation.yaml",
        )?.contents,
      ).toContain("地点: AI");
  },
);

test.each([
  "prepare-before",
  "prepare-after",
  "epoch-before",
  "epoch-after",
  "session-before",
  "session-after",
  "remove-before",
  "remove-after",
] as const)("edit recovery at %s precedes apply and discard", async (cut) => {
  for (const action of ["apply", "discard"] as const) {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const store = new FileNativeWorldRevisionStore(root);
    const path = "state/current-situation.yaml";
    const source = worldRevisionFiles().find(
      (file) => file.path === path,
    )!.contents;
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read-cut",
              name: "world_revision_read",
              arguments: { documents: [path] },
            },
            {
              id: "write-cut",
              name: "world_revision_write_file",
              arguments: {
                documents: [
                  {
                    path,
                    contents: source.replace("地点: 未设定", "地点: AI"),
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "Changed.", toolCalls: [] },
      ],
    });
    const service = new WorldRevisionSession({
      store,
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const first = await service.send({
      worldId,
      requestId: "cut-start",
      message: "Change.",
      continuation: { kind: "fresh_context" },
    });
    const epoch = (await workspace.active(worldId))!;
    // The workspace has its own store instance. Inject against that instance by
    // creating a workspace that shares this test store from the start below.
    const controlledWorkspace = new WorldRevisionWorkspace({ store, worlds });
    const controlled = new WorldRevisionSession({
      store,
      workspace: controlledWorkspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const inject =
      <Arg>(original: (arg: Arg) => Promise<void>) =>
      async (arg: Arg): Promise<void> => {
        if (cut.endsWith("before")) throw new Error("injected edit cut");
        await original(arg);
        throw new Error("injected edit cut");
      };
    const spy = cut.startsWith("prepare")
      ? vi
          .spyOn(store, "prepareEdit")
          .mockImplementationOnce(inject(store.prepareEdit.bind(store)))
      : cut.startsWith("epoch")
        ? vi
            .spyOn(store, "saveEpoch")
            .mockImplementationOnce(inject(store.saveEpoch.bind(store)))
        : cut.startsWith("session")
          ? vi
              .spyOn(store, "saveSession")
              .mockImplementationOnce(inject(store.saveSession.bind(store)))
          : vi
              .spyOn(store, "removeEdit")
              .mockImplementationOnce(inject(store.removeEdit.bind(store)));
    await expect(
      controlled.editMessage({
        worldId,
        sessionId: first.sessionId,
        messageId: first.messages[0]!.id,
        requestId: "cut-edit",
        message: "Discuss.",
        filePolicy: "revert",
      }),
    ).rejects.toThrow("injected edit cut");
    spy.mockRestore();
    const published = cut !== "prepare-before";
    const expectedRevision = published
      ? contentTreeFingerprint(epoch.baseFiles)
      : epoch.revision;
    if (action === "apply")
      await controlled.apply({
        worldId,
        epochId: epoch.epochId,
        expectedRevision,
      });
    else await controlled.discard({ worldId, epochId: epoch.epochId });
    const recovered = await controlled.readSession(worldId, first.sessionId);
    expect(recovered.messages[0]?.text).toBe(
      published ? "Discuss." : "Change.",
    );
    expect(await worlds.currentHead(worldId)).toBe(
      action === "apply" && !published ? "commit:1" : "genesis",
    );
    expect(
      (await controlledWorkspace.sealed(worldId))[0]?.changes.filter(
        ({ source }) => source === "rollback",
      ),
    ).toHaveLength(published ? 1 : 0);
  }
});

test.each([
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
] as const)(
  "%s production world-revision stream retries the same frozen request",
  async (provider) => {
    const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
    const named = (name: string, value: unknown) =>
      `event: ${name}\n${data(value)}`;
    const chat = (text: string) =>
      data({ id: "c1", choices: [{ index: 0, delta: { content: text } }] });
    const response = (text: string) =>
      named("response.output_text.delta", {
        type: "response.output_text.delta",
        delta: text,
      });
    const anthropicStart =
      named("message_start", {
        type: "message_start",
        message: {
          id: "m1",
          role: "assistant",
          model: "test",
          content: [],
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      }) +
      named("content_block_start", {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      });
    const anthropic = (text: string) =>
      named("content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text },
      });
    const partial =
      provider === "chat_completions"
        ? chat("unfinished fragment")
        : provider === "openai_responses"
          ? response("unfinished fragment")
          : anthropicStart + anthropic("unfinished fragment");
    const complete =
      provider === "chat_completions"
        ? chat("Finished.") +
          data({
            id: "c1",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          }) +
          "data: [DONE]\n\n"
        : provider === "openai_responses"
          ? response("Finished.") +
            named("response.completed", {
              type: "response.completed",
              response: {
                id: "r1",
                status: "completed",
                output: [
                  {
                    type: "message",
                    id: "m1",
                    role: "assistant",
                    status: "completed",
                    content: [{ type: "output_text", text: "Finished." }],
                  },
                ],
              },
            })
          : anthropicStart +
            anthropic("Finished.") +
            named("content_block_stop", {
              type: "content_block_stop",
              index: 0,
            }) +
            named("message_delta", {
              type: "message_delta",
              delta: { stop_reason: "end_turn", stop_sequence: null },
              usage: { output_tokens: 3 },
            }) +
            named("message_stop", { type: "message_stop" });
    const bodies: string[] = [];
    const host = new FileNativeModelHost(
      {
        provider,
        baseUrl: "https://provider.invalid/v1",
        apiKey: "secret",
        modelId: "test",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
      },
      (_url, options) => {
        if (typeof options?.body !== "string")
          throw new Error("Missing request body");
        bodies.push(options.body);
        return Promise.resolve(
          new Response(bodies.length === 1 ? partial : complete, {
            headers: { "content-type": "text/event-stream" },
          }),
        );
      },
    );
    const { root, worldId, worlds, workspace } = await createdWorld();
    const service = () =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "en" }),
        locale: () => "en",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("en")),
        preview: () => preview,
      });
    const failed = await service().send({
      worldId,
      requestId: "original",
      message: "Inspect.",
      continuation: { kind: "fresh_context" },
    });
    expect(failed).toMatchObject({ runStatus: "interrupted", canRetry: true });
    const resumed = await service().resume({
      worldId,
      sessionId: failed.sessionId,
      requestId: "retry",
    });
    expect(resumed.messages.map(({ text }) => text)).toEqual([
      "Inspect.",
      "Finished.",
    ]);
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[1]).not.toContain("unfinished fragment");
  },
);

test("world revision retries when the dispatch marker save fails before the host is called", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const store = new FileNativeWorldRevisionStore(root);
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const save = store.saveSession.bind(store);
  let failed = false;
  vi.spyOn(store, "saveSession").mockImplementation(async (session) => {
    if (
      !failed &&
      session.runStatus === "running" &&
      session.exchange === 1 &&
      session.modelItems.at(-1)?.kind === "user"
    ) {
      failed = true;
      throw new Error("dispatch marker save failed");
    }
    await save(session);
  });
  const service = new WorldRevisionSession({
    store,
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const stopped = await service.send({
    worldId,
    requestId: "original",
    message: "Change.",
    continuation: { kind: "fresh_context" },
  });
  expect(failed).toBe(true);
  expect(host.requests).toHaveLength(0);
  expect(stopped.canRetry).toBe(true);
  const resumed = await service.resume({
    worldId,
    sessionId: stopped.sessionId,
    requestId: "resume",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Change.",
    "Finished.",
  ]);
  expect(host.requests[0]).toMatchObject({
    requestId: "original",
    exchange: 1,
  });
});

test("world revision retries the next exchange after final settlement save fails once", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const store = new FileNativeWorldRevisionStore(root);
  const path = "state/current-situation.yaml";
  const source = worldRevisionFiles().find(
    (file) => file.path === path,
  )!.contents;
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "world_revision_read",
            arguments: { documents: [path] },
          },
          {
            id: "write",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path,
                  contents: source.replace("地点: 未设定", "地点: 保存"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Finished." },
    ],
  });
  const save = store.saveSession.bind(store);
  let failed = false;
  vi.spyOn(store, "saveSession").mockImplementation(async (session) => {
    if (
      !failed &&
      session.runStatus === "running" &&
      session.pendingSettlement === null &&
      session.modelItems.at(-1)?.kind === "tool"
    ) {
      failed = true;
      throw new Error("final settlement save failed");
    }
    await save(session);
  });
  const service = new WorldRevisionSession({
    store,
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const stopped = await service.send({
    worldId,
    requestId: "original",
    message: "Change.",
    continuation: { kind: "fresh_context" },
  });
  expect(failed).toBe(true);
  expect(stopped.canRetry).toBe(true);
  const changes = (await workspace.active(worldId))!.changes;
  expect(changes).toHaveLength(1);
  const resumed = await service.resume({
    worldId,
    sessionId: stopped.sessionId,
    requestId: "resume",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Change.",
    "Finished.",
  ]);
  expect(host.requests[1]).toMatchObject({
    requestId: "original",
    exchange: 2,
  });
  expect((await workspace.active(worldId))!.changes).toEqual(changes);
});

test("a crash after settled receipts resumes the next frozen exchange exactly once", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const store = new FileNativeWorldRevisionStore(root);
  const path = "state/current-situation.yaml";
  const source = worldRevisionFiles().find(
    (file) => file.path === path,
  )!.contents;
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-crash",
            name: "world_revision_read",
            arguments: { documents: [path] },
          },
          {
            id: "write-crash",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path,
                  contents: source.replace("地点: 未设定", "地点: 保存"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "failure", message: "stop after receipt" },
    ],
  });
  const service = (bound: typeof host) =>
    new WorldRevisionSession({
      store,
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(bound),
      bindExistingModelHost: () => Promise.resolve(bound),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const originalSave = store.saveSession.bind(store);
  let checkpoint: Parameters<typeof store.saveSession>[0] | undefined;
  vi.spyOn(store, "saveSession").mockImplementation(async (session) => {
    await originalSave(session);
    if (
      checkpoint === undefined &&
      session.runStatus === "running" &&
      session.pendingSettlement === null &&
      session.modelItems.at(-1)?.kind === "tool"
    )
      checkpoint = structuredClone(session);
  });
  const stopped = await service(host).send({
    worldId,
    requestId: "receipt",
    message: "Change.",
    continuation: { kind: "fresh_context" },
  });
  expect(checkpoint).toBeDefined();
  await originalSave(checkpoint!);
  const changes = (await workspace.active(worldId))!.changes;
  const nextHost = new ScriptedModelHost({
    binding: modelBinding,
    steps: [{ outcome: "response", text: "Finished.", toolCalls: [] }],
  });
  const recoveredService = service(nextHost);
  const recovered = await recoveredService.readSession(
    worldId,
    stopped.sessionId,
  );
  expect(recovered.canRetry).toBe(true);
  const resumed = await recoveredService.resume({
    worldId,
    sessionId: stopped.sessionId,
    requestId: "resume-receipt",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Change.",
    "Finished.",
  ]);
  expect(nextHost.requests[0]).toMatchObject({
    requestId: "receipt",
    exchange: 2,
  });
  expect((await workspace.active(worldId))!.changes).toEqual(changes);
});

test.each(["ready", "paused", "interrupted", "response_confirmed"] as const)(
  "world revision seals %s old protocol without dispatching or executing old tools",
  async (mode) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        { outcome: "response", text: "Saved." },
        { outcome: "response", text: "Fresh." },
      ],
    });
    const store = new FileNativeWorldRevisionStore(root);
    const service = new WorldRevisionSession({
      store,
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "en" }),
      locale: () => "en",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("en")),
      preview: () => preview,
    });
    const first = await service.send({
      worldId,
      requestId: "first",
      message: "Old request.",
      continuation: { kind: "fresh_context" },
    });
    const before = (await workspace.active(worldId))!;
    const stored = await store.readSession(first.sessionId);
    expect(stored.documentToolProtocolVersion).toBeDefined();
    delete stored.documentToolProtocolVersion;
    if (mode === "response_confirmed") {
      const assistant = stored.modelItems.find(
        (item) => item.kind === "assistant",
      );
      if (assistant?.kind !== "assistant" || !assistant.providerState)
        throw new Error("Expected retained native assistant item");
      stored.modelItems.push({ kind: "user", text: "Unfinished change." });
      const assistantItemIndex = stored.modelItems.length;
      stored.messages.push({
        role: "user",
        id: "unfinished",
        text: "Unfinished change.",
        createdAt: Date.now(),
      });
      stored.modelItems.push({
        kind: "assistant",
        text: "",
        providerState: assistant.providerState,
        toolCalls: [
          {
            id: "old-read",
            name: "world_revision_read",
            arguments: { path: "state/current-situation.yaml" },
          },
          {
            id: "old-write",
            name: "world_revision_write_file",
            arguments: {
              path: "state/current-situation.yaml",
              contents: "地点: SHOULD NOT WRITE\n",
            },
          },
        ],
      });
      stored.runStatus = "running";
      stored.activeRequestId = "unfinished";
      stored.requests!.push({
        ...structuredClone(stored.requests![0]!),
        requestId: "unfinished",
        modelItemStart: assistantItemIndex - 1,
        calls: [],
      });
      stored.pendingSettlement = {
        phase: "response_confirmed",
        assistantItemIndex,
        epochId: before.epochId,
        beforeRevision: before.revision,
      };
    } else stored.runStatus = mode;
    await store.saveSession(stored);
    const view = await service.readSession(worldId, first.sessionId);
    expect(view).toMatchObject({
      runStatus: mode === "response_confirmed" ? "interrupted" : mode,
      freshContextReason: "authoring_tool_protocol_changed",
      canRetry: false,
      canContinuePartial: false,
    });
    if (mode === "response_confirmed") {
      expect(
        view.turns
          .at(-1)
          ?.exchanges[0]?.toolCalls.every(
            ({ result }) => result?.isError && result.changes.length === 0,
          ),
      ).toBe(true);
      expect(
        (await store.readSession(first.sessionId)).pendingSettlement,
      ).toBeNull();
    }
    await expect(
      service.send({
        worldId,
        requestId: "continue",
        message: "Continue.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/fresh context/iu);
    for (const recovery of [undefined, "continue_partial"] as const) {
      await expect(
        service.resume({
          worldId,
          sessionId: first.sessionId,
          requestId: "resume",
          ...(recovery ? { recovery } : {}),
        }),
      ).rejects.toThrow(/fresh context/iu);
    }
    await expect(
      service.editMessage({
        worldId,
        sessionId: first.sessionId,
        requestId: "edit",
        messageId: first.turns[0]!.user.id,
        message: "Revised.",
        filePolicy: "revert",
      }),
    ).rejects.toThrow(/fresh context/iu);
    expect(host.requests).toHaveLength(1);
    expect((await workspace.active(worldId))!.files).toEqual(before.files);
    const fresh = await service.send({
      worldId,
      requestId: "fresh",
      message: "New request.",
      continuation: { kind: "fresh_context" },
    });
    expect(fresh.sessionId).not.toBe(first.sessionId);
    expect(fresh.epochId).toBe(first.epochId);
    expect(fresh.messages.map(({ text }) => text)).toEqual([
      "New request.",
      "Fresh.",
    ]);
    expect(host.requests).toHaveLength(2);
    expect((await workspace.active(worldId))!.files).toEqual(before.files);
    await service.discard({ worldId, epochId: before.epochId });
    expect(await workspace.active(worldId)).toBeNull();
  },
);

test.each([
  "current-before",
  "current-after",
  "legacy-before",
  "legacy-after",
  "old-protocol-before",
  "old-protocol-after",
] as const)(
  "recovery preserves a prepared settlement across %s failures",
  async (mode) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const path = "state/current-situation.yaml";
    const source = worldRevisionFiles().find(
      (file) => file.path === path,
    )!.contents;
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read-overview",
              name: "world_revision_read",
              arguments: { documents: [path] },
            },
            {
              id: "write-overview",
              name: "world_revision_write_file",
              arguments: {
                documents: [
                  {
                    path,
                    contents: source.replace("地点: 未设定", "地点: recovered"),
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const service = new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const originalPublish = workspace.publishAi.bind(workspace);
    const publish = vi
      .spyOn(workspace, "publishAi")
      .mockRejectedValueOnce(new Error("before publication"));
    const interrupted = await service.send({
      worldId,
      requestId: "overview",
      message: "Change.",
      continuation: { kind: "fresh_context" },
    });
    expect(interrupted.runStatus).toBe("interrupted");
    const sessionPath = join(
      root,
      "world-revisions",
      "sessions",
      `${interrupted.sessionId}.json`,
    );
    if (mode.startsWith("legacy")) {
      // Simulate the precise v2 pending-settlement shape to exercise recovery migration.
      const stored = JSON.parse(await readFile(sessionPath, "utf8")) as Record<
        string,
        unknown
      >;
      stored.schemaVersion = 2;
      for (const request of stored.requests as Record<string, unknown>[]) {
        delete request.modelBinding;
        delete request.retryAttempts;
      }
      delete stored.retryDispatch;
      delete stored.editReceipts;
      await writeFile(sessionPath, JSON.stringify(stored));
    }
    if (mode.startsWith("old-protocol")) {
      const store = new FileNativeWorldRevisionStore(root);
      const stored = await store.readSession(interrupted.sessionId);
      delete stored.documentToolProtocolVersion;
      await store.saveSession(stored);
    }
    publish.mockImplementationOnce(async (input) => {
      if (mode.endsWith("after")) await originalPublish(input);
      throw new Error("recovery I/O failure");
    });
    await expect(service.overview(worldId)).rejects.toThrow(
      "recovery I/O failure",
    );
    expect(
      (
        JSON.parse(await readFile(sessionPath, "utf8")) as {
          pendingSettlement: unknown;
        }
      ).pendingSettlement,
    ).not.toBeNull();
    const overview = await service.overview(worldId);
    expect(
      overview.epoch?.files.find((file) => file.path === path)?.contents,
    ).toContain("地点: recovered");
    expect(
      overview.latest?.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.isError,
    ).toBe(false);
    expect(overview.latest?.canRetry).toBe(!mode.startsWith("old-protocol"));
    expect(overview.latest?.freshContextReason).toBe(
      mode.startsWith("old-protocol")
        ? "authoring_tool_protocol_changed"
        : undefined,
    );
    if (mode.startsWith("old-protocol")) {
      const changeSetId =
        overview.latest?.turns[0]?.exchanges[0]?.toolCalls[1]?.result
          ?.changeSetId;
      expect(changeSetId).toBeTruthy();
      const rollback = await service.rollback({
        worldId,
        epochId: overview.epoch!.epochId,
        changeSetId: changeSetId!,
        path,
      });
      expect(rollback.status).toBe("rolled_back");
      expect(
        (await workspace.active(worldId))!.files.find(
          (file) => file.path === path,
        )?.contents,
      ).toBe(source);
    }
  },
);

test.each(["empty", "context-limit", "output-limit", "continuation"] as const)(
  "world revision classifies %s before offering retry",
  async (mode) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const script = new ScriptedModelHost({
      binding: modelBinding,
      steps: [{ outcome: "response", text: "", toolCalls: [] }],
    });
    const failure =
      mode === "context-limit"
        ? new ModelHostFailureError("maximum context length")
        : mode === "output-limit"
          ? new ModelHostFailureError("output limit", {
              details: { code: "model_output_limit" },
            })
          : new ModelHostContinuationError("damaged continuation");
    const host: ModelHost =
      mode === "empty"
        ? script
        : {
            binding: () => modelBinding,
            exchange: () => Promise.reject(failure),
          };
    const service = new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const result = await service.send({
      worldId,
      requestId: mode,
      message: "Inspect.",
      continuation: { kind: "fresh_context" },
    });
    expect(result.canRetry).toBe(mode !== "continuation");
    if (mode !== "continuation") {
      const second = new ScriptedModelHost({
        binding: modelBinding,
        steps: [{ outcome: "response", text: "Finished.", toolCalls: [] }],
      });
      const resumed = await new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(second),
        bindExistingModelHost: () => Promise.resolve(second),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      }).resume({
        worldId,
        sessionId: result.sessionId,
        requestId: "retry-empty",
      });
      expect(resumed.messages.map(({ text }) => text)).toEqual([
        "Inspect.",
        "Finished.",
      ]);
    }
  },
);

test("cancelled world revision ignores a late response and can retry", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const script = new ScriptedModelHost({
    binding: modelBinding,
    steps: [{ outcome: "response", text: "Late response.", toolCalls: [] }],
  });
  const host: ModelHost = {
    binding: () => modelBinding,
    exchange: async (request, observer) => {
      started.resolve();
      await release.promise;
      return script.exchange(request, observer);
    },
  };
  const make = (bound: ModelHost) =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(bound),
      bindExistingModelHost: () => Promise.resolve(bound),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const service = make(host);
  const running = service.send({
    worldId,
    requestId: "cancel",
    message: "Inspect.",
    continuation: { kind: "fresh_context" },
  });
  await started.promise;
  const sessionId = (await service.overview(worldId)).latest!.sessionId;
  const cancelling = service.cancel(sessionId);
  release.resolve();
  const interrupted = await running;
  await cancelling;
  expect(interrupted.canRetry).toBe(true);
  const retryHost = new ScriptedModelHost({
    binding: modelBinding,
    steps: [{ outcome: "response", text: "Finished.", toolCalls: [] }],
  });
  const resumed = await make(retryHost).resume({
    worldId,
    sessionId,
    requestId: "retry-cancel",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Inspect.",
    "Finished.",
  ]);
  expect(JSON.stringify(retryHost.requests)).not.toContain("Late response.");
});

test("duplicate retry response no longer offers retry after its epoch is sealed", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      { outcome: "failure", message: "first" },
      { outcome: "failure", message: "retry" },
    ],
  });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const initial = await service.send({
    worldId,
    requestId: "first-sealed",
    message: "Inspect.",
    continuation: { kind: "fresh_context" },
  });
  const interrupted = await service.resume({
    worldId,
    sessionId: initial.sessionId,
    requestId: "retry-sealed",
  });
  expect(interrupted.canRetry).toBe(true);
  const epoch = (await workspace.active(worldId))!;
  const path = "control/blocks/world.md";
  await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: replaceContents(epoch.files, path, (text) => text + "\n新位置\n"),
  });
  expect(await service.readSession(worldId, initial.sessionId)).toMatchObject({
    canRetry: false,
    freshContextReason: "files_changed",
  });
  await expect(
    service.resume({
      worldId,
      sessionId: initial.sessionId,
      requestId: "stale-files",
    }),
  ).rejects.toThrow(/files_changed/);
  await service.discard({ worldId, epochId: epoch.epochId });
  const duplicate = await service.resume({
    worldId,
    sessionId: initial.sessionId,
    requestId: "retry-sealed",
  });
  expect(duplicate).toMatchObject({
    canRetry: false,
    canContinuePartial: false,
    freshContextReason: "revision_closed",
  });
});

test("interrupted world-revision request retries the frozen exchange without duplicating the message", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      { outcome: "failure", message: "connection lost" },
      { outcome: "response", text: "Recovered.", toolCalls: [] },
    ],
  });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });
  const interrupted = await service.send({
    worldId,
    requestId: "original",
    message: "Revise this world.",
    continuation: { kind: "fresh_context" },
  });
  expect(interrupted.runStatus).toBe("interrupted");
  const resumed = await service.resume({
    worldId,
    sessionId: interrupted.sessionId,
    requestId: "retry",
  });
  expect(resumed.runStatus).toBe("ready");
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Revise this world.",
    "Recovered.",
  ]);
  expect(host.requests[1]).toMatchObject({
    requestId: "original",
    exchange: 1,
  });
});

test.each([false, true])(
  "世界修订对话达到调用上限后暂停，可在同一修订中继续，修订结束后拒绝继续（最后一步纠错：%s）",
  async (correcting) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const path = "state/current-situation.yaml";
    const original = worldRevisionFiles().find(
      (file) => file.path === path,
    )!.contents;
    const changed = original.replace("地点: 未设定", "地点: 已发布");
    const reads = (prefix: string) =>
      Array.from({ length: 64 }, (_, index) => ({
        outcome: "response" as const,
        ...(correcting && prefix === "first-read" && index === 63
          ? { continuation: "lost" as const }
          : {}),
        toolCalls: [
          {
            id: `${prefix}-${index}`,
            name: "world_revision_read",
            arguments: { documents: [path] },
          },
          ...(prefix === "first-read" && index === 0
            ? [
                {
                  id: "published-situation",
                  name: "world_revision_write_file",
                  arguments: { documents: [{ path, contents: changed }] },
                },
              ]
            : []),
        ],
      }));
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        ...reads("first-read"),
        { outcome: "response", text: "继续后完成。", toolCalls: [] },
        ...reads("second-read"),
      ],
    });
    const makeService = () =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });

    const paused = await makeService().send({
      worldId,
      requestId: "long-world-revision",
      message: "反复检查当前局面。",
      continuation: { kind: "fresh_context" },
    });
    expect(paused).toMatchObject({ runStatus: "paused", lastFailure: null });

    expect(host.requests).toHaveLength(64);
    const published = await workspace.active(worldId);
    expect(published?.files).toContainEqual({ path, contents: changed });
    const service = makeService();
    const resumed = await service.resume({
      worldId,
      sessionId: paused.sessionId,
      requestId: "resume-world-revision",
    });
    expect(resumed.runStatus).toBe("ready");
    const last = host.requests.at(-1)?.appended.at(-1);
    expect(last).toMatchObject(
      correcting
        ? {
            kind: "runtime_notice",
            notice: "response_correction",
          }
        : { kind: "tool", toolCallId: "first-read-63" },
    );
    if (correcting)
      expect(last).toHaveProperty(
        "text",
        expect.stringContaining("请针对原请求返回格式正确的响应"),
      );
    expect(resumed.messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
    ]);

    expect(host.requests).toHaveLength(65);
    expect(
      resumed.turns[0]?.exchanges
        .flatMap((exchange) => exchange.toolCalls)
        .filter(({ callId }) => callId === "published-situation"),
    ).toHaveLength(1);
    expect((await workspace.active(worldId))?.revision).toBe(
      published?.revision,
    );

    const pausedAgain = await service.send({
      worldId,
      requestId: "second-long-world-revision",
      message: "再检查一遍。",
      continuation: { kind: "continue_context", sessionId: paused.sessionId },
    });
    expect(pausedAgain.runStatus).toBe("paused");
    const epoch = await workspace.active(worldId);
    if (epoch === null) throw new Error("Expected an active revision");
    await service.apply({
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
    });
    await expect(
      service.resume({
        worldId,
        sessionId: paused.sessionId,
        requestId: "resume-after-apply",
      }),
    ).rejects.toThrow("no longer active");
  },
);

test("AI 对话写入同一工作树，应用后继续原对话会收到新 epoch 并强制重新读取", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const source = worldRevisionFiles().find(
    ({ path }) => path === "state/current-situation.yaml",
  )?.contents;
  if (source === undefined)
    throw new Error("Missing current situation fixture");
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-current-first-epoch",
            name: "world_revision_read",
            arguments: { documents: ["state/current-situation.yaml"] },
          },
          {
            id: "write-current-first-epoch",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "state/current-situation.yaml",
                  contents: source.replace("地点: 未设定", "地点: 第一座桥"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "第一轮修订完成。", toolCalls: [] },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "stale-write-after-apply",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "state/current-situation.yaml",
                  contents: source.replace("地点: 未设定", "地点: 越权写入"),
                },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "reread-after-apply",
            name: "world_revision_read",
            arguments: { documents: ["state/current-situation.yaml"] },
          },
          {
            id: "write-after-reread",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "state/current-situation.yaml",
                  contents: source.replace("地点: 未设定", "地点: 第二座桥"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "第二轮修订完成。", toolCalls: [] },
    ],
  });
  const revisionStore = new FileNativeWorldRevisionStore(root);
  const service = new WorldRevisionSession({
    store: revisionStore,
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: (saved) => {
      expect(saved).toEqual(modelBinding);
      return Promise.resolve(host);
    },
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => preview,
  });

  const first = await service.send({
    worldId,
    requestId: "first-world-revision-message",
    message: "把地点改到第一座桥。",
    continuation: { kind: "fresh_context" },
  });
  expect(first.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { callId: "read-current-first-epoch", result: { isError: false } },
    {
      callId: "write-current-first-epoch",
      result: {
        isError: false,
        changes: [
          {
            path: "state/current-situation.yaml",
          },
        ],
      },
    },
  ]);
  expect(
    first.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.changes[0]?.after,
  ).toContain("地点: 第一座桥");
  let epoch = await workspace.active(worldId);
  if (epoch === null) throw new Error("Expected an active first epoch");
  expect(
    epoch.files.find(({ path }) => path === "state/current-situation.yaml")
      ?.contents,
  ).toContain("地点: 第一座桥");
  expect(
    (await worlds.readSurface(worldId, "state")).find(
      ({ path }) => path === "current-situation.yaml",
    )?.contents,
  ).toContain("地点: 未设定");

  const firstEpochId = epoch.epochId;
  await service.apply({
    worldId,
    epochId: firstEpochId,
    expectedRevision: epoch.revision,
  });
  const duplicate = await service.send({
    worldId,
    requestId: "first-world-revision-message",
    message: "把地点改到第一座桥。",
    continuation: { kind: "fresh_context" },
  });
  expect(duplicate.sessionId).toBe(first.sessionId);
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();

  const second = await service.send({
    worldId,
    requestId: "second-world-revision-message",
    message: "继续改到第二座桥。",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  epoch = await workspace.active(worldId);
  if (epoch === null) throw new Error("Expected an active second epoch");
  expect(epoch.epochId).not.toBe(firstEpochId);
  const promptDelta = host.requests
    .at(2)
    ?.appended.find(({ kind }) => kind === "prompt_delta");
  expect(promptDelta).toMatchObject({ kind: "prompt_delta" });
  expect(
    promptDelta?.kind === "prompt_delta"
      ? promptDelta.logicalMessages[0]?.markdown
      : "",
  ).toContain("此前全部 search cursor");
  expect(second.turns[1]?.exchanges[0]?.toolCalls[0]).toMatchObject({
    callId: "stale-write-after-apply",
    result: { isError: true, changes: [] },
  });
  expect(second.turns[1]?.exchanges[1]?.toolCalls).toMatchObject([
    { callId: "reread-after-apply", result: { isError: false } },
    {
      callId: "write-after-reread",
      result: { isError: false },
    },
  ]);
  expect(
    epoch.files.find(({ path }) => path === "state/current-situation.yaml")
      ?.contents,
  ).toContain("地点: 第二座桥");
  expect((await service.overview(worldId)).sealedEpochs[0]).toMatchObject({
    epochId: firstEpochId,
    lifecycle: "applied",
    appliedHead: "commit:1",
  });
});

test("世界修订预览保留检查点与增长基准，应用记录显式世界时间", async () => {
  const files = minimalFileNativeContentScaffold("zh-CN").map((file) => ({
    ...file,
    contents:
      file.path === "world/current-situation.yaml"
        ? `${file.contents}时间: 第1天08:00\n`
        : file.path === "control/frame.yaml"
          ? `${file.contents}\nmaintenance:\n  clock: { document: '@current-situation', locator: { yaml: [时间] } }\n`
          : file.contents,
  }));
  const { root, worlds, worldId, workspace } = await createdWorld(files);
  const checkpoint = await worlds.commitPlayStep({
    operationId: "revision-checkpoint",
    worldId,
    parentHead: "genesis",
    historyAppend: [
      { role: "player", exactText: "检查点前的输入。" },
      { role: "narrator", exactText: "检查点前的叙事。" },
    ],
    nextMaterials: [],
    stateChanges: [],
    narrativeCheckpoint: {
      contextId: "revision-checkpoint-context",
      completedPlayerRounds: 1,
    },
  });
  await worlds.commitPlayStep({
    operationId: "revision-after-checkpoint",
    worldId,
    parentHead: checkpoint.head,
    historyAppend: [
      { role: "player", exactText: "检查点后的输入。" },
      { role: "narrator", exactText: "检查点后的叙事。" },
    ],
    nextMaterials: [],
    stateChanges: [],
  });
  const runtime = await revisionRuntime(root);
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-clock",
            name: "world_revision_read",
            arguments: { documents: ["state/current-situation.yaml"] },
          },
          {
            id: "patch-clock",
            name: "world_revision_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    { op: "replace", locator: ["时间"], value: "第2天08:00" },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "已修订工作树中的时间，等待应用。" },
    ],
  });
  const exchange = vi
    .spyOn(FileNativeModelHost.prototype, "exchange")
    .mockImplementation((request, observer) =>
      host.exchange(request, observer),
    );
  const previews = vi.spyOn(FileNativePromptCompiler.prototype, "preview");
  try {
    const response = await runtime.handle({
      type: "world.revision.message",
      worldId,
      requestId: "revision-clock-message",
      continuation: { kind: "fresh_context" },
      message: "将世界时间修正为第2天08:00。",
    });
    expect(response.result).toMatchObject({ runStatus: "ready" });
    const inspected = previews.mock.results.at(-1);
    if (inspected?.type !== "return") throw new Error("Preview did not return");
    const compilation = inspected.value.compilation;
    const materials = compilation.logicalMessages
      .filter(({ role }) => role === "world_context")
      .map(({ markdown }) => markdown)
      .join("\n");
    expect(materials).toContain("检查点后的叙事。");
    expect(materials).not.toContain("检查点前的叙事。");
    expect(compilation.maintenance?.documents).toContainEqual(
      expect.objectContaining({
        shortRef: "current-situation",
        baselineKind: "world_origin",
      }),
    );
    const epoch = await workspace.active(worldId);
    if (epoch === null) throw new Error("Missing active revision");
    expect(
      epoch.files.find(({ path }) => path === "state/current-situation.yaml")
        ?.contents,
    ).toContain("时间: 第2天08:00");
    const diagnosticFailure = vi
      .spyOn(FileNativeWorldStore.prototype, "readDocumentMaintenance")
      .mockRejectedValue(new Error("maintenance unavailable"));
    try {
      await runtime.handle({
        type: "world.revision.apply",
        worldId,
        epochId: epoch.epochId,
        expectedRevision: epoch.revision,
      });
      const degraded = previews.mock.results.at(-1);
      expect(
        degraded?.type === "return"
          ? degraded.value.compilation.maintenance?.unavailableReason
          : null,
      ).toBe("maintenance unavailable");
    } finally {
      diagnosticFailure.mockRestore();
    }
    expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
    const facts = await new FileNativeWorldStore(root).readDocumentMaintenance(
      worldId,
    );
    expect(facts["current-situation"]?.lastBodyWrite).toMatchObject({
      kind: "correction",
      worldTime: "第2天08:00",
    });
  } finally {
    exchange.mockRestore();
    previews.mockRestore();
  }
});

test("世界修订对话可只读导航已提交历史，历史调用不改变工作树、改动历史或读取授权", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const source = worldRevisionFiles().find(
    ({ path }) => path === "state/current-situation.yaml",
  )?.contents;
  if (source === undefined)
    throw new Error("Missing current situation fixture");
  const committed = await worlds.commitPlayStep({
    operationId: "history-turn-1",
    worldId,
    parentHead: "genesis",
    historyAppend: [
      { role: "player", exactText: "我踹开码头的门。" },
      { role: "narrator", exactText: "门后那封信藏着码头的密码。" },
    ],
    nextMaterials: [],
    stateChanges: [],
  });
  await worlds.commitPlayStep({
    operationId: "history-turn-2",
    worldId,
    parentHead: committed.head,
    historyAppend: [
      { role: "player", exactText: "我读完信，记下密码。" },
      { role: "narrator", exactText: "密码与码头的潮汐表吻合。" },
    ],
    nextMaterials: [],
    stateChanges: [],
  });
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          { id: "history-list", name: "history_list", arguments: {} },
          {
            id: "history-read",
            name: "history_read",
            arguments: { latest: 2 },
          },
          {
            id: "history-search",
            name: "history_search",
            arguments: { queries: ["密码"], limit: 1 },
          },
          {
            id: "read-situation",
            name: "world_revision_read",
            arguments: { documents: ["state/current-situation.yaml"] },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "after-history-read",
            name: "history_search",
            arguments: { queries: ["密码"], limit: 1 },
          },
        ],
      },
      { outcome: "response", text: "已核对历史。", toolCalls: [] },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "history-read-mixed",
            name: "history_read",
            arguments: { latest: 1 },
          },
          {
            id: "history-search-resumed",
            name: "history_search",
            arguments: { queries: ["密码"], limit: 1 },
          },
          {
            id: "write-situation",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "state/current-situation.yaml",
                  contents: source.replace("地点: 未设定", "地点: 码头"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "修订完成。", toolCalls: [] },
    ],
  });
  const store = new FileNativeWorldRevisionStore(root);
  const service = () =>
    new WorldRevisionSession({
      store,
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });

  const opened = await workspace.open(worldId);
  const first = await service().send({
    worldId,
    requestId: "history-world-revision-message",
    message: "核对码头的密码后再修改地点。",
    continuation: { kind: "fresh_context" },
  });
  const [list, read, search, reread] =
    first.turns[0]?.exchanges[0]?.toolCalls ?? [];
  expect(list).toMatchObject({
    callId: "history-list",
    result: { isError: false, changes: [], changeSetId: null },
  });
  expect(list?.result?.markdown).toContain("@history-message-");
  expect(search).toMatchObject({
    callId: "history-search",
    result: { isError: false, changes: [], changeSetId: null },
  });
  expect(search?.result?.markdown).toContain("命中消息总数: 3");
  expect(search?.result?.markdown).toContain("密码与码头的潮汐表吻合。");
  expect(read).toMatchObject({
    callId: "history-read",
    result: { isError: false, changes: [], changeSetId: null },
  });
  expect(read?.result?.markdown).toContain("密码与码头的潮汐表吻合。");
  const afterRead = first.turns[0]?.exchanges[1]?.toolCalls[0];
  expect(afterRead?.result?.markdown).toContain("命中消息总数: 1");
  expect(afterRead?.result?.markdown).toContain("门后那封信藏着码头的密码。");
  expect(reread).toMatchObject({
    callId: "read-situation",
    result: { isError: false, changeSetId: null },
  });
  const afterHistory = await workspace.active(worldId);
  expect(afterHistory).toMatchObject({
    epochId: opened.epochId,
    revision: opened.revision,
    changes: [],
  });

  // Released transcripts stored the complete receipt without a ref list.
  const stored = (await store.listSessions(worldId)).find(
    ({ sessionId }) => sessionId === first.sessionId,
  )!;
  for (const item of stored.modelItems)
    if (item.kind === "tool") delete item.completeHistoryRefs;
  await store.saveSession(stored);

  const mixed = await service().send({
    worldId,
    requestId: "mixed-world-revision-message",
    message: "把地点改到码头。",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const [historyRead, resumedSearch, write] =
    mixed.turns[1]?.exchanges[0]?.toolCalls ?? [];
  expect(historyRead).toMatchObject({
    callId: "history-read-mixed",
    result: { isError: false, changes: [], changeSetId: null },
  });
  expect(historyRead?.result?.markdown).toContain("密码与码头的潮汐表吻合。");
  expect(resumedSearch?.result?.markdown).toContain("命中消息总数: 1");
  expect(resumedSearch?.result?.markdown).toContain(
    "门后那封信藏着码头的密码。",
  );
  expect(write).toMatchObject({
    callId: "write-situation",
    result: {
      isError: false,
      changes: [{ path: "state/current-situation.yaml" }],
    },
  });
  expect(write?.result?.changeSetId).not.toBeNull();
  const epoch = await workspace.active(worldId);
  expect(epoch?.revision).not.toBe(opened.revision);
  expect(epoch?.changes).toHaveLength(1);
  expect(epoch?.changes[0]?.changes.map(({ path }) => path)).toEqual([
    "state/current-situation.yaml",
  ]);
  expect(
    epoch?.files.find(({ path }) => path === "state/current-situation.yaml")
      ?.contents,
  ).toContain("地点: 码头");
});

test("editing a revision message invalidates cursors that predate the changed model context", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  await worlds.commitPlayStep({
    operationId: "history-cursor-edit-seed",
    worldId,
    parentHead: "genesis",
    historyAppend: [
      { role: "player", exactText: "I look for the bronze key." },
      { role: "narrator", exactText: "The middle bronze key is on the table." },
      { role: "player", exactText: "I pick up the bronze key." },
    ],
    nextMaterials: [],
    stateChanges: [],
  });
  let host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-history-before-edit",
            name: "history_read",
            arguments: { ref: "@history-message-message.1.2.narrator" },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "search-history-before-edit",
            name: "history_search",
            arguments: { queries: ["bronze key"], limit: 1 },
          },
        ],
      },
      { outcome: "response", text: "I checked the key's history." },
    ],
  });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "en" }),
    locale: () => "en",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("en")),
    preview: () => preview,
  });
  const first = await service.send({
    worldId,
    requestId: "cursor-before-edit",
    message: "Check the key's history.",
    continuation: { kind: "fresh_context" },
  });
  const page = first.turns[0]?.exchanges[1]?.toolCalls[0]?.result?.markdown;
  expect(page).toContain("Total matching messages: 2");
  expect(page).toContain("I pick up the bronze key.");
  const cursor = /nextCursor: (\S+)/u.exec(page ?? "")?.[1];
  expect(cursor).toBeDefined();

  host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "continue-history-after-edit",
            name: "history_search",
            arguments: { cursor },
          },
          {
            id: "search-history-after-edit",
            name: "history_search",
            arguments: { queries: ["middle bronze key"], limit: 1 },
          },
        ],
      },
      { outcome: "response", text: "I checked the replacement request." },
    ],
  });
  const edited = await service.editMessage({
    worldId,
    sessionId: first.sessionId,
    messageId: first.messages[0]!.id,
    requestId: "cursor-after-edit",
    message: "Start the history search over.",
    filePolicy: "keep",
  });
  expect(edited.epochId).toBe(first.epochId);
  const [oldCursor, newSearch] = edited.turns[0]?.exchanges[0]?.toolCalls ?? [];
  expect(oldCursor?.result?.markdown).toContain("history_invalid_cursor");
  expect(newSearch?.result?.markdown).toContain(
    "The middle bronze key is on the table.",
  );
});

authoringTargetContract("world revision", async (steps, delay = false) => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const path = "state/current-situation.yaml";
  const source = worldRevisionFiles().find(
    (file) => file.path === path,
  )!.contents;
  const write: ScriptedModelHostStep = {
    outcome: "response",
    toolCalls: [
      {
        id: "read",
        name: "world_revision_read",
        arguments: { documents: [path] },
      },
      {
        id: "write",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            { path, contents: source.replace("地点: 未设定", "地点: AI") },
          ],
        },
      },
    ],
  };
  const script = new ScriptedModelHost({
    binding: modelBinding,
    steps: steps(write),
  });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let first = true;
  const host: ModelHost = {
    binding: () => modelBinding,
    exchange: async (request, observer) => {
      if (delay && first) {
        first = false;
        started.resolve();
        await release.promise;
      }
      return script.exchange(request, observer);
    },
  };
  const makeService = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const service = makeService();
  await service.open(worldId);
  return {
    send: () =>
      service.send({
        worldId,
        requestId: "original",
        message: "Change.",
        continuation: { kind: "fresh_context" },
      }),
    sendNext: (id) =>
      makeService().send({
        worldId,
        requestId: "next",
        message: "Different message.",
        continuation: { kind: "continue_context", sessionId: id },
      }),
    delete: (id) => service.deleteSession(worldId, id),
    status: async (id) =>
      service.observeProgress(await service.status(worldId, id)).selected,
    preview: (id) => service.preview(worldId, id),
    previews: (id) => service.readRequestPreviews(worldId, id),
    callContext: (id, callId) => service.readCallContext(worldId, id, callId),
    read: (id) => service.readSession(worldId, id),
    resume: (id) =>
      makeService().resume({ worldId, sessionId: id, requestId: "resume" }),
    edit: (id, messageId) =>
      service.editMessage({
        worldId,
        sessionId: id,
        messageId,
        requestId: "edit",
        message: "Discuss.",
        filePolicy: "revert",
      }),
    activeId: async () => (await service.overview(worldId)).latest!.sessionId,
    cancel: (id) => service.cancel(id),
    manualChange: async () => {
      const epoch = (await workspace.active(worldId))!;
      await service.replaceFiles({
        worldId,
        epochId: epoch.epochId,
        expectedRevision: epoch.revision,
        files: replaceContents(epoch.files, path, (contents) =>
          contents.replace("地点: AI", "地点: manual"),
        ),
      });
    },
    files: async () => (await workspace.active(worldId))!.files,
    requests: script.requests,
    started: started.promise,
    release: () => release.resolve(),
  };
});

async function revisionRuntime(root: string): Promise<V1Runtime> {
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  await runtime.handle({
    type: "model.save",
    connection: {
      name: "Revision integration model",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "test-key",
      modelId: modelBinding.modelId,
      contextWindowTokens: 32_000,
      maxOutputTokens: 4_096,
    },
  });
  return runtime;
}

async function createdWorld(
  packageFiles = minimalFileNativeContentScaffold("zh-CN"),
) {
  const root = await mkdtemp(join(tmpdir(), "narraeon-world-revision-"));
  roots.push(root);
  const worlds = new FileNativeWorldStore(root);
  const created = await worlds.createFromContentPackage({
    operationId: `create-${roots.length}`,
    sourcePackageId: "revision-package",
    sourcePackageTitle: "Revision test world",
    packageFiles,
    prompt: prompt(),
  });
  return {
    root,
    worlds,
    worldId: created.world.worldId,
    workspace: new WorldRevisionWorkspace({
      store: new FileNativeWorldRevisionStore(root),
      worlds,
    }),
  };
}

test("世界修订 write_file 用 @ref 一次更新已读取的有效文档正文与部分元信息，id 与 ref 不变", () => {
  const files = seededRevisionBase();
  const transaction = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: files,
    immutableBaseFiles: files,
    locale: "zh-CN",
    preview: () => preview,
  });
  const before =
    files.find(({ path }) => path === "state/npc/old.yaml")?.contents ?? "";

  const [read, write] = transaction.execute([
    {
      id: "read-old",
      name: "world_revision_read",
      arguments: { documents: ["@oldnpc"] },
    },
    {
      id: "write-old",
      name: "world_revision_write_file",
      arguments: {
        documents: [
          {
            path: "@oldnpc",
            contents: "id: npc.old\nname: 旧商人\nstatus: 已离开\n",
            title: "离开的商人",
            summary: "已经离开码头的商人。",
          },
        ],
      },
    },
  ]);

  expect(read).toMatchObject({ isError: false });
  expect(write).toMatchObject({ isError: false });
  expect(write?.markdown).toContain("@oldnpc · state/npc/old.yaml");
  const after =
    transaction.files().find(({ path }) => path === "state/npc/old.yaml")
      ?.contents ?? "";
  expect(after).toContain("status: 已离开");
  expect(after).toContain("title: 离开的商人");
  expect(after).toContain("summary: 已经离开码头的商人。");
  expect(after).toContain("aliases: []");
  expect(after).toContain("ref: oldnpc");
  expect(storedId(after)).toBe(storedId(before));
});

function storedId(source: string): string | undefined {
  return /id: doc\.[a-f0-9]{32}/u.exec(source)?.[0];
}

function worldRevisionFiles() {
  return minimalFileNativeContentScaffold("zh-CN")
    .filter(({ path }) => path !== "opening.md")
    .map((file) => ({
      ...file,
      path: file.path.startsWith("world/")
        ? `state/${file.path.slice("world/".length)}`
        : file.path,
    }));
}

/** Scaffold state plus two unreferenced existing documents, created through the revision tools. */
function seededRevisionBase() {
  const scaffold = worldRevisionFiles();
  const seed = new WorldRevisionAuthoringTransaction({
    history: { scope: "world", entries: [] },
    baseFiles: scaffold,
    immutableBaseFiles: scaffold,
    locale: "zh-CN",
    preview: () => preview,
  });
  const results = seed.execute([
    {
      id: "create-old",
      name: "world_revision_create",
      arguments: {
        documents: [
          {
            path: "state/npc/old.yaml",
            ref: "oldnpc",
            title: "旧商人",
            summary: "只在旧档案中出现的商人。",
            aliases: [],
            body: "id: npc.old\nname: 旧商人\n",
          },
        ],
      },
    },
    {
      id: "create-place",
      name: "world_revision_create",
      arguments: {
        documents: [
          {
            path: "state/place.yaml",
            ref: "place",
            title: "码头",
            summary: "河岸边的码头。",
            aliases: [],
            body: "id: place.dock\nname: 码头\n",
          },
        ],
      },
    },
  ]);
  for (const result of results)
    if (result.isError) throw new Error(result.markdown);
  return seed.files();
}

function replaceContents(
  files: readonly { path: string; contents: string }[],
  path: string,
  replace: (contents: string) => string,
) {
  return files.map((file) =>
    file.path === path ? { ...file, contents: replace(file.contents) } : file,
  );
}

function prompt() {
  return {
    hostBinding: {
      hostPresetId: "revision-test-host",
      files: {
        "frame.yaml": `format: narraeon.host-frame/v1
roles:
  runtime_system:
    - builtin: runtime.play-contract
    - builtin: runtime.tool-contract
    - builtin: runtime.operation-contract
  author_instruction:
    - include: world.instructions
  world_context:
    - builtin: runtime.coverage
    - include: world.context
`,
      },
    },
    modelBinding: {
      provider: "chat_completions" as const,
      modelId: "revision-test-model",
      contextWindowTokens: 32_000,
      maxOutputTokens: 2_000,
    },
  };
}

test("世界修订 bootstrap 预载 frame 注入的当前情境，模型可直接修改而无需先读", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const source = worldRevisionFiles().find(
    ({ path }) => path === "state/current-situation.yaml",
  )?.contents;
  if (source === undefined)
    throw new Error("Missing current situation fixture");
  const injectedPreview = {
    compilation: {
      logicalMessages: [],
      coverage: [
        {
          slot: "current_situation",
          source: "state/current-situation.yaml",
          status: "resolved",
          complete: true,
          continuation: null,
          readAuthorization: { shortRef: "current-situation", locator: null },
        },
      ],
    },
    leakage: { status: "clean", checkedFields: [] },
  } as unknown as PromptPreview;
  const host = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "write-preloaded-situation",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "state/current-situation.yaml",
                  contents: source.replace("地点: 未设定", "地点: 预载直写"),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "直接修改完成。", toolCalls: [] },
    ],
  });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
    locale: () => "zh-CN",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
    preview: () => injectedPreview,
  });

  const view = await service.send({
    worldId,
    requestId: "preload-world-revision",
    message: "把当前情境直接改到预载位置。",
    continuation: { kind: "fresh_context" },
  });

  expect(JSON.stringify(host.requests[0])).toContain("Runtime 预载说明");
  expect(view.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { callId: "write-preloaded-situation", result: { isError: false } },
  ]);
  const epoch = await workspace.active(worldId);
  expect(
    epoch?.files.find(({ path }) => path === "state/current-situation.yaml")
      ?.contents,
  ).toContain("地点: 预载直写");
});

const preview = {
  compilation: { coverage: [], logicalMessages: [] },
  leakage: { status: "clean", checkedFields: [] },
} as unknown as PromptPreview;

const modelBinding: ModelHostBinding = {
  provider: "chat_completions",
  endpointFingerprint: "endpoint:world-revision-test",
  modelId: "model:world-revision-test",
  contextWindowTokens: 32_000,
  maxOutputTokens: 4_096,
  protocolConfigFingerprint: "protocol:world-revision-test",
  cacheStrategy: "provider_managed",
};

test("world author rules refresh after restart without changing the active tool loop or epoch", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const presets = new FileNativePlayPresetStore(join(root, "author-presets"));
  await presets.initialize();
  const current = await presets.bindApplied(
    (await presets.list()).presets[0]!.id,
  );
  const script = new ScriptedModelHost({
    binding: modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "world_revision_read",
            arguments: { documents: ["control/blocks/world.md"] },
          },
          {
            id: "write",
            name: "world_revision_write_file",
            arguments: {
              documents: [
                {
                  path: "control/blocks/world.md",
                  contents: "# Revised control\nFIRST_WORLD_WRITE",
                },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        text: "Revision ready",
        reasoningContent: "Original provider reasoning",
        toolCalls: [],
      },
      { outcome: "response", text: "Continued revision", toolCalls: [] },
    ],
  });
  let updated = false;
  const host = {
    binding: () => modelBinding,
    exchange: async (...args: Parameters<typeof script.exchange>) => {
      const result = await script.exchange(...args);
      if (!updated) {
        updated = true;
        const structure = toPlayPresetStructuredEditor(current.definition);
        structure.authorPrompts = structure.authorPrompts!.map((entry) =>
          entry.kind === "builtin" &&
          ["author.guidance", "author.play-reference"].includes(entry.builtin)
            ? { ...entry, enabled: false }
            : entry,
        );
        structure.authorPrompts.unshift({
          id: "next",
          kind: "user",
          name: "Next",
          enabled: true,
          body: "NEXT_WORLD_AUTHOR_RULE",
        });
        await presets.save({
          presetId: current.id,
          name: current.name,
          files: current.files,
          structure,
        });
        await presets.apply(current.id);
      }
      return result;
    },
  };
  const service = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "en" }),
      locale: () => "en",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () => presets.bindApplied(current.id),
      preview: () => preview,
    });
  const first = await service().send({
    worldId,
    requestId: "author-first",
    message: "Revise",
    continuation: { kind: "fresh_context" },
  });
  expect(first.runStatus).toBe("ready");
  expect(script.requests).toHaveLength(2);
  const material = script.requests[0]!.bootstrap.provider.messages.map(
    ({ content }) => content,
  ).join("\n");
  expect(material).toContain("narraeon.package-followups/v1");
  expect(material).toContain("frame.maintenance.documents");
  expect(material).toContain("frame.maintenance.clock");
  expect(material).toContain(String.raw`\uXXXX`);
  expect(material).toContain("turnGuide");
  expect(material).toContain("Continued play semantics (read-only reference)");
  expect(material).not.toContain("Turn guide (per-send suffix)");
  expect(script.requests[1]!.bootstrap).toEqual(script.requests[0]!.bootstrap);
  expect(JSON.stringify(script.requests[1]!.bootstrap)).not.toContain(
    "NEXT_WORLD_AUTHOR_RULE",
  );
  const epoch = await workspace.active(worldId);
  expect(
    epoch?.files.find(({ path }) => path === "control/blocks/world.md")
      ?.contents,
  ).toContain("FIRST_WORLD_WRITE");
  expect(await worlds.currentHead(worldId)).toBe("genesis");
  const second = await service().send({
    worldId,
    requestId: "author-next",
    message: "Continue",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(second.runStatus).toBe("ready");
  const continuedMaterial = script.requests[2]!.bootstrap.provider.messages.map(
    ({ content }) => content,
  ).join("\n");
  expect(continuedMaterial).toContain("NEXT_WORLD_AUTHOR_RULE");
  expect(continuedMaterial.indexOf("NEXT_WORLD_AUTHOR_RULE")).toBeLessThan(
    continuedMaterial.indexOf("narraeon.package-followups/v1"),
  );
  expect(continuedMaterial).not.toContain("Recommended authoring method");
  expect(continuedMaterial).not.toContain(
    "Continued play semantics (read-only reference)",
  );
  expect(continuedMaterial).toContain("context_read({documents:[ref]})");
  expect(JSON.stringify(script.requests[2]!.bootstrap)).toContain(
    epoch!.epochId,
  );
  expect(script.requests[2]!.appended.slice(0, -1)).toEqual([
    ...script.requests[1]!.appended,
    expect.objectContaining({
      kind: "assistant",
      reasoningContent: "Original provider reasoning",
    }),
  ]);
  expect(second.requestPreviews).toHaveLength(2);
  expect(await worlds.readWorldRevisionLock(worldId)).toEqual({
    worldId,
    epochId: epoch!.epochId,
  });
});

test("world author candidate preview never opens an epoch or dispatches the provider", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const host = new ScriptedModelHost({ binding: modelBinding, steps: [] });
  const service = new WorldRevisionSession({
    store: new FileNativeWorldRevisionStore(root),
    workspace,
    worlds,
    compiler: new FileNativePromptCompiler({ locale: "en" }),
    locale: () => "en",
    bindModelHost: () => Promise.resolve(host),
    bindExistingModelHost: () => Promise.resolve(host),
    bindPlayPreset: () =>
      Promise.resolve(builtinDefaultPlayPresetBinding("en")),
    preview: () => preview,
  });
  const candidate = await service.preview(worldId);
  expect(JSON.stringify(candidate)).toContain("durably locked exclusive epoch");
  expect(host.requests).toHaveLength(0);
  expect(await workspace.active(worldId)).toBeNull();
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
});

test("151 cold resume Google revision after published tools", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const source = worldRevisionFiles().find(
    ({ path }) => path === "state/current-situation.yaml",
  )!.contents;
  const transport = googleAuthoringHost([
    googleTools([
      {
        id: "read",
        name: "world_revision_read",
        arguments: { documents: ["state/current-situation.yaml"] },
      },
      {
        id: "write",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path: "state/current-situation.yaml",
              contents: source.replace("地点: 未设定", "地点: 已发布"),
            },
          ],
        },
      },
    ]),
    interruptedGoogleWrite(
      "world_revision_write_file",
      "state/current-situation.yaml",
    ),
  ]);
  const service = (active = transport.host) =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(active),
      bindExistingModelHost: () => Promise.resolve(active),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });

  const stopped = await service().send({
    worldId,
    requestId: "f151",
    message: "Edit.",
    continuation: { kind: "fresh_context" },
  });
  expect(stopped).toMatchObject({ runStatus: "interrupted", canRetry: true });
  const epoch = await workspace.active(worldId);
  const after = googleAuthoringHost([googleText("Done.")], undefined, {
    baseUrl: "https://new.invalid/other",
    modelId: "new-model",
    maxOutputTokens: 3000,
  });
  const next = await service(after.host).resume({
    worldId,
    sessionId: stopped.sessionId,
    requestId: "r151",
  });
  expect(next.runStatus).toBe("ready");
  const previews = await service(after.host).readRequestPreviews(
    worldId,
    next.sessionId,
  );
  expect(previews).toHaveLength(2);
  expect(previews[0]!.wireRequest?.endpointPath).not.toEqual(
    previews[1]!.wireRequest?.endpointPath,
  );
  expect(previews[0]!.wireRequest?.body).toMatchObject({
    model: "manual-model",
  });
  expect(previews[1]!.wireRequest?.body).toMatchObject({ model: "new-model" });
  expect(previews[1]!.wireRequest?.body).toMatchObject({
    model: after.sent[0]?.model,
    generation_config: after.sent[0]?.generation_config,
  });
  expect(JSON.stringify(previews[1]!.wireRequest?.body)).toContain(
    "runtime_redacted_provider_step",
  );
  expect(after.sent).toHaveLength(1);
  expect(JSON.stringify(after.sent[0])).toContain('"call_id":"write"');
  expect(
    next.turns[0]?.exchanges
      .flatMap((e) => e.toolCalls)
      .filter((c) => c.callId === "write"),
  ).toHaveLength(1);
  expect((await workspace.active(worldId))?.revision).toBe(epoch!.revision);
  expect(await worlds.currentHead(worldId)).toBe("genesis");
});

test.each(["assistant", "disabled"] as const)(
  "%s 世界修订未结算正文可在重启后原样继续且不发布世界改动",
  async (mode) => {
    const { prefillHost } = await import("./support/prefill-host.ts");
    const { host, sent } = prefillHost(
      [{ text: "修订\n " }, { text: "说明。", finish: "stop" }],
      mode,
    );
    const { root, worldId, worlds, workspace } = await createdWorld();
    const before = (await worlds.recoverEndpoint(worldId)).head;
    const createService = () =>
      new WorldRevisionSession({
        store: new FileNativeWorldRevisionStore(root),
        workspace,
        worlds,
        compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
        locale: () => "zh-CN",
        bindModelHost: () => Promise.resolve(host),
        bindExistingModelHost: () => Promise.resolve(host),
        bindPlayPreset: () =>
          Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
        preview: () => preview,
      });
    const first = await createService().send({
      worldId,
      requestId: "first",
      message: "Inspect.",
      continuation: { kind: "fresh_context" },
    });
    expect(first).toMatchObject({
      runStatus: "interrupted",
      canContinuePartial: true,
    });
    const done = await createService().resume({
      worldId,
      sessionId: first.sessionId,
      requestId: "continue",
      recovery: "continue_partial",
    });
    expect(done.runStatus).toBe("ready");
    expect(done.messages.at(-1)?.text).toBe("修订\n 说明。");
    const prefix = "修订\n ";
    const wireText =
      mode === "disabled"
        ? `Runtime：上一条响应已中断。请从下方正文中断的位置接着写，只返回后续正文，不要重复已写部分或添加开场说明。\n\n${prefix}`
        : prefix;
    expect((sent[1]?.messages as unknown[]).at(-1)).toEqual({
      role: mode === "disabled" ? "user" : "assistant",
      content: wireText,
    });
    expect((sent[1]?.messages as unknown[]).slice(0, -1)).toEqual(
      sent[0]?.messages,
    );
    const [retry] = done.turns[0]!.exchanges;
    expect(done.turns[0]!.exchanges).toHaveLength(1);
    expect(retry).toMatchObject({ status: "completed" });
    const context = await createService().readCallContext(
      worldId,
      done.sessionId,
      retry!.id,
    );
    expect(context.status).toBe("available");
    expect(context.messages).toContainEqual({
      role: mode === "disabled" ? "user · continuation" : "assistant · prefill",
      text: wireText,
    });

    expect((await worlds.recoverEndpoint(worldId)).head).toBe(before);
  },
);

test("world revision retries its frozen authoring step inside the same epoch", async () => {
  const { retryChat } = await import("./support/retry-chat.ts");
  const { root, worldId, worlds, workspace } = await createdWorld();
  const { host, bodies } = retryChat([
    "rate_limit",
    "rate_limit",
    { content: "Recovered revision answer." },
  ]);
  const revisions: number[] = [];
  const observedHost: ModelHost = {
    binding: () => host.binding(),
    freezeRequest: (request) => host.freezeRequest(request),
    exchange: (request, observer) =>
      host.exchange(request, {
        ...observer,
        onRetry: async (evidence) => {
          await observer?.onRetry?.(evidence);
          const stored = await new FileNativeWorldRevisionStore(
            root,
          ).listSessions(worldId);
          revisions.push(stored[0]!.updatedAt);
        },
      }),
  };
  const service = () =>
    new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(observedHost),
      bindExistingModelHost: () => Promise.resolve(observedHost),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
  const before = await worlds.recoverEndpoint(worldId);
  const result = await service().send({
    worldId,
    requestId: "automatic-retry",
    message: "Discuss revision.",
    continuation: { kind: "fresh_context" },
  });
  expect(result.runStatus).toBe("ready");
  expect(revisions).toHaveLength(4);
  expect(new Set(revisions).size).toBe(4);
  expect(result.turns).toHaveLength(1);
  expect(result.turns[0]?.exchanges).toHaveLength(1);
  expect(result.turns[0]?.exchanges[0]?.retries).toBeUndefined();
  expect(new Set(bodies).size).toBe(1);
  expect(result.lastFailure).toBeNull();
  expect((await worlds.recoverEndpoint(worldId)).history).toEqual(
    before.history,
  );
  const reopened = await service().readSession(worldId, result.sessionId);
  expect(reopened.turns).toEqual(result.turns);
}, 10000);

test.each([
  "chat_completions",
  "anthropic_messages",
  "openai_responses",
] as const)(
  "%s resumes the same conversation after applying and discarding a world revision",
  async (provider) => {
    const { root, worldId, workspace, worlds } = await createdWorld();
    const sent: Record<string, unknown>[] = [];
    const firstNative = {
      role: "assistant",
      ...(provider === "chat_completions"
        ? { content: "Revision reply 1." }
        : {
            content:
              provider === "anthropic_messages"
                ? [{ type: "text", text: "Revision reply 1." }]
                : [{ type: "output_text", text: "Revision reply 1." }],
            ...(provider === "openai_responses" ? { type: "message" } : {}),
          }),
    };
    const modelFetch: typeof fetch = (_url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Expected a JSON request body");
      sent.push(JSON.parse(init.body) as Record<string, unknown>);
      const text = `Revision reply ${sent.length}.`;
      return Promise.resolve(
        Response.json(
          provider === "chat_completions"
            ? {
                choices: [
                  {
                    message: { role: "assistant", content: text },
                    finish_reason: "stop",
                  },
                ],
              }
            : provider === "anthropic_messages"
              ? {
                  id: `response-${sent.length}`,
                  role: "assistant",
                  content: [{ type: "text", text }],
                  stop_reason: "end_turn",
                }
              : {
                  id: `response-${sent.length}`,
                  status: "completed",
                  output: [
                    {
                      type: "message",
                      role: "assistant",
                      content: [{ type: "output_text", text }],
                    },
                  ],
                },
        ),
      );
    };
    const reopen = async () => {
      const runtime = new V1Runtime({
        dataRoot: root,
        configRoot: join(root, "config"),
        modelFetch,
      });
      await runtime.initialize();
      return runtime;
    };
    let runtime = await reopen();
    await runtime.handle({
      type: "model.save",
      connection: {
        name: "World revision regression model",
        presetId: "custom",
        provider,
        baseUrl: "https://provider.invalid/v1",
        apiKey: "synthetic-test-key",
        modelId: "test-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 2_048,
      },
    });
    const first = (
      await runtime.handle({
        type: "world.revision.message",
        worldId,
        requestId: "first",
        message: "First revision.",
        continuation: { kind: "fresh_context" },
      })
    ).result as V1WorldRevisionView;
    expect(first.runStatus).toBe("ready");
    const epoch = (await workspace.active(worldId))!;
    await runtime.handle({
      type: "world.revision.apply",
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
    });
    expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();

    runtime = await reopen();
    const next = (
      await runtime.handle({
        type: "world.revision.message",
        worldId,
        requestId: "second",
        message: "Second revision.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      })
    ).result;
    expect(next).toMatchObject({
      runStatus: "ready",
      sessionId: first.sessionId,
    });
    expect(sent).toHaveLength(2);
    const secondEpoch = (await workspace.active(worldId))!;
    expect(secondEpoch.epochId).not.toBe(epoch.epochId);
    expect(
      provider === "openai_responses" ? sent[1]!.input : sent[1]!.messages,
    ).toContainEqual(firstNative);
    expect(JSON.stringify(sent[1])).toContain(secondEpoch.epochId);
    await runtime.handle({
      type: "world.revision.discard",
      worldId,
      epochId: secondEpoch.epochId,
      expectedRevision: secondEpoch.revision,
    });

    runtime = await reopen();
    const thirdRequest = {
      type: "world.revision.message" as const,
      worldId,
      requestId: "third",
      message: "Third revision.",
      continuation: {
        kind: "continue_context" as const,
        sessionId: first.sessionId,
      },
    };
    // An already-interrupted preview.3 request must also be recoverable on
    // upgrade, without repeating the epoch transition or losing the user input.
    if (provider === "chat_completions") {
      const legacyFailure = vi
        .spyOn(FileNativeModelHost.prototype, "exchange")
        .mockRejectedValueOnce(
          new PromptCompilationError(
            "prompt_delta_role_invalid",
            "Runtime constructed an invalid appended role: runtime_system",
          ),
        );
      try {
        const interrupted = (await runtime.handle(thirdRequest))
          .result as V1WorldRevisionView;
        expect(interrupted).toMatchObject({
          runStatus: "interrupted",
          canRetry: true,
        });
        expect(interrupted.lastFailure).toContain("invalid appended role");
        expect(sent).toHaveLength(2);
      } finally {
        legacyFailure.mockRestore();
      }
      runtime = await reopen();
    }
    const third = (
      provider === "chat_completions"
        ? await runtime.handle({
            type: "world.revision.resume",
            worldId,
            sessionId: first.sessionId,
            requestId: "retry-third",
          })
        : await runtime.handle(thirdRequest)
    ).result;
    expect(third).toMatchObject({
      runStatus: "ready",
      sessionId: first.sessionId,
    });
    expect(sent).toHaveLength(3);
    const thirdEpoch = (await workspace.active(worldId))!;
    const transcript = (
      provider === "openai_responses" ? sent[2]!.input : sent[2]!.messages
    ) as { role?: string; content?: unknown }[];
    const transitions = transcript.filter(
      ({ content }) =>
        typeof content === "string" &&
        /previous revision was applied or discarded|上一轮修订已经应用或放弃/u.test(
          content,
        ),
    );
    expect(transitions).toHaveLength(2);
    expect(transitions.map(({ content }) => content)).toEqual([
      expect.stringContaining(secondEpoch.epochId),
      expect.stringContaining(thirdEpoch.epochId),
    ]);
    const roles = transitions.map(({ role }) => role);
    expect(roles).toEqual([
      provider === "anthropic_messages"
        ? "user"
        : provider === "openai_responses"
          ? "developer"
          : "system",
      provider === "anthropic_messages"
        ? "user"
        : provider === "openai_responses"
          ? "developer"
          : "system",
    ]);
    expect(transcript.at(-1)).toMatchObject({
      role: "user",
      content: "Third revision.",
    });
    if (provider === "anthropic_messages") {
      expect(JSON.stringify(sent[2]!.system)).toContain(thirdEpoch.epochId);
      expect(JSON.stringify(sent[2]!.system)).not.toContain(
        secondEpoch.epochId,
      );
      expect(transitions[1]!.content).toContain("Runtime notice");
    }
    // Continuing within the same active epoch replays its existing boundary,
    // without adding a new synthetic transition.
    const fourth = (
      await runtime.handle({
        type: "world.revision.message",
        worldId,
        requestId: "fourth",
        message: "More discussion.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      })
    ).result;
    expect(fourth).toMatchObject({
      runStatus: "ready",
      sessionId: first.sessionId,
    });
    expect(await workspace.active(worldId)).toMatchObject({
      epochId: thirdEpoch.epochId,
    });
    expect(sent).toHaveLength(4);
    const sameEpochTranscript = (
      provider === "openai_responses" ? sent[3]!.input : sent[3]!.messages
    ) as { role?: string; content?: unknown }[];
    expect(
      sameEpochTranscript.filter(
        ({ content }) =>
          typeof content === "string" &&
          /previous revision was applied or discarded|上一轮修订已经应用或放弃/u.test(
            content,
          ),
      ),
    ).toEqual(transitions);
  },
);

test("first revision preview uses the actual readonly Authority preload without opening or sending", async () => {
  const { root, worldId, workspace, worlds } = await createdWorld();
  const sent: {
    messages: { role?: string; content?: string; tool_call_id?: string }[];
  }[] = [];
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
    modelFetch: (_url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Expected a JSON request body");
      sent.push(JSON.parse(init.body) as (typeof sent)[number]);
      return Promise.resolve(
        Response.json({
          choices: [
            {
              message: { role: "assistant", content: "Ready." },
              finish_reason: "stop",
            },
          ],
        }),
      );
    },
  });
  await runtime.initialize();
  await runtime.handle({
    type: "model.save",
    connection: {
      name: "Revision preview fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic-test-key",
      modelId: "test-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_048,
    },
  });
  const before = await worlds.bindPlayCallChain(worldId);
  const candidate = (
    await runtime.handle({ type: "world.revision.preview", worldId })
  ).result as PromptCompilation;
  const preload = candidate.provider.preload;
  expect(preload?.markdown).toContain("control/frame.yaml");
  expect(preload?.markdown).toContain("state/current-situation.yaml");
  expect(
    candidate.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .map(({ source }) => source),
  ).toEqual(
    expect.arrayContaining([
      "world-revision:preload/directory",
      "world-revision:preload/control/frame.yaml",
      "world-revision:preload/state/current-situation.yaml",
    ]),
  );
  expect(await workspace.active(worldId)).toBeNull();
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
  expect(
    await new FileNativeWorldRevisionStore(root).listEpochs(worldId),
  ).toEqual([]);
  expect(await worlds.bindPlayCallChain(worldId)).toEqual(before);
  expect(sent).toHaveLength(0);
  await runtime.handle({
    type: "world.revision.message",
    worldId,
    requestId: "first",
    message: "Review.",
    continuation: { kind: "fresh_context" },
  });
  expect(sent).toHaveLength(1);
  expect(sent[0]!.messages).toContainEqual(
    expect.objectContaining({
      role: "tool",
      tool_call_id: preload?.callId,
      content: preload?.markdown,
    }),
  );
});

test.each(["apply", "discard"] as const)(
  "sealed epoch keeps the precise content revision for %s",
  async (action) => {
    const { root, worldId, worlds, workspace } = await createdWorld();
    const r1 = await workspace.open(worldId);
    const r2 = await workspace.replace({
      worldId,
      epochId: r1.epochId,
      expectedRevision: r1.revision,
      files: replaceContents(
        r1.files,
        "control/blocks/world.md",
        (s) => s + "\nA new control note.\n",
      ),
    });
    expect(r2.revision).not.toBe(r1.revision);
    const runtime = await revisionRuntime(root);
    const args = {
      type:
        action === "apply"
          ? ("world.revision.apply" as const)
          : ("world.revision.discard" as const),
      worldId,
      epochId: r1.epochId,
    };
    await runtime.handle({ ...args, expectedRevision: r2.revision });
    for (const expectedRevision of [r1.revision, r2.revision]) {
      await expect(
        runtime.handle({ ...args, expectedRevision }),
      ).rejects.toMatchObject({ code: "invalid_request" });
    }
    const got = await runtime.handle({
      type: "world.revision.overview",
      worldId,
    });
    expect(got.result).toMatchObject({
      epoch: {
        epochId: r2.epochId,
        revision: r2.revision,
        lifecycle: action === "apply" ? "applied" : "discarded",
        locked: false,
      },
      sealedEpochs: [
        {
          epochId: r2.epochId,
          lifecycle: action === "apply" ? "applied" : "discarded",
        },
      ],
    });
    expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();
  },
);

test("retry after interrupted apply returns a Runtime rejection after recovering the exact revision", async () => {
  const { root, worldId, worlds, workspace } = await createdWorld();
  const r1 = await workspace.open(worldId);
  const r2 = await workspace.replace({
    worldId,
    epochId: r1.epochId,
    expectedRevision: r1.revision,
    files: replaceContents(
      r1.files,
      "control/blocks/world.md",
      (s) => s + "\nCommit before interrupted response.\n",
    ),
  });
  const runtime = await revisionRuntime(root);
  const args = {
    type: "world.revision.apply" as const,
    worldId,
    epochId: r2.epochId,
    expectedRevision: r2.revision,
  };
  const epochPath = join(
    root,
    "world-revisions",
    "epochs",
    `${r2.epochId}.json`,
  );
  const publish = vi.mocked(rename).getMockImplementation()!;
  vi.mocked(rename).mockImplementation(async (source, target) => {
    if (
      target === epochPath &&
      (await readFile(source, "utf8")).includes('"phase": "committed"')
    )
      throw Object.assign(new Error("Apply receipt write failed"), {
        code: "EIO",
      });
    return publish(source, target);
  });
  try {
    await expect(runtime.handle(args)).rejects.toThrow(
      "Apply receipt write failed",
    );
    expect(await worlds.currentHead(worldId)).toBe("commit:1");
  } finally {
    vi.mocked(rename).mockReset();
  }
  await expect(runtime.handle(args)).rejects.toMatchObject({
    code: "invalid_request",
    message: "The world-revision epoch is no longer active",
  });
  expect(
    (await runtime.handle({ type: "world.revision.overview", worldId })).result,
  ).toMatchObject({
    epoch: {
      epochId: r2.epochId,
      revision: r2.revision,
      lifecycle: "applied",
      locked: false,
    },
  });
  expect(await worlds.currentHead(worldId)).toBe("commit:1");
});

test.each([false, true])(
  "world revision binds a planned image in the same tool response (proposal first: %s)",
  async (proposalFirst) => {
    const { root, worlds, worldId, workspace } = await createdWorld();
    const before = await worlds.currentHead(worldId);
    const proposal = {
      id: "propose",
      name: "media_propose",
      arguments: {
        ref: "inn-night",
        title: "Night inn",
        description: "Warm window in rain",
        prompt: "Paint this in watercolor",
      },
    };
    const create = {
      id: "create",
      name: "world_revision_create",
      arguments: {
        documents: [
          {
            path: "state/inn.yaml",
            ref: "inn",
            title: "Inn",
            summary: "A place",
            aliases: [],
            body: 'Picture: {$ref: "@inn-night"}',
          },
        ],
      },
    };
    const collision = {
      id: "duplicate",
      name: "media_propose",
      arguments: { ...proposal.arguments, title: "Different image" },
    };
    const host = new ScriptedModelHost({
      binding: modelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            ...(proposalFirst ? [proposal, create] : [create, proposal]),
            { id: "root-list", name: "world_revision_list", arguments: {} },
            {
              id: "media-list",
              name: "world_revision_list",
              arguments: { directory: "media" },
            },
            {
              id: "media-search",
              name: "world_revision_search",
              arguments: { query: "rain", within: "media" },
            },
          ],
        },
        {
          outcome: "response",
          toolCalls: [
            ...(proposalFirst ? [collision] : []),
            {
              id: "wrong-create",
              name: "world_revision_create",
              arguments: {
                documents: [
                  {
                    ...create.arguments.documents[0]!,
                    path: "state/wrong.yaml",
                    ref: "wrong",
                  },
                ],
              },
            },
            {
              id: "independent-create",
              name: "world_revision_create",
              arguments: {
                documents: [
                  {
                    ...create.arguments.documents[0]!,
                    path: "state/unrelated.yaml",
                    ref: "unrelated",
                    body: "Independent: true",
                  },
                ],
              },
            },
            {
              id: "existing-read",
              name: "world_revision_read",
              arguments: { documents: ["@inn", "@inn-night"] },
            },
            {
              id: "partly-valid-patch",
              name: "world_revision_patch",
              arguments: {
                documents: [
                  {
                    target: "@inn",
                    edits: [
                      {
                        op: "add",
                        locator: ["Wrong"],
                        value: { $ref: "@inn-night" },
                      },
                      { op: "add", locator: ["Independent"], value: true },
                    ],
                  },
                ],
              },
            },
            ...(!proposalFirst ? [collision] : []),
          ],
        },
        { outcome: "response", text: "Done." },
      ],
    });
    const service = new WorldRevisionSession({
      store: new FileNativeWorldRevisionStore(root),
      workspace,
      worlds,
      compiler: new FileNativePromptCompiler({ locale: "zh-CN" }),
      locale: () => "zh-CN",
      bindModelHost: () => Promise.resolve(host),
      bindExistingModelHost: () => Promise.resolve(host),
      bindPlayPreset: () =>
        Promise.resolve(builtinDefaultPlayPresetBinding("zh-CN")),
      preview: () => preview,
    });
    const result = await service.send({
      worldId,
      requestId: "create-inn",
      message: "Create an inn and an image.",
      continuation: { kind: "fresh_context" },
    });
    expect(result.runStatus).toBe("ready");
    expect(host.requests[0]?.tools.map(({ name }) => name)).toContain(
      "media_propose",
    );
    const receipts = host.requests[1]!.appended.filter(
      (item) => item.kind === "tool",
    );
    expect(receipts.map(({ toolCallId }) => toolCallId)).toEqual([
      ...(proposalFirst ? ["propose", "create"] : ["create", "propose"]),
      "root-list",
      "media-list",
      "media-search",
    ]);
    expect(receipts.every(({ isError }) => isError !== true)).toBe(true);
    expect(receipts[2]?.markdown).toMatch(/\[dir\] media$/mu);
    expect(receipts[3]?.markdown).toContain("@inn-night");
    expect(receipts[4]?.markdown).toContain("@inn-night");
    const nextReceipts = host.requests[2]!.appended.filter(
      (item) => item.kind === "tool",
    );
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "wrong-create")
        ?.isError,
    ).not.toBe(true);
    const duplicate = nextReceipts.find(
      ({ toolCallId }) => toolCallId === "duplicate",
    );
    expect(duplicate?.isError).not.toBe(true);
    expect(duplicate?.markdown).toContain("@inn-night-2");
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "independent-create")
        ?.isError,
    ).not.toBe(true);
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "existing-read")
        ?.isError,
    ).not.toBe(true);
    const mixed = nextReceipts.find(
      ({ toolCallId }) => toolCallId === "partly-valid-patch",
    );
    expect(mixed?.isError).not.toBe(true);
    expect(mixed?.markdown).toContain("@inn");
    const checkedFiles = (await workspace.active(worldId))!.files;
    expect(
      checkedFiles.find(({ path }) => path === "state/unrelated.yaml")
        ?.contents,
    ).toContain("Independent: true");
    const inn = checkedFiles.find(
      ({ path }) => path === "state/inn.yaml",
    )?.contents;
    expect(inn).toContain("Wrong");
    expect(inn).toContain("Independent: true");
    const media = await worlds.readMediaAssets(worldId);
    expect(media).toHaveLength(2);
    const original = media.find(({ ref }) => ref === "inn-night")!;
    const allocated = media.find(({ ref }) => ref === "inn-night-2")!;
    expect(allocated.title).toBe("Different image");
    expect(allocated.id).not.toBe(original.id);
    expect(
      checkedFiles.find(({ path }) => path === "state/wrong.yaml")?.contents,
    ).toContain(allocated.id);
    expect(inn).toContain(allocated.id);
    expect(inn).toContain(original.id);
    expect(
      (await workspace.active(worldId))?.files.find(
        ({ path }) => path === "state/inn.yaml",
      )?.contents,
    ).toContain(original.id);
    expect(await worlds.currentHead(worldId)).toEqual(before);
  },
);
