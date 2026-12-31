import type { OrderedPlayPrompt } from "../../src/shared/ordered-play-prompts.ts";
import { firstPartyActionChoicesPresetFiles } from "../../src/shared/first-party-action-choices.ts";
import { legacyDefaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";
import { continuationPrompt } from "../../src/runtime/model/AssistantPrefill.ts";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";
import { emptyAggregatedModelUsage } from "../../src/protocol/modelUsage.ts";
import { requestControlKey } from "../../src/protocol/worldExtensions.ts";
import { defaultFollowupItems } from "../../src/shared/ordered-followups.ts";
import { ChatGptAuth } from "../../src/runtime/model/ChatGptAuth.ts";
import { FileNativeModelHost } from "../../src/runtime/model/FileNativeModelAdapters.ts";
import { chatGptPlanBaseUrl } from "../../src/runtime/model/FileNativeModelConnection.ts";
import { ModelConnectionStore } from "../../src/runtime/model/ModelConnectionStore.ts";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { archiveStores } from "../support/worldArchiveFixture.ts";
import { existsSync, readFileSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { classifyPlayFailure } from "../../src/runtime/play/PlayFailure.ts";
import { playFailureKinds } from "../../src/protocol/playFailure.ts";

import {
  parseV1Envelope,
  type V1PlayCallChainView,
  type V1PlayContextReadingView,
  type V1PlayTimelinePage,
  type V1PlayTimelineItem,
  type V1Response,
} from "../../src/protocol/v1.ts";
import { contentTreeFingerprint } from "../../src/runtime/content/ContentTreeFingerprint.ts";
import type { ContentTreeFile } from "../../src/runtime/content/ContentWorkspace.ts";
import {
  ModelHostBindingMismatchError,
  ModelHostContinuationError,
  ModelHostFailureError,
  ModelHostOutcomeUnknownError,
  ScriptedModelHost,
  type ModelHost,
  type ModelHostBinding,
  type ModelHostExchange,
  type ModelHostResponse,
} from "../../src/runtime/model/ModelHost.ts";
import { FileNativeAiFailureLog } from "../../src/runtime/model/AiFailureLog.ts";
import {
  defaultPlayPresetFiles as appDefaultPlayPresetFiles,
  builtinDefaultPlayPresetBinding,
  parsePlayPresetFiles,
  presetHostBinding,
  type PlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { PlayCallChain } from "../../src/runtime/play/PlayCallChain.ts";
import {
  preparePlayerRevisionTrace,
  prepareForkTrace,
  restorePlayDocuments,
  transcriptThroughEvents,
} from "../../src/runtime/play/PlayTraceRetention.ts";
import { FileNativeArtifactStore } from "../../src/runtime/artifact/FileNativeArtifactStore.ts";
import {
  isResolutionReceipt,
  type ResolutionReceipt,
} from "../../src/protocol/resolution.ts";
import { resolutionMarkdown } from "../../src/runtime/play/TabletopResolution.ts";
import {
  baseRuntimeToolNames,
  registeredRuntimeToolNames,
} from "../../src/runtime/prompt/FileNativeToolRegistry.ts";
import {
  FileNativePromptCompiler,
  type FileNativePromptInput,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { gameplayFile } from "../../src/protocol/gameplay.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { FileNativeWorldRevisionStore } from "../../src/runtime/world-revision/FileNativeWorldRevisionStore.ts";
import { WorldRevisionWorkspace } from "../../src/runtime/world-revision/WorldRevisionWorkspace.ts";
import {
  advanceOutsidePlay,
  revisePlayerTimeline,
} from "./support/player-timeline-edit.ts";
import { turnGuideHeader } from "../../src/shared/turn-guide.ts";
import { PlayCallChainError } from "../../src/runtime/play/PlayCallChainError.ts";

import {
  googleAuthoringHost,
  googleSignedText,
  googleText,
  googleTools,
} from "./support/google-authoring.ts";

const playToolProtocolFixture = vi.hoisted(() => ({
  version: undefined as number | undefined,
}));

vi.mock(
  "../../src/runtime/play/PlayToolProtocol.ts",
  async (importOriginal) => {
    const original = await importOriginal<{
      PLAY_TOOL_PROTOCOL_VERSION: number;
    }>();
    return {
      get PLAY_TOOL_PROTOCOL_VERSION() {
        return (
          playToolProtocolFixture.version ?? original.PLAY_TOOL_PROTOCOL_VERSION
        );
      },
    };
  },
);

const roots: string[] = [];

test.each(["frozen", "legacy"] as const)(
  "Responses 冷重试使用%s能力设置",
  async (kind) => {
    const connection = {
      provider: "openai_responses" as const,
      baseUrl: "https://example.test/v1",
      apiKey: "secret",
      modelId: "test",
      contextWindowTokens: 32000,
      maxOutputTokens: 2000,
    };
    const original = new FileNativeModelHost({
      ...connection,
      supportsAllowedTools: true,
    });
    const { worlds, worldId } = await createWorld(
      `responses-retry-${kind}`,
      undefined,
      original.binding(),
    );
    const initial = await new PlayCallChain(worlds).start({
      worldId,
      chainId: `retry-${kind}`,
      exchangeId: "first",
      playerText: "Begin.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: original.binding(),
      modelHost: {
        binding: () => original.binding(),
        freezeRequest: (request) => original.freezeRequest(request),
        exchange: () => Promise.reject(new ModelHostFailureError("Rejected")),
      },
    });
    expect(initial.canRetry).toBe(true);
    const saved = (await worlds.playTimeline.readCurrent(worldId))!.value;
    saved.lastRequest!.allowedTools = ["context_read"];
    saved.lastRequest!.toolStrategy = "native_allowed_subset";
    if (kind === "legacy")
      delete saved.lastRequest!.modelConfig!.supportsAllowedTools;
    await worlds.playTimeline.persist(saved);
    const fetch_ = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "retry",
          status: "completed",
          output: [
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: "Retried." }],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const changed = new FileNativeModelHost(
      { ...connection, supportsAllowedTools: false },
      fetch_,
    );
    const result = await new PlayCallChain(worlds).append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "retry",
      playerText: "",
      modelHost: changed,
    });
    expect(result.status).toBe("ready");
    const body = JSON.parse(fetch_.mock.calls[0]![1]!.body as string) as {
      tool_choice: unknown;
    };
    expect(body.tool_choice).toEqual("auto");
  },
);

test("关闭 Responses 子集能力后真实派发仍由 Runtime 拒绝越权工具", async () => {
  const configRoot = await mkdtemp(join(tmpdir(), "responses-connection-"));
  roots.push(configRoot);
  const store = new ModelConnectionStore(configRoot);
  await store.save({
    name: "Responses",
    presetId: "custom",
    provider: "openai_responses",
    baseUrl: "https://api.x.ai/v1",
    apiKey: "secret",
    modelId: "test",
    contextWindowTokens: 32000,
    maxOutputTokens: 2000,
    supportsAllowedTools: false,
  });
  const sent: Record<string, unknown>[] = [];
  const fetch_ = vi.fn<typeof fetch>(async (_url, init) => {
    sent.push(JSON.parse(init!.body as string) as Record<string, unknown>);
    const output =
      sent.length === 1
        ? [
            {
              type: "reasoning",
              id: "r1",
              encrypted_content: "cipher",
              summary: [],
            },
            {
              type: "message",
              role: "assistant",
              content: [{ type: "output_text", text: "The door opens." }],
            },
          ]
        : [
            {
              type: "function_call",
              id: `id-${sent.length}`,
              call_id: `call-${sent.length}`,
              name: "context_read",
              arguments: '{"documents":["@current-situation"]}',
            },
          ];
    return Promise.resolve(
      new Response(
        JSON.stringify({
          id: `resp-${sent.length}`,
          status: "completed",
          output,
        }),
        { status: 200 },
      ),
    );
  });
  const host = new FileNativeModelHost(
    await new ModelConnectionStore(configRoot).bind(),
    fetch_,
  );
  const { worlds, root, worldId } = await createWorld(
    "responses-forbidden",
    undefined,
    host.binding(),
  );
  const artifacts = new FileNativeArtifactStore(root);
  const view = await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  ).start({
    worldId,
    chainId: "responses-forbidden",
    exchangeId: "first",
    playerText: "Open.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(true),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(sent).toHaveLength(3);
  expect(sent[0]?.tool_choice).toBe("auto");
  expect(sent[1]?.tool_choice).toBe("auto");
  expect(sent[2]?.tool_choice).toBe("auto");
  expect(sent[1]?.tools).toEqual(sent[0]?.tools);
  expect(sent[2]?.tools).toEqual(sent[0]?.tools);
  expect(JSON.stringify(sent[1]?.input)).toContain(
    '"encrypted_content":"cipher"',
  );
  expect(
    view.events.filter((event) => event.kind === "followup"),
  ).toMatchObject([
    { toolCalls: [{ name: "context_read", ok: false }] },
    { toolCalls: [{ name: "context_read", ok: false }] },
  ]);
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
});

test.each([
  { legacy: undefined, expectedRequests: 4 },
  { legacy: false, expectedRequests: 4 },
  { legacy: true, expectedRequests: 4 },
  { legacy: true, disabled: "orchestration", expectedRequests: 2 },
  { legacy: true, disabled: "world", expectedRequests: 2 },
  { legacy: true, failFollowup: true, expectedRequests: 3 },
])(
  "ChatGPT plan follows effective controls (legacy $legacy, disabled by $disabled, quota error $failFollowup)",
  async ({ legacy, disabled, failFollowup, expectedRequests }) => {
    const nativeCall = {
      type: "function_call",
      namespace: "narraeon",
      name: "context_read",
      call_id: "call-world",
      id: "fc-world",
      status: "completed",
      arguments: '{"documents":["@current-situation"]}',
    };
    const reasoning = {
      type: "reasoning",
      id: "rs-world",
      encrypted_content: "opaque-reasoning",
      summary: [],
    };
    const story = "Alex holds the door until you can see inside.";
    const outputs: unknown[][] = [
      [reasoning, nativeCall],
      [
        {
          type: "message",
          id: "msg-story",
          role: "assistant",
          content: [{ type: "output_text", text: story }],
        },
      ],
      [
        {
          type: "function_call",
          namespace: "narraeon",
          name: "artifact_emit",
          call_id: "call-status-bar",
          arguments: '{"output":"status_bar","payload":{"label":"example"}}',
        },
      ],
      [
        {
          type: "function_call",
          namespace: "narraeon",
          name: "artifact_emit",
          call_id: "call-options",
          arguments: '{"output":"options","payload":{"label":"example"}}',
        },
      ],
    ];
    const sent: { headers: Headers; body: Record<string, unknown> }[] = [];
    const configRoot = await mkdtemp(join(tmpdir(), "narraeon-chatgpt-plan-"));
    roots.push(configRoot);
    await writeFile(
      join(configRoot, "model-connections-v1.json"),
      JSON.stringify({
        schemaVersion: 1,
        activeConnectionId: "old-plan",
        connections: [
          {
            id: "old-plan",
            name: "Saved ChatGPT plan",
            presetId: "chatgpt-plan",
            authMode: "chatgpt",
            provider: "openai_responses",
            baseUrl: chatGptPlanBaseUrl,
            chatGptAccountId: "local-account",
            chatGptAllowFollowups: legacy,
            modelId: "subscription-model",
            contextWindowTokens: 64000,
            maxOutputTokens: 4000,
          },
        ],
      }),
      { mode: 0o600 },
    );
    const auth = new ChatGptAuth({
      workspaceDirectory: configRoot,
      localEnabled: true,
    });
    onTestFinished(() => auth.close());
    vi.spyOn(auth, "listAccounts").mockResolvedValue([
      { id: "local-account", label: "Test account", status: "plan_authorized" },
    ]);
    let token = 0;
    vi.spyOn(auth, "getAccessToken").mockImplementation(() =>
      Promise.resolve(`fake-live-token-${++token}`),
    );
    const host = new FileNativeModelHost(
      await new ModelConnectionStore(configRoot, fetch, () => auth).bind(),
      async (url, init) => {
        expect(url).toEqual(new URL("https://api.openai.com/v1/responses"));
        const output = outputs[sent.length];
        sent.push({
          headers: new Headers(init?.headers),
          body: (await new Response(init?.body).json()) as Record<
            string,
            unknown
          >,
        });
        if (output === undefined) throw new Error("Unexpected paid request");
        const terminal =
          failFollowup && sent.length === 3
            ? {
                type: "response.failed",
                response: {
                  status: "failed",
                  error: { code: "subscription_sharing_usage_limit_exceeded" },
                },
              }
            : {
                type: "response.completed",
                response: {
                  id: `resp-${sent.length}`,
                  status: "completed",
                  output,
                },
              };
        return new Response(`data: ${JSON.stringify(terminal)}\n\n`, {
          headers: { "content-type": "text/event-stream" },
        });
      },
    );
    const { worlds, root, worldId } = await createWorld(
      "chatgpt-plan",
      undefined,
      host.binding(),
    );
    const artifacts = new FileNativeArtifactStore(root);
    const preset = followupPlayPreset();
    if (disabled === "orchestration") {
      preset.definition.followupItems = defaultFollowupItems(
        preset.definition.followups,
      ).map((item) => ({ ...item, enabled: false }));
    }
    if (disabled === "world") {
      for (const requestId of ["status", "options"]) {
        await worlds.extensionControls(worldId, preset, "en", {
          key: requestControlKey(preset.id, requestId),
          value: "off",
        });
      }
    }
    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler(),
      artifacts,
    ).start({
      worldId,
      chainId: "chatgpt-plan",
      exchangeId: "first",
      playerText: "What is Alex doing? Read the world document first.",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(view.status).toBe("ready");
    expect(sent).toHaveLength(expectedRequests);
    const followups = view.events.filter((event) => event.kind === "followup");
    expect(followups.map((event) => event.followupId)).toEqual(
      ["status", "options"].slice(0, expectedRequests - 2),
    );
    if (failFollowup) {
      expect(followups[0]?.failure).toMatch(/usage limit|使用限制/u);
    }
    for (const [index, { body, headers }] of sent.entries()) {
      expect(body).toMatchObject({ store: false, stream: true });
      expect(body).not.toHaveProperty("max_output_tokens");
      expect(body).not.toHaveProperty("previous_response_id");
      expect(body).not.toHaveProperty("prompt_cache_retention");
      expect(body.input).not.toContainEqual(
        expect.objectContaining({ role: "system" }),
      );
      expect(headers.get("authorization")).toBe(
        `Bearer fake-live-token-${index + 1}`,
      );
    }
    const namespaces = sent[0]?.body.tools as Record<string, unknown>[];
    expect(namespaces).toHaveLength(1);
    expect(namespaces[0]).toMatchObject({
      name: "narraeon",
      type: "namespace",
    });
    expect(namespaces[0]?.tools).toContainEqual(
      expect.objectContaining({ type: "function", name: "context_read" }),
    );
    const first = sent[0]?.body.input as Record<string, unknown>[];
    const preloadIndex = first.findIndex(
      (item) => item.name === "runtime_load_context",
    );
    expect(preloadIndex).toBeGreaterThan(0);
    const preload = first[preloadIndex]!;
    expect(preload).toMatchObject({
      type: "function_call",
      namespace: "narraeon",
    });
    expect(first[preloadIndex + 1]).toMatchObject({
      type: "function_call_output",
      namespace: "narraeon",
      call_id: preload.call_id,
    });
    expect(first[preloadIndex + 1]?.output).toContain('"success":true');
    const next = sent[1]?.body.input as Record<string, unknown>[];
    expect(next).toEqual(expect.arrayContaining([reasoning, nativeCall]));
    const receipt = next.find(
      (item) =>
        item.call_id === nativeCall.call_id &&
        item.type === "function_call_output",
    );
    expect(receipt).toMatchObject({
      namespace: "narraeon",
      name: nativeCall.name,
    });
    const result = JSON.parse(String(receipt?.output)) as Record<
      string,
      unknown
    >;
    expect(result.content).toContain("Alex");
    expect(result.success).toBe(true);
    const reopened = await new FileNativeWorldStore(root).recoverEndpoint(
      worldId,
    );
    expect(
      reopened.history.filter(({ exactText }) => exactText === story),
    ).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain("fake-live-token");
  },
);

test.each(["quota", "disconnect"] as const)(
  "ChatGPT plan preserves received prose on %s and only permits explicit adoption after disconnect",
  async (ending) => {
    const partialText = "This may look like the final reply.";
    const fetch_ = vi.fn<typeof fetch>().mockImplementation(() =>
      Promise.resolve(
        new Response(
          [
            { type: "response.output_text.delta", delta: partialText },
            ...(ending === "quota"
              ? [
                  {
                    type: "response.failed",
                    response: {
                      status: "failed",
                      error: {
                        code: "subscription_sharing_usage_limit_exceeded",
                      },
                    },
                  },
                ]
              : []),
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
    );
    const host = new FileNativeModelHost(
      {
        provider: "openai_responses",
        baseUrl: chatGptPlanBaseUrl,
        apiKey: "",
        modelId: "subscription-model",
        contextWindowTokens: 64000,
        maxOutputTokens: 4000,
        chatgptPlan: {
          accountId: "local-account",
          accessToken: () => Promise.resolve("fake-live-token"),
        },
      },
      fetch_,
    );
    const { worlds, root, worldId } = await createWorld(
      "chatgpt-quota",
      undefined,
      host.binding(),
    );
    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler(),
      new FileNativeArtifactStore(root),
    ).start({
      worldId,
      chainId: "chatgpt-quota",
      exchangeId: "first",
      playerText: "Look inside.",
      hostBinding: hostBinding(),
      playPreset: followupPlayPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(view).toMatchObject({
      status: "interrupted",
      lastFailureKind:
        ending === "quota" ? "chatgpt_plan_quota" : "outcome_unknown",
    });
    if (ending === "quota")
      expect(view.lastFailure).toMatch(/usage limit|使用限制/u);
    expect(view.canContinuePartial).not.toBe(true);
    expect(view.events.filter((event) => event.kind === "followup")).toEqual(
      [],
    );
    expect(fetch_).toHaveBeenCalledTimes(1);
    const reopened = await new FileNativeWorldStore(root).recoverEndpoint(
      worldId,
    );
    expect(reopened.history.map(({ exactText }) => exactText)).not.toContain(
      partialText,
    );
    const source = view.events.find((event) => event.kind === "assistant")!;
    expect(source).toMatchObject({ text: partialText });
    const choices = new PlayCallChain(new FileNativeWorldStore(root));
    const input = {
      worldId,
      chainId: view.chainId,
      expectedHead: view.parentHead,
      eventId: source.id,
    };
    if (ending === "disconnect") {
      expect(view.acceptablePartialEventId).toBe(source.id);
      expect((await choices.acceptPartial(input)).status).toBe("ready");
      expect(fetch_).toHaveBeenCalledTimes(1);
    } else {
      expect(view.acceptablePartialEventId).toBeUndefined();
      await expect(choices.acceptPartial(input)).rejects.toThrow();
    }
  },
);

test("Google CLIProxyAPI 主请求和后置预览在重读时保留合法头名称", async () => {
  const { host } = googleAuthoringHost(
    [
      googleSignedText("The door opens."),
      googleTools([
        {
          id: "panel",
          name: "artifact_emit",
          arguments: { output: "status_bar", payload: { hp: 9 } },
        },
      ]),
      googleTools([
        {
          id: "options",
          name: "artifact_emit",
          arguments: { output: "options", payload: { first: "Follow" } },
        },
      ]),
    ],
    undefined,
    { dialect: "cliproxyapi" },
  );
  const modelBinding = host.binding();
  const chainId = "google-cliproxy-followup-encoding";
  const { worlds, root, worldId } = await createWorld(
    chainId,
    undefined,
    modelBinding,
  );
  const view = await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  ).start({
    worldId,
    chainId,
    exchangeId: "first",
    playerText: "Open.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding,
    modelHost: host,
  });

  const cold = new FileNativeWorldStore(root);
  const main = await cold.playTimeline.readInitialEncoding(worldId, chainId);
  expect(main?.headerNames).toEqual([
    "Accept",
    "x-goog-api-key",
    "Content-Type",
    "X-Session-Id",
  ]);
  const followup = view.events.find((event) => event.kind === "followup")!;
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const detail = await runtime.handle({
    type: "play.timeline.detail",
    worldId,
    chainId,
    eventId: followup.id,
  });
  expect(detail).toMatchObject({
    result: {
      requestPreview: {
        status: "completed",
        wireRequest: {
          headerNames: main?.headerNames,
          redactedProviderContinuation: true,
        },
      },
    },
  });
  expect(JSON.stringify(detail)).not.toContain("synthetic-signature-secret");

  await expect(
    cold.playTimeline.recordFollowupEncoding(
      worldId,
      chainId,
      1,
      "unexpected-header",
      { ...main!, headerNames: [...main!.headerNames.slice(0, 3), "X-Other"] },
    ),
  ).resolves.toBe(false);
});

test("Google 后置请求使用冻结主链并恢复多个产物", async () => {
  const logRoot = await mkdtemp(join(tmpdir(), "google-followup-log-"));
  roots.push(logRoot);
  const failureLog = new FileNativeAiFailureLog(logRoot);
  const firstResponse = googleTools([
    {
      id: "panel",
      name: "artifact_emit",
      arguments: { output: "status_bar", payload: { hp: 9 } },
    },
    {
      id: "second",
      name: "artifact_emit",
      arguments: { output: "other", payload: { hp: 8 } },
    },
    {
      id: "forbidden",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
  ]);
  Object.assign(
    (firstResponse.at(-1)! as { interaction: object }).interaction,
    {
      usage: {
        total_input_tokens: 12,
        total_output_tokens: 3,
        total_tool_use_tokens: 5,
        vendor_extra: 99,
      },
    },
  );
  const { host, sent } = googleAuthoringHost(
    [
      googleSignedText("The door opens."),
      firstResponse,
      googleTools([
        {
          id: "options",
          name: "artifact_emit",
          arguments: { output: "options", payload: { first: "Follow" } },
        },
      ]),
    ],
    failureLog,
  );
  const { worlds, root, worldId } = await createWorld(
    "google-followups",
    undefined,
    host.binding(),
  );
  const preset = followupPlayPreset(true, false);
  const artifacts = new FileNativeArtifactStore(root);
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
    failureLog,
  );
  const previews: unknown[] = [];
  const safePreviews: unknown[] = [];
  const requests: ModelHostExchange[] = [];
  const observingHost: ModelHost = {
    binding: () => host.binding(),
    freezeRequest: (request) => host.freezeRequest(request),
    previewRequest: (request) => host.previewRequest(request),
    previewAuthoringRequest: (request) => host.previewAuthoringRequest(request),
    exchange: (request, options) => {
      requests.push(structuredClone(request));
      previews.push(host.previewRequest(request).body);
      safePreviews.push(host.previewAuthoringRequest(request));
      return host.exchange(request, options);
    },
  };
  const view = await chains.start({
    worldId,
    chainId: "google-followups",
    exchangeId: "first",
    playerText: "Open.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: observingHost,
  });
  expect(sent).toHaveLength(3);
  expect(previews[0]).toEqual(sent[0]);
  expect(previews.slice(1)).toEqual(
    safePreviews.slice(1).map((preview) => (preview as { body: unknown }).body),
  );
  expect(JSON.stringify(previews)).not.toContain("synthetic-signature-secret");
  expect(
    (await worlds.playTimeline.readInitialEncoding(worldId, "google-followups"))
      ?.body,
  ).toEqual(sent[0]);
  expect((sent[1]!.input as unknown[]).slice(0, -1)).toEqual(
    (sent[2]!.input as unknown[]).slice(0, -1),
  );
  expect(sent[1]!.system_instruction).toEqual(sent[2]!.system_instruction);
  expect(view.status).toBe("ready");
  expect(
    view.events.filter((event) => event.kind === "followup"),
  ).toMatchObject([
    {
      followupId: "status",
      toolCalls: [
        { callId: "panel", ok: true },
        { callId: "second", ok: true },
        { callId: "forbidden", ok: false },
      ],
    },
    {
      followupId: "options",
      toolCalls: [{ callId: "options", ok: true }],
    },
  ]);
  expect(JSON.stringify(sent[1])).toContain(
    '"signature":"synthetic-signature-secret"',
  );
  expect(JSON.stringify(sent[2])).toContain(
    '"signature":"synthetic-signature-secret"',
  );
  expect(JSON.stringify(sent[2])).not.toContain('"panel"');
  expect(sent[1]!.tools).toEqual(sent[0]!.tools);
  expect(sent[2]!.tools).toEqual(sent[0]!.tools);
  const mainChoice = (
    sent[0]!.generation_config as {
      tool_choice: { allowed_tools: { mode: string; tools: string[] } };
    }
  ).tool_choice;
  expect(mainChoice.allowed_tools).toEqual({
    mode: "validated",
    tools: requests[0]!.allowedTools,
  });
  expect(mainChoice.allowed_tools.tools).not.toContain("artifact_emit");
  expect(mainChoice.allowed_tools.tools).not.toContain("artifact_clear");
  const ordinaryRequest = structuredClone(requests[0]!);
  delete ordinaryRequest.toolCallMode;
  const fullNames = ordinaryRequest.toolUniverse!.map(({ name }) => name);
  const duplicateFullSet = host.previewRequest({
    ...ordinaryRequest,
    allowedTools: [...fullNames, fullNames[0]!],
  }).body as { generation_config: Record<string, unknown> };
  expect(duplicateFullSet.generation_config.tool_choice).toBeUndefined();
  expect(
    host.previewRequest({ ...ordinaryRequest, allowedTools: [] }).body,
  ).toMatchObject({ generation_config: { tool_choice: "none" } });
  const duplicateSubset = host.previewRequest({
    ...ordinaryRequest,
    allowedTools: ["artifact_emit", "artifact_emit"],
  }).body as { generation_config: Record<string, unknown> };
  expect(duplicateSubset.generation_config.tool_choice).toEqual({
    allowed_tools: {
      mode: "validated",
      tools: ["artifact_emit", "artifact_emit"],
    },
  });
  for (const [index, mode] of [
    [1, "any"],
    [2, "validated"],
  ] as const) {
    const request = requests[index]!;
    const choice = {
      allowed_tools: { mode, tools: ["artifact_emit", "artifact_clear"] },
    };
    expect(sent[index]!.generation_config).toMatchObject({
      tool_choice: choice,
    });
    // An older run can have only the followup's tools in its wire universe.
    expect(
      host.previewRequest({ ...request, toolUniverse: request.tools }).body,
    ).toMatchObject({ generation_config: { tool_choice: choice } });
  }
  expect(
    (sent[0]!.tools as { name: string }[]).map((tool) => tool.name),
  ).toContain("artifact_emit");
  expect(
    (sent[0]!.tools as { name: string }[]).map((tool) => tool.name),
  ).toContain("artifact_clear");
  const projection = await artifacts.readActiveProjection(worldId);
  expect(projection.map(({ output }) => output).sort()).toEqual([
    "options",
    "other",
    "status_bar",
  ]);
  const head = await worlds.currentHead(worldId);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  expect(
    await runtime.handle({ type: "world.play-decorations.read", worldId }),
  ).toMatchObject({
    result: {
      head,
      artifacts: [
        {
          payload: { hp: 9 },
          frontend: {
            status: "ready",
            renderer: { document: "<main>Frozen Google panel</main>" },
          },
        },
        { payload: { hp: 8 }, frontend: { status: "ready" } },
        { payload: { first: "Follow" }, frontend: { status: "ready" } },
      ],
    },
  });
  const events = view.events.filter((event) => event.kind === "followup");
  const details = await Promise.all(
    events.map((event) =>
      runtime.handle({
        type: "play.timeline.detail",
        worldId,
        chainId: "google-followups",
        eventId: event.id,
      }),
    ),
  );
  expect(details[0]).toMatchObject({
    result: {
      requestPreview: {
        status: "completed",
        wireRequest: {
          provider: "google_interactions",
          redactedProviderContinuation: true,
          googleHops: [{ usage: { total_tool_use_tokens: 5 } }],
        },
      },
    },
  });
  expect(details[1]).toMatchObject({
    result: {
      requestPreview: {
        status: "completed",
        wireRequest: {
          provider: "google_interactions",
          redactedProviderContinuation: true,
        },
      },
    },
  });
  expect(
    (details[0]!.result as { requestPreview: { wireRequest: unknown } })
      .requestPreview.wireRequest,
  ).toMatchObject(safePreviews[1] as object);
  expect(
    (details[1]!.result as { requestPreview: { wireRequest: unknown } })
      .requestPreview.wireRequest,
  ).toMatchObject(safePreviews[2] as object);
  expect(JSON.stringify(details)).not.toContain("synthetic-signature-secret");
  expect(
    (
      details[1]!.result as {
        requestPreview: { wireRequest: { googleHops: { usage?: unknown }[] } };
      }
    ).requestPreview.wireRequest.googleHops[0]?.usage,
  ).toBeUndefined();
  expect(details[0]).toMatchObject({
    result: {
      usage: {
        inputTokens: 12,
        outputTokens: 3,
        totalTokens: null,
        providerRaw: {
          total_input_tokens: 12,
          total_output_tokens: 3,
          total_tool_use_tokens: 5,
        },
      },
    },
  });
  expect(details[1]).toMatchObject({
    result: {
      usage: { inputTokens: null, outputTokens: null, totalTokens: null },
    },
  });
  const logFiles = (await readdir(logRoot)).filter((name) =>
    name.endsWith(".jsonl"),
  );
  expect(logFiles).toHaveLength(1);
  const log = await readFile(join(logRoot, logFiles[0]!), "utf8");
  expect(log).toContain("play_followup");
  expect(log).toContain("tool_execution");
  expect(log).toContain("context_read");
  expect(log).not.toContain("synthetic-secret");
  expect(await worlds.currentHead(worldId)).toBe(head);
  const cold = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(worldId);
  expect(cold?.events.filter((event) => event.kind === "followup")).toEqual(
    view.events.filter((event) => event.kind === "followup"),
  );
  expect(sent).toHaveLength(3);

  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update("google-followups").digest("hex"),
  );
  for (const file of [
    "initial-request-encoding.json",
    `followup-encoding-1-${createHash("sha256").update("status").digest("hex")}.json`,
  ]) {
    const path = join(contextRoot, file);
    const historical = JSON.parse(await readFile(path, "utf8")) as {
      body: {
        generation_config: { tool_choice: { allowed_tools: { mode: string } } };
      };
    };
    historical.body.generation_config.tool_choice.allowed_tools.mode = "auto";
    await writeFile(path, JSON.stringify(historical));
  }
  const timeline = new FileNativeWorldStore(root).playTimeline;
  for (const encoding of [
    await timeline.readInitialEncoding(worldId, "google-followups"),
    await timeline.readFollowupEncoding(
      worldId,
      "google-followups",
      1,
      "status",
    ),
  ]) {
    expect(encoding).toMatchObject({
      body: {
        generation_config: { tool_choice: { allowed_tools: { mode: "auto" } } },
      },
    });
  }
});

test("Google 多跳签名和工具在完整响应后结算并可冷读逐跳证据", async () => {
  const first = googleSignedText("暂定文字");
  first.unshift({ event_type: "interaction.created" });
  first[first.length - 1] = {
    event_type: "interaction.completed",
    interaction: {
      status: "requires_continuation",
      continuation_token: "private-token",
    },
  };
  const second = [
    { event_type: "interaction.created" },
    ...googleTools([
      {
        id: "write-once",
        name: "world_patch",
        arguments: {
          documents: [
            {
              target: "@current-situation",
              edits: [{ op: "set", path: ["情况"], value: "续接后结算" }],
            },
          ],
        },
      },
    ]),
  ];
  const { host, sent } = googleAuthoringHost([
    first,
    second,
    googleText("最终叙事"),
  ]);
  const { worlds, worldId, root } = await createWorld(
    "google-hop-tool",
    undefined,
    host.binding(),
  );
  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "hop-tool",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(view.status).toBe("ready");
  expect(sent).toHaveLength(3);
  expect(sent[1]).toEqual({ ...sent[0], continuation_token: "private-token" });
  expect(sent[0]!.generation_config).toMatchObject({
    tool_choice: { allowed_tools: { mode: "validated" } },
  });
  expect(sent[2]!.generation_config).toEqual(sent[0]!.generation_config);
  expect(JSON.stringify(sent[2])).toContain("synthetic-signature-secret");
  expect(
    view.events.filter(
      (event) => event.kind === "tool_call" && event.callId === "write-once",
    ),
  ).toHaveLength(1);
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history).toContain("最终叙事");
  expect(history).not.toContain("暂定文字");
  const reopened = new FileNativeWorldStore(root);
  const wire = await reopened.playTimeline.readInitialEncoding(
    worldId,
    "hop-tool",
  );
  expect(wire?.googleHops).toMatchObject([
    { hop: 1, status: "requires_continuation", tokenSupplied: false },
    { hop: 2, status: "requires_action", tokenSupplied: true },
    { hop: 1, status: "completed", tokenSupplied: false },
  ]);
  expect(JSON.stringify(wire)).not.toContain("private-token");
  expect(JSON.stringify(wire)).not.toContain("synthetic-signature-secret");
  const prefix = structuredClone(
    (await worlds.playTimeline.readCurrent(worldId))!.value,
  );
  prefix.chainId = "hop-tool-prefix";
  prefix.exchange = 1;
  prefix.events = prefix.events.filter(
    (event) => event.kind !== "assistant" || event.exchange <= 1,
  );
  await worlds.playTimeline.copyRetainedEncodings(worldId, "hop-tool", prefix);
  const copied = await reopened.playTimeline.readInitialEncoding(
    worldId,
    "hop-tool-prefix",
  );
  expect(copied?.googleHops).toHaveLength(2);
  expect(copied?.googleHops?.every((hop) => hop.exchange === 1)).toBe(true);
});

test.each([
  {
    name: "context",
    status: 400,
    body: "maximum context length exceeded; key-sentinel token-sentinel signature-sentinel",
    firstHop: false,
    kind: "context_limit",
    canRetry: true,
  },
  {
    name: "rejected",
    status: 400,
    body: "ordinary pre-generation rejection; key-sentinel",
    firstHop: false,
    kind: "retryable",
    canRetry: true,
  },
  {
    name: "server",
    status: 503,
    body: "server error; key-sentinel",
    firstHop: false,
    kind: "outcome_unknown",
    canRetry: true,
  },
  {
    name: "in-progress",
    status: 409,
    body: "request is still being processed",
    firstHop: false,
    kind: "outcome_unknown",
    canRetry: true,
  },
  {
    name: "later",
    status: 400,
    body: "maximum context length exceeded; token-sentinel",
    firstHop: true,
    kind: "outcome_unknown",
    canRetry: true,
  },
] as const)(
  "Google $name 拒绝在游玩入口保留正确的恢复资格并遮蔽回显",
  async ({ name, status, body, firstHop, kind, canRetry }) => {
    const records: unknown[] = [];
    let calls = 0;
    const log = {
      recordFailure: (value: unknown) => {
        records.push(value);
        return Promise.resolve();
      },
      recordExchangeIfActive: () => Promise.resolve(),
      resolve: () => Promise.resolve(),
    };
    const host = new FileNativeModelHost(
      {
        provider: "google_interactions",
        baseUrl: "https://provider.invalid/v1beta",
        apiKey: "key-sentinel",
        modelId: "manual-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 2000,
      },
      () => {
        calls++;
        if (firstHop && calls === 1)
          return Promise.resolve(
            new Response(
              [
                { event_type: "interaction.created" },
                {
                  event_type: "interaction.completed",
                  interaction: {
                    status: "requires_continuation",
                    continuation_token: "token-sentinel",
                  },
                },
              ]
                .map((event) => `data: ${JSON.stringify(event)}\n\n`)
                .join(""),
              { headers: { "content-type": "text/event-stream" } },
            ),
          );
        return Promise.resolve(new Response(body, { status }));
      },
      log,
    );
    const { worlds, worldId, root } = await createWorld(
      `google-failure-${name}`,
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const result = await chains.start({
      worldId,
      chainId: `google-failure-${name}`,
      exchangeId: "first",
      playerText: "Go.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(result).toMatchObject({
      status: "interrupted",
      lastFailureKind: kind,
      canRetry,
    });
    expect(
      await new PlayCallChain(new FileNativeWorldStore(root)).inspectWorld(
        worldId,
      ),
    ).toMatchObject({ lastFailureKind: kind, canRetry });
    expect(JSON.stringify({ result, records })).not.toMatch(
      /key-sentinel|token-sentinel|signature-sentinel/u,
    );
    expect(calls).toBe(firstHop ? 2 : 1);
    if (!canRetry) {
      await expect(
        chains.append({
          worldId,
          chainId: result.chainId,
          exchangeId: "retry",
          playerText: "",
          modelHost: host,
        }),
      ).rejects.toThrow(/fresh context/iu);
      expect(calls).toBe(firstHop ? 2 : 1);
    }
  },
);

test("Google 确定拒绝后的合法重试保留两次独立派发证据", async () => {
  const bodies: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2000,
    },
    (_url, init) => {
      if (typeof init?.body !== "string")
        throw new Error("Missing request body");
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1)
        return Promise.resolve(new Response("rejected", { status: 400 }));
      return Promise.resolve(
        new Response(
          googleText("Recovered.")
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId } = await createWorld(
    "google-hop-retry",
    undefined,
    host.binding(),
  );
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "hop-retry",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first).toMatchObject({ status: "interrupted", canRetry: true });
  const second = await chains.append({
    worldId,
    chainId: "hop-retry",
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
    resolvePrompt: () => {
      throw new Error("Retry must use its frozen request");
    },
  });
  expect(second.status).toBe("ready");
  expect(bodies[1]).toEqual(bodies[0]);
  expect(bodies[1]).toMatchObject({
    generation_config: {
      tool_choice: { allowed_tools: { mode: "validated" } },
    },
  });
  const wire = await worlds.playTimeline.readInitialEncoding(
    worldId,
    "hop-retry",
  );
  expect(wire?.googleHops).toMatchObject([
    { exchange: 1, attempt: 1, hop: 1, status: "rejected", httpStatus: 400 },
    { exchange: 1, attempt: 2, hop: 1, status: "completed", httpStatus: 200 },
  ]);
  const prefix = structuredClone(
    (await worlds.playTimeline.readCurrent(worldId))!.value,
  );
  prefix.chainId = "hop-retry-prefix";
  prefix.events = prefix.events.filter(
    (event) => event.kind !== "assistant" || event.attempt === 1,
  );
  await worlds.playTimeline.copyRetainedEncodings(worldId, "hop-retry", prefix);
  const copied = await worlds.playTimeline.readInitialEncoding(
    worldId,
    "hop-retry-prefix",
  );
  expect(copied?.googleHops).toMatchObject([
    { attempt: 1, status: "rejected" },
  ]);
});

test("Google 后置编码只保留两个运行并随分叉和归档恢复", async () => {
  const responses = [1, 2, 3].flatMap((n) => [
    googleSignedText(`Story ${n}`),
    googleTools([
      {
        id: `status-${n}`,
        name: "artifact_emit",
        arguments: { output: "status_bar", payload: { hp: n } },
      },
    ]),
    googleTools([
      {
        id: `options-${n}`,
        name: "artifact_emit",
        arguments: { output: "options", payload: { first: `Choice ${n}` } },
      },
    ]),
  ]);
  const { host, sent } = googleAuthoringHost(responses);
  const { worlds, root, worldId } = await createWorld(
    "google-preview-window",
    undefined,
    host.binding(),
  );
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  );
  const preset = followupPlayPreset();
  let view = await chains.start({
    worldId,
    chainId: "window",
    exchangeId: "one",
    playerText: "One",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  let secondHead = "";
  for (const n of [2, 3]) {
    view = await chains.append({
      worldId,
      chainId: "window",
      exchangeId: `send-${n}`,
      playerText: `Turn ${n}`,
      modelHost: host,
      resolvePrompt: () =>
        Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
    });
    if (n === 2) secondHead = view.parentHead;
  }
  const events = view.events.filter((event) => event.kind === "followup");
  expect(events).toHaveLength(6);
  const head = await worlds.currentHead(worldId);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  const detail = (id: number) =>
    runtime.handle({
      type: "play.timeline.detail",
      worldId,
      chainId: "window",
      eventId: id,
    });
  expect(await detail(events[0]!.id)).toMatchObject({
    result: { requestPreview: { status: "unavailable" } },
  });
  for (const event of events.slice(2))
    expect(await detail(event.id)).toMatchObject({
      result: {
        requestPreview: {
          status: "completed",
          wireRequest: {
            provider: "google_interactions",
            redactedProviderContinuation: true,
          },
        },
      },
    });
  const branch = await chains.deriveWorld({
    operationId: "window-fork",
    sourceWorldId: worldId,
    sourceHead: head,
    hostPresetId: "host-main",
  });
  const forkId = branch.world.worldId;
  const forkView = (await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(forkId))!;
  const forkEvent = forkView.events
    .filter((event) => event.kind === "followup")
    .at(-1)!;
  expect(
    await runtime.handle({
      type: "play.timeline.detail",
      worldId: forkId,
      chainId: forkView.chainId,
      eventId: forkEvent.id,
    }),
  ).toMatchObject({ result: { requestPreview: { status: "completed" } } });
  const oldFork = await chains.deriveWorld({
    operationId: "window-old-fork",
    sourceWorldId: worldId,
    sourceHead: secondHead,
    hostPresetId: "host-main",
  });
  const oldForkId = oldFork.world.worldId;
  const oldView = (await chains.inspectWorld(oldForkId))!;
  const forkTransport = googleAuthoringHost([
    googleText("Fork story"),
    googleTools([
      {
        id: "fork-status",
        name: "artifact_emit",
        arguments: { output: "status_bar", payload: { hp: 4 } },
      },
    ]),
    googleTools([
      {
        id: "fork-options",
        name: "artifact_emit",
        arguments: { output: "options", payload: { first: "Fork" } },
      },
    ]),
  ]);
  const newForkView = await chains.append({
    worldId: oldForkId,
    chainId: oldView.chainId,
    exchangeId: "fork-new",
    playerText: "FORK INPUT",
    modelHost: forkTransport.host,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
  });
  const newEvent = newForkView.events
    .filter((event) => event.kind === "followup")
    .at(-1)!;
  const newDetail = await worlds.playTimeline.readDetail(
    oldForkId,
    oldView.chainId,
    newEvent.id,
  );
  expect(newDetail).toMatchObject({ requestPreview: { status: "completed" } });
  expect(JSON.stringify(newDetail)).toContain("FORK INPUT");
  expect(JSON.stringify(newDetail)).not.toContain("Turn 3");
  expect(forkTransport.sent).toHaveLength(3);
  const source = archiveStores(root);
  await source.archives.initialize();
  await source.archives.exportWorld({ worldId, operationId: "window-export" });
  const targetRoot = await mkdtemp(join(tmpdir(), "google-window-import-"));
  roots.push(targetRoot);
  const target = archiveStores(targetRoot);
  await target.archives.initialize();
  const imported = await target.archives.importWorld({
    operationId: "window-import",
    ...(await target.archives.upload(
      createReadStream(
        join(root, "world-archives/exports/window-export/archive.zip"),
      ),
    )),
  });
  const importedId = imported.world.worldId;
  const importedView = (await target.chains.inspectWorld(importedId))!;
  const importedEvents = importedView.events.filter(
    (event) => event.kind === "followup",
  );
  expect(
    await target.worlds.playTimeline.readDetail(
      importedId,
      importedView.chainId,
      importedEvents[0]!.id,
    ),
  ).toMatchObject({ requestPreview: { status: "unavailable" } });
  expect(
    await target.worlds.playTimeline.readDetail(
      importedId,
      importedView.chainId,
      importedEvents.at(-1)!.id,
    ),
  ).toMatchObject({ requestPreview: { status: "completed" } });
  expect(await worlds.currentHead(worldId)).toBe(head);
  expect(sent).toHaveLength(9);
});

test.each([
  "orphan",
  "three-main",
  "corrupt",
  "unsafe-thought",
  "unsafe-signature",
  "unsafe-call",
  "unsafe-hop-header",
  "wrong-provider",
] as const)(
  "Google 后置编码清理中断及损坏不影响恢复与分叉归档：%s",
  async (fault) => {
    const responses = [1, 2, 3, 4].flatMap((n) => [
      googleText(`Story ${n}`),
      googleTools([
        {
          id: `status-${n}`,
          name: "artifact_emit",
          arguments: { output: "status_bar", payload: { hp: n } },
        },
      ]),
      googleTools([
        {
          id: `options-${n}`,
          name: "artifact_emit",
          arguments: { output: "options", payload: { first: `Choice ${n}` } },
        },
      ]),
    ]);
    const { host, sent } = googleAuthoringHost(responses);
    const { worlds, root, worldId } = await createWorld(
      `google-retention-${fault}`,
      undefined,
      host.binding(),
    );
    const preset = followupPlayPreset();
    const chains = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler(),
      new FileNativeArtifactStore(root),
    );
    let view = await chains.start({
      worldId,
      chainId: "retention",
      exchangeId: "one",
      playerText: "One",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
      modelHost: host,
    });
    const contextRoot = join(
      root,
      "worlds-file-native",
      worldId,
      "runtime",
      "play-contexts",
      createHash("sha256").update("retention").digest("hex"),
    );
    const oldNames = (await readdir(contextRoot)).filter((name) =>
      name.startsWith("followup-encoding-1-"),
    );
    expect(oldNames).toHaveLength(2);
    const oldSidecars = await Promise.all(
      oldNames.map((name) => readFile(join(contextRoot, name))),
    );
    const oldMain = await readFile(
      join(contextRoot, "initial-request-encoding.json"),
    );
    let secondHead = "";
    for (const n of [2, 3]) {
      view = await chains.append({
        worldId,
        chainId: "retention",
        exchangeId: `send-${n}`,
        playerText: `Turn ${n}`,
        modelHost: host,
        resolvePrompt: () =>
          Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
      });
      if (n === 2) secondHead = view.parentHead;
    }
    const events = view.events.filter((event) => event.kind === "followup");
    expect(events).toHaveLength(6);
    if (fault === "orphan" || fault === "three-main") {
      await Promise.all(
        oldNames.map((name, index) =>
          writeFile(join(contextRoot, name), oldSidecars[index]!),
        ),
      );
      if (fault === "three-main")
        await writeFile(
          join(contextRoot, "initial-request-encoding.json"),
          oldMain,
        );
    } else {
      const name = `followup-encoding-2-${createHash("sha256").update("status").digest("hex")}.json`;
      const path = join(contextRoot, name);
      if (fault === "corrupt") await writeFile(path, "{broken json");
      else {
        const unsafe = JSON.parse(await readFile(path, "utf8")) as {
          provider: string;
          body: { input: unknown[] };
        };
        if (fault === "wrong-provider") unsafe.provider = "anthropic_messages";
        else if (fault === "unsafe-hop-header") {
          const nested = unsafe as typeof unsafe & { googleHops: unknown[] };
          nested.googleHops = [
            {
              exchange: 1,
              attempt: 1,
              hop: 1,
              tokenSupplied: false,
              status: "completed",
              request: {
                ...structuredClone(unsafe),
                headerNames: ["synthetic-private-signature"],
              },
            },
          ];
        } else if (fault === "unsafe-thought")
          unsafe.body.input.push({
            type: "thought",
            signature: "synthetic-private-signature",
          });
        else if (fault === "unsafe-call")
          unsafe.body.input.push({
            type: "function_call",
            id: "unredacted",
            name: "artifact_emit",
            arguments: { output: "private" },
          });
        else
          unsafe.body.input.push({
            type: "model_output",
            content: [{ type: "text", text: "unredacted" }],
            signature: "synthetic-private-signature",
          });
        await writeFile(path, JSON.stringify(unsafe));
      }
    }
    const head = await worlds.currentHead(worldId);
    const cold = new FileNativeWorldStore(root);
    const detail = (id: number) =>
      cold.playTimeline.readDetail(worldId, "retention", id);
    expect(
      await cold.playTimeline.readInitialEncoding(worldId, "retention", 1),
    ).toBeNull();
    expect(await detail(events[0]!.id)).toMatchObject({
      requestPreview: { status: "unavailable" },
    });
    expect(await detail(events[2]!.id)).toMatchObject({
      requestPreview: {
        status:
          fault === "orphan" || fault === "three-main"
            ? "completed"
            : "unavailable",
      },
    });
    expect(await detail(events[4]!.id)).toMatchObject({
      requestPreview: { status: "completed" },
    });
    expect(await detail(events[5]!.id)).toMatchObject({
      requestPreview: { status: "completed" },
    });
    expect(await cold.currentHead(worldId)).toBe(head);
    const branch = await chains.deriveWorld({
      operationId: `fork-${fault}`,
      sourceWorldId: worldId,
      sourceHead: head,
      hostPresetId: "host-main",
    });
    const forkView = (await new PlayCallChain(
      new FileNativeWorldStore(root),
    ).inspectWorld(branch.world.worldId))!;
    const forkEvents = forkView.events.filter(
      (event) => event.kind === "followup",
    );
    expect(forkEvents).toHaveLength(4);
    expect(
      await cold.playTimeline.readDetail(
        branch.world.worldId,
        forkView.chainId,
        forkEvents[0]!.id,
      ),
    ).toMatchObject({ requestPreview: { status: "unavailable" } });
    expect(
      await cold.playTimeline.readDetail(
        branch.world.worldId,
        forkView.chainId,
        forkEvents[3]!.id,
      ),
    ).toMatchObject({ requestPreview: { status: "completed" } });
    if (fault !== "orphan" && fault !== "three-main")
      expect(
        await cold.playTimeline.readDetail(
          branch.world.worldId,
          forkView.chainId,
          forkEvents[2]!.id,
        ),
      ).toMatchObject({ requestPreview: { status: "unavailable" } });
    if (fault === "orphan" || fault === "three-main") {
      const earlier = await chains.deriveWorld({
        operationId: `earlier-${fault}`,
        sourceWorldId: worldId,
        sourceHead: secondHead,
        hostPresetId: "host-main",
      });
      const earlierView = (await new PlayCallChain(
        new FileNativeWorldStore(root),
      ).inspectWorld(earlier.world.worldId))!;
      const earlierEvent = earlierView.events.find(
        (event) => event.kind === "followup",
      )!;
      expect(
        await cold.playTimeline.readDetail(
          earlier.world.worldId,
          earlierView.chainId,
          earlierEvent.id,
        ),
      ).toMatchObject({ requestPreview: { status: "unavailable" } });
    }
    const source = archiveStores(root);
    await source.archives.initialize();
    await source.archives.exportWorld({
      worldId,
      operationId: `export-${fault}`,
    });
    const targetRoot = await mkdtemp(
      join(tmpdir(), "google-retention-import-"),
    );
    roots.push(targetRoot);
    const target = archiveStores(targetRoot);
    await target.archives.initialize();
    const imported = await target.archives.importWorld({
      operationId: `import-${fault}`,
      ...(await target.archives.upload(
        createReadStream(
          join(root, `world-archives/exports/export-${fault}/archive.zip`),
        ),
      )),
    });
    const importedView = (await target.chains.inspectWorld(
      imported.world.worldId,
    ))!;
    const importedEvents = importedView.events.filter(
      (event) => event.kind === "followup",
    );
    expect(
      await target.worlds.playTimeline.readDetail(
        imported.world.worldId,
        importedView.chainId,
        importedEvents[0]!.id,
      ),
    ).toMatchObject({ requestPreview: { status: "unavailable" } });
    expect(
      await target.worlds.playTimeline.readDetail(
        imported.world.worldId,
        importedView.chainId,
        importedEvents[3]!.id,
      ),
    ).toMatchObject({ requestPreview: { status: "completed" } });
    if (fault !== "orphan" && fault !== "three-main")
      expect(
        await target.worlds.playTimeline.readDetail(
          imported.world.worldId,
          importedView.chainId,
          importedEvents[2]!.id,
        ),
      ).toMatchObject({ requestPreview: { status: "unavailable" } });
    expect(sent).toHaveLength(9);
    await new PlayCallChain(
      cold,
      new FileNativePromptCompiler(),
      new FileNativeArtifactStore(root),
    ).append({
      worldId,
      chainId: "retention",
      exchangeId: "send-4",
      playerText: "Turn 4",
      modelHost: host,
      resolvePrompt: () =>
        Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
    });
    const names = await readdir(contextRoot);
    for (const name of oldNames) expect(names).not.toContain(name);
    expect(names).not.toContain("initial-request-encoding.json");
    expect(await detail(events[2]!.id)).toMatchObject({
      requestPreview: { status: "unavailable" },
    });
    expect(await detail(events[5]!.id)).toMatchObject({
      requestPreview: { status: "completed" },
    });
    expect(sent).toHaveLength(12);
  },
);

test("Google 空输入续写的后置编码按新运行保存", async () => {
  const { host, sent } = googleAuthoringHost([
    googleText("First story."),
    googleTools([
      {
        id: "first-status",
        name: "artifact_emit",
        arguments: { output: "status_bar", payload: { hp: 9 } },
      },
    ]),
    googleTools([
      {
        id: "first-options",
        name: "artifact_emit",
        arguments: { output: "options", payload: { first: "Go" } },
      },
    ]),
    googleText("Continued story."),
    googleTools([
      {
        id: "next-status",
        name: "artifact_emit",
        arguments: { output: "status_bar", payload: { hp: 8 } },
      },
    ]),
    googleTools([
      {
        id: "next-options",
        name: "artifact_emit",
        arguments: { output: "options", payload: { first: "Return" } },
      },
    ]),
  ]);
  const { worlds, root, worldId } = await createWorld(
    "google-empty-preview",
    undefined,
    host.binding(),
  );
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  );
  const preset = followupPlayPreset();
  await chains.start({
    worldId,
    chainId: "empty-preview",
    exchangeId: "one",
    playerText: "Go",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  const view = await chains.append({
    worldId,
    chainId: "empty-preview",
    exchangeId: "two",
    playerText: "",
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
  });
  const events = view.events.filter((event) => event.kind === "followup");
  expect(events).toHaveLength(4);
  for (const event of events)
    expect(
      await worlds.playTimeline.readDetail(worldId, "empty-preview", event.id),
    ).toMatchObject({ requestPreview: { status: "completed" } });
  expect(sent).toHaveLength(6);
  expect(sent[3]!.generation_config).toEqual(sent[0]!.generation_config);
  expect(sent[3]!.generation_config).toMatchObject({
    tool_choice: { allowed_tools: { mode: "validated" } },
  });
});

test.each([
  ["continue_context", false],
  ["fresh_context", false],
  ["continue_context", true],
  ["fresh_context", true],
] as const)(
  "Google 修改玩家消息保留旧请求编码且不保留未来：%s，复制故障：%s",
  async (continuation, copyFails) => {
    const responses = [1, 2].flatMap((n) => [
      googleText(`Story ${n}`),
      googleTools([
        {
          id: `status-${n}`,
          name: "artifact_emit",
          arguments: { output: "status_bar", payload: { hp: n } },
        },
      ]),
      googleTools([
        {
          id: `options-${n}`,
          name: "artifact_emit",
          arguments: { output: "options", payload: { first: `Choice ${n}` } },
        },
      ]),
    ]);
    const { host } = googleAuthoringHost(responses);
    const { worlds, root, worldId } = await createWorld(
      `google-revise-${continuation}`,
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler(),
      new FileNativeArtifactStore(root),
    );
    const preset = followupPlayPreset();
    await chains.start({
      worldId,
      chainId: "revision",
      exchangeId: "one",
      playerText: "First",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
      modelHost: host,
    });
    const view = await chains.append({
      worldId,
      chainId: "revision",
      exchangeId: "two",
      playerText: "Discard this",
      modelHost: host,
      resolvePrompt: () =>
        Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
    });
    const player = view.events.findLast((event) => event.kind === "player")!;
    const copySpy = copyFails
      ? vi
          .spyOn(worlds.playTimeline, "copyRetainedEncodings")
          .mockRejectedValueOnce(new Error("diagnostic storage unavailable"))
      : undefined;
    await chains.revisePlayer({
      worldId,
      chainId: "revision",
      eventId: player.id,
      operationId: `revision-${continuation}`,
      replacementExchangeId: "replacement",
      replacementText: "Changed",
      ...(continuation === "fresh_context"
        ? {
            continuation,
            freshContext: {
              hostBinding: hostBinding(),
              playPreset: preset,
              modelBinding: host.binding(),
            },
          }
        : { continuation }),
    });
    copySpy?.mockRestore();
    const cold = new FileNativeWorldStore(root);
    expect(
      (await cold.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toContain("Changed");
    const page = await cold.playTimeline.readPage(worldId, 100);
    const retained = page.items.filter(
      (item) => item.kind === "event" && item.event.kind === "followup",
    );
    expect(retained).toHaveLength(2);
    for (const item of retained)
      if (item.kind === "event") {
        const detail = await cold.playTimeline.readDetail(
          worldId,
          item.chainId,
          item.event.id,
        );
        expect(detail).toMatchObject({
          requestPreview: { status: copyFails ? "unavailable" : "completed" },
        });
        expect(JSON.stringify(detail)).not.toContain("Discard this");
      }
  },
);

test.each(["provider failure", "missing required output"] as const)(
  "Google 后置失败保留剧情并继续派发后续请求（%s）",
  async (failure) => {
    const { host, sent } = googleAuthoringHost([
      googleText("Story committed."),
      failure === "provider failure"
        ? [
            {
              event_type: "interaction.completed",
              interaction: { status: "failed" },
            },
          ]
        : googleTools([
            {
              id: "status",
              name: "artifact_emit",
              arguments: { output: "status_bar", payload: { hp: 9 } },
            },
          ]),
      googleTools([
        {
          id: "options",
          name: "artifact_emit",
          arguments: { output: "options", payload: { first: "Continue" } },
        },
      ]),
    ]);
    const { worlds, root, worldId } = await createWorld(
      "google-followup-failure",
      undefined,
      host.binding(),
    );
    const artifacts = new FileNativeArtifactStore(root);
    const compiler = new FileNativePromptCompiler();
    if (failure === "missing required output") {
      const compile = compiler.compilePlayCallChain.bind(compiler);
      vi.spyOn(compiler, "compilePlayCallChain").mockImplementation(
        (...args) => {
          const compilation = compile(...args);
          // Released snapshots could have frozen only the main-chain tools.
          compilation.bootstrap.toolUniverse = compilation.bootstrap.tools;
          compilation.toolUniverse = compilation.bootstrap.tools;
          return compilation;
        },
      );
    }
    const view = await new PlayCallChain(worlds, compiler, artifacts).start({
      worldId,
      chainId: "failure",
      exchangeId: "first",
      playerText: "Go.",
      hostBinding: hostBinding(),
      playPreset: followupPlayPreset(true),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(view.status).toBe("ready");
    expect(sent).toHaveLength(3);
    const artifactTools = ["artifact_emit", "artifact_clear"];
    expect(sent[1]!.generation_config).toMatchObject({
      tool_choice: { allowed_tools: { mode: "any", tools: artifactTools } },
    });
    if (failure === "missing required output") {
      expect(
        (sent[1]!.tools as { name: string }[]).map(({ name }) => name),
      ).toEqual(artifactTools);
    }
    expect(
      view.events.filter((event) => event.kind === "followup"),
    ).toMatchObject([
      {
        followupId: "status",
        failure:
          failure === "provider failure"
            ? "Google Interactions request outcome could not be confirmed"
            : "Follow-up request status did not submit required artifacts: other",
      },
      { followupId: "options", toolCalls: [{ callId: "options", ok: true }] },
    ]);
    expect(
      (await artifacts.readActiveProjection(worldId)).map(
        ({ output }) => output,
      ),
    ).toEqual(
      failure === "provider failure" ? ["options"] : ["status_bar", "options"],
    );
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toContain("Story committed.");
  },
);

function googlePendingFollowup() {
  const started = Promise.withResolvers<void>();
  let count = 0;
  let signal: AbortSignal | null | undefined;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic",
      modelId: "manual-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    },
    (_url, options) => {
      count++;
      if (count === 1)
        return Promise.resolve(
          new Response(
            googleText("Story committed.")
              .map((event) => `data: ${JSON.stringify(event)}\n\n`)
              .join(""),
            { headers: { "content-type": "text/event-stream" } },
          ),
        );
      signal = options?.signal;
      started.resolve();
      return new Promise((_resolve, reject) =>
        signal?.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        ),
      );
    },
  );
  return { host, started, count: () => count, signal: () => signal };
}

test("Google 后置取消中止当前传输且不派发剩余请求", async () => {
  const transport = googlePendingFollowup();
  const { host, started } = transport;
  const { worlds, root, worldId } = await createWorld(
    "google-followup-cancel",
    undefined,
    host.binding(),
  );
  const artifacts = new FileNativeArtifactStore(root);
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  const running = chains.start({
    worldId,
    chainId: "cancel",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  await Promise.race([
    started.promise,
    running.then(() => {
      throw new Error("Follow-up was not dispatched");
    }),
  ]);
  const head = await worlds.currentHead(worldId);
  expect(
    chains.cancel({ worldId, chainId: "cancel", exchangeId: "first" }),
  ).toEqual({ outcome: "cancellation_requested" });
  expect(transport.signal()?.aborted).toBe(true);
  const view = await running;
  expect(view.status).toBe("ready");
  const cancelled = view.events.find((event) => event.kind === "followup")!;
  expect(
    await worlds.playTimeline.readDetail(worldId, "cancel", cancelled.id),
  ).toMatchObject({ requestPreview: { status: "cancelled" } });
  expect(transport.count()).toBe(2);
  expect(await worlds.currentHead(worldId)).toBe(head);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toContain("Story committed.");
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
});

test("Google 世界扩展关闭中止在途请求并跳过关闭的后续请求", async () => {
  const transport = googlePendingFollowup();
  const { host, started } = transport;
  const { worlds, root, worldId } = await createWorld(
    "google-extension-close",
    undefined,
    host.binding(),
  );
  const artifacts = new FileNativeArtifactStore(root);
  const preset = followupPlayPreset();
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  const running = chains.start({
    worldId,
    chainId: "extension",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  await Promise.race([
    started.promise,
    running.then(() => {
      throw new Error("Follow-up was not dispatched");
    }),
  ]);
  const head = await worlds.currentHead(worldId);
  const firstKey = `preset:${preset.id}:request:status`;
  const secondKey = `preset:${preset.id}:request:options`;
  await worlds.extensionControls(worldId, preset, "en", {
    key: secondKey,
    value: "off",
  });
  await worlds.extensionControls(worldId, preset, "en", {
    key: firstKey,
    value: "off",
  });
  expect(transport.signal()?.aborted).toBe(true);
  expect((await running).status).toBe("ready");
  expect(transport.count()).toBe(2);
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
  await worlds.extensionControls(worldId, preset, "en", {
    key: firstKey,
    value: "on",
  });
  await worlds.extensionControls(worldId, preset, "en", {
    key: secondKey,
    value: "on",
  });
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
  expect(transport.count()).toBe(2);
  expect(await worlds.currentHead(worldId)).toBe(head);
});

test("Google 扩展关闭后迟到响应仅留诊断", async () => {
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<Response>();
  let calls = 0;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic",
      modelId: "manual-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    },
    () => {
      calls++;
      if (calls === 1)
        return Promise.resolve(
          new Response(
            googleText("Story committed.")
              .map((event) => `data: ${JSON.stringify(event)}\n\n`)
              .join(""),
            { headers: { "content-type": "text/event-stream" } },
          ),
        );
      started.resolve();
      return late.promise;
    },
  );
  const { worlds, root, worldId } = await createWorld(
    "google-extension-late",
    undefined,
    host.binding(),
  );
  const artifacts = new FileNativeArtifactStore(root);
  const preset = followupPlayPreset();
  preset.definition.followups = preset.definition.followups.slice(0, 1);
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  const running = chains.start({
    worldId,
    chainId: "late",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  await Promise.race([
    started.promise,
    running.then(() => {
      throw new Error("Follow-up was not dispatched");
    }),
  ]);
  const head = await worlds.currentHead(worldId);
  const key = `preset:${preset.id}:request:status`;
  await worlds.extensionControls(worldId, preset, "en", { key, value: "off" });
  await worlds.extensionControls(worldId, preset, "en", { key, value: "on" });
  const events = googleTools([
    {
      id: "late-call",
      name: "artifact_emit",
      arguments: { output: "status_bar", payload: { hp: 42 } },
    },
  ]);
  late.resolve(
    new Response(
      events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  const view = await running;
  expect(view.status).toBe("ready");
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  expect(
    (await runtime.handle({ type: "artifacts.debug", worldId })).result,
  ).toEqual(
    expect.arrayContaining([expect.objectContaining({ payload: { hp: 42 } })]),
  );
  expect(await worlds.currentHead(worldId)).toBe(head);
  expect(calls).toBe(2);
});

test.each([
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
] as const)("%s 后置预览在无法遮蔽原生续传时不展示", async (provider) => {
  const binding = { ...modelBinding(), provider };
  const scripted = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        text: "Story",
        reasoningContent: "opaque-continuation-secret",
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "panel",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 9 } },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "options",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "Go" } },
          },
        ],
      },
    ],
  });
  const previewAuthoringRequest = vi.fn(() => {
    throw new Error("unsafe preview must not be called");
  });
  const host: ModelHost = {
    binding: () => binding,
    exchange: (request, observer) => scripted.exchange(request, observer),
    previewAuthoringRequest,
  };
  const { worlds, root, worldId } = await createWorld(
    `old-preview-${provider}`,
    undefined,
    binding,
  );
  const view = await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  ).start({
    worldId,
    chainId: "old-preview",
    exchangeId: "first",
    playerText: "Go",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: binding,
    modelHost: host,
  });
  expect(scripted.requests).toHaveLength(3);
  const encoder = new FileNativeModelHost({
    provider,
    baseUrl: "https://provider.invalid/v1",
    apiKey: "secret",
    modelId: "model",
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 8_192,
  });
  const bodies = scripted.requests.map(
    (request) =>
      encoder.previewRequest(request).body as Record<string, unknown>,
  );
  expect(bodies[1]!.tools).toEqual(bodies[0]!.tools);
  expect(bodies[2]!.tools).toEqual(bodies[0]!.tools);
  if (provider === "openai_responses") {
    expect(bodies[0]!.tool_choice).toMatchObject({ type: "allowed_tools" });
    expect(bodies[1]!.tool_choice).toMatchObject({
      type: "allowed_tools",
      tools: [
        { type: "function", name: "artifact_emit" },
        { type: "function", name: "artifact_clear" },
      ],
    });
  }
  expect(JSON.stringify(scripted.requests[1])).toContain(
    "opaque-continuation-secret",
  );
  expect(previewAuthoringRequest).not.toHaveBeenCalled();
  const event = view.events.find((entry) => entry.kind === "followup")!;
  const detail = await worlds.playTimeline.readDetail(
    worldId,
    "old-preview",
    event.id,
  );
  expect(detail).toMatchObject({ requestPreview: { status: "unavailable" } });
  expect(JSON.stringify(detail)).not.toContain("opaque-continuation-secret");
});

test("Google 合成传输完成游玩工具循环并冷重载原生上下文", async () => {
  const sent: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Missing request body");
      sent.push(JSON.parse(options.body) as unknown);
      const events =
        sent.length === 1 || sent.length === 3
          ? [
              {
                event_type: "step.start",
                index: 0,
                step: {
                  type: "thought",
                  summary: [],
                  opaque: { nested: ["keep", 7] },
                },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "thought_signature", signature: "synthetic" },
              },
              { event_type: "step.stop", index: 0 },
              {
                event_type: "step.start",
                index: 1,
                step: {
                  type: "function_call",
                  id: "read-1",
                  name: "context_read",
                  arguments: {},
                  extension: { marker: "first call" },
                },
              },
              {
                event_type: "step.delta",
                index: 1,
                delta: {
                  type: "arguments_delta",
                  arguments: '{"documents":["@current-situation"]}',
                },
              },
              { event_type: "step.stop", index: 1 },
              {
                event_type: "step.start",
                index: 2,
                step: {
                  type: "function_call",
                  id: "read-2",
                  name: "context_read",
                  arguments: {},
                },
              },
              {
                event_type: "step.delta",
                index: 2,
                delta: {
                  type: "arguments_delta",
                  arguments: '{"documents":["@current-situation"]}',
                },
              },
              { event_type: "step.stop", index: 2 },
              {
                event_type: "step.start",
                index: 3,
                step: { type: "model_output" },
              },
              {
                event_type: "step.delta",
                index: 3,
                delta: { type: "text", text: "中间诊断文字" },
              },
              { event_type: "step.stop", index: 3 },
              {
                event_type: "interaction.completed",
                interaction: { status: "requires_action" },
              },
            ]
          : [
              {
                event_type: "step.start",
                index: 0,
                step: { type: "model_output" },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "text", text: "门缓缓打开。" },
              },
              { event_type: "step.stop", index: 0 },
              {
                event_type: "interaction.completed",
                interaction: { status: "completed" },
              },
            ];
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-synthetic",
    undefined,
    host.binding(),
  );
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(result.status).toBe("ready");
  expect(result.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "read-1",
      ok: true,
    }),
  );
  expect(sent).toHaveLength(2);
  expect(result.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "read-2",
      ok: true,
    }),
  );
  expect(
    (await worlds.playTimeline.readInitialEncoding(worldId, "google"))?.body,
  ).toEqual(sent[0]);
  expect(JSON.stringify(sent[1])).toContain('"signature":"synthetic"');
  expect(JSON.stringify(sent[1])).toContain('"call_id":"read-1"');
  expect(JSON.stringify(sent[1])).toContain('"call_id":"read-2"');
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).not.toContain("中间诊断文字");
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toContain("门缓缓打开。");
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "ready",
  });
  const updatedPreset = playPreset();
  updatedPreset.revision = "google-updated";
  updatedPreset.definition.playPrompts!.unshift({
    kind: "user",
    id: "new-rule",
    name: "New rule",
    enabled: true,
    body: "下一轮新预设",
  });
  const next = await restarted.append({
    worldId,
    chainId: "google",
    exchangeId: "next",
    playerText: "继续。",
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: updatedPreset,
      }),
  });
  expect(next.status).toBe("ready");
  expect(sent).toHaveLength(4);
  expect(
    next.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "read-1",
    ),
  ).toHaveLength(2);
  expect(JSON.stringify(sent[1])).not.toContain("下一轮新预设");
  expect(JSON.stringify(sent[2])).toContain("下一轮新预设");
  expect(JSON.stringify(sent[2])).toContain('"signature":"synthetic"');
  const input = (sent[2] as { input: unknown[] }).input;
  const thoughtIndex = input.findIndex((item) =>
    JSON.stringify(item).includes('"signature":"synthetic"'),
  );
  expect(input.slice(thoughtIndex, thoughtIndex + 6)).toEqual([
    {
      type: "thought",
      summary: [],
      opaque: { nested: ["keep", 7] },
      signature: "synthetic",
    },
    {
      type: "function_call",
      id: "read-1",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
      extension: { marker: "first call" },
    },
    {
      type: "function_call",
      id: "read-2",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    { type: "model_output", content: [{ type: "text", text: "中间诊断文字" }] },
    expect.objectContaining({ type: "function_result", call_id: "read-1" }),
    expect.objectContaining({ type: "function_result", call_id: "read-2" }),
  ]);
});

test.each([
  "failed",
  "cancelled",
  "incomplete",
  "blocked",
  "requires_continuation",
  "missing",
  "duplicate",
])("Google %s 终态不执行工具或提交部分叙事", async (status) => {
  let dispatches = 0;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    () => {
      dispatches++;
      const events = [
        { event_type: "step.start", index: 0, step: { type: "model_output" } },
        {
          event_type: "step.delta",
          index: 0,
          delta: { type: "text", text: "不完整的故事" },
        },
        { event_type: "step.stop", index: 0 },
        {
          event_type: "step.start",
          index: 1,
          step: {
            type: "function_call",
            id: "bad-write",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "不得提交",
                    },
                  ],
                },
              ],
            },
          },
        },
        { event_type: "step.stop", index: 1 },
        ...(status === "missing"
          ? []
          : [
              {
                event_type: "interaction.completed",
                interaction: {
                  status: status === "duplicate" ? "requires_action" : status,
                },
              },
            ]),
        ...(status === "duplicate"
          ? [
              {
                event_type: "interaction.completed",
                interaction: { status: "requires_action" },
              },
            ]
          : []),
      ];
      return Promise.resolve(
        new Response(
          `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    `google-terminal-${status}`,
    undefined,
    host.binding(),
  );
  const before = await worlds.recoverEndpoint(worldId);
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: `google-${status}`,
    exchangeId: "first",
    playerText: "继续。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(result).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailureKind: "outcome_unknown",
  });
  expect(result.events.some((event) => event.kind === "tool_result")).toBe(
    false,
  );
  const coldWorlds = new FileNativeWorldStore(root);
  const after = await coldWorlds.recoverEndpoint(worldId);
  expect(after.state).toEqual(before.state);
  expect(JSON.stringify(after.history)).not.toContain("不完整的故事");
  expect(
    await new PlayCallChain(coldWorlds).inspectWorld(worldId),
  ).toMatchObject({ status: "interrupted", canRetry: true });
  expect(dispatches).toBe(1);
});

test.each(["cancel", "disconnect"])(
  "Google 派发后%s可以重发且不提交片段",
  async (failure) => {
    let dispatches = 0;
    let fetchSignal: AbortSignal | null | undefined;
    const host = new FileNativeModelHost(
      {
        provider: "google_interactions",
        baseUrl: "https://provider.invalid/v1beta",
        apiKey: "synthetic-secret",
        modelId: "manual-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 2_000,
      },
      (_url, options) => {
        dispatches++;
        fetchSignal = options?.signal;
        if (failure === "cancel")
          return new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("cancelled", "AbortError")),
              { once: true },
            );
          });
        const fragment = new TextEncoder().encode(
          [
            {
              event_type: "step.start",
              index: 0,
              step: { type: "model_output" },
            },
            {
              event_type: "step.delta",
              index: 0,
              delta: { type: "text", text: "断流片段" },
            },
          ]
            .map((event) => `data: ${JSON.stringify(event)}\n\n`)
            .join(""),
        );
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(fragment);
              },
              pull(controller) {
                controller.error(new Error("synthetic disconnect"));
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
        );
      },
    );
    const { worlds, worldId, root } = await createWorld(
      `google-${failure}`,
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const running = chains.start({
      worldId,
      chainId: `google-${failure}`,
      exchangeId: "first",
      playerText: "继续。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    if (failure === "cancel") {
      await vi.waitFor(() => expect(dispatches).toBe(1));
      expect(
        chains.cancel({
          worldId,
          chainId: `google-${failure}`,
          exchangeId: "first",
        }),
      ).toEqual({ outcome: "cancellation_requested" });
      expect(fetchSignal?.aborted).toBe(true);
    }
    const result = await running;
    expect(result).toMatchObject({ status: "interrupted", canRetry: true });
    if (failure === "disconnect") {
      expect(result.lastFailureKind).toBe("outcome_unknown");
      expect(
        result.events.findLast((event) => event.kind === "assistant"),
      ).toMatchObject({ status: "interrupted", text: "断流片段" });
    }
    const coldWorlds = new FileNativeWorldStore(root);
    expect(
      await new PlayCallChain(coldWorlds).inspectWorld(worldId),
    ).toMatchObject({ status: "interrupted", canRetry: true });
    expect(
      JSON.stringify((await coldWorlds.recoverEndpoint(worldId)).history),
    ).not.toContain("断流片段");
    expect(dispatches).toBe(1);
  },
);

test("Google 已提交正文在后续结算故障后仍是完成状态", async () => {
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    () => {
      const events = [
        { event_type: "step.start", index: 0, step: { type: "model_output" } },
        {
          event_type: "step.delta",
          index: 0,
          delta: { type: "text", text: "已提交正文" },
        },
        { event_type: "step.stop", index: 0 },
        {
          event_type: "interaction.completed",
          interaction: { status: "completed" },
        },
      ];
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-after-settlement",
    undefined,
    host.binding(),
  );
  const original = worlds.playAdvances.markSettled.bind(worlds.playAdvances);
  let failed = false;
  vi.spyOn(worlds.playAdvances, "markSettled").mockImplementation(
    async (advance) => {
      await original(advance);
      if (advance.advanceKind === "response" && !failed) {
        failed = true;
        throw new Error("synthetic post-settlement failure");
      }
    },
  );
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-after-settlement",
    exchangeId: "first",
    playerText: "继续。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(result).toMatchObject({ status: "interrupted", canRetry: false });
  expect(
    result.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({ status: "completed", text: "已提交正文" });
  const coldWorlds = new FileNativeWorldStore(root);
  const cold = await new PlayCallChain(coldWorlds).inspectWorld(worldId);
  expect(
    cold?.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({
    status: "completed",
    text: "已提交正文",
    responseKind: "narrative",
    generationStart: { trigger: "player", parentHead: "genesis" },
  });
  expect(
    (await coldWorlds.recoverEndpoint(worldId)).history.filter(
      ({ exactText }) => exactText === "已提交正文",
    ),
  ).toHaveLength(1);
});

test.each(["en", "zh-CN"] as const)(
  "Google 同一发送重复工具响应不会再次修改世界（%s）",
  async (locale) => {
    const wireBodies: string[] = [];
    let dispatches = 0;
    const host = new FileNativeModelHost(
      {
        provider: "google_interactions",
        baseUrl: "https://provider.invalid/v1beta",
        apiKey: "synthetic-secret",
        modelId: "manual-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 2_000,
      },
      (_url, init) => {
        if (typeof init?.body !== "string")
          throw new Error("Expected JSON request body");
        wireBodies.push(init.body);
        dispatches++;
        const events =
          dispatches < 3
            ? [
                ...(dispatches === 2
                  ? [
                      {
                        event_type: "step.start",
                        index: 0,
                        step: { type: "model_output" },
                      },
                      {
                        event_type: "step.delta",
                        index: 0,
                        delta: { type: "text", text: "重复响应片段" },
                      },
                      { event_type: "step.stop", index: 0 },
                    ]
                  : []),
                {
                  event_type: "step.start",
                  index: dispatches === 2 ? 1 : 0,
                  step: {
                    type: "function_call",
                    id: "append-once",
                    name: "world_patch",
                    arguments: {
                      documents: [
                        {
                          target: "@current-situation",
                          edits: [
                            {
                              op: "append",
                              path: ["markers"],
                              value: "only-once",
                            },
                          ],
                        },
                      ],
                    },
                  },
                },
                { event_type: "step.stop", index: dispatches === 2 ? 1 : 0 },
                {
                  event_type: "interaction.completed",
                  interaction: { status: "requires_action" },
                },
              ]
            : [
                {
                  event_type: "step.start",
                  index: 0,
                  step: { type: "model_output" },
                },
                {
                  event_type: "step.delta",
                  index: 0,
                  delta: { type: "text", text: "纠正后的正文" },
                },
                { event_type: "step.stop", index: 0 },
                {
                  event_type: "interaction.completed",
                  interaction: { status: "completed" },
                },
              ];
        return Promise.resolve(
          new Response(
            events
              .map((event) => `data: ${JSON.stringify(event)}\n\n`)
              .join(""),
            { headers: { "content-type": "text/event-stream" } },
          ),
        );
      },
    );
    const files = worldFiles().map((file) =>
      file.path === "world/current-situation.yaml"
        ? { ...file, contents: `${file.contents}markers: []\n` }
        : file,
    );
    const { worlds, worldId, root } = await createWorld(
      "google-duplicate-tool",
      files,
      host.binding(),
    );
    const result = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId: "google-duplicate-tool",
      exchangeId: "first",
      playerText: "继续。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(result).toMatchObject({
      status: "ready",
      canRetry: false,
    });
    expect(
      result.events.filter(
        (event) =>
          event.kind === "tool_result" && event.callId === "append-once",
      ),
    ).toHaveLength(1);
    expect(
      result.events.find(
        (event) => event.kind === "assistant" && event.status === "interrupted",
      ),
    ).toBeUndefined();
    const cold = await new PlayCallChain(
      new FileNativeWorldStore(root),
    ).inspectWorld(worldId);
    expect(
      cold?.events.find(
        (event) => event.kind === "assistant" && event.status === "interrupted",
      ),
    ).toBeUndefined();
    const endpoint = await new FileNativeWorldStore(root).recoverEndpoint(
      worldId,
    );
    expect(JSON.stringify(endpoint.state).match(/only-once/g)).toHaveLength(1);
    expect(JSON.stringify(endpoint.history)).toContain("纠正后的正文");
    expect(JSON.stringify(endpoint.history)).not.toContain("重复响应片段");
    expect(dispatches).toBe(3);
    const receipt =
      locale === "zh-CN"
        ? "@current-situation 写入成功"
        : "@current-situation write succeeded";
    expect(wireBodies[1]).toContain(receipt);
    expect(wireBodies[2]).toContain(receipt);
    expect(wireBodies[2]).toContain(
      locale === "zh-CN"
        ? "本轮已有同一工具调用 ID 的结算结果"
        : "A tool-call ID already has a settled result",
    );
  },
);

test("Google 工具顺序结算后遇到未完成续接不重放或提交半响应", async () => {
  const calls = [
    {
      id: "read",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    {
      id: "write",
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "set", path: ["情况"], value: "已提交的变化" }],
          },
        ],
      },
    },
    {
      id: "bad",
      name: "world_patch",
      arguments: { documents: [{ target: "@missing", edits: [] }] },
    },
  ];
  const requestBodies: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Missing request body");
      requestBodies.push(JSON.parse(options.body) as unknown);
      const events =
        requestBodies.length === 1
          ? [
              {
                event_type: "step.start",
                index: 0,
                step: { type: "model_output", extension: { order: [3, 1] } },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "text", text: "诊断文字" },
              },
              { event_type: "step.stop", index: 0 },
              ...calls.flatMap((call, index) => [
                {
                  event_type: "step.start",
                  index: index + 1,
                  step: {
                    type: "function_call",
                    ...call,
                    extension: { original: index },
                  },
                },
                { event_type: "step.stop", index: index + 1 },
              ]),
              {
                event_type: "interaction.completed",
                interaction: { status: "requires_action" },
              },
            ]
          : [
              {
                event_type: "step.start",
                index: 0,
                step: { type: "model_output" },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "text", text: "不得提交的部分故事" },
              },
              { event_type: "step.stop", index: 0 },
              {
                event_type: "interaction.completed",
                interaction: {
                  status: "requires_continuation",
                  continuation_token: "synthetic",
                },
              },
            ];
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-tool-incomplete",
    undefined,
    host.binding(),
  );
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-tool-incomplete",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(result).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailureKind: "outcome_unknown",
  });
  expect(
    result.events
      .filter((event) => event.kind === "tool_result")
      .map((event) => event.kind === "tool_result" && [event.callId, event.ok]),
  ).toEqual([
    ["read", true],
    ["write", true],
    ["bad", false],
  ]);
  const coldWorlds = new FileNativeWorldStore(root);
  const endpoint = await coldWorlds.recoverEndpoint(worldId);
  expect(JSON.stringify(endpoint.state)).toContain("已提交的变化");
  expect(JSON.stringify(endpoint.history)).not.toContain("不得提交的部分故事");
  expect(JSON.stringify(endpoint.history)).not.toContain("诊断文字");
  const restarted = new PlayCallChain(coldWorlds);
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  expect(requestBodies).toHaveLength(2);
});

test("Google 冷重启遇到已提交回复的空 steps 时在写入和派发前要求新上下文", async () => {
  let fetches = 0;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    () => {
      fetches++;
      const events = [
        { event_type: "step.start", index: 0, step: { type: "model_output" } },
        {
          event_type: "step.delta",
          index: 0,
          delta: { type: "text", text: "已经提交。" },
        },
        { event_type: "step.stop", index: 0 },
        {
          event_type: "interaction.completed",
          interaction: { status: "completed" },
        },
      ];
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-empty-history",
    undefined,
    host.binding(),
  );
  const first = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-empty-history",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first.status).toBe("ready");
  expect(fetches).toBe(1);
  const before = await worlds.recoverEndpoint(worldId);
  const contextsRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
  );
  const [context] = await readdir(contextsRoot);
  const transcriptRoot = join(contextsRoot, context!, "transcript");
  let corrupted = 0;
  for (const name of await readdir(transcriptRoot)) {
    const path = join(transcriptRoot, name);
    const item = JSON.parse(await readFile(path, "utf8")) as {
      kind: string;
      providerState?: { protocol: string; steps: unknown[] };
    };
    if (
      item.kind === "assistant" &&
      item.providerState?.protocol === "google_interactions"
    ) {
      item.providerState.steps = [];
      await writeFile(path, JSON.stringify(item));
      corrupted++;
    }
  }
  expect(corrupted).toBe(1);
  const coldWorlds = new FileNativeWorldStore(root);
  const restarted = new PlayCallChain(coldWorlds);
  await expect(
    restarted.append({
      worldId,
      chainId: "google-empty-history",
      exchangeId: "next",
      playerText: "再走一步。",
      modelHost: host,
    }),
  ).rejects.toThrow(/fresh context/i);
  expect(fetches).toBe(1);
  const after = await coldWorlds.recoverEndpoint(worldId);
  expect(after.history).toEqual(before.history);
  expect(after.state).toEqual(before.state);
});

test("Google 冷重启仅允许语义绑定不变的凭据更新", async () => {
  const config = {
    provider: "google_interactions" as const,
    baseUrl: "https://provider.invalid/v1beta",
    apiKey: "old-secret",
    modelId: "manual-model",
    contextWindowTokens: 64_000,
    maxOutputTokens: 2_000,
  };
  const credentials: (string | null)[] = [];
  const transport: typeof fetch = (_url, options) => {
    credentials.push(new Headers(options?.headers).get("x-goog-api-key"));
    const events = [
      { event_type: "step.start", index: 0, step: { type: "model_output" } },
      {
        event_type: "step.delta",
        index: 0,
        delta: { type: "text", text: "完成。" },
      },
      { event_type: "step.stop", index: 0 },
      {
        event_type: "interaction.completed",
        interaction: { status: "completed" },
      },
    ];
    return Promise.resolve(
      new Response(
        events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
        { headers: { "content-type": "text/event-stream" } },
      ),
    );
  };
  const host = new FileNativeModelHost(config, transport);
  const { worlds, worldId, root } = await createWorld(
    "google-binding",
    undefined,
    host.binding(),
  );
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-binding",
    exchangeId: "first",
    playerText: "开始。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  const changed = await restarted.append({
    worldId,
    chainId: "google-binding",
    exchangeId: "changed",
    playerText: "继续。",
    modelHost: new FileNativeModelHost(
      {
        ...config,
        baseUrl: "https://other.invalid/v1beta",
        modelId: "other-model",
        maxOutputTokens: 3000,
      },
      transport,
    ),
  });
  expect(changed.status).toBe("ready");
  expect(credentials).toEqual(["old-secret", "old-secret"]);
  expect(
    (
      await restarted.append({
        worldId,
        chainId: "google-binding",
        exchangeId: "rotated",
        playerText: "继续。",
        modelHost: new FileNativeModelHost(
          { ...config, apiKey: "new-secret" },
          transport,
        ),
      })
    ).status,
  ).toBe("ready");
  expect(credentials).toEqual(["old-secret", "old-secret", "new-secret"]);
});

test.each(["player", "tool", "completed", "incomplete"])(
  "Google %s 已持久化结算但清理标记前退出时保留结算状态",
  async (phase) => {
    let dispatches = 0;
    const host = new FileNativeModelHost(
      {
        provider: "google_interactions",
        baseUrl: "https://provider.invalid/v1beta",
        apiKey: "synthetic-secret",
        modelId: "manual-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 2_000,
      },
      () => {
        dispatches++;
        const toolStep = phase === "tool" && dispatches === 1;
        const events = toolStep
          ? [
              {
                event_type: "step.start",
                index: 0,
                step: {
                  type: "function_call",
                  id: "read-once",
                  name: "context_read",
                  arguments: { documents: ["@current-situation"] },
                },
              },
              { event_type: "step.stop", index: 0 },
              {
                event_type: "interaction.completed",
                interaction: { status: "requires_action" },
              },
            ]
          : [
              {
                event_type: "step.start",
                index: 0,
                step: { type: "model_output" },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "text", text: "唯一正文" },
              },
              { event_type: "step.stop", index: 0 },
              {
                event_type: "interaction.completed",
                interaction: {
                  status:
                    phase === "incomplete"
                      ? "requires_continuation"
                      : "completed",
                },
              },
            ];
        return Promise.resolve(
          new Response(
            events
              .map((event) => `data: ${JSON.stringify(event)}\n\n`)
              .join(""),
            { headers: { "content-type": "text/event-stream" } },
          ),
        );
      },
    );
    const { worlds, worldId, root } = await createWorld(
      `google-marker-${phase}`,
      undefined,
      host.binding(),
    );
    let clearing = 0;
    const original = worlds.playAdvances.markSettled.bind(worlds.playAdvances);
    vi.spyOn(worlds.playAdvances, "markSettled").mockImplementation(
      (advance) => {
        if (
          advance.advanceKind !== (phase === "player" ? "player" : "response")
        )
          return original(advance);
        clearing++;
        return new Promise<void>(() => undefined);
      },
    );
    void new PlayCallChain(worlds).start({
      worldId,
      chainId: `google-marker-${phase}`,
      exchangeId: "first",
      playerText: "继续。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    await vi.waitFor(() => expect(clearing).toBe(1));
    const restartedWorlds = new FileNativeWorldStore(root);
    const restarted = new PlayCallChain(restartedWorlds);
    const recovered = await restarted.inspectWorld(worldId);
    if (phase === "completed")
      expect(recovered).toMatchObject({ status: "ready", canRetry: false });
    else
      expect(recovered).toMatchObject({
        status: "interrupted",
        canRetry: true,
      });
    if (phase === "incomplete")
      expect(recovered).toMatchObject({ lastFailureKind: "outcome_unknown" });
    const coldAgain = new PlayCallChain(new FileNativeWorldStore(root));
    expect(await coldAgain.inspectWorld(worldId)).toMatchObject({
      status: recovered!.status,
      canRetry: recovered!.canRetry,
    });
    if (phase === "player" || phase === "tool") {
      const resumed = await coldAgain.append({
        worldId,
        chainId: `google-marker-${phase}`,
        exchangeId: "resume",
        playerText: "",
        modelHost: host,
      });
      expect(resumed.status).toBe("ready");
      if (phase === "tool")
        expect(
          resumed.events.filter(
            (event) =>
              event.kind === "tool_result" && event.callId === "read-once",
          ),
        ).toHaveLength(1);
    }
    const history = (await restartedWorlds.recoverEndpoint(worldId)).history;
    expect(
      history.filter(({ exactText }) => exactText === "唯一正文"),
    ).toHaveLength(phase === "incomplete" ? 0 : 1);
    expect(dispatches).toBe(phase === "tool" ? 2 : 1);
  },
);

test("Google 进程在派发标记写入前退出可继续冻结请求", async () => {
  const bodies: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Missing request body");
      bodies.push(JSON.parse(options.body) as unknown);
      const events = [
        { event_type: "step.start", index: 0, step: { type: "model_output" } },
        {
          event_type: "step.delta",
          index: 0,
          delta: { type: "text", text: "恢复完成。" },
        },
        { event_type: "step.stop", index: 0 },
        {
          event_type: "interaction.completed",
          interaction: { status: "completed" },
        },
      ];
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-before-marker",
    undefined,
    host.binding(),
  );
  let markerAttempts = 0;
  const originalBegin = worlds.playAdvances.begin.bind(worlds.playAdvances);
  vi.spyOn(worlds.playAdvances, "begin").mockImplementation((advance) => {
    if (advance.advanceKind === "player") return originalBegin(advance);
    markerAttempts++;
    return new Promise<void>(() => undefined);
  });
  void new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-before-marker",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  await vi.waitFor(() => expect(markerAttempts).toBe(1));
  expect(bodies).toHaveLength(0);
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  const result = await restarted.append({
    worldId,
    chainId: "google-before-marker",
    exchangeId: "resume",
    playerText: "",
    modelHost: host,
    resolvePrompt: () => {
      throw new Error("Frozen request must not be recompiled");
    },
  });
  expect(result.status).toBe("ready");
  expect(bodies).toHaveLength(1);
});

test("Google 已派发请求在进程退出后不允许重放", async () => {
  let dispatches = 0;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    () => {
      dispatches += 1;
      return new Promise<Response>(() => undefined);
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-abandoned-dispatch",
    undefined,
    host.binding(),
  );
  void new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-abandoned",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  await vi.waitFor(() => expect(dispatches).toBe(1));
  const restartedWorlds = new FileNativeWorldStore(root);
  const restarted = new PlayCallChain(restartedWorlds);
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailureKind: "outcome_unknown",
  });
  expect(dispatches).toBe(1);
  expect(
    (await restartedWorlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).not.toContain("门缓缓打开。");
});

test.each([
  [
    "outcome_unknown",
    new ModelHostOutcomeUnknownError("dispatched outcome unknown"),
    true,
  ],
  [
    "context_limit",
    new ModelHostFailureError("request rejected", {
      details: { code: "context_length_exceeded" },
    }),
    true,
  ],
  [
    "output_limit",
    new ModelHostFailureError("response incomplete", {
      details: { code: "model_output_limit" },
    }),
    true,
  ],
  [
    "context_unavailable",
    new ModelHostContinuationError("lost continuation"),
    false,
  ],
  [
    "context_unavailable",
    new ModelHostBindingMismatchError("incompatible binding"),
    false,
  ],
  ["retryable", new ModelHostFailureError("rejected before generation"), true],
  ["retryable", new Error("transport failed"), true],
] as const)(
  "%s failure is persisted in context, event, summary and cold recovery",
  async (failureKind, failure, canRetry) => {
    const { worlds, worldId } = await createWorld(
      `failure-kind-${failureKind}`,
    );
    const chains = new PlayCallChain(worlds);
    const exchange = vi.fn(() => Promise.reject(failure));
    const result = await chains.start({
      worldId,
      chainId: "classified-failure",
      exchangeId: "first-failure",
      playerText: "I wait for Alex.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: { binding: modelBinding, exchange },
    });
    expect(result).toMatchObject({
      status: "interrupted",
      canRetry,
      lastFailureKind: failureKind,
      lastFailure: failure.message,
    });
    const event = result.events.at(-1)!;
    expect(event).toMatchObject({
      kind: "failure",
      failureKind,
      message: failure.message,
    });
    expect(
      (await worlds.playTimeline.readCurrent(worldId))?.value,
    ).toMatchObject({ lastFailureKind: failureKind, canRetry });
    const page = await worlds.playTimeline.readPage(worldId, 40);
    expect(page).toMatchObject({
      activeLastFailureKind: failureKind,
      activeCanRetry: canRetry,
    });
    expect(page.items.at(-1)).toMatchObject({
      event: { failureKind, message: failure.message },
    });
    expect(
      await worlds.playTimeline.readDetail(worldId, result.chainId, event.id),
    ).toMatchObject({ failureKind });
    expect(await new PlayCallChain(worlds).inspectWorld(worldId)).toMatchObject(
      { lastFailureKind: failureKind, canRetry },
    );
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toEqual(["门外传来三声短促的铃响。\n", "I wait for Alex."]);
    if (!canRetry) {
      await expect(
        chains.append({
          worldId,
          chainId: result.chainId,
          exchangeId: "forbidden-retry",
          playerText: "",
          modelHost: { binding: modelBinding, exchange },
        }),
      ).rejects.toThrow("use a fresh context");
      expect(exchange).toHaveBeenCalledOnce();
    }
  },
);

test("Provider failures without replay permission classify as provider_error; unknown failures and undispatched requests retain their boundaries", () => {
  expect(
    classifyPlayFailure(new ModelHostFailureError("provider error"), false),
  ).toBe("provider_error");
  expect(classifyPlayFailure(new Error("settlement failed"), false)).toBe(
    "other",
  );
  expect(classifyPlayFailure(new Error("not dispatched"), true)).toBe(
    "retryable",
  );
});

test("all play recovery reasons round-trip through the context and timeline codecs", async () => {
  const { worlds, worldId } = await createWorld("failure-kind-codecs");
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "failure-kind-codecs",
    exchangeId: "first",
    playerText: "I wait.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "failure", message: "rejected" }],
    }),
  });
  for (const failureKind of playFailureKinds) {
    const loaded = (await worlds.playTimeline.readCurrent(worldId))!;
    loaded.value.lastFailureKind = failureKind;
    loaded.value.canRetry = failureKind === "retryable";
    const event = loaded.value.events.at(-1)!;
    if (event.kind !== "failure") throw new Error("missing failure");
    event.failureKind = failureKind;
    await worlds.playTimeline.persist(loaded.value, loaded.cursor);
    expect(await new PlayCallChain(worlds).inspectWorld(worldId)).toMatchObject(
      { lastFailureKind: failureKind },
    );
    expect(await worlds.playTimeline.readPage(worldId, 40)).toMatchObject({
      activeLastFailureKind: failureKind,
    });
    expect(
      await worlds.playTimeline.readDetail(worldId, result.chainId, event.id),
    ).toMatchObject({ failureKind });
  }
});

test("failure kinds are optional in stored records and invalid kinds fail closed", async () => {
  const { worlds, worldId, root } = await createWorld(
    "failure-kind-compatibility",
  );
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "optional-failure-kind",
    exchangeId: "first",
    playerText: "I wait.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "failure", message: "rejected" }],
    }),
  });
  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update(result.chainId).digest("hex"),
  );
  const statePath = join(contextRoot, "state.json");
  const state = JSON.parse(await readFile(statePath, "utf8")) as Record<
    string,
    unknown
  >;
  delete state.lastFailureKind;
  await writeFile(statePath, JSON.stringify(state));
  const event = result.events.at(-1)!;
  if (event.kind !== "failure") throw new Error("missing failure");
  delete event.failureKind;
  const numbered = `${String(event.id).padStart(10, "0")}.json`;
  for (const directory of ["events", "summaries"])
    await writeFile(
      join(contextRoot, directory, numbered),
      JSON.stringify(event),
    );
  expect(await new PlayCallChain(worlds).inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  expect(
    (await worlds.playTimeline.readPage(worldId, 40)).items.at(-1),
  ).toMatchObject({ event });
  expect(
    await worlds.playTimeline.readDetail(worldId, result.chainId, event.id),
  ).not.toHaveProperty("failureKind");
  await writeFile(
    statePath,
    JSON.stringify({ ...state, lastFailureKind: "invented" }),
  );
  await expect(worlds.playTimeline.readPage(worldId, 40)).rejects.toThrow(
    "invalid shape",
  );
  await writeFile(statePath, JSON.stringify(state));
  for (const directory of ["events", "summaries"])
    await writeFile(
      join(contextRoot, directory, numbered),
      JSON.stringify({ ...event, failureKind: "invented" }),
    );
  await expect(worlds.playTimeline.readPage(worldId, 40)).rejects.toThrow(
    "invalid kind",
  );
  await expect(
    worlds.playTimeline.readDetail(worldId, result.chainId, event.id),
  ).rejects.toThrow("invalid kind");
});

test("最近完整响应在40项尾部之外时，仍投影其输入 usage 而不扩大事件尾部", async () => {
  const { worlds, worldId } = await createWorld("context-usage-outside-tail");
  const usage = {
    ...emptyAggregatedModelUsage(),
    inputTokens: 620_000,
    provenance: {
      ...emptyAggregatedModelUsage().provenance,
      inputTokens: "provider" as const,
    },
  };
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "usage-outside-tail",
    exchangeId: "usage-outside-tail-player",
    playerText: "Read the directory many times.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          usage,
          toolCalls: Array.from({ length: 25 }, (_, index) => ({
            id: `usage-list-${index}`,
            name: "state_list",
            arguments: {},
          })),
        },
        { outcome: "failure", message: "Rejected before generation." },
      ],
    }),
  });
  const view = await chains.observeWorld(worldId);
  expect(view?.events).toHaveLength(40);
  expect(
    view?.events.some(
      (event) => event.kind === "assistant" && event.status === "completed",
    ),
  ).toBe(false);
  expect(view?.latestCompletedResponse).toMatchObject({ usage });
});

test("上下文窗口只读投影冻结绑定，旧无绑定记录不补窗口，观察提供最近实报 usage", async () => {
  const { worlds, worldId, root } = await createWorld("context-usage");
  const chains = new PlayCallChain(worlds);
  const usage = {
    ...emptyAggregatedModelUsage(),
    inputTokens: 54_400,
    provenance: {
      ...emptyAggregatedModelUsage().provenance,
      inputTokens: "provider" as const,
    },
  };
  for (const [chainId, window] of [
    ["context-usage-first", 64_000],
    ["context-usage-next", 128_000],
  ] as const) {
    const binding = { ...modelBinding(), contextWindowTokens: window };
    const result = await chains.start({
      worldId,
      chainId,
      exchangeId: `${chainId}-exchange`,
      playerText: "Look around.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: binding,
      modelHost: new ScriptedModelHost({
        binding,
        steps: [
          {
            outcome: "response",
            text: "Alex waits by the door.",
            reasoningContent: "Heavy diagnostics stay behind the detail API.",
            usage,
          },
        ],
      }),
    });
    expect(result.contextWindowTokens).toBe(window);
  }
  const cold = new PlayCallChain(new FileNativeWorldStore(root));
  const inspected = await cold.inspectWorld(worldId);
  expect(inspected?.contextWindowTokens).toBe(128_000);
  expect(inspected?.previousContexts).toEqual([]);
  const observed = await cold.observeWorld(worldId);
  expect(observed?.contextWindowTokens).toBe(128_000);
  expect(observed?.latestCompletedResponse).toMatchObject({ usage });
  expect(JSON.stringify(observed)).not.toContain("Heavy diagnostics");

  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
  );
  for (const directory of await readdir(contextRoot)) {
    const path = join(contextRoot, directory, "base.json");
    const original = JSON.parse(await readFile(path, "utf8")) as {
      modelBinding?: ModelHostBinding;
    };
    delete original.modelBinding;
    await writeFile(path, JSON.stringify(original));
  }
  const legacy = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(worldId);
  expect(legacy).not.toHaveProperty("contextWindowTokens");
  expect(legacy?.previousContexts).toEqual([]);
});

test("修改轨迹统一保留前缀工具及原生载荷，并按含同 ID 修改稿的事件选择运行快照", async () => {
  const { source, prefix, eventIndex, endpoint } =
    await createTraceRetentionFixture();
  const player = source.events[eventIndex]!;
  const original = structuredClone(source);
  const prepared = preparePlayerRevisionTrace(source, eventIndex);
  const retained = prepared
    .withReplacement({
      head: "commit:replacement",
      exchangeId: "replacement",
      text: "Replacement input.",
      locale: "zh-CN",
    })
    .atEndpoint(endpoint);
  expect(retained.transcript.slice(0, -1)).toEqual(prefix.transcript);
  expect(retained.completedTools).toEqual(prefix.completedTools);
  expect(retained.events.at(-1)).toMatchObject({
    id: player.id,
    text: "Replacement input.",
    committedHead: "commit:replacement",
  });
  expect(retained.promptRuns).toEqual(source.promptRuns);
  expect(retained.exchange).toBe(2);
  expect(retained.nextEventId).toBe(player.id + 1);
  expect(source).toEqual(original);
  retained.completedTools[0]!.result.markdown = "changed copy";
  expect(source).toEqual(original);
});

test("fresh 修改按页面前缀选择快照，缺少旧 binding 仍能保留，空前缀不生成记录", async () => {
  const { source, prefix, eventIndex, endpoint } =
    await createTraceRetentionFixture();
  delete source.modelBinding;
  const prepared = preparePlayerRevisionTrace(source, eventIndex);
  const retained = prepared.pagePrefixAtEndpoint(endpoint)!;
  expect(retained.events).toEqual(prefix.events);
  expect(retained.transcript).toEqual(prefix.transcript);
  expect(retained.completedTools).toEqual(prefix.completedTools);
  expect(retained.promptRuns).toEqual(prefix.promptRuns);
  expect(retained.changedDocuments).toEqual([
    {
      kind: "replace",
      ref: "@current-situation",
      path: "current-situation.yaml",
    },
  ]);
  expect(retained).not.toHaveProperty("modelBinding");
  expect(
    preparePlayerRevisionTrace(source, 0).pagePrefixAtEndpoint(endpoint),
  ).toBeNull();
});

test("完整分叉保留原生轨迹及全部工具，部分分叉恢复所选端点的关联记录及文档变化", async () => {
  const { source, prefix, endpoint, current, currentBinding } =
    await createTraceRetentionFixture();
  const partial = prepareForkTrace(source, prefix.events).atEndpoint(endpoint);
  expect(partial.transcript).toEqual(prefix.transcript);
  expect(partial.completedTools).toEqual(prefix.completedTools);
  expect(partial.promptRuns).toEqual(prefix.promptRuns);
  expect(partial.changedDocuments).toEqual([
    {
      kind: "replace",
      ref: "@current-situation",
      path: "current-situation.yaml",
    },
  ]);
  // A frozen next generation can have a continuation notice beyond page events.
  // Complete-context forks preserve that native closure without reconstruction.
  source.transcript.push({
    kind: "runtime_notice",
    notice: "continuation",
    text: "Continue without new player input.",
  });
  const full = prepareForkTrace(source, source.events).atEndpoint({
    ...endpoint,
    selected: current,
    binding: currentBinding,
  });
  expect(full.transcript).toEqual(source.transcript);
  expect(full.completedTools).toEqual(source.completedTools);
  expect(full.promptRuns).toEqual(source.promptRuns);
  expect(full.changedDocuments).toEqual([]);
  full.events[0] = {
    id: 1,
    kind: "failure",
    message: "Independent copy.",
  };
  expect(source.events[0]?.kind).toBe("player");
});

/**
 * The transcript items a request carries, without the per-send turn guide
 * that every dispatch appends after them (see the turn-guide tests below).
 */
function sent(request: ModelHostExchange): ModelHostExchange["appended"] {
  const last = request.appended.at(-1);
  return last?.kind === "runtime_notice" && last.notice === "turn_guide"
    ? request.appended.slice(0, -1)
    : request.appended;
}

async function createTraceRetentionFixture() {
  const { worlds, worldId } = await createWorld("trace-retention-revision");
  const chains = new PlayCallChain(worlds);
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          { id: "read-prefix", name: "state_list", arguments: {} },
          {
            id: "patch-prefix",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "Alex打开了门。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        text: "The retained reply.",
        providerState: {
          protocol: "chat_completions",
          assistantMessage: {
            role: "assistant",
            content: "The retained reply.",
            provider_extension: { opaque: "KEEP ORIGINAL" },
          },
        },
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "patch-after",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "Alex守在宿舍门边。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "The discarded reply." },
    ],
  });
  await chains.start({
    worldId,
    chainId: "trace-retention-source",
    exchangeId: "first",
    playerText: "First input.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const prefix = (await worlds.playTimeline.readCurrent(worldId))!.value;
  await chains.append({
    worldId,
    chainId: prefix.chainId,
    exchangeId: "second",
    playerText: "Second input.",
    modelHost: host,
  });
  const source = (await worlds.playTimeline.readCurrent(worldId))!.value;
  const eventIndex = source.events.findIndex(
    (event) => event.kind === "player" && event.exchangeId === "second",
  );
  const player = source.events[eventIndex];
  if (player?.kind !== "player") throw new Error("missing selected player");
  const endpoint = {
    baseline: await worlds.recoverEndpoint(worldId, source.baselineHead),
    selected: await worlds.recoverEndpoint(worldId, prefix.parentHead),
    binding: await worlds.bindPlayCallChainAt(worldId, prefix.parentHead),
  };
  const current = await worlds.recoverEndpoint(worldId);
  const currentBinding = await worlds.bindPlayCallChain(worldId);
  return { source, prefix, eventIndex, endpoint, current, currentBinding };
}

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test.each([
  "chat_completions",
  "anthropic_messages",
  "openai_responses",
] as const)(
  "%s 的新发送更换提示并保留真实编码中的原生续传",
  async (provider) => {
    const { worlds, worldId } = await createWorld(`live-native-${provider}`);
    const requests: string[] = [];
    const original =
      provider === "chat_completions"
        ? {
            role: "assistant",
            content: "Native original.",
            reasoning_content: "Returned reasoning",
            provider_extension: { exact: "OPAQUE ORIGINAL" },
          }
        : provider === "anthropic_messages"
          ? [
              {
                type: "thinking",
                thinking: "Returned reasoning",
                signature: "OPAQUE ORIGINAL",
              },
              { type: "text", text: "Native original." },
            ]
          : [
              {
                type: "reasoning",
                id: "reasoning-1",
                encrypted_content: "OPAQUE ORIGINAL",
                summary: [{ type: "summary_text", text: "Returned reasoning" }],
              },
              {
                type: "message",
                id: "message-1",
                role: "assistant",
                content: [{ type: "output_text", text: "Native original." }],
              },
            ];
    const host = new FileNativeModelHost(
      {
        provider,
        baseUrl: "https://provider.invalid/v1",
        apiKey: "secret",
        modelId: "native-model",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
      },
      (_url, options) => {
        if (typeof options?.body !== "string")
          throw new Error("Expected a JSON request body");
        requests.push(options.body);
        const payload =
          provider === "chat_completions"
            ? { choices: [{ message: original, finish_reason: "stop" }] }
            : provider === "anthropic_messages"
              ? {
                  id: "response-1",
                  type: "message",
                  role: "assistant",
                  content: original,
                  stop_reason: "end_turn",
                }
              : { id: "response-1", status: "completed", output: original };
        return Promise.resolve(new Response(JSON.stringify(payload)));
      },
    );
    const chains = new PlayCallChain(worlds);
    await chains.start({
      worldId,
      chainId: "native-chain",
      exchangeId: "first",
      playerText: "Native first input.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    const latest = playPreset();
    latest.definition.playPrompts!.push({
      kind: "user",
      id: "new",
      name: "New",
      enabled: true,
      body: "NATIVE UPDATED PROMPT",
      messageRole: "assistant",
    });
    const next = await new PlayCallChain(worlds).append({
      worldId,
      chainId: "native-chain",
      exchangeId: "next",
      playerText: "Native next input.",
      modelHost: host,
      resolvePrompt: () =>
        Promise.resolve({
          hostBinding: hostBinding(),
          playPreset: latest,
        }),
    });
    expect(next.status).toBe("ready");
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain("NATIVE UPDATED PROMPT");
    const expectedText: unknown = expect.stringContaining(
      "NATIVE UPDATED PROMPT",
    );
    const expectedContent: unknown =
      provider === "anthropic_messages"
        ? expect.arrayContaining([
            expect.objectContaining({ text: expectedText }),
          ])
        : expectedText;
    expect(JSON.parse(requests[1]!)).toHaveProperty(
      provider === "openai_responses" ? "input" : "messages",
      expect.arrayContaining([
        expect.objectContaining({
          role: "assistant",
          content: expectedContent,
        }),
      ]),
    );
    expect(requests[1]).toContain("OPAQUE ORIGINAL");
    expect(requests[1]).toContain(JSON.stringify(original).slice(1, -1));
    const reading = await new PlayCallChain(worlds).inspectReading(
      worldId,
      next.parentHead,
    );
    expect(reading?.prefixDiagnostics?.logical?.changedSources).toContainEqual(
      expect.objectContaining({ change: "added" }),
    );
    expect(reading?.prefixDiagnostics?.encoding.current?.provider).toBe(
      provider,
    );
    expect(reading?.promptHistory).toHaveLength(2);
    expect(JSON.stringify(reading?.promptHistory?.[0])).not.toContain(
      "NATIVE UPDATED PROMPT",
    );
    const fresh = await chains.start({
      worldId,
      chainId: "native-fresh",
      exchangeId: "fresh",
      playerText: "Start another context.",
      hostBinding: hostBinding(),
      playPreset: latest,
      modelBinding: host.binding(),
      modelHost: host,
    });
    const freshReading = await new PlayCallChain(worlds).inspectReading(
      worldId,
      fresh.parentHead,
    );
    expect(freshReading?.prefixDiagnostics?.encoding.previous).toEqual(
      reading?.prefixDiagnostics?.encoding.current,
    );
    expect(freshReading?.prefixDiagnostics?.logical?.previousBytes).toBe(
      reading?.prefixDiagnostics?.logical?.currentBytes,
    );
  },
);

test("后置定义与资源跨冷恢复完整保留，旧请求不解析新预设", async () => {
  const { worlds, worldId, root } = await createWorld(
    "live-followup-resources",
  );
  const artifacts = new FileNativeArtifactStore(root);
  const selected = followupPlayPreset();
  selected.files["assets/run.txt"] = "ORIGINAL RESOURCE";
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Before followups are enabled." },
      { outcome: "failure", message: "Rejected before generation" },
      { outcome: "response", text: "Main story after retry." },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "status",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 7 } },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "options",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "Wait" } },
          },
        ],
      },
    ],
  });
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  await chains.start({
    worldId,
    chainId: "resources",
    exchangeId: "first",
    playerText: "Start.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const interrupted = await chains.append({
    worldId,
    chainId: "resources",
    exchangeId: "second",
    playerText: "Enable panels.",
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: selected,
      }),
  });
  expect(interrupted).toMatchObject({ canRetry: true });
  selected.files["assets/run.txt"] = "EDITED RESOURCE";
  selected.definition.followups.length = 0;
  const durable = await worlds.playTimeline.readCurrent(worldId);
  expect(durable?.value.promptRuns?.[0]?.presetFiles["assets/run.txt"]).toBe(
    "ORIGINAL RESOURCE",
  );
  expect(durable?.value.promptRuns?.[0]?.followups.map(({ id }) => id)).toEqual(
    ["status", "options"],
  );
  const runPath = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update("resources").digest("hex"),
    "prompt-runs",
    "0000000001.json",
  );
  const originalRecordText = await readFile(runPath, "utf8");
  const originalRecord = JSON.parse(originalRecordText) as {
    run: Record<string, unknown>;
    digest: string;
  };
  for (const invalid of [
    { playPreset: {} },
    { bootstrap: [] },
    { tools: [null] },
    { followups: [null] },
    { unknownField: true },
  ]) {
    const record = structuredClone(originalRecord);
    Object.assign(record.run, invalid);
    record.digest = createHash("sha256")
      .update(JSON.stringify(record.run))
      .digest("hex");
    await writeFile(runPath, JSON.stringify(record));
    await expect(
      new PlayCallChain(worlds).inspectWorld(worldId),
    ).rejects.toThrow("Invalid play prompt run");
  }
  await writeFile(runPath, originalRecordText);

  const recovered = await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  ).append({
    worldId,
    chainId: "resources",
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
    resolvePrompt: () => {
      throw new Error("Saved request must not resolve current configuration");
    },
  });
  expect(recovered.status).toBe("ready");
  expect(host.requests).toHaveLength(5);
  expect(host.requests[2]!.bootstrap).toEqual(host.requests[1]!.bootstrap);
  expect(
    (await artifacts.readActiveProjection(worldId)).map(
      ({ payload }) => payload,
    ),
  ).toEqual(expect.arrayContaining([{ hp: 7 }, { first: "Wait" }]));
});

test("追加上下文冻结初始材料并保留写入授权，历史分叉恢复当时提示", async () => {
  const { worlds, worldId } = await createWorld("live-materials");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "patch-first",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "NEW MATERIAL VALUE",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "FIRST NARRATIVE ORIGINAL" },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "patch-next",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "LATEST MATERIAL VALUE",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "SECOND NARRATIVE ORIGINAL" },
      { outcome: "response", text: "EMPTY CONTINUATION" },
      { outcome: "response", text: "FRESH CONTEXT" },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "materials",
    exchangeId: "first",
    playerText: "FIRST PLAYER ORIGINAL",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const latest = playPreset();
  latest.revision = "material-revision";
  latest.definition.playPrompts!.unshift({
    kind: "user",
    id: "material-rule",
    name: "Material rule",
    enabled: true,
    body: "NEW MATERIAL RULE",
  });
  const second = await new PlayCallChain(worlds).append({
    worldId,
    chainId: "materials",
    exchangeId: "second",
    playerText: "SECOND PLAYER ORIGINAL",
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: latest,
      }),
  });
  expect(second.status).toBe("ready");
  expect(host.requests[2]!.bootstrap.provider.preload).toEqual(
    host.requests[0]!.bootstrap.provider.preload,
  );
  expect(JSON.stringify(host.requests[2]!.appended)).toContain(
    "NEW MATERIAL VALUE",
  );
  expect(JSON.stringify(host.requests[2]!.appended)).not.toContain(
    "runtime_initial_world_context",
  );
  expect(JSON.stringify(host.requests[2]!.bootstrap)).toContain(
    "NEW MATERIAL RULE",
  );
  expect(JSON.stringify(host.requests[2]!.bootstrap)).not.toContain(
    "NEW MATERIAL VALUE",
  );
  expect(JSON.stringify(host.requests[2]!.bootstrap)).not.toContain(
    "FIRST NARRATIVE ORIGINAL",
  );
  expect(JSON.stringify(host.requests[2]!.bootstrap)).not.toContain(
    "FIRST PLAYER ORIGINAL",
  );
  expect(host.requests[3]!.bootstrap).toEqual(host.requests[2]!.bootstrap);
  expect(second.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "patch-next",
      ok: true,
    }),
  );
  const restored = new PlayCallChain(worlds);
  const reading = await restored.inspectReading(worldId, second.parentHead);
  expect(JSON.stringify(reading?.bootstrap)).not.toContain(
    "NEW MATERIAL VALUE",
  );
  expect(JSON.stringify(reading?.bootstrap)).not.toContain(
    "LATEST MATERIAL VALUE",
  );
  const branch = await restored.deriveWorld({
    operationId: "fork-live-materials",
    sourceWorldId: worldId,
    sourceHead: first.parentHead,
    hostPresetId: "play-chain-host",
  });
  const branched = await restored.inspectWorld(branch.world.worldId);
  const branchReading = await restored.inspectReading(
    branch.world.worldId,
    branched!.parentHead,
  );
  expect(JSON.stringify(branchReading?.bootstrap)).not.toContain(
    "NEW MATERIAL RULE",
  );
  expect(branchReading?.playPreset.revision).toBe("builtin-default-v1");
  const resolvePrompt = () =>
    Promise.resolve({ hostBinding: hostBinding(), playPreset: latest });
  await new PlayCallChain(worlds).append({
    worldId,
    chainId: "materials",
    exchangeId: "empty",
    playerText: "",
    modelHost: host,
    resolvePrompt,
  });
  expect(host.requests[4]!.bootstrap.provider.preload).toEqual(
    host.requests[0]!.bootstrap.provider.preload,
  );
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "materials-fresh",
    exchangeId: "fresh",
    playerText: "Start fresh.",
    hostBinding: hostBinding(),
    playPreset: latest,
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(host.requests[5]!.bootstrap.provider.preload?.markdown).toContain(
    "LATEST MATERIAL VALUE",
  );
});

test("工具中编辑不替换快照，拒绝后的冷重试不读取新配置", async () => {
  const { worlds, worldId } = await createWorld("live-prompt-retry");
  const preset = playPreset();
  const resolvePrompt = vi.fn(() =>
    Promise.resolve({
      hostBinding: hostBinding(),
      playPreset: preset,
    }),
  );
  const scripted = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Initial story." },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
        ],
      },
      { outcome: "failure", message: "Rejected before generation." },
      { outcome: "response", text: "Recovered story." },
    ],
  });
  const modelHost: ModelHost = {
    binding: () => scripted.binding(),
    exchange: async (request, options) => {
      const result = await scripted.exchange(request, options);
      if (scripted.requests.length === 2)
        preset.definition.playPrompts!.push({
          kind: "user",
          id: "late",
          name: "Late",
          enabled: true,
          body: "EDIT DURING TOOL LOOP",
        });
      return result;
    },
  };
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "retry",
    exchangeId: "first",
    playerText: "Start.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: modelBinding(),
    modelHost,
  });
  const interrupted = await chains.append({
    worldId,
    chainId: "retry",
    exchangeId: "second",
    playerText: "Read.",
    modelHost,
    resolvePrompt,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  expect(scripted.requests[2]!.bootstrap).toEqual(
    scripted.requests[1]!.bootstrap,
  );
  expect(JSON.stringify(scripted.requests[2]!.bootstrap)).not.toContain(
    "EDIT DURING TOOL LOOP",
  );
  expect(resolvePrompt).toHaveBeenCalledTimes(1);
  await new PlayCallChain(worlds).append({
    worldId,
    chainId: "retry",
    exchangeId: "retry-request",
    playerText: "",
    modelHost,
    resolvePrompt: () => {
      throw new Error("Recovery must not read presets");
    },
  });
  expect(scripted.requests[3]!.bootstrap).toEqual(
    scripted.requests[2]!.bootstrap,
  );
  expect(scripted.requests[3]!.appended).toEqual(
    scripted.requests[2]!.appended,
  );
  expect(sent(scripted.requests[3]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "read",
  });
});

test("精读授权在同一进程的发送间保留；重启后从保留的对话记录回放，无需重新精读，且不扩大到未读节点", async () => {
  const { worlds, worldId, root } = await createWorld("retained-read", [
    ...worldFiles(),
    {
      path: "world/characters/qin.yaml",
      contents:
        "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\nrelationship: Just met\nprivate: Unknown\npending: Ask for umbrella\n",
    },
  ]);
  const patch = (id: string, key: string, value: string) => ({
    id,
    name: "world_patch",
    arguments: {
      documents: [
        {
          target: "@qin",
          edits: [{ op: "set", path: [key], value }],
        },
      ],
    },
  });
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@qin#/relationship"] },
          },
          {
            id: "read-pending",
            name: "context_read",
            arguments: { documents: ["@qin#/pending"] },
          },
        ],
      },
      { outcome: "response", text: "Qin greets you." },
      {
        // Read authority is memory-only, but a restart replays the exact reads
        // the retained transcript still shows the model (ADR-0044).
        outcome: "response",
        toolCalls: [
          patch(
            "second-write",
            "relationship",
            "Trust after lending an umbrella",
          ),
          {
            id: "remove-completed",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@qin",
                  edits: [{ op: "remove", path: ["pending"] }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Qin accepts the umbrella." },
      {
        outcome: "response",
        toolCalls: [
          patch(
            "third-write",
            "relationship",
            "Trust with a promise to return the umbrella",
          ),
          patch("forbidden", "private", "Forged"),
        ],
      },
      { outcome: "response", text: "Qin promises to return it." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "read-proof",
    exchangeId: "first",
    playerText: "Hello",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  for (const [exchangeId, playerText] of [
    ["second", "I lend the umbrella"],
    ["third", ""],
  ]) {
    const resumed = new PlayCallChain(new FileNativeWorldStore(root));
    const view = await resumed.append({
      worldId,
      chainId: "read-proof",
      exchangeId: exchangeId!,
      playerText: playerText!,
      modelHost: host,
      resolvePrompt: () =>
        Promise.resolve({
          hostBinding: hostBinding(),
          playPreset: playPreset(),
        }),
    });
    expect(view.status).toBe("ready");
    expect(
      view.events.find(
        (event) =>
          event.kind === "tool_result" &&
          event.callId === `${exchangeId}-write`,
      ),
    ).toMatchObject({ ok: true });
    if (exchangeId === "third")
      expect(
        view.events.find(
          (event) =>
            event.kind === "tool_result" && event.callId === "forbidden",
        ),
      ).toMatchObject({ ok: false });
  }
  expect(
    (await worlds.bindPlayCallChain(worldId)).files[
      "state/characters/qin.yaml"
    ],
  ).toContain("Trust with a promise");
  const freshHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [patch("fresh-write", "relationship", "Unproven")],
      },
      { outcome: "response", text: "A fresh scene." },
    ],
  });
  const fresh = await new PlayCallChain(new FileNativeWorldStore(root)).start({
    worldId,
    chainId: "fresh-proof",
    exchangeId: "fresh",
    playerText: "Continue",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: freshHost,
  });
  expect(
    fresh.events.find(
      (event) => event.kind === "tool_result" && event.callId === "fresh-write",
    ),
  ).toMatchObject({ ok: false });
});

test.each(["live", "restart", "revision"] as const)(
  "游玩列表的精读授权在 %s 保留相同范围",
  async (mode) => {
    const label = `retained-list-read-${mode}`;
    const { worlds, worldId, root } = await createWorld(label, [
      ...worldFiles(),
      {
        path: "world/characters/qin.yaml",
        contents:
          "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\ntasks: [Clinic visit, Pick up letter, Private delivery]\nnotes: [Keep this note]\nrelationship: Just met\npending: Ask for umbrella\n",
      },
    ]);
    const read = (ref: string) => ({
      id: `read-${ref}`,
      name: "context_read",
      arguments: { documents: [`@qin#/${ref}`] },
    });
    const edit = (
      id: string,
      op: "remove" | "set",
      yaml: (string | number)[],
    ) => ({
      id,
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@qin",
            edits: [{ op, path: yaml, ...(op === "set" ? { value: id } : {}) }],
          },
        ],
      },
    });
    const model = (
      steps: ConstructorParameters<typeof ScriptedModelHost>[0]["steps"],
    ) => new ScriptedModelHost({ binding: modelBinding(), steps });
    const probes = [
      edit("kept", "set", ["relationship"]),
      edit("shifted-read", "set", ["tasks", 0]),
      edit("shifted-unread", "set", ["tasks", 1]),
      edit("removed", "set", ["pending"]),
    ];
    const expected = [true, false, false, false];
    const live = new PlayCallChain(worlds);
    await live.start({
      worldId,
      chainId: label,
      exchangeId: "first",
      playerText: "Help Qin.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: model([
        {
          outcome: "response",
          toolCalls: [
            read("tasks/0"),
            read("tasks/1"),
            read("relationship"),
            read("pending"),
            read("notes/0"),
            edit("remove-first", "remove", ["tasks", 0]),
            read("tasks/0"), // Duplicate ID: the receipt is reused without re-reading.
            edit("remove-pending", "remove", ["pending"]),
          ],
        },
        { outcome: "response", text: "One task is complete." },
      ]),
    });
    const cold = new PlayCallChain(new FileNativeWorldStore(root));
    let withoutEffects: ReturnType<typeof restorePlayDocuments> | undefined;
    if (mode === "restart") {
      const binding = await worlds.bindPlayCallChain(worldId);
      const { value } = (await worlds.playTimeline.readCurrent(worldId))!;
      for (const { result } of value.completedTools)
        for (const item of result.documentResults ?? [])
          delete item.patchAuthorization;
      withoutEffects = restorePlayDocuments(binding.files, value, value.events);
    }
    const warmUp = edit("partial", "set", ["relationship"]);
    warmUp.arguments.documents[0]!.edits.unshift({
      op: "remove",
      path: ["notes", 0],
      value: "Remove rejects this extra argument",
    });
    await live.append({
      worldId,
      chainId: label,
      exchangeId: "partial",
      playerText: "Greet Qin.",
      modelHost: model([
        { outcome: "response", toolCalls: [warmUp] },
        { outcome: "response", text: "Qin is greeted." },
      ]),
    });
    const settled = (await worlds.playTimeline.readCurrent(worldId))!.value;
    expect(
      settled.completedTools.find(({ key }) => key.endsWith(":partial"))?.result
        .markdown,
    ).toContain("1/2 edits applied");
    let chainId = label;
    if (mode === "revision") {
      const suffix = await live.append({
        worldId,
        chainId,
        exchangeId: "discarded",
        playerText: "Wait.",
        modelHost: model([
          {
            outcome: "response",
            toolCalls: [read("tasks/0"), read("tasks/1")],
          },
          { outcome: "response", text: "Qin waits." },
        ]),
      });
      const player = suffix.events.findLast(
        (event) => event.kind === "player",
      )!;
      const revised = await cold.revisePlayer({
        operationId: "revise-list",
        worldId,
        chainId,
        eventId: player.id,
        replacementExchangeId: "next",
        replacementText: "Talk to Qin.",
        continuation: "continue_context",
      });
      chainId = revised.playCallChain.chainId;
    }
    const view = await (mode === "live" ? live : cold).append({
      worldId,
      chainId,
      exchangeId: "next",
      playerText: mode === "revision" ? "" : "Talk to Qin.",
      modelHost: model([
        {
          outcome: "response",
          toolCalls: [...probes, edit("failed-removal", "set", ["notes", 0])],
        },
        { outcome: "response", text: "Qin replies." },
      ]),
    });
    const outcome = (callId: string) =>
      view.events.find(
        (event) => event.kind === "tool_result" && event.callId === callId,
      );
    expect(probes.map(({ id }) => outcome(id))).toMatchObject(
      expected.map((ok) => ({ ok })),
    );
    expect(outcome("failed-removal")).toMatchObject({ ok: true });
    if (withoutEffects !== undefined) {
      const restored = withoutEffects;
      expect(probes.map((call) => restored.execute(call, []).ok)).toEqual([
        false,
        false,
        false,
        false,
      ]);
    }
  },
);

test.each([
  ["live", "en"],
  ["restart", "en"],
  ["restart", "zh-CN"],
  ["rewind", "en"],
  ["fresh", "en"],
] as const)(
  "创建文档后在 %s 只保留同段对话中已提交的写入资格（%s）",
  async (mode, locale) => {
    const chainId = `retained-created-document-${mode}-${locale}`;
    const { worlds, worldId, root } = await createWorld(chainId, [
      ...worldFiles(),
      {
        path: "world/lantern.yaml",
        contents:
          "$document:\n  id: item.lantern\n  ref: lantern\n  title: Lantern\n  summary: A lantern\n  aliases: []\nowner: Qin\n",
      },
    ]);
    const create = {
      parent: "@dir-/",
      codec: "yaml",
      ref: "lantern-2",
      title: "Second lantern",
      summary: "A spare lantern",
      aliases: [],
      body: "owner: Qin\n",
    };
    const model = (
      toolCalls: {
        id: string;
        name: string;
        arguments: unknown;
      }[],
    ) =>
      new ScriptedModelHost({
        binding: modelBinding(),
        steps: [
          { outcome: "response", toolCalls },
          { outcome: "response", text: "Qin tends to the lanterns." },
        ],
      });
    const bindings = {
      worldId,
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
    };
    const live = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    );
    const rejected = await live.start({
      ...bindings,
      chainId,
      exchangeId: "failed-create",
      playerText: "Consider making a lantern.",
      modelHost: model([
        {
          id: "invalid-lantern",
          name: "world_create",
          arguments: { documents: [{ ...create, body: "owner: [\n" }] },
        },
      ]),
    });
    expect(rejected.events).toContainEqual(
      expect.objectContaining({
        kind: "tool_result",
        callId: "invalid-lantern",
        ok: false,
      }),
    );
    const createHost = model([
      {
        id: "create-lantern",
        name: "proxy_world_create",
        arguments: { documents: [create] },
      },
    ]);
    const created = await live.append({
      worldId,
      chainId,
      exchangeId: "create",
      playerText: "Make a second lantern.",
      modelHost: createHost,
    });
    const creationReceipt = sent(createHost.requests[1]!)
      .filter((item) => item.kind === "tool")
      .find(({ toolCallId }) => toolCallId === "create-lantern");
    expect(creationReceipt?.markdown.split("\n")[0]).toBe(
      locale === "zh-CN" ? "@lantern-2 写入成功" : "@lantern-2 write succeeded",
    );
    const coldWorlds = new FileNativeWorldStore(root);
    const cold = new PlayCallChain(coldWorlds);
    let continuedChainId = chainId;
    if (mode === "rewind") {
      const player = created.events.findLast(
        (event) => event.kind === "player",
      )!;
      const revised = await cold.revisePlayer({
        operationId: "revise-create",
        worldId,
        chainId,
        eventId: player.id,
        replacementExchangeId: "edit",
        replacementText: "Leave the lanterns alone.",
        continuation: "continue_context",
      });
      continuedChainId = revised.playCallChain.chainId;
    }
    const edit = (target: string) => ({
      id: `edit-${target}`,
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: `@${target}`,
            edits: [{ op: "set", path: ["owner"], value: "Alex" }],
          },
        ],
      },
    });
    const editHost = model([edit("lantern-2"), edit("lantern")]);
    const view =
      mode === "fresh"
        ? await cold.start({
            ...bindings,
            chainId: "fresh-lantern",
            exchangeId: "edit",
            playerText: "Pass a lantern to Alex.",
            modelHost: editHost,
          })
        : await (mode === "live" ? live : cold).append({
            worldId,
            chainId: continuedChainId,
            exchangeId: "edit",
            playerText: mode === "rewind" ? "" : "Pass a lantern to Alex.",
            modelHost: editHost,
          });
    const mayEdit = mode === "live" || mode === "restart";
    const results = view.events.filter((event) => event.kind === "tool_result");
    expect(results.find(({ callId }) => callId === "edit-lantern-2")?.ok).toBe(
      mayEdit,
    );
    expect(results.find(({ callId }) => callId === "edit-lantern")?.ok).toBe(
      false,
    );
    const rejectedWrite = sent(editHost.requests[1]!)
      .filter((item) => item.kind === "tool")
      .find(({ toolCallId }) => toolCallId === "edit-lantern");
    expect(rejectedWrite?.markdown).toContain(
      locale === "zh-CN"
        ? "写入 @lantern 超出了当前授权"
        : "exceeds the current write scope for @lantern",
    );
    const files = await coldWorlds.readSurface(worldId, "state");
    expect(
      files.find(({ path }) => path === "lantern.yaml")?.contents,
    ).toContain("owner: Qin");
    const second = files.find(({ path }) => path === "lantern-2.yaml");
    if (mode === "rewind") expect(second).toBeUndefined();
    else
      expect(second?.contents).toContain(`owner: ${mayEdit ? "Alex" : "Qin"}`);
    if (mode === "restart" && locale === "en") {
      const binding = await coldWorlds.bindPlayCallChain(worldId);
      const { value } = (await coldWorlds.playTimeline.readCurrent(worldId))!;
      const creationIndex = value.completedTools.findIndex(
        ({ name, result }) => name === "world_create" && result.ok,
      );
      const record = value.completedTools[creationIndex]!;
      const creation = record.result;
      expect(creation.documentResults![0]!.createdDocumentId).toEqual(
        expect.any(String),
      );
      const savedItem = creation.documentResults![0]!;
      delete savedItem.createdDocumentId;
      const missingIdentity = restorePlayDocuments(
        binding.files,
        value,
        value.events,
      );
      expect(missingIdentity.execute(edit("lantern-2"), []).ok).toBe(false);
      // Simulate a readonly legacy singleton receipt predating structured identity.
      delete creation.documentResults;
      const legacy = restorePlayDocuments(binding.files, value, value.events);
      expect(legacy.execute(edit("lantern-2"), []).ok).toBe(true);
      expect(legacy.execute(edit("lantern"), []).ok).toBe(false);
      creation.markdown = "@lantern-2 pending write";
      const unsettled = restorePlayDocuments(
        binding.files,
        value,
        value.events,
      );
      expect(unsettled.execute(edit("lantern-2"), []).ok).toBe(false);
      creation.markdown = "@lantern-2 write succeeded";
      // Build a legacy fixture by removing the structured identity from the
      // saved completion record before starting another Runtime instance.
      await writeFile(
        join(
          root,
          "worlds-file-native",
          worldId,
          "runtime",
          "play-contexts",
          createHash("sha256").update(chainId).digest("hex"),
          "completed-tools",
          `${String(creationIndex + 1).padStart(10, "0")}.json`,
        ),
        JSON.stringify(record),
      );
      const legacyProcess = new PlayCallChain(
        new FileNativeWorldStore(root),
        new FileNativePromptCompiler({ locale: "zh-CN" }),
      );
      const patched = await legacyProcess.append({
        worldId,
        chainId,
        exchangeId: "edit-legacy",
        playerText: "Pass it back to Qin.",
        modelHost: model([
          {
            ...edit("lantern-2"),
            id: "legacy-edit",
            arguments: {
              documents: [
                {
                  target: "@lantern-2",
                  edits: [{ op: "set", path: ["owner"], value: "Qin" }],
                },
              ],
            },
          },
        ]),
      });
      expect(patched.events).toContainEqual(
        expect.objectContaining({
          kind: "tool_result",
          callId: "legacy-edit",
          ok: true,
        }),
      );
    }
  },
);

test("重新生成或修改消息后，保留前缀中的精读授权被回放，模型无需重读即可修改", async () => {
  const { worlds, worldId, root } = await createWorld("revised-read", [
    ...worldFiles(),
    {
      path: "world/characters/qin.yaml",
      contents:
        "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\nrelationship: Just met\nprivate: Unknown\n",
    },
  ]);
  const patch = (id: string, key: string, value: string) => ({
    id,
    name: "world_patch",
    arguments: {
      documents: [
        {
          target: "@qin",
          edits: [{ op: "set", path: [key], value }],
        },
      ],
    },
  });
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@qin#/relationship"] },
          },
        ],
      },
      { outcome: "response", text: "Qin greets you." },
      { outcome: "response", text: "Qin waits." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "revised-read",
    exchangeId: "first",
    playerText: "Hello",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const second = await chains.append({
    worldId,
    chainId: "revised-read",
    exchangeId: "second",
    playerText: "I wait.",
    modelHost: host,
  });
  const secondPlayer = second.events.findLast(
    (event) => event.kind === "player",
  )!;
  const revised = await chains.revisePlayer({
    operationId: "revise-read",
    worldId,
    chainId: "revised-read",
    eventId: secondPlayer.id,
    replacementExchangeId: "second-revised",
    replacementText: "I lend the umbrella",
    continuation: "continue_context",
  });
  const revisedHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          patch("revised-write", "relationship", "Trust after an umbrella"),
          patch("forbidden", "private", "Forged"),
        ],
      },
      { outcome: "response", text: "Qin accepts the umbrella." },
    ],
  });
  const view = await new PlayCallChain(new FileNativeWorldStore(root)).append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: "second-revised",
    playerText: "",
    modelHost: revisedHost,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: playPreset() }),
  });
  expect(view.status).toBe("ready");
  expect(
    view.events.find(
      (event) =>
        event.kind === "tool_result" && event.callId === "revised-write",
    ),
  ).toMatchObject({ ok: true });
  expect(
    view.events.find(
      (event) => event.kind === "tool_result" && event.callId === "forbidden",
    ),
  ).toMatchObject({ ok: false });
  expect(
    (await worlds.bindPlayCallChain(worldId)).files[
      "state/characters/qin.yaml"
    ],
  ).toContain("Trust after an umbrella");
});

test("新的发送与空输入重编译，冷恢复保留原生对话和当轮快照", async () => {
  const { worlds, worldId } = await createWorld("live-prompts");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "First exact native response." },
      { outcome: "response", text: "Second exact native response." },
      { outcome: "response", text: "Third exact native response." },
    ],
  });
  const first = playPreset();
  const latest = structuredClone(first);
  latest.id = "latest-preset";
  latest.revision = "latest-revision";
  latest.definition.playPrompts!.splice(0, 0, {
    kind: "user",
    id: "live-rule",
    name: "Live rule",
    enabled: true,
    body: "LATEST LIVE RULE",
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "live-prompts",
    exchangeId: "first",
    playerText: "First input.",
    hostBinding: hostBinding(),
    playPreset: first,
    modelBinding: modelBinding(),
    modelHost,
  });
  await chains.append({
    worldId,
    chainId: "live-prompts",
    exchangeId: "second",
    playerText: "Second input.",
    modelHost,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: latest,
      }),
  });
  expect(JSON.stringify(modelHost.requests[1]!.bootstrap)).toContain(
    "LATEST LIVE RULE",
  );
  expect(
    sent(modelHost.requests[1]!).slice(
      0,
      sent(modelHost.requests[0]!).length + 1,
    ),
  ).toEqual([
    ...sent(modelHost.requests[0]!),
    expect.objectContaining({
      kind: "assistant",
      text: "First exact native response.",
    }),
  ]);
  expect(JSON.stringify(modelHost.requests[1]!.bootstrap)).not.toContain(
    "First exact native response.",
  );
  const resumed = new PlayCallChain(worlds);
  expect(await resumed.inspectWorld(worldId)).toMatchObject({
    playPreset: { id: "latest-preset" },
  });
  await resumed.append({
    worldId,
    chainId: "live-prompts",
    exchangeId: "third",
    playerText: "",
    modelHost,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: first,
      }),
  });
  expect(JSON.stringify(modelHost.requests[2]!.bootstrap)).not.toContain(
    "LATEST LIVE RULE",
  );
  expect(sent(modelHost.requests[2]!).slice(0, -2)).toEqual(
    sent(modelHost.requests[1]!),
  );
  expect(sent(modelHost.requests[2]!).at(-1)).toMatchObject({
    kind: "runtime_notice",
    notice: "continuation",
  });
});

test("修正后并发观察与续写：单飞水合不让磁盘快照覆盖运行中的会话", async () => {
  const { worlds, worldId } = await createWorld("play-chain-revise-concurrent");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "第一段回复" },
      { outcome: "response", text: "第二段回复" },
      { outcome: "response", text: "修正后续写一" },
      { outcome: "response", text: "修正后续写二" },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const initial = await chains.start({
    worldId,
    chainId: "play-chain-revise-concurrent",
    exchangeId: "revise-concurrent-first",
    playerText: "第一次行动",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const second = await chains.append({
    worldId,
    chainId: initial.chainId,
    exchangeId: "revise-concurrent-second",
    playerText: "第二次行动",
    modelHost: host,
  });
  const secondPlayer = second.events.findLast(
    (event) => event.kind === "player",
  )!;
  const revised = await chains.revisePlayer({
    operationId: "revise-concurrent-operation",
    worldId,
    chainId: second.chainId,
    eventId: secondPlayer.id,
    replacementExchangeId: "revise-concurrent-replacement",
    replacementText: "第二次行动（修正）",
    continuation: "continue_context",
  });
  const chainId = revised.playCallChain.chainId;
  const [, continued] = await Promise.all([
    chains.inspectWorld(worldId),
    chains.append({
      worldId,
      chainId,
      exchangeId: "revise-concurrent-after-observe",
      playerText: "第三次行动",
      modelHost: host,
    }),
  ]);
  expect(continued).toMatchObject({ status: "ready" });
  await expect(
    chains.append({
      worldId,
      chainId,
      exchangeId: "revise-concurrent-after-continue",
      playerText: "第四次行动",
      modelHost: host,
    }),
  ).resolves.toMatchObject({ status: "ready" });
});

test("内存中的游玩会话最多保留最近使用的 3 个世界，打开第 4 个时回收最久未用的会话（#93）", async () => {
  const { worlds, worldId: oldest } = await createWorld("residency-lru");
  const later = [
    await createWorldIn(worlds, "residency-lru-b"),
    await createWorldIn(worlds, "residency-lru-c"),
    await createWorldIn(worlds, "residency-lru-d"),
  ];
  const chains = new PlayCallChain(worlds);
  await startChain(chains, oldest, "lru-a");
  for (const [index, worldId] of later.entries())
    await startChain(chains, worldId, `lru-${index}`);
  await vi.waitFor(() => expect(chains.residentWorldIds()).toEqual(later));
});

test("有进行中调用的世界即使最久未用也不会被回收（#93）", async () => {
  const { worlds, worldId: busy } = await createWorld("residency-busy");
  const idle = [
    await createWorldIn(worlds, "residency-busy-b"),
    await createWorldIn(worlds, "residency-busy-c"),
    await createWorldIn(worlds, "residency-busy-d"),
  ] as const;
  const chains = new PlayCallChain(worlds);
  const answer = scriptedHost("进行中的回复");
  let reachProvider!: () => void;
  const providerReached = new Promise<void>((resolve) => {
    reachProvider = resolve;
  });
  let release!: () => void;
  const providerReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inFlight = chains.start({
    worldId: busy,
    chainId: "busy-chain",
    exchangeId: "busy-start",
    playerText: "进入房间。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: {
      binding: modelBinding,
      exchange: async (request, observer) => {
        reachProvider();
        await providerReleased;
        return answer.exchange(request, observer);
      },
    },
  });
  await providerReached;
  for (const [index, worldId] of idle.entries())
    await startChain(chains, worldId, `busy-${index}`);
  await vi.waitFor(() =>
    expect(chains.residentWorldIds()).toEqual([busy, idle[1], idle[2]]),
  );
  release();
  await expect(inFlight).resolves.toMatchObject({ status: "ready" });
});

test("有排队或正在执行的世界操作时，即使最久未用也不回收该世界的会话（#93）", async () => {
  const { worlds, worldId: queued } = await createWorld("residency-queued");
  const others = [
    await createWorldIn(worlds, "residency-queued-b"),
    await createWorldIn(worlds, "residency-queued-c"),
    await createWorldIn(worlds, "residency-queued-d"),
  ] as const;
  const chains = new PlayCallChain(worlds);
  await startChain(chains, queued, "queued-0");
  await startChain(chains, others[0], "queued-1");
  await startChain(chains, others[1], "queued-2");
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const operation = worlds.operations.withWorldAuthorityLock(
    queued,
    () => held,
  );
  await startChain(chains, others[2], "queued-3");
  await vi.waitFor(() =>
    expect(chains.residentWorldIds()).toEqual([queued, others[1], others[2]]),
  );
  release();
  await operation;
  const fifth = await createWorldIn(worlds, "residency-queued-e");
  await startChain(chains, fifth, "queued-4");
  await vi.waitFor(() =>
    expect(chains.residentWorldIds()).toEqual([others[1], others[2], fifth]),
  );
});

test("回收后继续游玩、修改玩家消息并读取上下文，结果与未回收的会话一致（#93）", async () => {
  const { worlds, worldId: evicted } = await createWorld(
    "residency-equivalent",
  );
  const control = await createWorldIn(worlds, "residency-equivalent-control");
  const extra = [
    await createWorldIn(worlds, "residency-equivalent-b"),
    await createWorldIn(worlds, "residency-equivalent-c"),
    await createWorldIn(worlds, "residency-equivalent-d"),
  ];
  const chains = new PlayCallChain(worlds);
  const controlChains = new PlayCallChain(worlds);
  const playThrough = async (
    playChains: PlayCallChain,
    worldId: string,
    label: string,
    between: () => Promise<void>,
  ) => {
    const host = scriptedHost(
      "第一段回复",
      "第二段回复",
      "第三段回复",
      "修正后的回复",
    );
    await playChains.start({
      worldId,
      chainId: `${label}-chain`,
      exchangeId: `${label}-first`,
      playerText: "第一次行动",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: host,
    });
    const second = await playChains.append({
      worldId,
      chainId: `${label}-chain`,
      exchangeId: `${label}-second`,
      playerText: "第二次行动",
      modelHost: host,
    });
    await between();
    const secondPlayer = second.events.findLast(
      (event) => event.kind === "player",
    )!;
    const revised = await playChains.revisePlayer({
      operationId: `${label}-revise`,
      worldId,
      chainId: second.chainId,
      eventId: secondPlayer.id,
      replacementExchangeId: `${label}-replacement`,
      replacementText: "第二次行动（修正）",
      continuation: "continue_context",
    });
    const continued = await playChains.append({
      worldId,
      chainId: revised.playCallChain.chainId,
      exchangeId: `${label}-third`,
      playerText: "第三次行动",
      modelHost: host,
    });
    const reading = await playChains.inspectReading(
      worldId,
      continued.parentHead,
    );
    return {
      revised: playTrace(revised.playCallChain),
      continued: playTrace(continued),
      reading: {
        requestExchange: reading?.requestExchange,
        promptExchanges: reading?.promptHistory?.map((run) => run.exchange),
      },
    };
  };
  const evictedTrace = await playThrough(
    chains,
    evicted,
    "evicted",
    async () => {
      for (const [index, worldId] of extra.entries())
        await startChain(chains, worldId, `equivalent-${index}`);
      await vi.waitFor(() =>
        expect(chains.residentWorldIds()).not.toContain(evicted),
      );
    },
  );
  const controlTrace = await playThrough(
    controlChains,
    control,
    "control",
    () => Promise.resolve(),
  );
  expect(evictedTrace).toEqual(controlTrace);
});

test("回收与同一世界的读取交错时，读取不写回旧会话，发送结果不丢失（#93）", async () => {
  const { worlds, worldId: evicted } = await createWorld(
    "residency-interleave",
  );
  const others = [
    await createWorldIn(worlds, "residency-interleave-b"),
    await createWorldIn(worlds, "residency-interleave-c"),
    await createWorldIn(worlds, "residency-interleave-d"),
  ] as const;
  const chains = new PlayCallChain(worlds);
  await startChain(chains, evicted, "interleave");
  await startChain(chains, others[0], "interleave-b");
  await startChain(chains, others[1], "interleave-c");
  // Injection point: the read pauses after it has loaded the evicted session.
  const readCurrent = worlds.playAdvances.readCurrent.bind(worlds.playAdvances);
  let reachGate!: () => void;
  const readPaused = new Promise<void>((resolve) => {
    reachGate = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let paused = false;
  vi.spyOn(worlds.playAdvances, "readCurrent").mockImplementation(
    async (worldId, chainId) => {
      if (worldId === evicted && !paused) {
        paused = true;
        reachGate();
        await gate;
      }
      return readCurrent(worldId, chainId);
    },
  );
  const reading = chains.inspectWorld(evicted);
  await readPaused;
  // While the read is paused, the evicted world becomes least recently used.
  await chains.inspectWorld(others[0]);
  await chains.inspectWorld(others[1]);
  await startChain(chains, others[2], "interleave-d");
  await vi.waitFor(() =>
    expect(chains.residentWorldIds()).toEqual([
      others[0],
      others[1],
      others[2],
    ]),
  );
  const sent = await chains.append({
    worldId: evicted,
    chainId: "interleave-chain",
    exchangeId: "interleave-send",
    playerText: "发送中的行动",
    modelHost: scriptedHost("发送后的回复"),
  });
  release();
  const observed = await reading;
  expect(observed).not.toBeNull();
  expect(playTrace(observed!)).toEqual(playTrace(sent));
  const durable = await new PlayCallChain(worlds).inspectWorld(evicted);
  expect(playTrace(durable!)).toEqual(playTrace(sent));
  expect(
    sent.events.filter(
      (event) => event.kind === "player" && event.text === "发送中的行动",
    ),
  ).toHaveLength(1);
});

/** Opens another world in an existing store; residency tests need several. */
async function createWorldIn(
  worlds: FileNativeWorldStore,
  label: string,
): Promise<string> {
  const created = await worlds.createFromContentPackage({
    operationId: `create-${label}-world`,
    sourcePackageId: `${label}-package`,
    sourcePackageTitle: `${label} package`,
    packageFiles: worldFiles(),
    prompt: { hostBinding: hostBinding(), modelBinding: modelBinding() },
  });
  if (created.outcome !== "created") throw new Error("world was not created");
  return created.world.worldId;
}

function scriptedHost(...texts: string[]): ScriptedModelHost {
  return new ScriptedModelHost({
    binding: modelBinding(),
    steps: texts.map((text) => ({ outcome: "response", text })),
  });
}

/** Starts a one-exchange chain whose chain ID is `${label}-chain`. */
function startChain(chains: PlayCallChain, worldId: string, label: string) {
  return chains.start({
    worldId,
    chainId: `${label}-chain`,
    exchangeId: `${label}-start`,
    playerText: "进入房间。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: scriptedHost(`${label} 回复`),
  });
}

/** The in-progress advance marker of a call chain (ADR-0044). */
function advanceMarkerPath(
  root: string,
  worldId: string,
  chainId: string,
): string {
  return join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-advances",
    createHash("sha256").update(chainId).digest("hex"),
    "in-progress.json",
  );
}

/** Observable play state, without IDs that legitimately differ between worlds. */
function playTrace(view: V1PlayCallChainView) {
  return {
    status: view.status,
    events: view.events.map((event) => [
      event.kind,
      "text" in event ? event.text : undefined,
    ]),
  };
}

test("游玩主链在 64 次请求后暂停，重启、继续和取消均保留已结算写入", async () => {
  const { worlds, worldId, root } = await createWorld("play-dispatch-budget");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "write-once",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "门已经打开。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      ...Array.from({ length: 63 }, (_, index) => ({
        outcome: "response" as const,
        toolCalls: [
          {
            id: `read-${index + 1}`,
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
        ],
      })),
      { outcome: "response", text: "你穿过门。" },
    ],
  });
  const chainId = "bounded-play";
  const first = await new PlayCallChain(worlds).start({
    worldId,
    chainId,
    exchangeId: "first",
    playerText: "打开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelHost.binding(),
    modelHost,
  });
  expect(modelHost.requests).toHaveLength(64);
  expect(first).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailureKind: "dispatch_budget",
  });
  expect(first.lastFailure).toContain("64");
  expect(first.events.at(-1)).toMatchObject({
    kind: "tool_result",
    callId: "read-63",
    ok: true,
  });
  const state = await worlds.readSurface(worldId, "state");
  const situation = state.find(({ path }) => path === "current-situation.yaml");
  expect(situation?.contents).toContain("门已经打开。");

  const coldWorlds = new FileNativeWorldStore(root);
  const coldChain = new PlayCallChain(coldWorlds);
  expect(await coldWorlds.playTimeline.readPage(worldId, 40)).toMatchObject({
    activeStatus: "interrupted",
    activeCanRetry: true,
    activeLastFailureKind: "dispatch_budget",
  });
  expect(await coldChain.inspectWorld(worldId)).toMatchObject({
    lastFailureKind: "dispatch_budget",
    parentHead: first.parentHead,
  });
  expect(coldChain.cancel({ worldId, chainId, exchangeId: "first" })).toEqual({
    outcome: "not_running",
  });
  expect(modelHost.requests).toHaveLength(64);

  let markStarted!: (request: ModelHostExchange) => void;
  const started = new Promise<ModelHostExchange>((resolve) => {
    markStarted = resolve;
  });
  const waitingHost: ModelHost = {
    binding: modelBinding,
    async exchange(request, observer) {
      markStarted(request);
      await new Promise<void>((resolve) =>
        observer!.signal!.addEventListener("abort", () => resolve(), {
          once: true,
        }),
      );
      return { text: "取消后晚到的叙事。" };
    },
  };
  const resumed = coldChain.append({
    worldId,
    chainId,
    exchangeId: "resume",
    playerText: "",
    modelHost: waitingHost,
  });
  const resumedRequest = await started;
  const receipts = resumedRequest.appended.filter(
    (item) => item.kind === "tool",
  );
  expect(receipts).toHaveLength(64);
  expect(receipts[0]).toMatchObject({
    toolCallId: "write-once",
    markdown:
      '@current-situation write succeeded\nFinal: yaml:情况 = "门已经打开。"',
  });
  expect(receipts.at(-1)).toMatchObject({ toolCallId: "read-63" });
  expect(coldChain.cancel({ worldId, chainId, exchangeId: "resume" })).toEqual({
    outcome: "cancellation_requested",
  });
  expect(await resumed).toMatchObject({
    status: "interrupted",
    canRetry: true,
    parentHead: first.parentHead,
  });
  expect(await coldWorlds.readSurface(worldId, "state")).toEqual(state);

  const done = await coldChain.append({
    worldId,
    chainId,
    exchangeId: "resume-after-cancel",
    playerText: "",
    modelHost,
  });
  expect(done.status).toBe("ready");
  expect(modelHost.requests).toHaveLength(65);
  expect(modelHost.requests.at(-1)?.appended).toEqual(resumedRequest.appended);
  expect(await coldWorlds.readSurface(worldId, "state")).toEqual(state);
  const history = (await coldWorlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.slice(1)).toEqual(["打开门。", "你穿过门。"]);
}, 90_000);

test("玩家取消会终止当前 Provider 派发并保留已提交玩家原文", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-player-cancel",
  );
  let signal: AbortSignal | undefined;
  let markExchangeStarted: (() => void) | undefined;
  const exchangeStarted = new Promise<void>((resolve) => {
    markExchangeStarted = resolve;
  });
  let finishExchange: ((response: ModelHostResponse) => void) | undefined;
  const providerResult = new Promise<ModelHostResponse>((resolve) => {
    finishExchange = resolve;
  });
  const modelHost: ModelHost = {
    binding: modelBinding,
    async exchange(_request, observer) {
      signal = observer?.signal;
      markExchangeStarted?.();
      // This deliberately uncooperative adapter ignores AbortSignal. Runtime
      // must still discard the result when it eventually returns.
      return await providerResult;
    },
  };
  const chains = new PlayCallChain(worlds);
  const running = chains.start({
    worldId,
    chainId: "play-chain-player-cancel-contract",
    exchangeId: "exchange-player-cancel",
    playerText: "I ask Alex to wait while I reconsider.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  await exchangeStarted;

  const inspectedWhileRunning = await chains.inspectWorld(worldId);
  expect(inspectedWhileRunning).toMatchObject({
    status: "running",
    activeInvocation: {
      chainId: "play-chain-player-cancel-contract",
      exchangeId: "exchange-player-cancel",
      phase: "waiting",
      dispatches: 1,
    },
  });
  expect(inspectedWhileRunning?.activeInvocation).not.toHaveProperty(
    "abortable",
  );
  expect(inspectedWhileRunning?.activeInvocation).not.toHaveProperty(
    "controller",
  );
  expect(
    inspectedWhileRunning?.events.some(
      (event) => event.kind === "cancellation" || event.kind === "failure",
    ),
  ).toBe(false);
  expect(signal?.aborted).toBe(false);

  expect(
    chains.cancel({
      worldId,
      chainId: "play-chain-player-cancel-contract",
      exchangeId: "different-exchange",
    }),
  ).toEqual({ outcome: "not_running" });
  expect(signal?.aborted).toBe(false);
  expect(
    chains.cancel({
      worldId,
      chainId: "play-chain-player-cancel-contract",
      exchangeId: "exchange-player-cancel",
    }),
  ).toEqual({ outcome: "cancellation_requested" });

  expect(signal?.aborted).toBe(true);
  finishExchange?.({ text: "This late response must never be committed." });
  const interrupted = await running;
  expect(interrupted).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  expect(interrupted.activeInvocation).toBeUndefined();
  expect(
    interrupted.events.some(
      (event) =>
        event.kind === "cancellation" &&
        event.message.includes("player cancelled"),
    ),
  ).toBe(true);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I ask Alex to wait while I reconsider.",
  ]);
  // Simulate the persisted disposition written by releases before #144.
  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update(interrupted.chainId).digest("hex"),
  );
  const statePath = join(contextRoot, "state.json");
  const state = JSON.parse(await readFile(statePath, "utf8")) as Record<
    string,
    unknown
  >;
  await writeFile(statePath, JSON.stringify({ ...state, canRetry: false }));
  if (typeof state.continuationDigest !== "string")
    throw new Error("missing continuation digest");
  const continuationPath = join(
    contextRoot,
    "continuations",
    `${state.continuationDigest}.json`,
  );
  const continuation = JSON.parse(await readFile(continuationPath, "utf8")) as {
    lastRequestDigest: string;
  };
  const request = JSON.parse(
    await readFile(
      join(contextRoot, "requests", `${continuation.lastRequestDigest}.json`),
      "utf8",
    ),
  ) as ModelHostExchange;
  request.appended.push({
    kind: "assistant",
    text: "",
    toolCalls: [],
    providerState: {
      protocol: "chat_completions",
      assistantMessage: { role: "user" },
    },
  });
  const malformedRequest = JSON.stringify(request);
  const requestDigest = createHash("sha256")
    .update(malformedRequest)
    .digest("hex");
  await writeFile(
    join(contextRoot, "requests", `${requestDigest}.json`),
    malformedRequest,
  );
  const malformedContinuation = JSON.stringify({
    ...continuation,
    lastRequestDigest: requestDigest,
  });
  const continuationDigest = createHash("sha256")
    .update(malformedContinuation)
    .digest("hex");
  await writeFile(
    join(contextRoot, "continuations", `${continuationDigest}.json`),
    malformedContinuation,
  );
  await writeFile(
    statePath,
    JSON.stringify({ ...state, canRetry: false, continuationDigest }),
  );
  expect(
    (await new FileNativeWorldStore(root).playTimeline.readPage(worldId, 40))
      .activeCanRetry,
  ).toBe(false);
  await writeFile(statePath, JSON.stringify({ ...state, canRetry: false }));
  const coldWorlds = new FileNativeWorldStore(root);
  expect(
    (await coldWorlds.playTimeline.readPage(worldId, 40)).activeCanRetry,
  ).toBe(true);
  const cold = new PlayCallChain(coldWorlds);
  expect(await cold.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  const retryHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Alex waits." }],
  });
  const resumed = await cold.append({
    worldId,
    chainId: interrupted.chainId,
    exchangeId: "retry-cancelled",
    playerText: "",
    modelHost: retryHost,
  });
  expect(resumed.status).toBe("ready");
  const history = (await coldWorlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(
    history.filter((text) => text === "I ask Alex to wait while I reconsider."),
  ).toHaveLength(1);
  expect(history).toContain("Alex waits.");
});

test("删除进行中生成的世界：先中止生成再删除，删除成功且生成以中断结束（#72）", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-delete-during-generation",
  );
  let markExchangeStarted: (() => void) | undefined;
  const exchangeStarted = new Promise<void>((resolve) => {
    markExchangeStarted = resolve;
  });
  const modelHost: ModelHost = {
    binding: modelBinding,
    async exchange(_request, observer) {
      const signal = observer?.signal;
      markExchangeStarted?.();
      return new Promise<ModelHostResponse>((_resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => reject(new DOMException("aborted", "AbortError")),
          { once: true },
        );
      });
    },
  };
  const chains = new PlayCallChain(worlds);
  const running = chains.start({
    worldId,
    chainId: "play-chain-delete-during-generation",
    exchangeId: "exchange-delete-during-generation",
    playerText: "I walk out of the room while the story is generating.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  await exchangeStarted;

  await chains.abortWorld(worldId);
  chains.forgetWorld(worldId);
  await expect(worlds.deleteWorld(worldId)).resolves.toEqual({ deleted: true });
  await running.catch(() => undefined);
  await expect(worlds.recoverEndpoint(worldId)).rejects.toThrow();
});

test("Provider 游玩调用持有世界使用权，结束前不能开启修订 epoch", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-world-revision-lock",
  );
  let markExchangeStarted: (() => void) | undefined;
  const exchangeStarted = new Promise<void>((resolve) => {
    markExchangeStarted = resolve;
  });
  let finishExchange: (() => void) | undefined;
  const providerRelease = new Promise<void>((resolve) => {
    finishExchange = resolve;
  });
  const text = "Alex waits until the world revision can safely begin.";
  const modelHost: ModelHost = {
    binding: modelBinding,
    async exchange() {
      markExchangeStarted?.();
      await providerRelease;
      return {
        text,
        providerState: {
          protocol: "chat_completions",
          assistantMessage: { role: "assistant", content: text },
        },
      };
    },
  };
  const chains = new PlayCallChain(worlds);
  const running = chains.start({
    worldId,
    chainId: "play-chain-world-revision-lock-contract",
    exchangeId: "exchange-world-revision-lock",
    playerText: "I wait before revising the world.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  await exchangeStarted;

  const workspace = new WorldRevisionWorkspace({
    store: new FileNativeWorldRevisionStore(root),
    worlds,
  });
  await expect(workspace.open(worldId)).rejects.toThrow(
    /operation is still finishing/u,
  );
  expect(await worlds.readWorldRevisionLock(worldId)).toBeNull();

  finishExchange?.();
  await expect(running).resolves.toMatchObject({ status: "ready" });
  const epoch = await workspace.open(worldId);
  expect(epoch.lifecycle).toBe("active");
  await workspace.discard({ worldId, epochId: epoch.epochId });
});

test.each(["manual", "ai"] as const)(
  "%s 世界修订应用后冷恢复旧游玩授权，并允许开启新上下文",
  async (source) => {
    const { worlds, worldId, root } = await createWorld(
      "revision-authorization",
    );
    const chains = new PlayCallChain(worlds);
    const before = await chains.start({
      worldId,
      chainId: "before-revision",
      exchangeId: "before-revision",
      playerText: "Wait.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: new ScriptedModelHost({
        binding: modelBinding(),
        steps: [{ outcome: "response", text: "Alex waits." }],
      }),
    });
    const workspace = new WorldRevisionWorkspace({
      store: new FileNativeWorldRevisionStore(root),
      worlds,
    });
    let epoch = await workspace.open(worldId);
    const path = "state/current-situation.yaml";
    const beforeContents = epoch.files.find(
      (file) => file.path === path,
    )!.contents;
    const afterContents = beforeContents + "\nrevisionNote: revised\n";
    const files = epoch.files.map((file) =>
      file.path === path ? { ...file, contents: afterContents } : file,
    );
    const update = {
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
      files,
    };
    epoch =
      source === "manual"
        ? await workspace.replace(update)
        : await workspace.publishAi({
            ...update,
            afterRevision: contentTreeFingerprint(files),
            toolResults: [
              {
                toolCallId: "revision-write",
                markdown: "updated",
                isError: false,
                changeSetId: "change-set:00000000-0000-4000-8000-000000000001",
                changes: [
                  {
                    path,
                    kind: "modify",
                    before: beforeContents,
                    after: afterContents,
                  },
                ],
              },
            ],
          });
    expect(epoch.changes.at(-1)?.source).toBe(source);
    await workspace.apply({
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
    });
    const revisedHead = await worlds.currentHead(worldId);
    expect(revisedHead).not.toBe(before.parentHead);
    const restored = new PlayCallChain(new FileNativeWorldStore(root));
    await expect(restored.inspectWorld(worldId)).resolves.toMatchObject({
      chainId: before.chainId,
      parentHead: before.parentHead,
      status: "ready",
    });
    await expect(restored.observeWorld(worldId)).resolves.toMatchObject({
      chainId: before.chainId,
    });
    await expect(
      restored.append({
        worldId,
        chainId: before.chainId,
        exchangeId: "stale-append",
        playerText: "Continue.",
        modelHost: new ScriptedModelHost({
          binding: modelBinding(),
          steps: [],
        }),
      }),
    ).rejects.toThrow(/fresh context/u);
    await expect(
      restored.start({
        worldId,
        chainId: "after-revision",
        exchangeId: "after-revision",
        playerText: "Continue.",
        hostBinding: hostBinding(),
        playPreset: playPreset(),
        modelBinding: modelBinding(),
        modelHost: new ScriptedModelHost({
          binding: modelBinding(),
          steps: [{ outcome: "response", text: "Continued." }],
        }),
      }),
    ).resolves.toMatchObject({ chainId: "after-revision", status: "ready" });
  },
);

test("浏览器进度流断开不会隐式取消 Runtime 调用或改变 Authority", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-browser-stream-disconnect",
  );
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "Alex answers even though the browser progress stream closed.",
        deltas: [
          { kind: "reasoning", text: "checking" },
          { kind: "text", text: "Alex answers" },
        ],
      },
    ],
  });
  const chains = new PlayCallChain(worlds);

  const completed = await chains.start({
    worldId,
    chainId: "play-chain-browser-stream-disconnect-contract",
    exchangeId: "exchange-browser-stream-disconnect",
    playerText: "I keep waiting after the browser stream closes.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
    observer: {
      onSnapshot() {
        throw new Error("Browser snapshot stream closed");
      },
      onAssistantDelta() {
        throw new Error("Browser delta stream closed");
      },
    },
  });

  expect(completed.status).toBe("ready");
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I keep waiting after the browser stream closes.",
    "Alex answers even though the browser progress stream closed.",
  ]);
});

test.each([
  { next: "retry", playerText: "", firstStatus: "interrupted" },
  { next: "continue", playerText: "", firstStatus: "ready" },
  { next: "new-player", playerText: "I ask Alex again.", firstStatus: "ready" },
])(
  "Runtime 页面读取提供当前调用身份：$next",
  async ({ next, playerText, firstStatus }) => {
    const { root, worldId, runtime } = await createRuntimeWithModel(
      "runtime-running-identity",
    );
    const dispatches = [
      Promise.withResolvers<AbortSignal>(),
      Promise.withResolvers<AbortSignal>(),
    ];
    const responses = [
      Promise.withResolvers<Response>(),
      Promise.withResolvers<Response>(),
    ];
    let dispatch = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (_url, options) => {
        const signal = options?.signal;
        if (signal === undefined || signal === null)
          throw new Error("Provider dispatch requires a cancellation signal");
        const response = responses[dispatch]!;
        dispatches[dispatch++]!.resolve(signal);
        signal.addEventListener("abort", () => response.reject(signal.reason), {
          once: true,
        });
        return response.promise;
      }),
    );
    const chainId = "runtime-running-identity";
    let running: Promise<V1Response> | undefined;
    const cancel = (exchangeId: string) =>
      runtime.handle({
        type: "play.chain.cancel",
        worldId,
        chainId,
        exchangeId,
      });
    const readPage = async () =>
      (await runtime.handle({ type: "play.timeline.page", worldId, limit: 1 }))
        .result as V1PlayTimelinePage;
    try {
      running = runtime.handle({
        type: "play.chain.start",
        worldId,
        chainId,
        exchangeId: "original-player",
        playerText: "I wait for Alex.",
      });
      await dispatches[0]!.promise;
      const opened = (await runtime.handle({ type: "world.read", worldId }))
        .result as { playCallChain: null; playTimeline: V1PlayTimelinePage };
      expect(opened.playCallChain).toBeNull();
      expect(opened.playTimeline).toMatchObject({
        activeChainId: chainId,
        activeStatus: "running",
        activeInvocationExchangeId: "original-player",
      });
      expect(await readPage()).toMatchObject({
        activeInvocationExchangeId: "original-player",
      });
      if (next === "retry")
        expect((await cancel("original-player")).result).toEqual({
          outcome: "cancellation_requested",
        });
      else responses[0]!.resolve(playNarrativeResponse());
      await running;
      expect(await readPage()).toMatchObject({
        activeStatus: firstStatus,
        activeInvocationExchangeId: null,
      });

      running = runtime.handle({
        type: "play.chain.append",
        worldId,
        chainId,
        exchangeId: next,
        playerText,
      });
      const retrySignal = await dispatches[1]!.promise;
      const retryPage = await readPage();
      expect(retryPage).toMatchObject({
        activeChainId: chainId,
        activeStatus: "running",
        activeInvocationExchangeId: next,
      });
      expect((await cancel("original-player")).result).toEqual({
        outcome: "not_running",
      });
      expect(retrySignal.aborted).toBe(false);
      const restarted = new V1Runtime({
        dataRoot: root,
        configRoot: join(root, "config"),
      });
      await restarted.initialize();
      expect(
        (await restarted.handle({ type: "world.read", worldId })).result,
      ).toMatchObject({ playTimeline: { activeInvocationExchangeId: null } });
      expect(
        (await cancel(retryPage.activeInvocationExchangeId!)).result,
      ).toEqual({
        outcome: "cancellation_requested",
      });
      expect(retrySignal.aborted).toBe(true);
      await running;
      expect(await readPage()).toMatchObject({
        activeInvocationExchangeId: null,
      });
    } finally {
      await cancel("original-player");
      await cancel(next);
      await running;
      vi.unstubAllGlobals();
    }
  },
);

function playNarrativeResponse(text = "Alex nods."): Response {
  return new Response(
    JSON.stringify({
      choices: [
        {
          message: { role: "assistant", content: text },
          finish_reason: "stop",
        },
      ],
    }),
    { headers: { "Content-Type": "application/json" } },
  );
}

test("全新游玩与对应预览按顺序各带一次已提交开场白和叙事", async () => {
  const { root, worldId, runtime } = await createRuntimeWithModel(
    "fresh-opening-history",
  );
  const worlds = new FileNativeWorldStore(root);
  const opening = (await worlds.recoverEndpoint(worldId)).history[0]!.exactText;
  const action = "I wait by the lamp.";
  const prose = "Alex nods.";
  const secondAction = "I set the lamp down.";
  const secondProse = "Alex opens the door.";
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((_url, options) => {
      const body = JSON.parse(options?.body as string) as {
        messages: { content: string | null }[];
      };
      requests.push(body.messages.map(({ content }) => content).join("\n"));
      return Promise.resolve(
        playNarrativeResponse(requests.length === 2 ? secondProse : prose),
      );
    }),
  );

  const send = (target: V1Runtime, chainId: string, playerText: string) =>
    target.handle({
      type: "play.chain.start",
      worldId,
      chainId,
      exchangeId: chainId,
      playerText,
    });
  const first = (await send(runtime, "first", action))
    .result as V1PlayCallChainView;
  expect(requests[0]!.split(opening)).toHaveLength(2);
  expect(first.status).toBe("ready");
  const second = (
    await runtime.handle({
      type: "play.chain.append",
      worldId,
      chainId: first.chainId,
      exchangeId: "second",
      playerText: secondAction,
    })
  ).result as V1PlayCallChainView;
  expect(second.status).toBe("ready");
  expect(requests[1]!.split(opening)).toHaveLength(2);
  expect(requests[1]!.split(prose)).toHaveLength(2);

  // A revision advances the current endpoint, so the read endpoint previews
  // an actual fresh context rather than the still-appendable native session.
  await advanceOutsidePlay(worlds, worldId, "before-fresh", second.parentHead);
  const restarted = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await restarted.initialize();
  const reading = (
    await restarted.handle({ type: "world.play-context.read", worldId })
  ).result as V1PlayContextReadingView;
  expect(reading.nextFreshContext?.contextMode).toBe("fresh");
  expect(requests).toHaveLength(2);
  const preview = reading
    .nextFreshContext!.preview.compilation.logicalMessages.filter(
      ({ role }) => role === "world_context",
    )
    .map(({ markdown }) => markdown)
    .join("\n\n");
  await send(restarted, "fresh", "I move closer.");
  expect(requests).toHaveLength(3);

  for (const material of [preview, requests[2]!]) {
    const originals = [opening, action, prose, secondAction, secondProse];
    for (const original of originals)
      expect.soft(material.split(original), original).toHaveLength(2);
    const positions = originals.map((original) => material.indexOf(original));
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    expect.soft(material).toContain("isOpening=true");
  }
  expect(requests[2]).toContain(preview);
});

async function createRuntimeWithModel(label: string) {
  const { root, worldId } = await createWorld(label);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  await runtime.handle({
    type: "model.save",
    connection: {
      name: "Play identity",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "secret",
      modelId: "test",
      contextWindowTokens: 32_000,
      maxOutputTokens: 2_000,
    },
  });
  return { root, worldId, runtime };
}

test("Runtime 在后置生成期间显示运行中，完成后清除调用身份", async () => {
  const { worldId, runtime } = await createRuntimeWithModel(
    "runtime-followup-identity",
  );
  const created = (
    await runtime.handle({
      type: "play.create",
      name: "Followups",
      files: firstPartyActionChoicesPresetFiles,
    })
  ).result as { preset: { id: string } };
  await runtime.handle({
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: { kind: "preset", id: created.preset.id },
  });
  const followupStarted = Promise.withResolvers<void>();
  let dispatch = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (_url, options) => {
      if (dispatch++ === 0) return playNarrativeResponse();
      const signal = options?.signal;
      if (signal === undefined || signal === null)
        throw new Error("Provider dispatch requires a cancellation signal");
      followupStarted.resolve();
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("Player cancelled", "AbortError")),
          {
            once: true,
          },
        );
      });
    }),
  );
  const chainId = "runtime-followup-identity";
  const exchangeId = "followup-player";
  const running = runtime.handle({
    type: "play.chain.start",
    worldId,
    chainId,
    exchangeId,
    playerText: "I ask Alex.",
  });
  try {
    await followupStarted.promise;
    expect(
      (await runtime.handle({ type: "world.read", worldId })).result,
    ).toMatchObject({
      head: "commit:2",
      playTimeline: {
        activeStatus: "running",
        activeInvocationExchangeId: exchangeId,
      },
    });
    expect(
      (await runtime.handle({ type: "play.timeline.page", worldId, limit: 1 }))
        .result,
    ).toMatchObject({
      activeStatus: "running",
      activeInvocationExchangeId: exchangeId,
    });
  } finally {
    await runtime.handle({
      type: "play.chain.cancel",
      worldId,
      chainId,
      exchangeId,
    });
    await running;
    vi.unstubAllGlobals();
  }
  expect(
    (await runtime.handle({ type: "world.read", worldId })).result,
  ).toMatchObject({
    playTimeline: { activeStatus: "ready", activeInvocationExchangeId: null },
  });
});

test("检查进度不会把本进程仍在等待的 Provider 派发误判为遗留推进", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-live-inspection-race",
  );
  let markExchangeStarted: (() => void) | undefined;
  const exchangeStarted = new Promise<void>((resolve) => {
    markExchangeStarted = resolve;
  });
  let finishExchange: (() => void) | undefined;
  const providerRelease = new Promise<void>((resolve) => {
    finishExchange = resolve;
  });
  const modelHost: ModelHost = {
    binding: modelBinding,
    async exchange() {
      markExchangeStarted?.();
      await providerRelease;
      const text = "Alex answers after the live progress inspection.";
      return {
        text,
        providerState: {
          protocol: "chat_completions",
          assistantMessage: { role: "assistant", content: text },
        },
      };
    },
  };
  const chains = new PlayCallChain(worlds);
  const running = chains.start({
    worldId,
    chainId: "play-chain-live-inspection-race-contract",
    exchangeId: "exchange-live-inspection-race",
    playerText: "I wait for Alex while checking the progress display.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  await exchangeStarted;

  const inspected = await chains.inspectWorld(worldId);
  finishExchange?.();
  const completed = await running;

  expect(inspected).toMatchObject({
    status: "running",
    activeInvocation: {
      chainId: "play-chain-live-inspection-race-contract",
      exchangeId: "exchange-live-inspection-race",
      phase: "waiting",
    },
  });
  expect(completed).toMatchObject({ status: "ready", parentHead: "commit:2" });
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I wait for Alex while checking the progress display.",
    "Alex answers after the live progress inspection.",
  ]);
});

test("Provider 派发前取消保留冻结请求，空输入可继续且不重复玩家原文", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-player-cancel-before-dispatch",
  );
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "Alex answers only after the explicitly resumed request.",
      },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const running = chains.start({
    worldId,
    chainId: "play-chain-cancel-before-dispatch",
    exchangeId: "exchange-cancel-before-dispatch",
    playerText: "I ask Alex a question, then pause before dispatch.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(
    chains.cancel({
      worldId,
      chainId: "play-chain-cancel-before-dispatch",
      exchangeId: "exchange-cancel-before-dispatch",
    }),
  ).toEqual({ outcome: "cancellation_requested" });
  const interrupted = await running;
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  expect(modelHost.requests).toHaveLength(0);

  const resumed = await chains.append({
    worldId,
    chainId: "play-chain-cancel-before-dispatch",
    exchangeId: "exchange-resume-after-cancel",
    playerText: "",
    modelHost,
  });
  expect(resumed).toMatchObject({ status: "ready", canRetry: false });
  expect(modelHost.requests).toHaveLength(1);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I ask Alex a question, then pause before dispatch.",
    "Alex answers only after the explicitly resumed request.",
  ]);
});

test("长调用轨迹按稳定游标读取摘要，重型详情与旧事件不会随尾部追加重写", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-long-timeline",
  );
  const detailMarker = "tool-detail-must-stay-out-of-pages";
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: Array.from({ length: 30 }, (_, index) => ({
          id: `list-${index + 1}`,
          name: "state_list",
          arguments: { marker: detailMarker, index },
        })),
      },
      { outcome: "response", text: "The long trace is complete." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const completed = await chains.start({
    worldId,
    chainId: "play-chain-long-timeline",
    exchangeId: "play-chain-long-timeline-player",
    playerText: "Inspect many context entries.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  expect(completed.events).toHaveLength(40);

  const tail = await worlds.playTimeline.readPage(worldId, 10);
  expect(tail.items).toHaveLength(10);
  expect(tail.nextCursor).not.toBeNull();
  expect(JSON.stringify(tail)).not.toContain(detailMarker);
  const earlier = await worlds.playTimeline.readPage(
    worldId,
    10,
    tail.nextCursor!,
  );
  expect(earlier.generation).toBe(tail.generation);
  expect(earlier.items).toHaveLength(10);
  expect(JSON.stringify(earlier)).not.toContain(detailMarker);

  let page = tail;
  let selected: { chainId: string; eventId: number } | undefined;
  while (page.nextCursor !== null && selected === undefined) {
    page = await worlds.playTimeline.readPage(worldId, 10, page.nextCursor);
    const item = page.items.find(
      (candidate) =>
        candidate.kind === "event" && candidate.event.kind === "tool_call",
    );
    if (item?.kind === "event")
      selected = { chainId: item.chainId, eventId: item.event.id };
  }
  expect(selected).toBeDefined();
  const selectedDetail = await worlds.playTimeline.readDetail(
    worldId,
    selected!.chainId,
    selected!.eventId,
  );
  expect(selectedDetail.kind).toBe("tool_call");
  if (selectedDetail.kind !== "tool_call")
    throw new Error("Expected a tool-call timeline detail");
  expect(selectedDetail.arguments).toMatchObject({ marker: detailMarker });

  const [contextDirectory] = await readdir(
    join(root, "worlds-file-native", worldId, "runtime", "play-contexts"),
  );
  const oldEventPath = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    contextDirectory!,
    "events",
    "0000000003.json",
  );
  const oldEvent = await readFile(oldEventPath, "utf8");
  const continuation = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Only the tail advances." }],
  });
  const continued = await chains.append({
    worldId,
    chainId: completed.chainId,
    exchangeId: "play-chain-long-timeline-continuation",
    playerText: "",
    modelHost: continuation,
  });
  expect(await readFile(oldEventPath, "utf8")).toBe(oldEvent);
  const earlierWithCurrentHead = {
    ...earlier,
    activeParentHead: continued.parentHead,
  };
  await expect(
    worlds.playTimeline.readPage(worldId, 10, tail.nextCursor!),
  ).resolves.toEqual(earlierWithCurrentHead);

  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    contextDirectory!,
  );
  await writeFile(join(contextRoot, "base.json"), "not needed by a page\n");
  await rm(join(contextRoot, "continuations"), {
    recursive: true,
    force: true,
  });

  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const opened = (await runtime.handle({ type: "world.read", worldId }))
    .result as {
    state: unknown[];
    control: unknown[];
    history: unknown[];
    runtime: unknown;
    committedMessages: unknown[];
    playCallChain: unknown;
    playTimeline: { items: unknown[]; nextCursor: string | null };
  };
  expect(opened).toMatchObject({
    state: [],
    control: [],
    history: [],
    runtime: { surfaces: "lazy" },
    committedMessages: [],
    playCallChain: null,
  });
  expect(opened.playTimeline).toMatchObject({
    activeModelProtocol: "chat_completions",
    activeParentHead: continued.parentHead,
  });
  expect(opened.playTimeline.items.length).toBeLessThanOrEqual(40);
  expect(JSON.stringify(opened)).not.toContain(detailMarker);
  await expect(readdir(join(root, "artifact-store"))).rejects.toMatchObject({
    code: "ENOENT",
  });

  const runtimePage = (
    await runtime.handle({
      type: "play.timeline.page",
      worldId,
      limit: 10,
      cursor: tail.nextCursor!,
    })
  ).result;
  expect(runtimePage).toEqual({
    ...earlierWithCurrentHead,
    activeInvocationExchangeId: null,
  });
  const runtimeDetail = (
    await runtime.handle({
      type: "play.timeline.detail",
      worldId,
      chainId: selected!.chainId,
      eventId: selected!.eventId,
    })
  ).result;
  expect(JSON.stringify(runtimeDetail)).toContain(detailMarker);
  const stateSurface = (
    await runtime.handle({
      type: "world.surface.read",
      worldId,
      surface: "state",
    })
  ).result as ContentTreeFile[];
  expect(stateSurface).toContainEqual(
    expect.objectContaining({ path: "current-situation.yaml" }),
  );
  await expect(
    runtime.handle({ type: "world.play-decorations.read", worldId }),
  ).resolves.toMatchObject({
    result: { artifacts: [], extensions: [], artifactDebug: [] },
  });
});

test.each(["en", "zh-CN"] as const)(
  "%s play preload and read receipts explain actual write scopes",
  async (locale) => {
    const zh = locale === "zh-CN";
    const files = worldFiles();
    files.find(({ path }) => path === "control/frame.yaml")!.contents +=
      "  - slot: { kind: catalog, directory: records, maxEntries: 10 }\n" +
      "  - slot: { kind: node, document: '@ledger', locator: { yaml: [公开] } }\n";
    files.find(({ path }) => path === "control/player-views.yaml")!.contents =
      `format: narraeon.player-views/v1
views:
  - id: status
    title: 状态面板
    items:
      - id: place
        label: 宿舍门边
        select: { document: '@current-situation', locator: { yaml: [情况] } }
`;
    files.push(
      {
        path: "world/records/ledger.yaml",
        contents: `$document:
  id: record.ledger
  ref: ledger
  title: 留校登记
  summary: 检查进度。
  aliases: [值班记录]
公开:
  名单: 初始名单
内情: 未预载的记录
`,
      },
      {
        path: "world/records/archive.md",
        contents: `---
$document:
  id: record.archive
  ref: archive
  title: 校园档案
  summary: 窗边的备用记录。
  aliases: [Window archive]
---
# 校园档案

## Notes

Original 档案正文。
`,
      },
    );
    const chainId = `preload-read-scopes-${locale}`;
    const { worlds, worldId } = await createWorld(chainId, files);
    const patch = (
      id: string,
      target: string,
      edits: Record<string, unknown>[],
    ) => ({
      id,
      name: "world_patch",
      arguments: { documents: [{ target, edits }] },
    });
    const set = (yaml: string[], value: string) => ({
      op: "set",
      path: yaml,
      value,
    });
    const read = (id: string, ref: string) => ({
      id,
      name: "context_read",
      arguments: { documents: [ref] },
    });
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            patch("preloaded-document-write", "@current-situation", [
              set(["情况"], "Alex挪到窗边。"),
              { op: "set_metadata", summary: "新的情境摘要。" },
            ]),
            patch("preloaded-node-write", "@ledger", [
              set(["公开", "名单"], "更新名单"),
            ]),
            patch("unread-sibling-write", "@ledger", [
              set(["内情"], "不得写入"),
            ]),
            patch("node-metadata-write", "@ledger", [
              { op: "set_metadata", summary: "不得写入" },
            ]),
            {
              id: "root",
              name: "state_list",
              arguments: { parent: "@dir-/" },
            },
            {
              id: "catalog",
              name: "state_list",
              arguments: { parent: "@dir-/records" },
            },
            patch("catalog-only-write", "@archive", [
              { op: "set_metadata", summary: "不得写入" },
            ]),
            read("read-node", "@ledger#/内情"),
            read("read-yaml", "@current-situation"),
            read("read-markdown", "@archive"),
            patch("read-node-write", "@ledger", [set(["内情"], "精读后更新")]),
            patch("read-document-write", "@archive", [
              { op: "set_metadata", summary: "精读后更新" },
            ]),
          ],
        },
        { outcome: "response", text: "Alex把值班记录放回窗台。" },
      ],
    });
    const preset = builtinDefaultPlayPresetBinding(locale);
    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId,
      exchangeId: "first",
      playerText: "看向宿舍窗边。",
      hostBinding: presetHostBinding(preset),
      playPreset: preset,
      modelBinding: modelBinding(),
      modelHost: host,
    });

    const preload = host.requests[0]!.bootstrap.provider.preload?.markdown;
    expect(preload).toContain("@current-situation · resolved");
    expect(preload).toContain(
      zh
        ? "整份正文可直接写入，无需精读"
        : "write anywhere in its body without another read",
    );
    expect(preload).toContain("@ledger · yaml:公开 · resolved");
    expect(preload).toContain(
      zh ? "仅该节点及其子节点可直接写入" : "write only within this node",
    );
    expect(preload).toContain(
      zh
        ? "目录摘要不授予写入资格"
        : "Catalog summaries grant no write authorization",
    );
    expect(preload).toContain("情况: Alex守在宿舍门边。");
    expect(preload).toContain("名单: 初始名单");
    expect(preload).toContain("@archive");
    expect(preload).not.toContain("内情: 未预载的记录");
    expect(preload).not.toContain("Original 档案正文。");

    for (const [callId, ok] of [
      ["preloaded-document-write", true],
      ["preloaded-node-write", true],
      ["unread-sibling-write", false],
      ["node-metadata-write", false],
      ["catalog-only-write", false],
      ["read-node-write", true],
      ["read-document-write", true],
    ] as const)
      expect(view.events).toContainEqual(
        expect.objectContaining({ kind: "tool_result", callId, ok }),
      );

    const receipt = (id: string) => {
      const item = sent(host.requests[1]!).find(
        (entry) => entry.kind === "tool" && entry.toolCallId === id,
      );
      if (item?.kind !== "tool") throw new Error(`Missing receipt ${id}`);
      return item.markdown;
    };
    expect(receipt("root")).toContain(
      zh ? "- 目录 @dir-/records" : "- Directory @dir-/records",
    );
    expect(receipt("catalog")).toContain(
      zh
        ? "# 目录列表\n\n范围：状态 · @dir-/records\n覆盖：完整"
        : "# Directory listing\n\nScope: state · @dir-/records\nCoverage: complete",
    );
    expect(receipt("catalog")).toContain(
      `- ${zh ? "文档" : "Document"} @ledger · 留校登记 · YAML · 检查进度。`,
    );
    expect(receipt("catalog")).toContain(zh ? "完整返回：是" : "Complete: yes");
    expect(receipt("read-yaml")).toContain(
      zh ? "# 精确读取 @current-situation" : "# Exact read @current-situation",
    );
    expect(receipt("read-yaml")).toContain(
      zh ? "## 玩家视图读取绑定" : "## Player-view read bindings",
    );
    expect(receipt("read-yaml")).toContain(
      '宿舍门边 → @current-situation#yaml:["情况"]',
    );
    expect(receipt("read-yaml")).toContain(
      "title: 当前情境\nsummary: 新的情境摘要。",
    );
    expect(receipt("read-yaml")).toContain("情况: Alex挪到窗边。");
    expect(receipt("read-yaml")).not.toContain("$document");
    expect(receipt("read-markdown")).toContain(
      zh
        ? "[可写正文开始，定位从此处起算]\n# 校园档案\n\n## Notes\n\nOriginal 档案正文。\n[可写正文结束]"
        : "[Writable body starts; locators are relative to this point]\n# 校园档案\n\n## Notes\n\nOriginal 档案正文。\n[Writable body ends]",
    );
    expect(receipt("read-markdown")).toContain(
      zh ? "写入范围：整份文档" : "Write scope: whole document",
    );
    expect(receipt("read-node")).toContain(
      zh ? "# 精确读取 @ledger#/内情" : "# Exact read @ledger#/内情",
    );
    expect(receipt("read-node")).toContain("未预载的记录");
    expect(receipt("read-node")).not.toContain("更新名单");
    expect(receipt("read-node")).toContain(
      zh
        ? "写入范围：该节点及其子节点"
        : "Write scope: this node and its descendants",
    );
  },
);

test("新调用链拒绝未冻结的旧 context_list 名称", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-reject-unfrozen-context-list",
  );
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "legacy-list",
            name: "context_list",
            arguments: { source: "state", parent: "@dir-/" },
          },
        ],
      },
      { outcome: "response", text: "The rejected legacy call is ignored." },
    ],
  });

  const completed = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "play-chain-reject-unfrozen-context-list",
    exchangeId: "play-chain-reject-unfrozen-context-list-player",
    playerText: "Continue without using obsolete tools.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(modelHost.requests[0]?.tools.map(({ name }) => name)).not.toContain(
    "context_list",
  );
  expect(completed.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "legacy-list",
      ok: false,
    }),
  );
  expect(sent(modelHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "legacy-list",
    isError: true,
  });
});

test("协议允许空的追加输入，用现有请求上下文触发续写", () => {
  expect(() =>
    parseV1Envelope({
      protocol: "narraeon.runtime/v1",
      request: {
        type: "play.chain.append",
        worldId: "world-1",
        chainId: "chain-1",
        exchangeId: "exchange-1",
        playerText: "",
      },
    }),
  ).not.toThrow();
});

test("协议接受按世界、调用链与本轮交换精确寻址的取消请求", () => {
  expect(() =>
    parseV1Envelope({
      protocol: "narraeon.runtime/v1",
      request: {
        type: "play.chain.cancel",
        worldId: "world-1",
        chainId: "chain-1",
        exchangeId: "exchange-1",
      },
    }),
  ).not.toThrow();
});

test("协议把玩家历史修改建模为当前世界的时间线修订", () => {
  for (const continuation of [
    "auto",
    "continue_context",
    "fresh_context",
  ] as const)
    expect(() =>
      parseV1Envelope({
        protocol: "narraeon.runtime/v1",
        request: {
          type: "play.chain.revise-player",
          operationId: `revise-player-${continuation}`,
          worldId: "world-1",
          chainId: "chain-1",
          eventId: 3,
          replacementExchangeId: `exchange-replacement-${continuation}`,
          replacementText: "我改为留在门内。",
          continuation,
        },
      }),
    ).not.toThrow();

  expect(() =>
    parseV1Envelope({
      protocol: "narraeon.runtime/v1",
      request: {
        type: "play.chain.revise-player",
        operationId: "revise-player-invalid",
        worldId: "world-1",
        chainId: "chain-1",
        eventId: 3,
        replacementExchangeId: "exchange-replacement-invalid",
        replacementText: "我改为留在门内。",
        continuation: "reuse_whatever_is_available",
      },
    }),
  ).toThrow("play.chain.revise-player.continuation is invalid");
});

test("协议拒绝无界时间线分页、空游标、非法详情事件与未知世界表面", () => {
  const invalidRequests = [
    { type: "play.timeline.page", worldId: "world-1", limit: 0 },
    { type: "play.timeline.page", worldId: "world-1", limit: 101 },
    {
      type: "play.timeline.page",
      worldId: "world-1",
      limit: 20,
      cursor: "",
    },
    {
      type: "play.timeline.detail",
      worldId: "world-1",
      chainId: "chain-1",
      eventId: 0,
    },
    {
      type: "world.surface.read",
      worldId: "world-1",
      surface: "everything",
    },
  ];
  for (const request of invalidRequests)
    expect(() =>
      parseV1Envelope({
        protocol: "narraeon.runtime/v1",
        request,
      }),
    ).toThrow();
});

test("没有 history slot 时首发、原样重试和检查点前的新上下文各携带一次开场", async () => {
  const files = worldFiles().map((file) =>
    file.path === "control/frame.yaml"
      ? {
          ...file,
          contents: file.contents.replace(
            "  - slot: { kind: history, recent: 2 }\n",
            "",
          ),
        }
      : file,
  );
  const { worlds, worldId, root } = await createWorld("opening-no-slot", files);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "failure", message: "Retryable failure" },
      { outcome: "response", text: "The door opens." },
      { outcome: "response", text: "A light appears." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "opening-no-slot-first",
    exchangeId: "first",
    playerText: "I knock.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  expect(first).toMatchObject({ status: "interrupted", canRetry: true });
  await chains.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "retry",
    playerText: "",
    modelHost,
  });
  expect(modelHost.requests[1]!.bootstrap).toEqual(
    modelHost.requests[0]!.bootstrap,
  );
  const worldText = (index: number) =>
    modelHost.requests[index]!.bootstrap.logicalMessages.filter(
      ({ role }) => role === "world_context",
    )
      .map(({ markdown }) => markdown)
      .join("\n");
  expect(worldText(0).split("门外传来三声短促的铃响。\n")).toHaveLength(2);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  await runtime.handle({
    type: "model.save",
    connection: {
      name: "Preview",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "secret",
      modelId: "preview",
      contextWindowTokens: 64000,
      maxOutputTokens: 8000,
    },
  });
  const reading = (
    await runtime.handle({ type: "world.play-context.read", worldId })
  ).result as V1PlayContextReadingView;
  expect(reading.nextFreshContext?.contextMode).toBe("append");
  const previewWorld = reading
    .nextFreshContext!.preview.compilation.logicalMessages.filter(
      ({ role }) => role === "world_context",
    )
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(previewWorld.split("门外传来三声短促的铃响。\n")).toHaveLength(2);
  await chains.start({
    worldId,
    chainId: "opening-no-slot-later",
    exchangeId: "later",
    playerText: "I look up.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  const fresh = worldText(2);
  expect(fresh.split("门外传来三声短促的铃响。\n")).toHaveLength(2);
  expect(fresh.indexOf("门外传来三声短促的铃响。")).toBeLessThan(
    fresh.indexOf("I knock."),
  );
  expect(fresh.indexOf("I knock.")).toBeLessThan(
    fresh.indexOf("The door opens."),
  );
  const fork = await chains.deriveWorld({
    operationId: "opening-fork-origin",
    sourceWorldId: worldId,
    sourceHead: "genesis",
    hostPresetId: "play-chain-host",
  });
  const forkHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The bell fades." }],
  });
  await chains.start({
    worldId: fork.world.worldId,
    chainId: "opening-fork-first",
    exchangeId: "fork-first",
    playerText: "I wait.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: forkHost,
  });
  const forkText = forkHost.requests[0]!.bootstrap.logicalMessages.filter(
    ({ role }) => role === "world_context",
  )
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(forkText.split("门外传来三声短促的铃响。\n")).toHaveLength(2);
});

test("工具中间步文本不进入叙事，状态与终态叙事分别推进并可追加上下文", async () => {
  const { worlds, worldId, root } = await createWorld("play-chain");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "I will update the door before narrating the result.",
        toolCalls: [
          {
            id: "patch-door",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "Alex已经把宿舍门打开。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        text: "Alex opens the door and gestures for you to go first.",
      },
      {
        outcome: "response",
        text: "The corridor lights come on one by one with each step.",
      },
    ],
  });
  const chains = new PlayCallChain(worlds);

  const first = await chains.start({
    worldId,
    chainId: "play-chain-contract",
    exchangeId: "exchange-first",
    playerText: "I signal Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(first).toMatchObject({
    status: "ready",
    baselineHead: "genesis",
    parentHead: "commit:3",
    changedDocuments: [
      {
        kind: "replace",
        ref: "@current-situation",
        path: "current-situation.yaml",
      },
    ],
  });
  expect(first.events.map(({ kind }) => kind)).toEqual([
    "player",
    "assistant",
    "tool_call",
    "tool_result",
    "assistant",
  ]);
  const assistantEvents = first.events.filter(
    (
      event,
    ): event is Extract<
      V1PlayCallChainView["events"][number],
      { kind: "assistant" }
    > => event.kind === "assistant",
  );
  expect(assistantEvents[0]).toMatchObject({
    text: "I will update the door before narrating the result.",
    responseKind: "tool_step",
    committedHead: "commit:2",
  });
  expect(assistantEvents[1]).toMatchObject({
    text: "Alex opens the door and gestures for you to go first.",
    responseKind: "narrative",
    committedHead: "commit:3",
  });
  const patchResult = first.events.find(
    (
      event,
    ): event is Extract<
      V1PlayCallChainView["events"][number],
      { kind: "tool_result" }
    > => event.kind === "tool_result" && event.callId === "patch-door",
  );
  expect(patchResult?.markdown).toBe("");
  const patchDetail = await worlds.playTimeline.readDetail(
    worldId,
    first.chainId,
    patchResult!.id,
  );
  expect(patchDetail).toMatchObject({
    kind: "tool_result",
    markdown:
      '@current-situation write succeeded\nFinal: yaml:情况 = "Alex已经把宿舍门打开。"',
  });
  if (patchDetail.kind !== "tool_result")
    throw new Error("Expected a tool-result timeline detail");
  expect(patchDetail.markdown).not.toContain("Alex守在宿舍门边。");
  expect(patchDetail.markdown).toContain(
    'Final: yaml:情况 = "Alex已经把宿舍门打开。"',
  );
  expect(sent(modelHost.requests[1]!).at(-1)).toMatchObject({
    kind: "runtime_notice",
    notice: "tool_step",
  });
  expect(sent(modelHost.requests[1]!).at(-2)).toEqual({
    kind: "tool",
    toolCallId: "patch-door",
    markdown: patchDetail.markdown,
  });
  expect(sent(modelHost.requests[1]!).at(-3)).toMatchObject({
    kind: "assistant",
    text: "I will update the door before narrating the result.",
    toolCalls: [
      expect.objectContaining({ id: "patch-door", name: "world_patch" }),
    ],
    providerState: { protocol: "chat_completions" },
  });
  expect(modelHost.requests[0]?.tools.map(({ name }) => name)).toEqual([
    "state_list",
    "history_list",
    "history_search",
    "history_read",
    "context_search",
    "context_read",
    "world_patch",
    "world_create",
    "world_retire",
    "world_checkpoint",
    "media_propose",
  ]);
  expect(modelHost.requests[0]?.maxOutputTokens).toBe(
    modelBinding().maxOutputTokens,
  );
  expect(sent(modelHost.requests[0]!)).toEqual([
    {
      kind: "player",
      text: "I signal Alex to open the door.",
      inputBoundary: "en",
    },
  ]);
  expect(
    modelHost.requests[0]?.bootstrap.logicalMessages.some(
      ({ role }) => role === "player_input",
    ),
  ).toBe(false);
  const initialWorld = modelHost.requests[0]!.bootstrap.logicalMessages.filter(
    ({ role }) => role === "world_context",
  )
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(initialWorld.split("门外传来三声短促的铃响。\n")).toHaveLength(2);
  expect(initialWorld).toContain("already seen by the player");
  expect(initialWorld).not.toContain("only the opening exists");
  expect(modelHost.requests[1]!.bootstrap).toEqual(
    modelHost.requests[0]!.bootstrap,
  );
  const authorPrompt = modelHost.requests[0]?.bootstrap.logicalMessages
    .filter(({ role }) => role === "author_instruction")
    .map(({ markdown }) => markdown)
    .join("\n");
  // The play narrative block enters bootstrap as an ordinary author instruction.
  expect(authorPrompt).toContain(
    "Weighted silence, solitude, rest, and waiting",
  );
  expect(
    modelHost.requests[0]?.bootstrap.logicalMessages
      .filter(({ role }) => role === "runtime_system")
      .map(({ markdown }) => markdown)
      .join("\n"),
  ).toContain("Responses containing tool calls are intermediate steps");

  const restored = new PlayCallChain(new FileNativeWorldStore(root));
  const continued = await restored.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "exchange-second",
    playerText: "I walk into the corridor.",
    modelHost,
  });

  expect(continued).toMatchObject({ status: "ready", parentHead: "commit:5" });
  expect(
    modelHost.requests
      .at(-1)!
      .bootstrap.logicalMessages.filter(({ role }) => role === "world_context")
      .map(({ markdown }) => markdown)
      .join("\n")
      .split("门外传来三声短促的铃响。\n"),
  ).toHaveLength(2);
  expect(sent(modelHost.requests.at(-1)!).at(-1)).toEqual({
    kind: "player",
    text: "I walk into the corridor.",
    inputBoundary: "en",
  });
  const requestCount = modelHost.requests.length;
  const duplicateAppend = await restored.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "exchange-second",
    playerText: "I walk into the corridor.",
    modelHost,
  });
  expect(duplicateAppend.parentHead).toBe("commit:5");
  expect(modelHost.requests).toHaveLength(requestCount);
  expect(await worlds.currentHead(worldId)).toBe("commit:5");
  const endpoint = await worlds.recoverEndpoint(worldId);
  expect(endpoint.history.map(({ exactText }) => exactText)).toEqual([
    "门外传来三声短促的铃响。\n",
    "I signal Alex to open the door.",
    "Alex opens the door and gestures for you to go first.",
    "I walk into the corridor.",
    "The corridor lights come on one by one with each step.",
  ]);
  expect(endpoint.history.map(({ exactText }) => exactText)).not.toContain(
    "I will update the door before narrating the result.",
  );
  expect(
    endpoint.state.find(({ path }) => path === "current-situation.yaml")
      ?.contents,
  ).toContain("Alex已经把宿舍门打开。");
});

test.each(["en", "zh-CN"] as const)(
  "%s scripted disclosure keeps private state and tool steps separate from the visible story",
  async (locale) => {
    // Fixed playback verifies the production projection boundary, not model adherence.
    const opening = "你推门走进客栈。\n";
    const secret = "顾伯把暗账藏在井底";
    const files = worldFiles().map((file) =>
      file.path === "opening.md"
        ? { ...file, contents: opening }
        : file.path === "world/current-situation.yaml"
          ? {
              ...file,
              contents: file.contents.replace(
                "情况: Alex守在宿舍门边。",
                `情况: 入夜前，阿芸准备封门。\n交班: 主角进门前已被告知今晚先去东廊账房找顾伯领黄铜钥匙。\n秘密: ${secret}。`,
              ),
            }
          : file,
    );
    const { worlds, worldId } = await createWorld(
      `disclosure-${locale}`,
      files,
    );
    const story =
      locale === "zh-CN"
        ? "你放下行李。阿芸扶起门闩，交班时那句话也清楚地浮上来：今晚先到东廊账房找顾伯领黄铜钥匙。廊下的灯还亮着。"
        : "You put down your luggage. As Ayun lifts the bar, the handover comes back clearly: collect the brass key from Gu in the east-corridor accounts office tonight. The corridor lamp is still lit.";
    const modelHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          text: `Private tool-step note: ${secret}.`,
          toolCalls: [
            {
              id: "door-progress",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["情况"],
                        value: "阿芸扶起门闩，尚未封门。",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: story },
      ],
    });
    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId: `disclosure-${locale}`,
      exchangeId: "arrival",
      playerText: "我把行李搁下，看了看天色。",
      hostBinding: hostBinding(),
      playPreset: builtinDefaultPlayPresetBinding(locale),
      modelBinding: modelBinding(),
      modelHost,
    });
    expect(view.status).toBe("ready");
    expect(view.events).toContainEqual(
      expect.objectContaining({
        kind: "tool_result",
        callId: "door-progress",
        ok: true,
      }),
    );
    expect(
      modelHost.requests[0]!.bootstrap.logicalMessages.filter(
        ({ role }) => role === "world_context",
      )
        .map(({ markdown }) => markdown)
        .join("\n"),
    ).toContain(secret);
    expect(modelHost.requests[1]!.bootstrap).toEqual(
      modelHost.requests[0]!.bootstrap,
    );
    const endpoint = await worlds.recoverEndpoint(worldId);
    expect(endpoint.history.map(({ exactText }) => exactText)).toEqual([
      opening,
      "我把行李搁下，看了看天色。",
      story,
    ]);
    expect(
      endpoint.history.map(({ exactText }) => exactText).join("\n"),
    ).not.toContain(secret);
    expect(
      endpoint.state.find(({ path }) => path === "current-situation.yaml")!
        .contents,
    ).toContain(secret);
    expect(
      endpoint.state.find(({ path }) => path === "current-situation.yaml")!
        .contents,
    ).toContain("阿芸扶起门闩，尚未封门");
  },
);

test("history search finds only originals missing from each dispatched play context", async () => {
  const files = worldFiles().map((file) =>
    file.path === "world/current-situation.yaml"
      ? {
          ...file,
          contents: `${file.contents.trimEnd()}\nClue summary: The archive stamp was filed.\n`,
        }
      : file,
  );
  const { worlds, worldId } = await createWorld(
    "history-search-context",
    files,
  );
  let latestHost: ScriptedModelHost;
  const start = (
    chainId: string,
    playerText: string,
    modelHost: ScriptedModelHost,
  ) => {
    latestHost = modelHost;
    return new PlayCallChain(worlds).start({
      worldId,
      chainId,
      exchangeId: chainId,
      playerText,
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
  };
  const search = (id: string, query: string) => ({
    id,
    name: "history_search",
    arguments: { queries: [query], limit: 1 },
  });
  const receipt = (callId: string) => {
    const result = latestHost.requests
      .at(-1)
      ?.appended.find(
        (item) => item.kind === "tool" && item.toolCallId === callId,
      );
    return result?.kind === "tool" ? result.markdown : undefined;
  };
  const duplicate = "Mira gave me the bronze key.";
  await start(
    "first",
    "I need the bronze key.",
    new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            search("everything", "bronze key"),
            search("opening", "门外传来"),
          ],
        },
        { outcome: "response", text: duplicate },
      ],
    }),
  );
  expect(receipt("everything")).toContain("Total matching messages: 0");
  expect(receipt("opening")).toContain("Total matching messages: 0");

  await start(
    "checkpoint",
    "I file the archive stamp.",
    new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            search("before-checkpoint", duplicate),
            { id: "checkpoint", name: "world_checkpoint", arguments: {} },
          ],
        },
        { outcome: "response", text: "The incident is closed." },
      ],
    }),
  );
  expect(receipt("before-checkpoint")).toContain("Total matching messages: 0");

  await start(
    "second",
    "I inspect the bronze key under ultraviolet light.",
    new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            search("older-copy", "bronze key"),
            search("only-current", "ultraviolet"),
            search("recent-stamp", "archive stamp"),
          ],
        },
        { outcome: "response", text: duplicate },
      ],
    }),
  );
  expect(receipt("older-copy")).toContain(
    "@history-message-message.2.1.narrator",
  );
  expect(receipt("older-copy")).toContain("Total matching messages: 2");
  expect(receipt("only-current")).toContain("Total matching messages: 0");
  expect(receipt("recent-stamp")).toContain("Total matching messages: 0");

  latestHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          search("identical-original", duplicate),
          search("native-player", "ultraviolet"),
        ],
      },
      { outcome: "response", text: "You think back to the handoff." },
    ],
  });
  await new PlayCallChain(worlds).append({
    worldId,
    chainId: "second",
    exchangeId: "continued",
    playerText: "Who first gave it to me?",
    modelHost: latestHost,
  });
  expect(receipt("identical-original")).toContain("Total matching messages: 1");
  expect(receipt("identical-original")).toContain(
    "@history-message-message.2.1.narrator",
  );
  expect(receipt("native-player")).toContain("Total matching messages: 0");

  await start(
    "third",
    "Where is the archive?",
    new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            search("now-missing", "archive stamp"),
            search("now-replayed", "ultraviolet"),
            {
              id: "read-missing",
              name: "history_read",
              arguments: { ref: "@history-message-message.3.1.player" },
            },
          ],
        },
        {
          outcome: "response",
          toolCalls: [search("now-read", "archive stamp")],
        },
        { outcome: "response", text: "We return to the archive." },
      ],
    }),
  );
  expect(receipt("now-missing")).toContain(
    "@history-message-message.3.1.player",
  );
  expect(receipt("now-replayed")).toContain("Total matching messages: 0");
  expect(receipt("now-read")).toContain("Total matching messages: 0");
});

test("整理检查点随最终叙事提交，冷启动保留边界并补入跨上下文原文", async () => {
  const { worlds, worldId } = await createWorld("narrative-checkpoint");
  const firstHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          { id: "checkpoint", name: "world_checkpoint", arguments: {} },
        ],
      },
      { outcome: "response", text: "此事已经告一段落。" },
    ],
  });
  const start = (
    chains: PlayCallChain,
    chainId: string,
    playerText: string,
    modelHost: ScriptedModelHost,
  ) =>
    chains.start({
      worldId,
      chainId,
      exchangeId: chainId,
      playerText,
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
  await start(
    new PlayCallChain(worlds),
    "checkpoint-first",
    "我们结束讨论。",
    firstHost,
  );
  expect(sent(firstHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "checkpoint",
    markdown: expect.stringContaining("registered") as unknown,
  });
  expect(await worlds.recoverEndpoint(worldId)).toMatchObject({
    narrativeCheckpoint: {
      head: "commit:2",
      historyMessageId: "message.2.1.narrator",
      completedPlayerRounds: 1,
    },
  });
  const secondHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "  你拿起窗边的蓝色花瓶。\n" }],
  });
  await start(
    new PlayCallChain(worlds),
    "checkpoint-second",
    "  我拿起蓝色花瓶。\n",
    secondHost,
  );
  expect(JSON.stringify(secondHost.requests[0]?.appended)).not.toContain(
    "checkpoint_rounds",
  );
  const thirdHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "你将花瓶递给 Alex。" }],
  });
  await start(
    new PlayCallChain(worlds),
    "checkpoint-third",
    "递给 Alex。",
    thirdHost,
  );
  const replay = thirdHost.requests[0]?.bootstrap.logicalMessages
    .flatMap(({ blocks }) => blocks)
    .filter(({ source }) => source.startsWith("runtime:checkpoint-history"));
  expect(replay?.map(({ markdown }) => markdown).join("\n")).toContain(
    "  我拿起蓝色花瓶。\n",
  );
  expect(replay?.map(({ markdown }) => markdown).join("\n")).toContain(
    "  你拿起窗边的蓝色花瓶。\n",
  );
  expect(JSON.stringify(replay)).not.toContain("我们结束讨论");
  expect(JSON.stringify(replay)).not.toContain("门外传来三声短促的铃响。");
  expect(JSON.stringify(replay)).not.toContain("world_checkpoint");
  expect(JSON.stringify(thirdHost.requests[0]?.appended)).not.toContain(
    "checkpoint_rounds",
  );
});

test("登记检查点后以所选时间线判断，未生效、早期分叉和回退均保留开场白", async () => {
  const { worlds, worldId } = await createWorld("opening-checkpoint-reach");
  const chains = new PlayCallChain(worlds);
  const preset = playPreset();
  const binding = modelBinding();
  const start = (id: string, modelHost: ScriptedModelHost, target = worldId) =>
    chains.start({
      worldId: target,
      chainId: id,
      exchangeId: id,
      playerText: `Player action for ${id}.`,
      playPreset: preset,
      hostBinding: hostBinding(),
      modelBinding: binding,
      modelHost,
    });
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "The first story remains." },
      {
        outcome: "response",
        toolCalls: [{ id: "pending", name: "world_checkpoint", arguments: {} }],
      },
      { outcome: "failure", message: "Checkpoint prose could not finish." },
      { outcome: "response", text: "The closing story becomes a checkpoint." },
    ],
  });
  const before = await start("first-round", host);
  const interrupted = await start("checkpoint-round", host);
  expect(interrupted).toMatchObject({
    status: "interrupted",
    events: expect.arrayContaining([
      expect.objectContaining({
        kind: "tool_result",
        callId: "pending",
        ok: true,
      }),
    ]) as unknown,
  });
  expect(
    (await worlds.recoverEndpoint(worldId)).narrativeCheckpoint,
  ).toBeUndefined();
  const replayFromFork = async (id: string, sourceHead: string) => {
    const fork = await chains.deriveWorld({
      sourceWorldId: worldId,
      sourceHead,
      operationId: id,
      hostPresetId: preset.id,
    });
    const fresh = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "A different ending." }],
    });
    await start(id, fresh, fork.world.worldId);
    return fresh.requests[0]!.bootstrap.provider.preload!.markdown;
  };
  const pending = await replayFromFork("pending-fork", interrupted.parentHead);
  const opening = "门外传来三声短促的铃响。\n";
  expect(pending.split(opening)).toHaveLength(2);
  expect(pending).toContain("Player action for checkpoint-round.");
  const completed = await chains.append({
    worldId,
    chainId: interrupted.chainId,
    exchangeId: "checkpoint-retry",
    playerText: "",
    modelHost: host,
  });
  expect(
    (await worlds.recoverEndpoint(worldId)).narrativeCheckpoint?.head,
  ).toBe(completed.parentHead);
  const early = await replayFromFork("early-fork", before.parentHead);
  expect(early.split(opening)).toHaveLength(2);
  expect(early).toContain("The first story remains.");
  expect(early).not.toContain("Player action for checkpoint-round.");

  const revised = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "The new branch stays open." }],
  });
  await chains.reviseAndAppend(
    {
      operationId: "rewind-checkpoint",
      worldId,
      chainId: interrupted.chainId,
      eventId: completed.events.find(({ kind }) => kind === "player")!.id,
      replacementExchangeId: "replacement",
      replacementText: "I keep the conversation going.",
      continuation: "fresh_context",
      freshContext: {
        playPreset: preset,
        hostBinding: hostBinding(),
        modelBinding: binding,
      },
    },
    revised,
    () => Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
  );
  const material = revised.requests[0]!.bootstrap.provider.preload!.markdown;
  expect(material.split(opening)).toHaveLength(2);
  expect(material).toContain("The first story remains.");
  expect(material).not.toContain("The closing story becomes a checkpoint.");
});

test.each(
  (["en", "zh-CN"] as const).flatMap((locale) =>
    [false, true].map((legacyCheckpoint) => ({ locale, legacyCheckpoint })),
  ),
)(
  "活动中途主动开新上下文保留进展与待回应原话：$locale/旧检查点=$legacyCheckpoint",
  async ({ locale, legacyCheckpoint }) => {
    const files = worldFiles().map((file) =>
      file.path === "control/frame.yaml"
        ? {
            ...file,
            contents: file.contents.replace(
              "  - slot: { kind: history, recent: 2 }\n",
              "",
            ),
          }
        : file,
    );
    const { worlds, worldId, root } = await createWorld(
      `ongoing-checkpoint-${locale}`,
      files,
    );
    const preset = builtinDefaultPlayPresetBinding(locale);
    const prompt = presetHostBinding(preset);
    const feedback =
      "Try keeping your wrist level. Does this grip feel comfortable?";
    const final = `Alex guides the first movement and says: “${feedback}”`;
    const intermediate = "Unshown draft of the lesson's first movement.";
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          text: intermediate,
          toolCalls: [
            {
              id: "save-progress",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["lesson"],
                        value: {
                          status: "ongoing",
                          progress:
                            "First movement demonstrated; practice has not finished.",
                          awaitingPlayerResponse: feedback,
                        },
                      },
                    ],
                  },
                ],
              },
            },
            ...(legacyCheckpoint
              ? [{ id: "checkpoint", name: "world_checkpoint", arguments: {} }]
              : []),
          ],
        },
        { outcome: "response", text: final },
      ],
    });
    const first = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId: "ongoing",
      exchangeId: "start-lesson",
      playerText: "Begin teaching me the first movement.",
      hostBinding: prompt,
      playPreset: preset,
      modelBinding: modelBinding(),
      modelHost: host,
    });
    expect(first.status).toBe("ready");
    const endpoint = await worlds.recoverEndpoint(worldId);
    if (legacyCheckpoint)
      expect(endpoint.narrativeCheckpoint).toMatchObject({
        head: first.parentHead,
        completedPlayerRounds: 1,
      });
    else expect(endpoint.narrativeCheckpoint).toBeUndefined();
    expect(endpoint.history.at(-1)?.exactText).toBe(final);
    expect(
      endpoint.history.some(({ exactText }) => exactText === intermediate),
    ).toBe(false);
    expect(sent(host.requests[1]!).at(-1)).toMatchObject({
      kind: "runtime_notice",
      notice: "tool_step",
    });
    const pendingState = endpoint.state.find(
      ({ path }) => path === "current-situation.yaml",
    )!.contents;
    expect(pendingState).toContain("status: ongoing");
    expect(pendingState).toContain(feedback);
    const next = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          text: "Alex keeps the demonstration in place as you adjust your wrist.",
        },
      ],
    });
    await new PlayCallChain(
      new FileNativeWorldStore(root),
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId: "fresh-ongoing",
      exchangeId: "respond-to-feedback",
      playerText: "I adjust my wrist and ask him to check the angle.",
      hostBinding: prompt,
      playPreset: preset,
      modelBinding: modelBinding(),
      modelHost: next,
    });
    const bootstrap = next.requests[0]!.bootstrap;
    const materials = bootstrap.logicalMessages
      .filter(({ role }) => role === "world_context")
      .map(({ markdown }) => markdown)
      .join("\n");
    expect(materials).toContain(
      "First movement demonstrated; practice has not finished.",
    );
    expect(materials).toContain(feedback);
    expect(materials).not.toContain(intermediate);
    if (legacyCheckpoint) {
      expect(materials).not.toContain(final);
      expect(materials).not.toContain("门外传来三声短促的铃响。");
    } else {
      expect(materials).toContain(final);
      expect(materials.split("门外传来三声短促的铃响。\n")).toHaveLength(2);
      expect(materials).toContain(
        locale === "en"
          ? "The opening is the first narrative already seen by the player."
          : "开场白是玩家已经读过的第一段叙事。",
      );
    }
    const replay = bootstrap.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .filter(({ source }) => source.startsWith("runtime:checkpoint-history"));
    if (legacyCheckpoint) expect(replay).toEqual([]);
    else {
      const originals = replay.map(({ markdown }) => markdown).join("\n");
      expect(originals).toContain("Begin teaching me the first movement.");
      expect(originals).toContain(final);
    }
    expect(sent(next.requests[0]!)).toEqual([
      {
        kind: "player",
        text: "I adjust my wrist and ask him to check the angle.",
        inputBoundary: locale,
      },
    ]);
    expect(
      (await worlds.recoverEndpoint(worldId)).state.find(
        ({ path }) => path === "current-situation.yaml",
      )?.contents,
    ).toBe(pendingState);
  },
);

test("登记后补齐收尾承诺，再过一轮切换上下文时仍从状态取得结果", async () => {
  const { worlds, worldId } = await createWorld("checkpoint-closing-write");
  const promise = "Alex will return the medicine money tomorrow at the ferry.";
  const closing =
    "He promises to bring the medicine money to the ferry tomorrow.";
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          { id: "checkpoint", name: "world_checkpoint", arguments: {} },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "save-closing",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["promise"], value: promise }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: closing },
      { outcome: "response", text: "You reach the inn." },
      { outcome: "response", text: "Morning arrives." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "closing",
    exchangeId: "first",
    playerText: "Finish this scene",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(
    first.events.find(
      (event) =>
        event.kind === "tool_result" && event.callId === "save-closing",
    ),
  ).toMatchObject({ ok: true });
  const checkpoint = (await worlds.recoverEndpoint(worldId))
    .narrativeCheckpoint;
  expect(checkpoint?.head).toBe(first.parentHead);
  await chains.append({
    worldId,
    chainId: "closing",
    exchangeId: "later",
    playerText: "Go to the inn",
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({
        hostBinding: hostBinding(),
        playPreset: playPreset(),
      }),
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "fresh-closing",
    exchangeId: "fresh",
    playerText: "Morning",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const bootstrap = host.requests.at(-1)!.bootstrap;
  const text = bootstrap.logicalMessages
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(text).toContain(promise);
  expect(text).toContain("You reach the inn.");
  expect(text).not.toContain(closing);
  expect(
    (await worlds.bindPlayCallChain(worldId)).history[
      checkpoint!.historyMessageId
    ],
  ).toBe(closing);
});

test("已提交写入回执报告下次真实目录覆盖并回显更新后的摘要", async () => {
  const files = worldFiles();
  files.find(({ path }) => path === "control/frame.yaml")!.contents +=
    "  - slot: { kind: catalog, directory: records, maxEntries: 1 }\n";
  files.push({
    path: "world/records/ledger.yaml",
    contents:
      "$document:\n  id: ledger\n  ref: ledger\n  title: 账本\n  summary: 旧摘要\n  aliases: []\n金币: 10\n",
  });
  const { worlds, worldId } = await createWorld("write-coverage", files);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@ledger"] },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "write",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@ledger",
                  edits: [
                    { op: "set", path: ["金币"], value: 8 },
                    { op: "set_metadata", summary: "当前金币与未结清借款" },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "你付了两枚金币。" },
    ],
  });
  const first = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "write-coverage",
    exchangeId: "first",
    playerText: "付两枚金币。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  const receipt = sent(modelHost.requests[2]!).at(-1);
  expect(receipt).toMatchObject({ kind: "tool", toolCallId: "write" });
  if (receipt?.kind !== "tool")
    throw new Error("Missing committed write receipt");
  expect(receipt.markdown).toBe(
    "@ledger write succeeded\nFinal: yaml:金币 = 8",
  );
  expect(receipt.markdown).not.toContain("金币: 8");
  const event = first.events.find(
    (item) => item.kind === "tool_result" && item.callId === "write",
  );
  const persisted = await worlds.playTimeline.readDetail(
    worldId,
    first.chainId,
    event!.id,
  );
  expect(persisted).toMatchObject({ markdown: receipt.markdown });
});

test("部分成功的批量 patch 在下一次请求中保留失败原因、纠偏、别名和整理提示", async () => {
  const files = worldFiles();
  files.find(({ path }) => path === "world/current-situation.yaml")!.contents +=
    "时间: 黄昏\n";
  files.find(({ path }) => path === "control/frame.yaml")!.contents +=
    "maintenance:\n  documents:\n    '@current-situation': 10\n  clock:\n    document: '@current-situation'\n    locator: { yaml: [时间] }\n";
  const { worlds, worldId, root } = await createWorld(
    "oversized-receipt",
    files,
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "time",
            name: "proxy_world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: JSON.stringify([
                    { op: "set", path: ["时间"], value: "午夜" },
                    { op: "append", path: ["时间"], value: "黎明" },
                    { op: "remove", path: ["已缺失"] },
                  ]),
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "你一直等到午夜。" },
    ],
  });
  const play = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "oversized-receipt",
    exchangeId: "first",
    playerText: "等到午夜。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const receipt = sent(host.requests[1]!).at(-1);
  expect(receipt).toMatchObject({ kind: "tool", toolCallId: "time" });
  if (receipt?.kind !== "tool")
    throw new Error("Missing committed write receipt");
  expect(receipt.markdown).toContain("@current-situation write succeeded");
  expect(receipt.markdown).toContain("1/3 edits applied");
  expect(receipt.markdown).toContain(
    "edit #2 (时间): YAML append needs an existing sequence",
  );
  expect(receipt.markdown).toContain("edit #3 no-op: target absent");
  expect(receipt.markdown).toContain(
    'these arguments arrived as JSON strings and were parsed for this call: "documents[0].edits"',
  );
  expect(receipt.markdown).toContain(
    '"proxy_world_patch" is not a declared tool; it was executed as "world_patch"',
  );
  expect(receipt.markdown).toMatch(
    /^Maintenance advice: body \d+ UTF-8 bytes, advisory limit 10; change [+-]?\d+\.$/mu,
  );
  expect(receipt.markdown).not.toMatch(
    /pending|fresh context|Node scopes|Summary:|catalog summary|Fresh-context coverage|暂时无法判定/u,
  );
  const event = play.events.find(
    (item) => item.kind === "tool_result" && item.callId === "time",
  );
  expect(
    await new FileNativeWorldStore(root).playTimeline.readDetail(
      worldId,
      play.chainId,
      event!.id,
    ),
  ).toMatchObject({ markdown: receipt.markdown });
  const state = await worlds.readSurface(worldId, "state");
  const situation = state.find(({ path }) => path === "current-situation.yaml");
  expect(situation?.contents).toContain("时间: 午夜");
  expect(situation?.contents).not.toContain("黎明");
});

test.each(["en", "zh-CN"] as const)(
  "world_patch repairs Markdown paths and preserves the %s note in the committed receipt",
  async (locale) => {
    const chainId = `repair-markdown-locator-${locale}`;
    const { worlds, worldId, root } = await createWorld(chainId, [
      ...worldFiles(),
      {
        path: "world/rules/lore.md",
        contents: `---
$document:
  id: rule.lore
  ref: lore
  title: Lore
  summary: A record of the world.
  aliases: []
---
# Lore

## Clues

An old clue.
`,
      },
    ]);
    const args = {
      documents: [
        {
          target: "@lore",
          edits: [
            {
              op: "replace_section",
              path: '["Clues"]',
              markdown: '## Clues\n\n{"hint":"new"}',
            },
            {
              op: "add_section",
              path: "[]",
              markdown: "## History\n\nA new entry.",
            },
          ],
        },
      ],
    };
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read",
              name: "context_read",
              arguments: { documents: ["@lore"] },
            },
            { id: "patch", name: "world_patch", arguments: args },
          ],
        },
        { outcome: "response", text: "The lore is updated." },
      ],
    });
    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId,
      exchangeId: "first",
      playerText: "Update the lore.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: host,
    });
    const receipt = sent(host.requests[1]!).at(-1);
    if (receipt?.kind !== "tool") throw new Error("Missing write receipt");
    expect(receipt.toolCallId).toBe("patch");
    expect(receipt.markdown.split("\n")[0]).toBe(
      locale === "zh-CN" ? "@lore 写入成功" : "@lore write succeeded",
    );
    const localizedNote =
      locale === "zh-CN" ? "本次已解析后执行：" : "parsed for this call: ";
    expect(receipt.markdown).toContain(
      `${localizedNote}"documents[0].edits[0].path", "documents[0].edits[1].path"`,
    );
    const call = view.events.find(
      (item) => item.kind === "tool_call" && item.callId === "patch",
    );
    const result = view.events.find(
      (item) => item.kind === "tool_result" && item.callId === "patch",
    );
    const reopened = new FileNativeWorldStore(root);
    expect(
      await reopened.playTimeline.readDetail(worldId, chainId, call!.id),
    ).toMatchObject({ arguments: args });
    expect(
      await reopened.playTimeline.readDetail(worldId, chainId, result!.id),
    ).toMatchObject({ markdown: receipt.markdown });
    const contents = (await reopened.bindPlayCallChain(worldId)).files[
      "state/rules/lore.md"
    ];
    expect(contents).toContain('## Clues\n\n{"hint":"new"}');
    expect(contents).toContain("## History\n\nA new entry.");
    expect(contents).not.toContain("An old clue.");
  },
);

test("维护诊断失败不阻断已提交写入、终态叙事或冷恢复", async () => {
  const { worlds, worldId } = await createWorld("maintenance-failure");
  const original = worlds.readDocumentMaintenance.bind(worlds);
  let reads = 0;
  vi.spyOn(worlds, "readDocumentMaintenance").mockImplementation((...args) =>
    ++reads === 1
      ? original(...args)
      : Promise.reject(new Error("maintenance unavailable")),
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "write",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "Alex 已打开门。",
                    },
                  ],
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
            id: "read",
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
        ],
      },
      { outcome: "response", text: "Alex 推开门。" },
    ],
  });
  const completed = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "maintenance-failure",
    exchangeId: "first",
    playerText: "打开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(completed.status).toBe("ready");
  expect(completed.parentHead).toBe("commit:3");
  expect(host.requests).toHaveLength(3);
  const writeReceipt = sent(host.requests[1]!).at(-1);
  expect(writeReceipt).toMatchObject({ kind: "tool", toolCallId: "write" });
  expect(writeReceipt?.kind === "tool" ? writeReceipt.markdown : "").toBe(
    '@current-situation write succeeded\nFinal: yaml:情况 = "Alex 已打开门。"',
  );
  expect(JSON.stringify(sent(host.requests.at(-1)!).at(-1))).not.toContain(
    "maintenance unavailable",
  );
  expect((await new PlayCallChain(worlds).inspectWorld(worldId))?.status).toBe(
    "ready",
  );
});

test("增长基准与正文写入位置跨重启和分叉保留，摘要修改不刷新正文位置", async () => {
  const files = worldFiles();
  files.find(({ path }) => path === "world/current-situation.yaml")!.contents +=
    "时间: 黄昏\n";
  files.find(({ path }) => path === "control/frame.yaml")!.contents +=
    "maintenance:\n  documents:\n    '@current-situation': 10\n  clock:\n    document: '@current-situation'\n    locator: { yaml: [时间] }\n";
  const { worlds, worldId, root } = await createWorld(
    "document-maintenance",
    files,
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "time",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["时间"], value: "午夜" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "你一直等到午夜。" },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "summary",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set_metadata", summary: "午夜的门边" }],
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
            id: "read-position",
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
        ],
      },
      { outcome: "response", text: "Alex 从门边走来。" },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "document-maintenance",
    exchangeId: "first",
    playerText: "等到午夜。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(JSON.stringify(sent(host.requests[1]!).at(-1))).toContain(
    "advisory limit 10",
  );
  const first = (await worlds.readDocumentMaintenance(worldId))[
    "current-situation"
  ]!;
  expect(first).toMatchObject({
    baselineKind: "world_origin",
    lastBodyWrite: { kind: "play", context: 1, round: 1, worldTime: "午夜" },
    bodyChangedContexts: 1,
  });
  await chains.append({
    worldId,
    chainId: "document-maintenance",
    exchangeId: "second",
    playerText: "整理一下这段的摘要。",
    modelHost: host,
  });
  const after = (await worlds.readDocumentMaintenance(worldId))[
    "current-situation"
  ]!;
  expect(after.lastBodyWrite).toEqual(first.lastBodyWrite);
  const readPosition = JSON.stringify(sent(host.requests.at(-1)!).at(-1));
  expect(readPosition).not.toContain("Last committed write");
  expect(readPosition).not.toContain("World time at write");
  expect(readPosition).toContain("午夜的门边");
  expect(after.lastMetadataWrite).toMatchObject({
    context: 1,
    round: 2,
    worldTime: "午夜",
  });
  expect(after.baselineBytes).toBe(first.baselineBytes);
  expect(after.bodyChangedContexts).toBe(1);
  const restarted = new FileNativeWorldStore(root);
  expect(
    (await restarted.readDocumentMaintenance(worldId))["current-situation"],
  ).toEqual(after);
  const fork = await chains.deriveWorld({
    operationId: "maintenance-fork",
    sourceWorldId: worldId,
    sourceHead: "commit:6",
    hostPresetId: "host-main",
  });
  expect(
    (await worlds.readDocumentMaintenance(fork.world.worldId))[
      "current-situation"
    ],
  ).toEqual(after);
  const forkContext = await chains.inspectWorld(fork.world.worldId);
  const forkHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "fork-time",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["时间"], value: "凌晨" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "天色将明。" },
    ],
  });
  const forkThird = await chains.append({
    worldId: fork.world.worldId,
    chainId: forkContext!.chainId,
    exchangeId: "fork-third",
    playerText: "等一阵。",
    modelHost: forkHost,
  });
  expect(
    (await worlds.readDocumentMaintenance(fork.world.worldId))[
      "current-situation"
    ],
  ).toMatchObject({
    lastBodyWrite: { context: 1, round: 3 },
    bodyChangedContexts: 1,
    observedContexts: 1,
  });
  const thirdPlayer = forkThird.events.findLast(
    (event) => event.kind === "player",
  )!;
  const revision = await chains.revisePlayer({
    operationId: "maintenance-revision",
    worldId: fork.world.worldId,
    chainId: forkThird.chainId,
    eventId: thirdPlayer.id,
    replacementExchangeId: "revised-third",
    replacementText: "再等一会。",
    continuation: "continue_context",
  });
  const revisedHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "revised-time",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["时间"], value: "清晨" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "窗边透进晨光。" },
    ],
  });
  const resumed = await new PlayCallChain(worlds).append({
    worldId: fork.world.worldId,
    chainId: revision.playCallChain.chainId,
    exchangeId: "resume-third",
    playerText: "",
    modelHost: revisedHost,
  });
  expect(
    (await worlds.readDocumentMaintenance(fork.world.worldId))[
      "current-situation"
    ],
  ).toMatchObject({
    lastBodyWrite: { context: 1, round: 3 },
    bodyChangedContexts: 1,
    observedContexts: 1,
  });
  const nestedFork = await chains.deriveWorld({
    operationId: "maintenance-nested-fork",
    sourceWorldId: fork.world.worldId,
    sourceHead: resumed.parentHead,
    hostPresetId: "host-main",
  });
  const nestedContext = await chains.inspectWorld(nestedFork.world.worldId);
  const nestedHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "nested-time",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["时间"], value: "日出" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "太阳升起来。" },
    ],
  });
  await chains.append({
    worldId: nestedFork.world.worldId,
    chainId: nestedContext!.chainId,
    exchangeId: "fourth",
    playerText: "等到日出。",
    modelHost: nestedHost,
  });
  expect(
    (await worlds.readDocumentMaintenance(nestedFork.world.worldId))[
      "current-situation"
    ],
  ).toMatchObject({
    lastBodyWrite: { context: 1, round: 4 },
    bodyChangedContexts: 1,
    observedContexts: 1,
  });
  const noOpHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "same-time",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["时间"], value: "午夜" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "仍是午夜。" },
    ],
  });
  await chains.append({
    worldId,
    chainId: "document-maintenance",
    exchangeId: "third",
    playerText: "确认时间。",
    modelHost: noOpHost,
  });
  expect(
    (await worlds.readDocumentMaintenance(worldId))["current-situation"],
  ).toEqual(after);
});

test("相邻上下文诊断保存实际编码，重启后仍能对照缓存键和 Provider usage", async () => {
  const { worlds, worldId, root } = await createWorld("prefix-diagnostics");
  const sent: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "chat_completions",
      dialect: "cliproxyapi",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "diagnostic-secret",
      modelId: "prefix-model",
      contextWindowTokens: 32000,
      maxOutputTokens: 2000,
    },
    (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Expected JSON request text");
      sent.push(JSON.parse(options.body) as unknown);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { role: "assistant", content: "你走到了门边。" },
                finish_reason: "stop",
              },
            ],
            usage: {
              prompt_tokens: 20,
              completion_tokens: 5,
              total_tokens: 25,
              prompt_tokens_details: { cached_tokens: 4 },
            },
          }),
        ),
      );
    },
  );
  const chains = new PlayCallChain(worlds);
  for (const chainId of ["prefix-first", "prefix-second"])
    await chains.start({
      worldId,
      chainId,
      exchangeId: chainId,
      playerText: "走到门边。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
  expect(
    (await worlds.playTimeline.readInitialEncoding(worldId, "prefix-first"))
      ?.body,
  ).toEqual(sent[0]);
  expect(
    (await worlds.playTimeline.readInitialEncoding(worldId, "prefix-second"))
      ?.body,
  ).toEqual(sent[1]);
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  const view = await restarted.inspectWorld(worldId);
  const reading = await restarted.inspectReading(worldId, view!.parentHead);
  expect(
    reading?.prefixDiagnostics?.logical?.changedSources.length,
  ).toBeGreaterThan(0);
  expect(reading?.prefixDiagnostics?.encoding.cacheKey).toBe("different");
  expect(
    reading?.prefixDiagnostics?.providerUsage.current?.cacheReadTokens,
  ).toBe(4);
  expect(JSON.stringify(reading?.prefixDiagnostics)).not.toContain(
    "diagnostic-secret",
  );
});

test("AI 读取证据返回冻结 bootstrap、已结算全文读取与下一次真实 Prompt Preview", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-play-reading-"));
  roots.push(root);
  const worlds = new FileNativeWorldStore(root);
  const packageFiles = worldFiles().map((file) =>
    file.path === "control/frame.yaml"
      ? {
          ...file,
          contents: file.contents.replace(
            "  - slot: { kind: additional_materials }",
            "  - slot: { kind: catalog, directory: locations, maxEntries: 24 }\n  - slot: { kind: additional_materials }",
          ),
        }
      : file,
  );
  packageFiles.push({
    path: "world/locations/dorm-404.yaml",
    contents: `$document:
  id: location.dorm-404
  ref: dorm-404
  title: 404 宿舍
  summary: Alex 与玩家当前居住的宿舍。
  aliases: []
设施:
  独立卫生间: true
  独立淋浴间: true
`,
  });
  const created = await worlds.createFromContentPackage({
    operationId: "create-play-reading-world",
    sourcePackageId: "play-reading-package",
    sourcePackageTitle: "Play reading package",
    packageFiles,
    prompt: { hostBinding: hostBinding(), modelBinding: modelBinding() },
  });
  if (created.outcome !== "created") throw new Error("world was not created");
  const worldId = created.world.worldId;
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "I will read the dormitory record before describing the scene.",
        toolCalls: [
          {
            id: "read-dorm-room",
            name: "context_read",
            arguments: { documents: ["@dorm-404"] },
          },
        ],
      },
      {
        outcome: "response",
        text: "You wash up in the dormitory's private bathroom.",
      },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const completed = await chains.start({
    worldId,
    chainId: "play-reading-chain",
    exchangeId: "play-reading-exchange",
    playerText: "I wash up before bed.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  const direct = await chains.inspectReading(worldId, completed.parentHead);
  expect(direct?.bootstrap).toEqual({
    logicalMessages: modelHost.requests[0]!.bootstrap.logicalMessages,
    coverage: modelHost.requests[0]!.bootstrap.coverage,
  });
  expect(JSON.stringify(direct?.bootstrap)).not.toContain("独立淋浴间");
  expect(direct?.bootstrap.coverage).toContainEqual(
    expect.objectContaining({ catalogEntries: ["dorm-404"] }),
  );
  const dormRead = direct?.reads.find(
    ({ callId }) => callId === "read-dorm-room",
  );
  expect(dormRead).toMatchObject({
    ref: "@dorm-404",
    ok: true,
    complete: true,
    locator: null,
  });
  expect(dormRead?.markdown).toContain("独立淋浴间");

  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  await runtime.handle({
    type: "model.save",
    connection: {
      name: "Audit model",
      presetId: "custom",
      provider: "openai_responses",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "secret",
      modelId: "audit-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 8_000,
    },
  });
  const reading = (
    await runtime.handle({ type: "world.play-context.read", worldId })
  ).result as V1PlayContextReadingView;
  expect(reading.currentContext?.bootstrap).toEqual(direct?.bootstrap);
  expect(reading.currentContext?.reads).toEqual(direct?.reads);
  expect(reading.nextFreshContext).toMatchObject({
    head: completed.parentHead,
    preview: { diagnosticBinding: { modelId: "audit-model" } },
  });
  expect(reading.nextFreshContext?.preview.compilation.coverage).toContainEqual(
    expect.objectContaining({ catalogEntries: ["dorm-404"] }),
  );
  const diagnostics = vi
    .spyOn(FileNativeWorldStore.prototype, "readDocumentMaintenance")
    .mockRejectedValue(new Error("maintenance unavailable"));
  try {
    const degraded = (
      await runtime.handle({ type: "world.play-context.read", worldId })
    ).result as V1PlayContextReadingView;
    expect(degraded.currentContext?.bootstrap).toEqual(direct?.bootstrap);
    expect(
      degraded.nextFreshContext?.preview.compilation.maintenance
        ?.unavailableReason,
    ).toBe("maintenance unavailable");
  } finally {
    diagnostics.mockRestore();
  }
});

test.each(["en", "zh-CN"] as const)(
  "world_patch no-op 保留匹配的紧凑工具结果且不推进世界（%s）",
  async (locale) => {
    const { worlds, worldId } = await createWorld("play-chain-patch-no-op");
    const modelHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "patch-same-situation",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["情况"],
                        value: "Alex守在宿舍门边。",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "Alex remains by the door." },
      ],
    });

    const view = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    ).start({
      worldId,
      chainId: "play-chain-patch-no-op-contract",
      exchangeId: "play-chain-patch-no-op-exchange",
      playerText: "I look at Alex.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });

    expect(view.parentHead).toBe("commit:2");
    expect(
      view.events.find(
        (event) => event.kind === "assistant" && event.exchange === 1,
      ),
    ).not.toHaveProperty("committedHead");
    const patchResult = view.events.find(
      (
        event,
      ): event is Extract<
        V1PlayCallChainView["events"][number],
        { kind: "tool_result" }
      > =>
        event.kind === "tool_result" && event.callId === "patch-same-situation",
    );
    expect(patchResult?.markdown).toBe("");
    const patchDetail = await worlds.playTimeline.readDetail(
      worldId,
      view.chainId,
      patchResult!.id,
    );
    expect(patchDetail).toMatchObject({
      kind: "tool_result",
      markdown:
        locale === "zh-CN"
          ? "@current-situation 无变化"
          : "@current-situation unchanged",
    });
    if (patchDetail.kind !== "tool_result")
      throw new Error("Expected a tool-result timeline detail");
    expect(sent(modelHost.requests[1]!).at(-1)).toEqual({
      kind: "tool",
      toolCallId: "patch-same-situation",
      markdown: patchDetail.markdown,
    });
  },
);

test("world_retire 的退役和恢复回执对应已提交状态", async () => {
  const packageFiles = [
    ...worldFiles().map((file) =>
      file.path === "control/frame.yaml"
        ? {
            ...file,
            contents: file.contents.replace(
              "context:\n",
              "context:\n  - slot: { kind: catalog, directory: characters, maxEntries: 24, required: false }\n",
            ),
          }
        : file,
    ),
    {
      path: "world/characters/veteran.yaml",
      contents: `$document:
  id: character.veteran
  ref: veteran
  title: 退役守卫
  summary: 已经离开当前舞台的旧城守卫。
  aliases: []
经历:
  - 守卫北门
  - 离开城镇
`,
    },
  ];
  const { worlds, worldId, root } = await createWorld(
    "play-chain-retire-document",
    packageFiles,
  );
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-veteran-before-retire",
            name: "context_read",
            arguments: { documents: ["@veteran"] },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "initial-retirement",
            name: "world_retire",
            arguments: { documents: [{ target: "@veteran", retired: true }] },
          },
          {
            id: "superseded-restoration",
            name: "world_retire",
            arguments: { documents: [{ target: "@veteran", retired: false }] },
          },
          {
            id: "retire-veteran",
            name: "world_retire",
            arguments: { documents: [{ target: "@veteran", retired: true }] },
          },
        ],
      },
      { outcome: "response", text: "The old guard leaves the active stage." },
    ],
  });

  const retired = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "play-chain-retire-document-contract",
    exchangeId: "play-chain-retire-document-player",
    playerText: "Let the old guard depart.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(retired.changedDocuments).toContainEqual({
    kind: "replace",
    ref: "@veteran",
    path: "characters/veteran.yaml",
  });
  const endpoint = await worlds.recoverEndpoint(worldId);
  const stored = endpoint.state.find(
    ({ path }) => path === "characters/veteran.yaml",
  )?.contents;
  expect(stored).toContain("retired: true");
  expect(stored).toContain("守卫北门");

  const retirement = sent(modelHost.requests[2]!).at(-1);
  expect(sent(modelHost.requests[2]!)).toContainEqual({
    kind: "tool",
    toolCallId: "superseded-restoration",
    markdown: "@veteran restoration superseded",
  });
  expect(retirement).toMatchObject({
    kind: "tool",
    toolCallId: "retire-veteran",
    markdown: "@veteran retired",
  });
  const retireEvent = retired.events.find(
    (event) =>
      event.kind === "tool_result" && event.callId === "retire-veteran",
  );
  const coldWorlds = new FileNativeWorldStore(root);
  expect(
    await coldWorlds.playTimeline.readDetail(
      worldId,
      retired.chainId,
      retireEvent!.id,
    ),
  ).toMatchObject({ markdown: "@veteran retired" });

  const freshHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@veteran"] },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "restore-veteran",
            name: "proxy_world_retire",
            arguments: { documents: [{ target: "@veteran", retired: false }] },
          },
        ],
      },
      {
        outcome: "response",
        text: "The old guard steps back into the square.",
      },
    ],
  });
  const restored = await new PlayCallChain(coldWorlds).start({
    worldId,
    chainId: "play-chain-after-retirement-contract",
    exchangeId: "play-chain-after-retirement-player",
    playerText: "Ask the old guard to return.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: freshHost,
  });
  expect(
    JSON.stringify(freshHost.requests[0]?.bootstrap.logicalMessages),
  ).not.toContain("退役守卫 [ref: @veteran]");
  const restoration = sent(freshHost.requests[2]!).at(-1);
  expect(restoration).toMatchObject({
    kind: "tool",
    toolCallId: "restore-veteran",
  });
  if (restoration?.kind !== "tool")
    throw new Error("Missing restoration receipt");
  expect(restoration.markdown).toMatch(/^@veteran restored\n/u);
  expect(restoration.markdown).toContain(
    '"proxy_world_retire" is not a declared tool; it was executed as "world_retire"',
  );
  expect(restoration.markdown).not.toContain("pending");
  const restoreEvent = restored.events.find(
    (event) =>
      event.kind === "tool_result" && event.callId === "restore-veteran",
  );
  expect(
    await new FileNativeWorldStore(root).playTimeline.readDetail(
      worldId,
      restored.chainId,
      restoreEvent!.id,
    ),
  ).toMatchObject({ markdown: restoration.markdown });
  const restoredFile = (await coldWorlds.readSurface(worldId, "state")).find(
    ({ path }) => path === "characters/veteran.yaml",
  );
  expect(restoredFile?.contents).not.toContain("retired: true");
  expect(restoredFile?.contents).toContain("守卫北门");
});

test("游玩调用链可在 frame 声明的空 catalog 中创建首份文档", async () => {
  const packageFiles = worldFiles().map((file) =>
    file.path === "control/frame.yaml"
      ? {
          ...file,
          contents: file.contents.replace(
            "  - slot: { kind: history, recent: 2 }",
            `  - slot: { kind: catalog, directory: items, maxEntries: 24, required: false }
  - slot: { kind: history, recent: 2 }`,
          ),
        }
      : file,
  );
  const { worlds, worldId } = await createWorld(
    "play-chain-empty-declared-catalog",
    packageFiles,
  );
  const firstHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "list-empty-items",
            name: "state_list",
            arguments: { parent: "@dir-/" },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "create-first-item",
            name: "world_create",
            arguments: {
              documents: [
                {
                  parent: "@dir-/items",
                  codec: "yaml",
                  ref: "lantern",
                  title: "提灯",
                  summary: "一盏可持续追踪的提灯。",
                  aliases: [],
                  body: "状态: 完好\n",
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "The lantern is now part of the world." },
    ],
  });
  const chains = new PlayCallChain(worlds);

  const completed = await chains.start({
    worldId,
    chainId: "play-chain-empty-declared-catalog",
    exchangeId: "play-chain-empty-declared-catalog-player",
    playerText: "Create a lantern.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: firstHost,
  });

  expect(completed.status).toBe("ready");
  const listResult = sent(firstHost.requests[1]!).at(-1);
  expect(listResult).toMatchObject({
    kind: "tool",
    toolCallId: "list-empty-items",
  });
  expect(listResult?.kind === "tool" ? listResult.markdown : "").toContain(
    "Directory @dir-/items",
  );
  expect((await worlds.readDocumentMaintenance(worldId)).lantern).toMatchObject(
    {
      baselineKind: "document_creation",
      baselineBytes: Buffer.byteLength("状态: 完好\n", "utf8"),
    },
  );
  expect(sent(firstHost.requests[2]!).at(-1)).toEqual({
    kind: "tool",
    toolCallId: "create-first-item",
    markdown: "@lantern write succeeded",
  });
  expect(
    (await worlds.recoverEndpoint(worldId)).state.find(
      ({ path }) => path === "items/lantern.yaml",
    )?.contents,
  ).toContain("状态: 完好");

  const freshHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The lantern remains indexed." }],
  });
  await chains.start({
    worldId,
    chainId: "play-chain-after-first-catalog-document",
    exchangeId: "play-chain-after-first-catalog-document-player",
    playerText: "Inspect the lantern.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: freshHost,
  });
  expect(
    freshHost.requests[0]?.bootstrap.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown,
  ).toContain("提灯 [ref: @lantern] — 一盏可持续追踪的提灯。");
});

test("当前格式不会双读旁路遗留累计调用链文件", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-legacy-authorization-recovery",
  );
  await writeFile(
    join(
      root,
      "worlds-file-native",
      worldId,
      "runtime",
      "play-call-chain.json",
    ),
    `${JSON.stringify({ schemaVersion: 1, kind: "play_call_chain", worldId })}\n`,
  );
  await expect(
    new PlayCallChain(worlds).inspectWorld(worldId),
  ).resolves.toBeNull();
});

test("全新上下文只重建模型上下文，持久保留此前调用轨迹并允许从旧节点派生", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-fresh-display-history",
  );
  const firstHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        reasoningContent: "Earlier-context reasoning.",
        toolCalls: [
          {
            id: "old-context-list",
            name: "state_list",
            arguments: {},
          },
        ],
      },
      {
        outcome: "response",
        text: "Visible narrative from the earlier context.",
      },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "play-chain-old-context",
    exchangeId: "exchange-old-context",
    playerText: "Player input for the old context.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: firstHost,
  });
  const sourceHead = first.parentHead;

  const secondHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Visible narrative from the new context." },
    ],
  });
  const second = await chains.start({
    worldId,
    chainId: "play-chain-new-context",
    exchangeId: "exchange-new-context",
    playerText: "Player input for the new context.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: secondHost,
  });
  const withHistory = second;

  expect(sent(secondHost.requests[0]!)).toEqual([
    {
      kind: "player",
      text: "Player input for the new context.",
      inputBoundary: "en",
    },
  ]);
  expect(withHistory.previousContexts).toEqual([]);
  const timeline = await worlds.playTimeline.readPage(worldId, 100);
  expect(
    timeline.items.filter(({ kind }) => kind === "context_boundary"),
  ).toHaveLength(2);
  expect(
    timeline.items.some(
      (item) =>
        item.kind === "event" &&
        item.event.kind === "assistant" &&
        item.event.hasReasoning,
    ),
  ).toBe(true);
  expect(
    timeline.items.some(
      (item) =>
        item.kind === "event" &&
        item.event.kind === "tool_call" &&
        item.event.name === "state_list",
    ),
  ).toBe(true);
  const reasoningSummary = timeline.items.find(
    (item) =>
      item.kind === "event" &&
      item.event.kind === "assistant" &&
      item.event.hasReasoning,
  );
  expect(reasoningSummary?.kind).toBe("event");
  if (reasoningSummary?.kind === "event")
    await expect(
      worlds.playTimeline.readDetail(
        worldId,
        reasoningSummary.chainId,
        reasoningSummary.event.id,
      ),
    ).resolves.toMatchObject({ reasoning: "Earlier-context reasoning." });

  expect(
    await readdir(
      join(root, "worlds-file-native", worldId, "runtime", "play-contexts"),
    ),
  ).toHaveLength(2);
  await expect(
    readFile(
      join(
        root,
        "worlds-file-native",
        worldId,
        "runtime",
        "play-call-chain.json",
      ),
      "utf8",
    ),
  ).rejects.toMatchObject({ code: "ENOENT" });

  const cold = await new PlayCallChain(worlds).inspectWorld(worldId);
  expect(cold?.previousContexts).toEqual([]);

  expect(
    timeline.items.some(
      (item) =>
        item.kind === "event" &&
        item.event.kind === "tool_result" &&
        item.event.name === "state_list",
    ),
  ).toBe(true);

  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const branch = (
    await runtime.handle({
      type: "world.derive",
      operationId: "derive-from-previous-fresh-context",
      sourceWorldId: worldId,
      sourceHead,
    })
  ).result as { world: { worldId: string } };
  const branchTrace = (
    await runtime.handle({
      type: "play.chain.inspect",
      worldId: branch.world.worldId,
    })
  ).result as V1PlayCallChainView | null;
  const branchReasoningSummary = branchTrace?.events.find(
    (event) => event.kind === "assistant" && event.exchange === 1,
  );
  expect(branchReasoningSummary).not.toHaveProperty("reasoning");
  await expect(
    worlds.playTimeline.readDetail(
      branch.world.worldId,
      branchTrace!.chainId,
      branchReasoningSummary!.id,
    ),
  ).resolves.toMatchObject({ reasoning: "Earlier-context reasoning." });
  expect(branchTrace?.events).toContainEqual(
    expect.objectContaining({ kind: "tool_call", name: "state_list" }),
  );
  // Forks copy context files byte for byte (no hard links since #79), so the
  // derived context carries the same transcript while its files stay independent.
  {
    const contextRoot = (targetWorldId: string, chainId: string) =>
      join(
        root,
        "worlds-file-native",
        targetWorldId,
        "runtime",
        "play-contexts",
        createHash("sha256").update(chainId).digest("hex"),
      );
    const sourceContextRoot = contextRoot(worldId, "play-chain-old-context");
    const targetContextRoot = contextRoot(
      branch.world.worldId,
      branchTrace!.chainId,
    );
    const sourceTranscript = join(
      sourceContextRoot,
      "transcript",
      "0000000001.json",
    );
    const targetTranscript = join(
      targetContextRoot,
      "transcript",
      "0000000001.json",
    );
    await expect(readFile(targetTranscript, "utf8")).resolves.toBe(
      await readFile(sourceTranscript, "utf8"),
    );
    const sourceEvent = join(sourceContextRoot, "events", "0000000001.json");
    const targetEvent = join(targetContextRoot, "events", "0000000001.json");
    const sourceEventBytes = await readFile(sourceEvent, "utf8");
    await writeFile(targetEvent, `${await readFile(targetEvent, "utf8")} `);
    await expect(readFile(sourceEvent, "utf8")).resolves.toBe(sourceEventBytes);
  }

  const fullBranch = (
    await runtime.handle({
      type: "world.derive",
      operationId: "derive-with-previous-fresh-context",
      sourceWorldId: worldId,
      sourceHead: second.parentHead,
    })
  ).result as { world: { worldId: string } };
  const fullBranchTrace = (
    await runtime.handle({
      type: "play.chain.inspect",
      worldId: fullBranch.world.worldId,
    })
  ).result as V1PlayCallChainView | null;
  expect(fullBranchTrace?.previousContexts).toEqual([]);
  const fullBranchTimeline = await worlds.playTimeline.readPage(
    fullBranch.world.worldId,
    100,
  );
  const committedHeads = (items: typeof fullBranchTimeline.items) =>
    items.flatMap((item) =>
      item.kind === "event" &&
      (item.event.kind === "player" || item.event.kind === "assistant")
        ? [item.event.committedHead]
        : [],
    );
  expect(committedHeads(fullBranchTimeline.items)).toEqual(
    committedHeads(timeline.items),
  );
  await rm(join(root, "worlds-file-native", worldId), {
    recursive: true,
    force: true,
  });
  const coldWorlds = new FileNativeWorldStore(root);
  const coldChains = new PlayCallChain(coldWorlds);
  const coldBranch = await coldChains.inspectWorld(fullBranch.world.worldId);
  expect(coldBranch?.parentHead).toBe(second.parentHead);
  const continued = await coldChains.append({
    worldId: fullBranch.world.worldId,
    chainId: coldBranch!.chainId,
    exchangeId: "continue-after-source-delete",
    playerText: "Continue independently.",
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "The fork continues." }],
    }),
  });
  expect(continued.parentHead).not.toBe(second.parentHead);
  const oldPlayer = coldBranch!.events.find(
    (event) => event.kind === "player" && event.committedHead !== undefined,
  );
  if (oldPlayer?.kind !== "player") throw new Error("missing old player node");
  const revised = await coldChains.revisePlayer({
    operationId: "revise-after-source-delete",
    worldId: fullBranch.world.worldId,
    chainId: continued.chainId,
    eventId: oldPlayer.id,
    replacementExchangeId: "revised-after-source-delete",
    replacementText: "Continue independently, but more carefully.",
    continuation: "continue_context",
  });
  const child = await coldChains.deriveWorld({
    operationId: "fork-again-after-source-delete",
    sourceWorldId: fullBranch.world.worldId,
    sourceHead: revised.playCallChain.parentHead,
    hostPresetId: "host-current",
  });
  await expect(coldWorlds.currentHead(child.world.worldId)).resolves.toBe(
    revised.playCallChain.parentHead,
  );
  await expect(
    coldChains.inspectWorld(child.world.worldId),
  ).resolves.toMatchObject({
    worldId: child.world.worldId,
    parentHead: revised.playCallChain.parentHead,
  });
});

test("从调用链节点派生会保留截至该节点的调用轨迹，并可在玩家节点空输入重新生成", async () => {
  const { worlds, worldId, root } = await createWorld("play-chain-derive");
  const sourceHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "Alex reaches for the door handle.",
        reasoningContent: "First confirm the dormitory door's current state.",
        toolCalls: [
          {
            id: "patch-derived-door",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "Alex已经把宿舍门打开。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        text: "Alex opens the door and gestures for you to go first.",
        reasoningContent:
          "The state is updated; now provide visible narrative.",
      },
    ],
  });
  const sourceChains = new PlayCallChain(worlds);
  const source = await sourceChains.start({
    worldId,
    chainId: "play-chain-derive-source",
    exchangeId: "exchange-source-player",
    playerText: "I signal Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: sourceHost,
  });
  const playerHead = source.events.find(
    (event) => event.kind === "player",
  )?.committedHead;
  expect(playerHead).toBe("commit:1");

  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const completedBranch = (
    await runtime.handle({
      type: "world.derive",
      operationId: "derive-completed-call-chain",
      sourceWorldId: worldId,
      sourceHead: source.parentHead,
    })
  ).result as { world: { worldId: string } };
  const completedTrace = (
    await runtime.handle({
      type: "play.chain.inspect",
      worldId: completedBranch.world.worldId,
    })
  ).result as V1PlayCallChainView | null;

  expect(completedTrace).toMatchObject({
    worldId: completedBranch.world.worldId,
    parentHead: source.parentHead,
    status: "ready",
  });
  expect(completedTrace?.chainId).not.toBe(source.chainId);
  const completedReasoningSummary = completedTrace?.events.find(
    (event) => event.kind === "assistant" && event.exchange === 1,
  );
  expect(completedReasoningSummary).not.toHaveProperty("reasoning");
  await expect(
    worlds.playTimeline.readDetail(
      completedBranch.world.worldId,
      completedTrace!.chainId,
      completedReasoningSummary!.id,
    ),
  ).resolves.toMatchObject({
    reasoning: "First confirm the dormitory door's current state.",
  });
  expect(completedTrace?.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_call",
      name: "world_patch",
    }),
  );
  expect(completedTrace?.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      name: "world_patch",
    }),
  );

  const toolResponseHead = source.events.find(
    (
      event,
    ): event is Extract<
      V1PlayCallChainView["events"][number],
      { kind: "assistant" }
    > => event.kind === "assistant" && event.exchange === 1,
  )?.committedHead;
  expect(toolResponseHead).toBe("commit:2");
  const toolBranch = (
    await runtime.handle({
      type: "world.derive",
      operationId: "derive-tool-call-chain",
      sourceWorldId: worldId,
      sourceHead: toolResponseHead!,
    })
  ).result as { world: { worldId: string } };
  const toolTrace = (
    await runtime.handle({
      type: "play.chain.inspect",
      worldId: toolBranch.world.worldId,
    })
  ).result as V1PlayCallChainView | null;
  expect(toolTrace?.events.map(({ kind }) => kind)).toEqual([
    "player",
    "assistant",
    "tool_call",
    "tool_result",
  ]);
  expect(toolTrace?.parentHead).toBe(toolResponseHead);
  expect(
    toolTrace?.events
      .filter((event) => event.kind === "player" || event.kind === "assistant")
      .map(({ committedHead }) => committedHead),
  ).toEqual(["commit:1", "commit:2"]);
  const continuedToolHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Alex pushes the door fully open." }],
  });
  await new PlayCallChain(worlds).append({
    worldId: toolBranch.world.worldId,
    chainId: toolTrace!.chainId,
    exchangeId: "continue-derived-tool-response",
    playerText: "",
    modelHost: continuedToolHost,
  });
  expect(sent(continuedToolHost.requests[0]!).map(({ kind }) => kind)).toEqual([
    "player",
    "assistant",
    "tool",
    "runtime_notice",
  ]);
  expect(sent(continuedToolHost.requests[0]!).at(-1)).toMatchObject({
    kind: "runtime_notice",
    notice: "tool_step",
  });

  const playerBranch = (
    await runtime.handle({
      type: "world.derive",
      operationId: "derive-player-call-chain",
      sourceWorldId: worldId,
      sourceHead: playerHead!,
    })
  ).result as { world: { worldId: string } };
  const playerTrace = (
    await runtime.handle({
      type: "play.chain.inspect",
      worldId: playerBranch.world.worldId,
    })
  ).result as V1PlayCallChainView | null;
  expect(playerTrace).toMatchObject({
    worldId: playerBranch.world.worldId,
    parentHead: playerHead,
    status: "ready",
    events: [
      expect.objectContaining({
        kind: "player",
        text: "I signal Alex to open the door.",
        committedHead: playerHead,
      }),
    ],
  });
  expect(playerTrace?.events).toHaveLength(1);
  const persistedPlayerBranch = await worlds.playTimeline.readCurrent(
    playerBranch.world.worldId,
  );
  expect(persistedPlayerBranch?.value).not.toHaveProperty("derivedFrom");
  expect(persistedPlayerBranch?.value).not.toHaveProperty(
    "branchedBeforePlayer",
  );
  expect(
    await readUtf8Tree(
      join(root, "worlds-file-native", playerBranch.world.worldId),
    ),
  ).not.toContain(worldId);

  await rm(join(root, "worlds-file-native", worldId), {
    recursive: true,
    force: true,
  });
  const coldWorlds = new FileNativeWorldStore(root);

  const regeneratedHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "After reconsidering, Alex pulls the door open.",
      },
    ],
  });
  const regenerated = await new PlayCallChain(coldWorlds).append({
    worldId: playerBranch.world.worldId,
    chainId: playerTrace!.chainId,
    exchangeId: "regenerate-from-player",
    playerText: "",
    modelHost: regeneratedHost,
  });
  expect(regenerated.status).toBe("ready");
  expect(sent(regeneratedHost.requests[0]!)).toEqual([
    {
      kind: "player",
      text: "I signal Alex to open the door.",
      inputBoundary: "en",
    },
  ]);
  expect(
    (await coldWorlds.recoverEndpoint(playerBranch.world.worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I signal Alex to open the door.",
    "After reconsidering, Alex pulls the door open.",
  ]);
  await runtime.handle({
    type: "world.derive",
    operationId: "derive-player-call-chain",
    sourceWorldId: worldId,
    sourceHead: playerHead!,
  });
  expect(await coldWorlds.currentHead(playerBranch.world.worldId)).toMatch(
    /^commit:[1-9][0-9]*$/u,
  );
});

test.each(["continue_context", "fresh_context"] as const)(
  "结算提示与空输入续写提示按历史端点截取，并支持 %s 玩家修订",
  async (continuation) => {
    const { worlds, worldId, root } = await createWorld(
      `play-chain-notice-prefix-${continuation}`,
    );
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          text: "Alex pauses at the door.",
          toolCalls: [
            { id: "list-before-door", name: "state_list", arguments: {} },
            { id: "list-again", name: "state_list", arguments: {} },
          ],
        },
        { outcome: "response", text: "Alex opens the door." },
        { outcome: "response", text: "A breeze stirs the curtains." },
        { outcome: "response", text: "Alex follows you outside." },
      ],
    });
    const chains = new PlayCallChain(worlds);
    const initial = await chains.start({
      worldId,
      chainId: `notice-prefix-${continuation}`,
      exchangeId: "open-door",
      playerText: "I ask Alex to open the door.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: host,
    });
    const initialTranscript = (await worlds.playTimeline.readCurrent(worldId))!
      .value.transcript;
    const continued = await chains.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "notice-continue",
      playerText: "",
      modelHost: host,
    });
    const continuedTranscript = (await worlds.playTimeline.readCurrent(
      worldId,
    ))!.value.transcript;
    const latest = await chains.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "leave-room",
      playerText: "I go outside.",
      modelHost: host,
    });

    // Both endpoints are historical: the complete-context copy shortcut must
    // not hide bugs in notice-aware prefix reconstruction.
    const coldWorlds = new FileNativeWorldStore(root);
    const coldChains = new PlayCallChain(coldWorlds);
    for (const [label, head, expected] of [
      ["initial", initial.parentHead, initialTranscript],
      ["continued", continued.parentHead, continuedTranscript],
    ] as const) {
      const branch = await coldChains.deriveWorld({
        operationId: `notice-prefix-fork-${label}-${continuation}`,
        sourceWorldId: worldId,
        sourceHead: head,
        hostPresetId: "host-current",
      });
      const saved = await coldWorlds.playTimeline.readCurrent(
        branch.world.worldId,
      );
      expect(saved!.value.transcript).toEqual(expected);
    }
    expect(
      continuedTranscript
        .filter((item) => item.kind === "runtime_notice")
        .map(({ notice }) => notice),
    ).toEqual(["tool_step", "continuation"]);

    const selected = latest.events.find(
      (event) => event.kind === "player" && event.exchangeId === "leave-room",
    );
    const revised = await coldChains.revisePlayer({
      operationId: `notice-prefix-revise-${continuation}`,
      worldId,
      chainId: latest.chainId,
      eventId: selected!.id,
      replacementExchangeId: "stay-in-room",
      replacementText: "I stay inside.",
      ...(continuation === "fresh_context"
        ? {
            continuation,
            freshContext: {
              hostBinding: hostBinding(),
              playPreset: playPreset(),
              modelBinding: modelBinding(),
            },
          }
        : { continuation }),
    });
    const replacementHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "Alex waits by the open door." }],
    });
    await new PlayCallChain(new FileNativeWorldStore(root)).append({
      worldId,
      chainId: revised.playCallChain.chainId,
      exchangeId: "generate-revised-notice-prefix",
      playerText: "",
      modelHost: replacementHost,
    });
    expect(sent(replacementHost.requests[0]!)).toEqual([
      ...(continuation === "continue_context" ? continuedTranscript : []),
      { kind: "player", text: "I stay inside.", inputBoundary: "en" },
    ]);
    expect(
      (await coldWorlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toEqual([
      "门外传来三声短促的铃响。\n",
      "I ask Alex to open the door.",
      "Alex opens the door.",
      "A breeze stirs the curtains.",
      "I stay inside.",
      "Alex waits by the open door.",
    ]);
  },
);

test("修改历史玩家提交会在同一世界追加时间线修订，并从修改稿继续调用链", async () => {
  const { worlds, worldId, root } = await createWorld("play-chain-edit-player");
  const sourceHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex says to meet downstairs at eight." },
      {
        outcome: "response",
        text: "Alex nods and says he will arrive five minutes early.",
      },
    ],
  });
  const sourceChains = new PlayCallChain(worlds);
  await sourceChains.start({
    worldId,
    chainId: "play-chain-edit-source",
    exchangeId: "exchange-edit-first",
    playerText: "I ask Alex when we are meeting.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: sourceHost,
  });
  const source = await sourceChains.append({
    worldId,
    chainId: "play-chain-edit-source",
    exchangeId: "exchange-edit-second",
    playerText: "Then I will go downstairs five minutes early.",
    modelHost: sourceHost,
  });
  const editedEvent = source.events.find(
    (event) =>
      event.kind === "player" && event.exchangeId === "exchange-edit-second",
  );
  expect(editedEvent).toMatchObject({ committedHead: "commit:3" });

  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  const revisionRequest = {
    type: "play.chain.revise-player" as const,
    operationId: "revise-edited-player",
    worldId,
    chainId: source.chainId,
    eventId: editedEvent!.id,
    replacementExchangeId: "exchange-edited-replacement",
    replacementText: "Then let's meet fifteen minutes early.",
    continuation: "continue_context" as const,
  };
  const revised = (await runtime.handle(revisionRequest)).result as {
    outcome: "revised";
    worldId: string;
    playCallChain: V1PlayCallChainView;
  };

  expect(revised).toMatchObject({ outcome: "revised", worldId });
  expect(revised.playCallChain).toMatchObject({
    worldId,
    parentHead: "commit:6",
    status: "ready",
  });
  expect(revised.playCallChain.chainId).not.toBe(source.chainId);
  expect(
    revised.playCallChain.events
      .filter((event) => event.kind === "player")
      .map(({ committedHead }) => committedHead),
  ).toEqual(["commit:1", "commit:6"]);
  expect(
    revised.playCallChain.events
      .filter((event) => event.kind === "player")
      .map(({ text }) => text),
  ).toEqual([
    "I ask Alex when we are meeting.",
    "Then let's meet fifteen minutes early.",
  ]);
  expect(
    revised.playCallChain.events.some(
      (event) =>
        (event.kind === "player" || event.kind === "assistant") &&
        (event.text === "Then I will go downstairs five minutes early." ||
          event.text ===
            "Alex nods and says he will arrive five minutes early."),
    ),
  ).toBe(false);
  await expect(runtime.handle(revisionRequest)).resolves.toMatchObject({
    result: {
      outcome: "revised",
      worldId,
      playCallChain: { parentHead: "commit:6" },
    },
  });

  const replacementHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "Alex agrees to wait downstairs at seven forty-five.",
      },
    ],
  });
  await new PlayCallChain(worlds).append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: "dispatch-after-edited-replacement",
    playerText: "",
    modelHost: replacementHost,
  });

  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I ask Alex when we are meeting.",
    "Alex says to meet downstairs at eight.",
    "Then let's meet fifteen minutes early.",
    "Alex agrees to wait downstairs at seven forty-five.",
  ]);
  // 修订丢弃了 commit:4 之后的端点，旧端点不再可达。
  await expect(worlds.recoverEndpoint(worldId, "commit:4")).rejects.toThrow();
  // 修订先回退到 commit:2，再追加修改稿：轮号不重用，修改稿是新的提交。
  const authority = await worlds.readAuthorityHistory(worldId);
  expect(authority.commits.map(({ head }) => head)).toEqual([
    "commit:1",
    "commit:2",
    "commit:6",
    "commit:7",
  ]);
  expect(authority.commits[2]).toMatchObject({
    mode: "play",
    parentHead: "commit:2",
    head: "commit:6",
  });
});

test("修改第一条玩家消息可把修改稿保存为不继承旧续传的全新上下文", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-edit-first-as-fresh",
  );
  const sourceHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The old response is discarded." }],
  });
  const source = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "play-chain-edit-first-source",
    exchangeId: "exchange-edit-first-source",
    playerText: "I take the eastern path.",
    hostBinding: hostBinding(),
    playPreset: playPreset(legacyDefaultPlayPresetFilesForLocale("en")),
    modelBinding: modelBinding(),
    modelHost: sourceHost,
  });
  const selected = source.events.find(
    (event) => event.kind === "player" && event.context === "fresh",
  );
  if (selected?.kind !== "player") throw new Error("missing first player");

  const basePath = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update(source.chainId).digest("hex"),
    "base.json",
  );
  const legacyBase = JSON.parse(await readFile(basePath, "utf8")) as Record<
    string,
    unknown
  >;
  delete legacyBase.modelBinding;
  await writeFile(basePath, `${JSON.stringify(legacyBase)}\n`, "utf8");

  const freshBinding = {
    ...modelBinding(),
    endpointFingerprint: "fresh-edit-endpoint",
    modelId: "fresh-edit-model",
    protocolConfigFingerprint: "fresh-edit-protocol",
  };
  const freshHost = hostBinding();
  freshHost.files["blocks/style.md"] =
    "# Fresh edit style\n\nThis bootstrap was compiled for the edited context.\n";
  const freshPreset = {
    ...playPreset(legacyDefaultPlayPresetFilesForLocale("en")),
    name: "fresh edit preset",
    revision: "fresh-edit-preset-v1",
  };
  const chains = new PlayCallChain(worlds);
  const request = {
    operationId: "revise-first-as-fresh",
    worldId,
    chainId: source.chainId,
    eventId: selected.id,
    replacementExchangeId: "exchange-edit-first-replacement",
    replacementText: "I take the western path.",
    continuation: "fresh_context" as const,
    freshContext: {
      hostBinding: freshHost,
      playPreset: freshPreset,
      modelBinding: freshBinding,
    },
  };
  const revised = await chains.revisePlayer(request);

  expect(revised.playCallChain).toMatchObject({
    baselineHead: "genesis",
    parentHead: "commit:4",
    playPreset: {
      name: "fresh edit preset",
      revision: "fresh-edit-preset-v1",
    },
    events: [
      {
        id: 1,
        kind: "player",
        context: "fresh",
        text: "I take the western path.",
        committedHead: "commit:4",
      },
    ],
  });
  expect(
    (await worlds.playTimeline.readPage(worldId, 100)).items.filter(
      ({ kind }) => kind === "context_boundary",
    ),
  ).toHaveLength(1);

  const replacementHost = new ScriptedModelHost({
    binding: freshBinding,
    steps: [{ outcome: "response", text: "The western path opens ahead." }],
  });
  const continued = await chains.append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: "exchange-edit-first-continue",
    playerText: "",
    modelHost: replacementHost,
  });
  expect(replacementHost.requests[0]?.appended).toEqual([
    { kind: "player", text: "I take the western path.", inputBoundary: "en" },
  ]);
  expect(
    replacementHost.requests[0]?.bootstrap.logicalMessages
      .map(({ markdown }) => markdown)
      .join("\n"),
  ).toContain("This bootstrap was compiled for the edited context.");
  expect(
    replacementHost.requests[0]!.bootstrap.logicalMessages.filter(
      ({ role }) => role === "world_context",
    )
      .map(({ markdown }) => markdown)
      .join("\n")
      .split("门外传来三声短促的铃响。\n"),
  ).toHaveLength(2);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I take the western path.",
    "The western path opens ahead.",
  ]);
  await expect(chains.revisePlayer(request)).resolves.toMatchObject({
    outcome: "revised",
    playCallChain: {
      chainId: continued.chainId,
      parentHead: continued.parentHead,
    },
  });
  // 同一操作重放会得到同一提交；按续传方式区分的拒绝依赖已删除的 requestFingerprint（#79），
  // 编辑请求的重放语义留给 #75 定义。
});

test("全新上下文无法编译时不会先提交玩家消息修订", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-edit-fresh-compile-failure",
  );
  const chains = new PlayCallChain(worlds);
  const source = await chains.start({
    worldId,
    chainId: "play-chain-edit-fresh-compile-source",
    exchangeId: "exchange-edit-fresh-compile-source",
    playerText: "I take the eastern path.",
    hostBinding: hostBinding(),
    playPreset: playPreset(legacyDefaultPlayPresetFilesForLocale("en")),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "The eastern path is quiet." }],
    }),
  });
  const selected = source.events.find(
    (event) => event.kind === "player" && event.context === "fresh",
  );
  if (selected?.kind !== "player") throw new Error("missing first player");
  const authorityBefore = await worlds.readAuthorityHistory(worldId);
  const invalidHost = hostBinding();
  delete invalidHost.files["blocks/style.md"];

  await expect(
    chains.revisePlayer({
      operationId: "revise-fresh-compile-failure",
      worldId,
      chainId: source.chainId,
      eventId: selected.id,
      replacementExchangeId: "exchange-edit-fresh-compile-failure",
      replacementText: "I take the western path.",
      continuation: "fresh_context",
      freshContext: {
        hostBinding: invalidHost,
        playPreset: playPreset(legacyDefaultPlayPresetFilesForLocale("en")),
        modelBinding: modelBinding(),
      },
    }),
  ).rejects.toThrow();

  expect(await worlds.readAuthorityHistory(worldId)).toEqual(authorityBefore);
  expect(await worlds.currentHead(worldId)).toBe(source.parentHead);
});

test("把上下文中较后的修改稿另存为全新上下文时保留页面前缀但不继承模型 transcript", async () => {
  const { worlds, worldId, root } = await createWorld(
    "play-chain-edit-later-as-fresh",
  );
  const sourceHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex waits beside the eastern path." },
      { outcome: "response", text: "The abandoned continuation." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "play-chain-edit-later-source",
    exchangeId: "exchange-edit-later-first",
    playerText: "I ask Alex where the paths lead.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: sourceHost,
  });
  const source = await chains.append({
    worldId,
    chainId: "play-chain-edit-later-source",
    exchangeId: "exchange-edit-later-second",
    playerText: "I take the eastern path.",
    modelHost: sourceHost,
  });
  const selected = source.events.find(
    (event) =>
      event.kind === "player" &&
      event.exchangeId === "exchange-edit-later-second",
  );
  if (selected?.kind !== "player") throw new Error("missing later player");

  const basePath = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update(source.chainId).digest("hex"),
    "base.json",
  );
  const legacyBase = JSON.parse(await readFile(basePath, "utf8")) as Record<
    string,
    unknown
  >;
  delete legacyBase.modelBinding;
  await writeFile(basePath, `${JSON.stringify(legacyBase)}\n`, "utf8");

  const freshBinding = {
    ...modelBinding(),
    endpointFingerprint: "later-fresh-endpoint",
    modelId: "later-fresh-model",
    protocolConfigFingerprint: "later-fresh-protocol",
  };
  const revisedChains = new PlayCallChain(worlds);
  const revised = await revisedChains.revisePlayer({
    operationId: "revise-later-as-fresh",
    worldId,
    chainId: source.chainId,
    eventId: selected.id,
    replacementExchangeId: "exchange-edit-later-replacement",
    replacementText: "I take the western path instead.",
    continuation: "fresh_context",
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: freshBinding,
    },
  });

  expect(revised.playCallChain.events).toEqual([
    expect.objectContaining({
      id: 1,
      kind: "player",
      context: "fresh",
      text: "I take the western path instead.",
      committedHead: "commit:6",
    }),
  ]);
  const page = await worlds.playTimeline.readPage(worldId, 100);
  expect(
    page.items.filter(({ kind }) => kind === "context_boundary"),
  ).toHaveLength(2);
  expect(
    page.items.flatMap((item) =>
      item.kind === "event" &&
      (item.event.kind === "player" || item.event.kind === "assistant")
        ? [item.event.text]
        : [],
    ),
  ).toEqual([
    "I ask Alex where the paths lead.",
    "Alex waits beside the eastern path.",
    "I take the western path instead.",
  ]);

  const replacementHost = new ScriptedModelHost({
    binding: freshBinding,
    steps: [{ outcome: "response", text: "Alex follows you west." }],
  });
  await revisedChains.append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: "exchange-edit-later-continue",
    playerText: "",
    modelHost: replacementHost,
  });
  expect(sent(replacementHost.requests[0]!)).toEqual([
    {
      kind: "player",
      text: "I take the western path instead.",
      inputBoundary: "en",
    },
  ]);
});

test("Provider 结果未知时沿原请求显式重试", async () => {
  const { worlds, worldId } = await createWorld("play-chain-retry");
  const requests: ModelHostExchange[] = [];
  let attempt = 0;
  const modelHost: ModelHost = {
    binding: modelBinding,
    exchange(request, observer) {
      requests.push(structuredClone(request));
      attempt += 1;
      if (attempt === 1) {
        observer?.onDelta?.({
          kind: "reasoning",
          text: "First confirm whether the door can open",
        });
        observer?.onDelta?.({
          kind: "text",
          text: "Alex has pushed the door halfway open",
        });
        return Promise.reject(
          new ModelHostOutcomeUnknownError("Provider 流在半途断开。"),
        );
      }
      return Promise.resolve({
        text: "Alex pushes the door fully open, and cold corridor air rushes in.",
        providerState: {
          protocol: "chat_completions",
          assistantMessage: {
            role: "assistant",
            content:
              "Alex pushes the door fully open, and cold corridor air rushes in.",
          },
        },
      });
    },
  };
  const chains = new PlayCallChain(worlds);

  const interrupted = await chains.start({
    worldId,
    chainId: "play-chain-retry-contract",
    exchangeId: "exchange-retry",
    playerText: "I ask Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(interrupted).toMatchObject({
    status: "interrupted",
    parentHead: "commit:1",
    lastFailure: "Provider 流在半途断开。",
  });
  expect(interrupted.events).toContainEqual(
    expect.objectContaining({
      kind: "assistant",
      text: "Alex has pushed the door halfway open",
      status: "interrupted",
    }),
  );
  const interruptedAssistant = interrupted.events.find(
    (event) => event.kind === "assistant",
  );
  expect(interruptedAssistant).not.toHaveProperty("reasoning");
  await expect(
    worlds.playTimeline.readDetail(
      worldId,
      interrupted.chainId,
      interruptedAssistant!.id,
    ),
  ).resolves.toMatchObject({
    reasoning: "First confirm whether the door can open",
    status: "interrupted",
  });

  const recoveredChains = new PlayCallChain(worlds);
  const recovered = await recoveredChains.inspectWorld(worldId);
  expect(recovered).toMatchObject({
    status: "interrupted",
    canRetry: true,
  });
  expect(recovered?.events).toContainEqual(
    expect.objectContaining({ kind: "assistant", status: "interrupted" }),
  );
  const resumed = await recoveredChains.append({
    worldId,
    chainId: interrupted.chainId,
    exchangeId: "continue-without-player-input",
    playerText: "",
    modelHost,
  });
  expect(resumed.status).toBe("ready");
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  const endpoint = await worlds.recoverEndpoint(worldId);
  expect(endpoint.history.map(({ exactText }) => exactText)).toEqual([
    "门外传来三声短促的铃响。\n",
    "I ask Alex to open the door.",
    "Alex pushes the door fully open, and cold corridor air rushes in.",
  ]);
  expect(endpoint.history.map(({ exactText }) => exactText)).not.toContain(
    "Alex has pushed the door halfway open",
  );
});

test.each(["en", "zh-CN"] as const)(
  "v1.0.0 已升级的旧冻结请求重发保留回合提示与工具定义，新发送不增加提示：%s",
  async (locale) => {
    playToolProtocolFixture.version = 1;
    onTestFinished(() => {
      playToolProtocolFixture.version = undefined;
    });
    const fixture = JSON.parse(
      gunzipSync(
        await readFile(
          new URL(
            "./fixtures/storage-v100/upgraded-checkpoints.json.gz",
            import.meta.url,
          ),
        ),
      ).toString("utf8"),
    ) as {
      sourceCommit: string;
      upgradedBy: string;
      files: Record<string, string>;
      scenarios: {
        locale: "en" | "zh-CN";
        worldId: string;
        chainId: string;
        head: string;
        request: ModelHostExchange;
      }[];
    };
    expect(fixture.sourceCommit).toBe(
      "2cd320bb6a5f4cc37b0d6d8049c175b03cc9d450",
    );
    expect(fixture.upgradedBy).toBe("5bab88d8701009de3c675426661cb149769a1237");
    const root = await mkdtemp(join(tmpdir(), "checkpoint-recovery-"));
    roots.push(root);
    for (const [path, contents] of Object.entries(fixture.files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), contents);
    }
    const scenario = fixture.scenarios.find(
      (value) => value.locale === locale,
    )!;
    const { worldId } = scenario;
    const worlds = new FileNativeWorldStore(root);
    await worlds.ensureCurrentStorage(worldId);
    const frozen = (await worlds.playTimeline.readCurrent(worldId))!.value;
    if (frozen.modelBinding === undefined)
      throw new Error("Historical fixture is missing its model binding");
    expect(frozen.lastRequest).toEqual(scenario.request);
    const oldRequest = scenario.request;
    const marker = oldRequest.appended[0];
    if (marker?.kind !== "runtime_notice")
      throw new Error("Missing old round marker");
    expect(marker.notice).toBe("checkpoint_rounds");
    const oldDescription = oldRequest.tools.find(
      ({ name }) => name === "world_checkpoint",
    )!.description;
    expect(oldDescription).toContain(
      locale === "zh-CN" ? "登记整理声明" : "consolidation declaration",
    );
    const resumed = new ScriptedModelHost({
      binding: frozen.modelBinding,
      steps: [
        {
          outcome: "response",
          text: "Alex demonstrates and waits for your response.",
        },
        { outcome: "response", text: "Alex checks your wrist angle." },
      ],
    });
    const chains = new PlayCallChain(
      new FileNativeWorldStore(root),
      new FileNativePromptCompiler({ locale }),
    );
    const retry = await chains.append({
      worldId,
      chainId: frozen.chainId,
      exchangeId: "retry",
      playerText: "",
      modelHost: resumed,
      resolvePrompt: () => {
        throw new Error("Retry must not recompile presets.");
      },
    });
    expect(retry.status).toBe("ready");
    expect(resumed.requests[0]).toEqual(oldRequest);
    expect(resumed.requests[0]!.appended[0]).toEqual(marker);
    expect(
      resumed.requests[0]!.tools.find(
        ({ name }) => name === "world_checkpoint",
      )!.description,
    ).toBe(oldDescription);
    const branch = await chains.deriveWorld({
      operationId: `legacy-marker-fork-${locale}`,
      sourceWorldId: worldId,
      sourceHead: scenario.head,
      hostPresetId: frozen.playPreset.id,
    });
    expect(
      (await worlds.playTimeline.readCurrent(branch.world.worldId))!.value
        .transcript,
    ).toEqual(oldRequest.appended);
    await chains.append({
      worldId,
      chainId: frozen.chainId,
      exchangeId: "next-input",
      playerText: "I adjust my wrist.",
      modelHost: resumed,
      resolvePrompt: () =>
        Promise.resolve({
          hostBinding: hostBinding(),
          playPreset: playPreset(),
        }),
    });
    expect(
      resumed.requests[1]!.appended.filter(
        (item) =>
          item.kind === "runtime_notice" && item.notice === "checkpoint_rounds",
      ),
    ).toEqual([marker]);
    expect(sent(resumed.requests[1]!).at(-1)).toEqual({
      kind: "player",
      text: "I adjust my wrist.",
      inputBoundary: locale,
    });
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).not.toContain(marker.text);
    const contextRequests = join(
      root,
      "worlds-file-native",
      worldId,
      "runtime",
      "play-contexts",
      createHash("sha256").update(frozen.chainId).digest("hex"),
      "requests",
    );
    // The resumed send replaced the frozen request; only the context's current one remains.
    const [currentRequest] = await readdir(contextRequests);
    expect(await readdir(contextRequests)).toHaveLength(1);
    expect(
      JSON.parse(
        await readFile(join(contextRequests, currentRequest!), "utf8"),
      ),
    ).toEqual(
      (await worlds.playTimeline.readCurrent(worldId))!.value.lastRequest,
    );
  },
);

test("确定性 Provider 拒绝后只重放原样保存的请求", async () => {
  const { worlds, worldId } = await createWorld("play-chain-safe-retry");
  const requests: ModelHostExchange[] = [];
  let attempt = 0;
  const modelHost: ModelHost = {
    binding: modelBinding,
    exchange(request) {
      requests.push(structuredClone(request));
      attempt += 1;
      if (attempt === 1)
        return Promise.reject(
          new ModelHostFailureError("Provider 在生成前拒绝了请求。"),
        );
      return Promise.resolve({
        text: "Alex opens the door after the retry.",
        providerState: {
          protocol: "chat_completions",
          assistantMessage: {
            role: "assistant",
            content: "Alex opens the door after the retry.",
          },
        },
      });
    },
  };
  const chains = new PlayCallChain(worlds);
  const interrupted = await chains.start({
    worldId,
    chainId: "play-chain-safe-retry-contract",
    exchangeId: "exchange-safe-retry",
    playerText: "I ask Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });

  const completed = await chains.append({
    worldId,
    chainId: interrupted.chainId,
    exchangeId: "safe-retry-without-player-input",
    playerText: "",
    modelHost,
  });
  expect(completed).toMatchObject({ status: "ready", canRetry: false });
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
});

test("Provider 明确报告上下文溢出仍允许重发原请求", async () => {
  const { worlds, worldId } = await createWorld("play-chain-context-overflow");
  const requests: ModelHostExchange[] = [];
  const modelHost: ModelHost = {
    binding: modelBinding,
    exchange(request) {
      requests.push(structuredClone(request));
      return Promise.reject(
        new ModelHostFailureError("Provider request failed: 400", {
          details: {
            error: {
              code: "context_length_exceeded",
              message: "This model's maximum context length was exceeded.",
            },
          },
        }),
      );
    },
  };
  const chains = new PlayCallChain(worlds);
  const interrupted = await chains.start({
    worldId,
    chainId: "play-chain-context-overflow-contract",
    exchangeId: "exchange-context-overflow",
    playerText: "I ask Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(interrupted).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailure: "Provider request failed: 400",
  });
  await expect(
    chains.append({
      worldId,
      chainId: interrupted.chainId,
      exchangeId: "retry-context-overflow",
      playerText: "",
      modelHost,
    }),
  ).resolves.toMatchObject({
    canRetry: true,
    lastFailureKind: "context_limit",
  });
  expect(requests).toHaveLength(2);
  expect(requests[1]!.appended).toEqual(requests[0]!.appended);
});

test.each(["snapshot_missing", "world_changed"] as const)(
  "interrupted play with %s offers only a new context, including after restart",
  async (reason) => {
    const { worlds, worldId, root } = await createWorld(`recovery-${reason}`);
    const modelHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "failure", message: "temporary provider failure" }],
    });
    const interrupted = await new PlayCallChain(worlds).start({
      worldId,
      chainId: "interrupted",
      exchangeId: "send",
      playerText: "Wait.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
    expect(interrupted.canRetry).toBe(true);
    if (reason === "snapshot_missing") {
      const requests = join(
        root,
        "worlds-file-native",
        worldId,
        "runtime",
        "play-contexts",
        createHash("sha256").update(interrupted.chainId).digest("hex"),
        "requests",
      );
      const snapshots = await readdir(requests);
      expect(snapshots).toHaveLength(1);
      await rm(join(requests, snapshots[0]!));
    } else {
      await advanceOutsidePlay(
        worlds,
        worldId,
        "newer-world",
        interrupted.parentHead,
      );
    }
    const restarted = new FileNativeWorldStore(root);
    const chains = new PlayCallChain(restarted);
    expect(await restarted.playTimeline.readPage(worldId, 40)).toMatchObject({
      activeCanRetry: false,
      activeCanContinuePartial: false,
      activeFreshContextReason: reason,
    });
    expect(await chains.inspectWorld(worldId)).toMatchObject({
      canRetry: false,
      canContinuePartial: false,
      freshContextReason: reason,
    });
    await expect(
      chains.append({
        worldId,
        chainId: interrupted.chainId,
        exchangeId: "invalid-replay",
        playerText: "",
        modelHost,
      }),
    ).rejects.toThrow();
    expect(modelHost.requests).toHaveLength(1);
  },
);

test("空输入追加会从完整逻辑 transcript 继续生成，并把 Provider 文本增量实时投影", async () => {
  const { worlds, worldId } = await createWorld("play-chain-empty-continue");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "Alex opens the door first.",
        reasoningContent: "First confirm that the doorway is clear.",
        deltas: [
          { kind: "reasoning", text: "First confirm the doorway " },
          { kind: "reasoning", text: "is clear." },
          { kind: "text", text: "Alex opens " },
          { kind: "text", text: "the door first." },
        ],
      },
      { outcome: "response", text: "He then walks into the corridor." },
    ],
  });
  const deltas: string[] = [];
  const reasoningDeltas: string[] = [];
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "play-chain-empty-continue-contract",
    exchangeId: "exchange-first",
    playerText: "I signal Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
    observer: {
      onAssistantDelta(delta) {
        if (delta.kind === "text") deltas.push(delta.text);
        if (delta.kind === "reasoning") reasoningDeltas.push(delta.text);
      },
    },
  });
  expect(deltas).toEqual(["Alex opens ", "the door first."]);

  expect(reasoningDeltas).toEqual(["First confirm the doorway ", "is clear."]);
  const firstAssistant = first.events.find(
    (event) => event.kind === "assistant",
  );
  expect(firstAssistant).not.toHaveProperty("reasoning");
  await expect(
    worlds.playTimeline.readDetail(worldId, first.chainId, firstAssistant!.id),
  ).resolves.toMatchObject({
    reasoning: "First confirm that the doorway is clear.",
  });

  const continued = await chains.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "exchange-empty",
    playerText: "",
    modelHost,
  });

  expect(continued.status).toBe("ready");
  expect(continued.events.filter(({ kind }) => kind === "player")).toHaveLength(
    1,
  );
  expect(sent(modelHost.requests[1]!)).toEqual([
    {
      kind: "player",
      text: "I signal Alex to open the door.",
      inputBoundary: "en",
    },
    {
      kind: "assistant",
      text: "Alex opens the door first.",
      reasoningContent: "First confirm that the doorway is clear.",
      providerState: {
        protocol: "chat_completions",
        assistantMessage: {
          role: "assistant",
          content: "Alex opens the door first.",
          reasoning_content: "First confirm that the doorway is clear.",
        },
      },
      toolCalls: [],
    },
    {
      kind: "runtime_notice",
      notice: "continuation",
      text: "[Runtime continuation]\nThis is ordinary continuation, with no new player input or character delegation request. Existing final narrator prose has been displayed and committed as history; this response follows it, resuming from that prose's final situation and advancing from the established situation: do not answer an already answered question again, reset a completed handover or movement, or perform the old player input again. A committed reply does not mean an in-world activity has ended.",
    },
  ]);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I signal Alex to open the door.",
    "Alex opens the door first.",
    "He then walks into the corridor.",
  ]);
});

test("切换协议只临时拒绝，切回原协议后允许继续", async () => {
  const { worlds, worldId } = await createWorld("play-binding-switch");
  const initialHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "First response." }],
  });
  const chains = new PlayCallChain(worlds);
  const initial = await chains.start({
    worldId,
    chainId: "protocol-switch",
    exchangeId: "first",
    playerText: "Begin.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: initialHost,
  });
  const switched = new ScriptedModelHost({
    binding: { ...modelBinding(), provider: "anthropic_messages" },
    steps: [],
  });
  await expect(
    chains.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "wrong",
      playerText: "Next.",
      modelHost: switched,
    }),
  ).rejects.toMatchObject({ code: "model_protocol_mismatch" });
  expect(switched.requests).toHaveLength(0);
  expect(await new PlayCallChain(worlds).inspectWorld(worldId)).toMatchObject({
    status: "ready",
    lastFailure: null,
  });
  const changed = new ScriptedModelHost({
    binding: {
      ...modelBinding(),
      modelId: "other-model",
      endpointFingerprint: "other",
      protocolConfigFingerprint: "changed-thinking",
      maxOutputTokens: 8192,
      contextWindowTokens: 256000,
    },
    steps: [{ outcome: "response", text: "Continued." }],
  });
  const result = await new PlayCallChain(worlds).append({
    worldId,
    chainId: initial.chainId,
    exchangeId: "back",
    playerText: "Next.",
    modelHost: changed,
  });
  expect(result.status).toBe("ready");
  expect(changed.requests[0]?.maxOutputTokens).toBe(8192);
  expect(changed.requests[0]?.appended).toContainEqual(
    expect.objectContaining({ kind: "assistant", text: "First response." }),
  );
});

test.each(["binding", "outcome_unknown", "binding_over_unknown"] as const)(
  "旧配置拦截可恢复但真实未知结果不恢复：%s",
  async (kind) => {
    const { worlds, worldId } = await createWorld("legacy-binding-recovery");
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "Before configuration change." }],
    });
    const initial = await new PlayCallChain(worlds).start({
      worldId,
      chainId: "legacy-poison",
      exchangeId: "first",
      playerText: "Begin.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: host,
    });
    const loaded = (await worlds.playTimeline.readCurrent(worldId))!;
    const value = loaded.value;
    value.status = "interrupted";
    value.canRetry = false;
    value.lastFailureKind =
      kind === "binding" ? "context_unavailable" : "outcome_unknown";
    value.lastFailure =
      kind === "binding"
        ? "The selected model connection does not match the frozen model binding; start a fresh context."
        : "The dispatched request outcome is unknown.";
    value.events.push({
      id: value.nextEventId++,
      kind: "failure",
      message: value.lastFailure,
      failureKind: value.lastFailureKind,
    });
    if (kind === "binding_over_unknown") {
      value.lastFailure =
        "The selected model connection does not match the frozen model binding; start a fresh context.";
      value.lastFailureKind = "context_unavailable";
      value.events.push({
        id: value.nextEventId++,
        kind: "failure",
        message: value.lastFailure,
        failureKind: value.lastFailureKind,
      });
    }
    await worlds.playTimeline.persist(value);
    const cold = new PlayCallChain(worlds);
    const expectedStatus = kind === "binding" ? "ready" : "interrupted";
    expect((await worlds.playTimeline.readPage(worldId, 40)).activeStatus).toBe(
      expectedStatus,
    );
    expect((await cold.inspectWorld(worldId))?.status).toBe(expectedStatus);
    const next = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "Recovered." }],
    });
    const append = cold.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "after",
      playerText: "Continue.",
      modelHost: next,
    });
    if (kind === "binding") expect((await append).status).toBe("ready");
    else {
      await expect(append).rejects.toThrow();
      expect(next.requests).toHaveLength(0);
    }
  },
);

test("冷恢复重试与下一次发送均采用当前模型配置", async () => {
  const { worlds, worldId } = await createWorld("request-model-snapshot");
  const connection = {
    provider: "chat_completions" as const,
    baseUrl: "https://original.invalid/v1",
    apiKey: "secret",
    modelId: "original",
    reasoningEffort: "high" as const,
    contextWindowTokens: 64000,
    maxOutputTokens: 4096,
  };
  const original = new FileNativeModelHost(connection);
  const changed = new FileNativeModelHost({
    ...connection,
    modelId: "changed",
    dialect: "cliproxyapi",
    reasoningEffort: "low",
    contextWindowTokens: 128000,
    maxOutputTokens: 2048,
  });
  const initial = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "request-model-snapshot",
    exchangeId: "first",
    playerText: "Begin.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: original.binding(),
    modelHost: {
      binding: () => original.binding(),
      freezeRequest: (request) => original.freezeRequest(request),
      exchange: () =>
        Promise.reject(new ModelHostFailureError("Rejected before generation")),
    },
  });
  const saved = (await worlds.playTimeline.readCurrent(worldId))!.value
    .lastRequest!;
  expect(initial.canRetry).toBe(true);
  expect(saved.modelConfig?.modelId).toBe("original");
  const scripted = new ScriptedModelHost({
    binding: changed.binding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-b",
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
        ],
      },
      { outcome: "response", text: "Retried." },
      { outcome: "response", text: "New parameters." },
    ],
  });
  const changedHost: ModelHost = {
    binding: () => changed.binding(),
    freezeRequest: (request) => changed.freezeRequest(request),
    exchange: (request, observer) => scripted.exchange(request, observer),
  };
  const cold = new PlayCallChain(worlds);
  expect(
    (
      await cold.append({
        worldId,
        chainId: initial.chainId,
        exchangeId: "retry",
        playerText: "",
        modelHost: changedHost,
      })
    ).status,
  ).toBe("ready");
  expect(scripted.requests[0]?.modelConfig).toMatchObject({
    modelId: "changed",
    reasoningEffort: "low",
    maxOutputTokens: 2048,
  });
  expect(scripted.requests[0]?.appended).toEqual(saved.appended);
  expect(scripted.requests[0]?.bootstrap.cache.strategy).toBe(
    "explicit_cliproxyapi_message",
  );
  expect(scripted.requests[1]?.bootstrap.cache.strategy).toBe(
    "explicit_cliproxyapi_message",
  );
  expect(() => changed.previewRequest(scripted.requests[1]!)).not.toThrow();
  const next = await cold.append({
    worldId,
    chainId: initial.chainId,
    exchangeId: "next",
    playerText: "Continue.",
    modelHost: changedHost,
  });
  expect(next.status).toBe("ready");
  expect(next.contextWindowTokens).toBe(128000);
  expect(scripted.requests[2]?.modelConfig).toMatchObject({
    modelId: "changed",
    reasoningEffort: "low",
    maxOutputTokens: 2048,
  });
});

test("只有 reasoning 的空响应可重试，且不进入原生续传或叙事", async () => {
  const { worlds, worldId } = await createWorld("play-reasoning-only-state");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        reasoningContent: "Private returned reasoning.",
        stopReason: "tool_calls",
        usage: {
          inputTokens: 100,
          uncachedInputTokens: 60,
          cacheReadTokens: 30,
          cacheWriteTokens: 10,
          reasoningTokens: 20,
          outputTokens: 30,
          totalTokens: 130,
          provenance: {
            inputTokens: "provider",
            uncachedInputTokens: "derived_provider_fields",
            cacheReadTokens: "provider",
            cacheWriteTokens: "provider",
            reasoningTokens: "provider",
            outputTokens: "provider",
            totalTokens: "provider",
          },
        },
      },
    ],
  });

  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "play-reasoning-only-state-contract",
    exchangeId: "reasoning-only-first",
    playerText: "Think without narrating.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });

  expect(view).toMatchObject({ status: "interrupted", canRetry: true });
  expect((await worlds.recoverEndpoint(worldId)).history).toHaveLength(2);
  const persisted = await worlds.playTimeline.readCurrent(worldId);
  expect(persisted?.value.transcript.at(-1)).toMatchObject({ kind: "player" });
  expect(JSON.stringify(persisted?.value.transcript)).not.toContain(
    "Private returned reasoning.",
  );
  expect(
    persisted?.value.events.find((event) => event.kind === "assistant"),
  ).toMatchObject({
    reasoning: "Private returned reasoning.",
    stopReason: "tool_calls",
    usage: { inputTokens: 100, outputTokens: 30 },
  });
});

test("完整响应若缺失原生续传载荷会保留叙事，但立即终止当前模型上下文", async () => {
  const { worlds, worldId } = await createWorld(
    "play-missing-native-continuation",
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        continuation: "lost",
        text: "The visible scene still settles once.",
      },
    ],
  });

  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "play-missing-native-continuation",
    exchangeId: "play-missing-native-continuation-player",
    playerText: "I look around.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });

  expect(view).toMatchObject({ status: "interrupted", canRetry: false });
  expect(view.events).toContainEqual(
    expect.objectContaining({
      kind: "assistant",
      text: "The visible scene still settles once.",
      continuation: "unavailable",
    }),
  );
  expect(
    view.events.some(
      (event) =>
        event.kind === "failure" &&
        event.message.includes("no provider-native continuation payload"),
    ),
  ).toBe(true);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(({ exactText }) =>
      exactText.trim(),
    ),
  ).toContain("The visible scene still settles once.");
});

test.each([400, 429])(
  "HTTP %i 错误在游玩调用详情和失败日志中保留诊断并遮蔽敏感字段",
  async (status) => {
    const connection = {
      provider: "chat_completions" as const,
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic/key",
      modelId: "manual-model",
      contextWindowTokens: 32_000,
      maxOutputTokens: 2_000,
    };
    const cleanBody = {
      error: {
        message: "Request rejected for [redacted] or [redacted]",
        authorization: "[redacted]",
        thoughtSignature: "[redacted]",
        encrypted_content: "[redacted]",
      },
    };
    const fetch_ = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "Request rejected for synthetic/key or synthetic%2Fkey",
            authorization: "Bearer synthetic-authorization",
            thoughtSignature: "synthetic-signature",
            encrypted_content: "synthetic-encrypted-state",
          },
        }),
        {
          status,
          headers: {
            "content-type": "application/json",
            "retry-after": "60",
          },
        },
      ),
    );
    const binding = new FileNativeModelHost(connection).binding();
    const { worlds, worldId, root } = await createWorld(
      `play-http-rejection-${status}`,
      undefined,
      binding,
    );
    const logRoot = join(root, "logs", "ai-failures");
    const failureLog = new FileNativeAiFailureLog(logRoot);
    const host = new FileNativeModelHost(connection, fetch_, failureLog);
    const chainId = `play-http-rejection-${status}`;
    const view = await new PlayCallChain(worlds).start({
      worldId,
      chainId,
      exchangeId: "first",
      playerText: "Open the door.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: binding,
      modelHost: host,
    });
    const errorText = `Provider request failed: ${status} ${JSON.stringify(cleanBody)}`;
    expect(fetch_).toHaveBeenCalledTimes(1);
    expect(view.lastFailure).toContain(errorText);

    const runtime = new V1Runtime({
      dataRoot: root,
      configRoot: join(root, "config"),
    });
    await runtime.initialize();
    const failure = view.events.find((event) => event.kind === "failure")!;
    const detail = await runtime.handle({
      type: "play.timeline.detail",
      worldId,
      chainId,
      eventId: failure.id,
    });
    expect(JSON.stringify(detail)).toContain("Request rejected for [redacted]");
    const files = (await readdir(logRoot)).filter((name) =>
      name.endsWith(".jsonl"),
    );
    expect(files).toHaveLength(1);
    const log = await readFile(join(logRoot, files[0]!), "utf8");
    const entries = log
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const entry = entries.find(({ type }) => type === "exchange");
    expect(entry?.exchange).toMatchObject({
      response: {
        status,
        body: JSON.stringify(cleanBody),
        bodyComplete: true,
      },
    });
    for (const evidence of [
      JSON.stringify(view),
      JSON.stringify(detail),
      log,
    ]) {
      expect(evidence).not.toMatch(/synthetic(?:[/%-])/u);
    }
  },
);

test("AI 工具被 Runtime 拒绝时保存产生该调用的原始交换与 reasoning", async () => {
  const { worlds, worldId, root } = await createWorld("play-tool-failure-log");
  const logRoot = join(root, "logs", "ai-failures");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "I will patch the record before presenting the scene.",
        reasoningContent: "First patch a node that has not been read.",
        toolCalls: [
          {
            id: "invalid-world-patch",
            name: "world_patch",
            arguments: { documents: [{ target: "@missing", edits: [] }] },
          },
        ],
        diagnostics: {
          captureId: "play-tool-failure-capture-1",
          provider: "chat_completions",
          endpoint: "https://provider.invalid/v1/chat/completions",
          context: {
            scope: "play_call_chain",
            requestId: "play_call_chain",
            operationId: "play-tool-failure-log-chain",
            requestAttempt: 1,
            exchange: 1,
          },
          request: {
            method: "POST",
            contentType: "application/json",
            body: '{"messages":[{"role":"user","content":"打开门"}]}',
          },
          response: {
            status: 200,
            statusText: "OK",
            contentType: "text/event-stream",
            body: 'data: {"reasoning_content":"First patch a node that has not been read."}\n\n',
            bodyComplete: true,
          },
          reasoning: "First patch a node that has not been read.",
        },
      },
      {
        outcome: "response",
        text: "I will inspect the current record again first.",
        diagnostics: {
          captureId: "play-tool-failure-capture-2",
          provider: "chat_completions",
          endpoint: "https://provider.invalid/v1/chat/completions",
          context: {
            scope: "play_call_chain",
            requestId: "play_call_chain",
            operationId: "play-tool-failure-log-chain",
            requestAttempt: 1,
            exchange: 2,
          },
          request: {
            method: "POST",
            contentType: "application/json",
            body: '{"messages":[{"role":"tool","content":"参数错误"}]}',
          },
          response: {
            status: 200,
            statusText: "OK",
            contentType: "text/event-stream",
            body: 'data: {"content":"I will inspect the current record again first."}\n\n',
            bodyComplete: true,
          },
        },
      },
    ],
  });
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    undefined,
    new FileNativeAiFailureLog(logRoot),
  );

  const view = await chains.start({
    worldId,
    chainId: "play-tool-failure-log-chain",
    exchangeId: "play-tool-failure-log-exchange",
    playerText: "Open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(view.status).toBe("ready");
  expect(view.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "invalid-world-patch",
      ok: false,
    }),
  );
  const names = (await readdir(logRoot)).filter((value) =>
    value.endsWith(".jsonl"),
  );
  expect(names).toHaveLength(1);
  const entries = (await readFile(join(logRoot, names[0]!), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const failure = entries.find(({ type }) => type === "failure") as {
    failures: { kind: string; details: unknown }[];
  };
  expect(failure.failures).toHaveLength(1);
  expect(failure.failures[0]?.kind).toBe("tool_execution");
  const details = failure.failures[0]?.details as {
    calls: { id: string; ok: boolean }[];
  };
  expect(details.calls).toEqual([
    expect.objectContaining({ id: "invalid-world-patch", ok: false }),
  ]);
  const exchanges = entries
    .filter(({ type }) => type === "exchange")
    .map(({ exchange }) => exchange) as {
    request: { body: string };
    reasoning?: string;
  }[];
  expect(exchanges).toHaveLength(2);
  expect(exchanges[0]?.request.body).toContain("打开门");
  expect(exchanges[0]?.reasoning).toBe(
    "First patch a node that has not been read.",
  );
  expect(exchanges[1]?.request.body).toContain("参数错误");
  expect(entries.at(-1)).toMatchObject({
    type: "resolved",
    message:
      "The play call chain recovered during a later model exchange and completed.",
  });
  expect(
    view.events.find(
      (event) => event.kind === "assistant" && event.exchange === 1,
    ),
  ).toMatchObject({
    text: "I will patch the record before presenting the scene.",
    responseKind: "tool_step",
  });
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).not.toContain("I will patch the record before presenting the scene.");
});

async function createWorld(
  label: string,
  packageFiles: ContentTreeFile[] = worldFiles(),
  binding: ModelHostBinding = modelBinding(),
): Promise<{
  worlds: FileNativeWorldStore;
  worldId: string;
  root: string;
}> {
  const root = await mkdtemp(join(tmpdir(), `narraeon-${label}-`));
  roots.push(root);
  const worlds = new FileNativeWorldStore(root);
  const created = await worlds.createFromContentPackage({
    operationId: `create-${label}-world`,
    sourcePackageId: `${label}-package`,
    sourcePackageTitle: `${label} package`,
    packageFiles,
    prompt: { hostBinding: hostBinding(), modelBinding: binding },
  });
  if (created.outcome !== "created") throw new Error("world was not created");
  return { worlds, worldId: created.world.worldId, root };
}

function playPreset(
  files = structuredClone(defaultPlayPresetFiles),
): PlayPresetBinding {
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id: "builtin-default",
    name: "default",
    revision: "builtin-default-v1",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

function hostBinding(): FileNativePromptInput["hostBinding"] {
  return {
    hostPresetId: "play-chain-host",
    files: {
      "frame.yaml": `format: narraeon.host-frame/v1
roles:
  runtime_system:
    - builtin: runtime.play-contract
    - builtin: runtime.tool-contract
    - builtin: runtime.operation-contract
  author_instruction:
    - markdown: blocks/style.md
    - include: world.instructions
  world_context:
    - builtin: runtime.coverage
    - include: world.context
`,
      "blocks/style.md":
        "# Host style\n\nBe restrained and specific. Do not act for the player.\n",
    },
  };
}

function modelBinding(): ModelHostBinding {
  return {
    provider: "chat_completions",
    endpointFingerprint: "play-chain-endpoint",
    modelId: "play-chain-model",
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 8_192,
    protocolConfigFingerprint: "play-chain-protocol",
  };
}

function worldFiles(): ContentTreeFile[] {
  return [
    { path: "opening.md", contents: "门外传来三声短促的铃响。\n" },
    {
      path: "world/current-situation.yaml",
      contents: `$document:
  id: situation.current
  ref: current-situation
  title: 当前情境
  summary: 宿舍门边的局面。
  aliases: []
情况: Alex守在宿舍门边。
`,
    },
    {
      path: "control/frame.yaml",
      contents: `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: history, recent: 2 }
  - slot: { kind: additional_materials }
`,
    },
    {
      path: "control/blocks/world.md",
      contents:
        "# World Rules\n\nWrite durable outcomes back to their natural owner.\n",
    },
    {
      path: "control/player-views.yaml",
      contents: "format: narraeon.player-views/v1\nviews: []\n",
    },
  ];
}

test("后置请求的 Provider 派发和增量持续更新同一轮进度", async () => {
  const { worlds, root, worldId } = await createWorld(
    "play-chain-followup-progress",
  );
  const artifacts = new FileNativeArtifactStore(root);
  let dispatch = 0;
  let markFollowupStarted: (() => void) | undefined;
  const followupStarted = new Promise<void>((resolve) => {
    markFollowupStarted = resolve;
  });
  let finishFollowup: (() => void) | undefined;
  const followupRelease = new Promise<void>((resolve) => {
    finishFollowup = resolve;
  });
  const modelHost: ModelHost = {
    binding: modelBinding,
    async exchange(_request, observer) {
      dispatch += 1;
      if (dispatch === 1) {
        const text = "Alex opens the door before panels are generated.";
        return {
          text,
          providerState: {
            protocol: "chat_completions",
            assistantMessage: { role: "assistant", content: text },
          },
        };
      }
      if (dispatch === 2) {
        observer?.onDelta?.({ kind: "reasoning", text: "checking" });
        observer?.onDelta?.({ kind: "text", text: "panel" });
        observer?.onDelta?.({ kind: "tool", text: '{"output":' });
        markFollowupStarted?.();
        await followupRelease;
        return {
          toolCalls: [
            {
              id: "emit-status-progress",
              name: "artifact_emit",
              arguments: { output: "status_bar", payload: { hp: 9 } },
            },
          ],
        };
      }
      return {
        toolCalls: [
          {
            id: "emit-options-progress",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "跟上去" } },
          },
        ],
      };
    },
  };
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  const running = chains.start({
    worldId,
    chainId: "play-chain-followup-progress-contract",
    exchangeId: "exchange-followup-progress",
    playerText: "I ask Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  let completed: V1PlayCallChainView | undefined;
  try {
    await followupStarted;
    expect(dispatch).toBe(2);
    expect(await chains.inspectWorld(worldId)).toMatchObject({
      status: "running",
      activeInvocation: {
        phase: "followup",
        reasoningChars: 8,
        textChars: 5,
        toolChars: 10,
        dispatches: 2,
      },
    });
  } finally {
    finishFollowup?.();
    completed = await running;
  }
  expect(completed).toMatchObject({ status: "ready" });
  expect(dispatch).toBe(3);
});

test("主链和后置共享声明时仍分别拒绝越权且不改写世界", async () => {
  const { worlds, root, worldId } = await createWorld(
    "followup-tool-boundaries",
    tabletopWorldFiles(),
  );
  const artifacts = new FileNativeArtifactStore(root);
  const scripted = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "bad-main",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 0 } },
          },
        ],
      },
      { outcome: "response", text: "The door opens." },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "bad-write",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "replace_body", markdown: "changed" }],
                },
              ],
            },
          },
          { id: "bad-roll", name: "d20_check", arguments: {} },
          {
            id: "emit",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 9 } },
          },
          {
            id: "clear",
            name: "artifact_clear",
            arguments: { output: "status_bar" },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "options",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "Go" } },
          },
        ],
      },
    ],
  });
  let settled: Awaited<ReturnType<typeof worlds.recoverEndpoint>> | undefined;
  const host: ModelHost = {
    binding: modelBinding,
    exchange: async (request, observer) => {
      if (request.requestId === "status")
        settled = await worlds.recoverEndpoint(worldId);
      return scripted.exchange(request, observer);
    },
  };
  const preset = followupPlayPreset();
  const status = preset.definition.followups.find(({ id }) => id === "status")!;
  status.artifacts[0]!.invalidation = "explicit_clear";
  const view = await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  ).start({
    worldId,
    chainId: "followup-tool-boundaries",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(view.events.filter((event) => event.kind === "tool_result")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ callId: "bad-main", ok: false }),
    ]),
  );
  expect(
    view.events.filter((event) => event.kind === "followup"),
  ).toMatchObject([
    {
      toolCalls: [
        { name: "world_patch", ok: false },
        { name: "d20_check", ok: false },
        { name: "artifact_emit", ok: true },
        { name: "artifact_clear", ok: true },
      ],
    },
    { toolCalls: [{ name: "artifact_emit", ok: true }] },
  ]);
  expect(await worlds.recoverEndpoint(worldId)).toEqual(settled);
  expect(await worlds.currentHead(worldId)).toBe(view.parentHead);
  expect(
    (await artifacts.readActiveProjection(worldId)).map(({ output }) => output),
  ).toEqual(["options"]);
});

test("后置请求在整轮结束后各跑一次，共享同一主链前缀且互不可见", async () => {
  const { worlds, root, worldId } = await createWorld("play-chain-followup");
  const artifacts = new FileNativeArtifactStore(root);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex opens the door, and wind rushes in." },
      {
        outcome: "response",
        text: "The panel is ready.",
        toolCalls: [
          {
            id: "emit-status",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 9 } },
          },
        ],
      },
      {
        outcome: "response",
        text: "Options generated.",
        toolCalls: [
          {
            id: "emit-options",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "跟上去" } },
          },
        ],
      },
    ],
  });
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );

  const view = await chains.start({
    worldId,
    chainId: "play-chain-followup-contract",
    exchangeId: "exchange-first",
    playerText: "I signal Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(view.status).toBe("ready");
  expect(modelHost.requests).toHaveLength(3);

  // Only the first request belongs to the main chain. Both follow-ups must use
  // the exact transcript at main-chain completion and cannot see each other.
  const mainPrefix = [
    {
      kind: "player",
      text: "I signal Alex to open the door.",
      inputBoundary: "en",
    },
    {
      kind: "assistant",
      text: "Alex opens the door, and wind rushes in.",
      providerState: {
        protocol: "chat_completions",
        assistantMessage: {
          role: "assistant",
          content: "Alex opens the door, and wind rushes in.",
        },
      },
      toolCalls: [],
    },
  ];
  const statusRequest = modelHost.requests[1]!;
  const optionsRequest = modelHost.requests[2]!;
  expect(statusRequest.appended.slice(0, mainPrefix.length)).toEqual(
    mainPrefix,
  );
  expect(optionsRequest.appended.slice(0, mainPrefix.length)).toEqual(
    mainPrefix,
  );
  expect(statusRequest.appended).toHaveLength(3);
  expect(optionsRequest.appended).toHaveLength(3);
  expect(optionsRequest.appended[2]).not.toEqual(statusRequest.appended[2]);
  expect(JSON.stringify(optionsRequest.appended)).not.toContain("status_bar");
  expect(JSON.stringify(statusRequest.appended)).not.toContain(
    "The panel is ready",
  );

  // Follow-ups may execute artifact tools only, never main-chain read/write tools.
  expect(statusRequest.allowedTools).toEqual([
    "artifact_emit",
    "artifact_clear",
  ]);
  expect(optionsRequest.allowedTools).toEqual([
    "artifact_emit",
    "artifact_clear",
  ]);

  // The trace is visible without advancing world authority.
  expect(view.events.filter(({ kind }) => kind === "followup")).toMatchObject([
    { followupId: "status", toolCalls: [{ name: "artifact_emit", ok: true }] },
    { followupId: "options", toolCalls: [{ name: "artifact_emit", ok: true }] },
  ]);
  expect(view.parentHead).toBe("commit:2");
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I signal Alex to open the door.",
    "Alex opens the door, and wind rushes in.",
  ]);

  // The artifact is active and bound to the current endpoint.
  const projection = await artifacts.readActiveProjection(worldId);
  expect(projection.map(({ output }) => output).sort()).toEqual([
    "options",
    "status_bar",
  ]);

  // The next player input follows the narrative directly; follow-ups leave no
  // trace in main-chain context.
  const nextHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "You follow him into the corridor." },
      {
        outcome: "response",
        text: "The panel was refreshed.",
        toolCalls: [
          {
            id: "emit-status-2",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 7 } },
          },
        ],
      },
      {
        outcome: "response",
        text: "Options refreshed.",
        toolCalls: [
          {
            id: "emit-options-2",
            name: "artifact_emit",
            arguments: { output: "options", payload: { first: "回头看" } },
          },
        ],
      },
    ],
  });
  await chains.append({
    worldId,
    chainId: view.chainId,
    exchangeId: "exchange-second",
    playerText: "I follow.",
    modelHost: nextHost,
  });
  expect(nextHost.requests[0]!.appended).toEqual([
    ...mainPrefix,
    { kind: "player", text: "I follow.", inputBoundary: "en" },
  ]);

  // Each settled exchange uses a new operation, replacing the previous panel
  // instead of accumulating another one.
  const refreshed = await artifacts.readActiveProjection(worldId);
  expect(refreshed).toHaveLength(2);
  expect(refreshed.map(({ payload }) => payload)).toEqual(
    expect.arrayContaining([{ hp: 7 }, { first: "回头看" }]),
  );
});

test("后置请求失败不影响已提交的主链，玩家仍可继续", async () => {
  const { worlds, root, worldId } = await createWorld(
    "play-chain-followup-fail",
  );
  const artifacts = new FileNativeArtifactStore(root);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex opens the door." },
      // The required artifact was not committed.
      { outcome: "response", text: "I will not emit a panel this turn." },
      { outcome: "failure", message: "provider 拒绝了这次后置请求。" },
    ],
  });
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );

  const view = await chains.start({
    worldId,
    chainId: "play-chain-followup-fail-contract",
    exchangeId: "exchange-first",
    playerText: "I signal Alex to open the door.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(view.status).toBe("ready");
  expect(view.lastFailure).toBeNull();
  const followups = view.events.filter(({ kind }) => kind === "followup");
  expect(followups).toHaveLength(2);
  expect(followups[0]).toMatchObject({ followupId: "status" });
  expect(followups[1]).toMatchObject({ followupId: "options" });
  expect(
    followups.every(
      (event) => (event as { failure?: string }).failure !== undefined,
    ),
  ).toBe(true);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "I signal Alex to open the door.",
    "Alex opens the door.",
  ]);
});

test("可选产物工具被拒绝会显示失败并保留允许的旧结果", async () => {
  const { worlds, root, worldId } = await createWorld(
    "optional-artifact-failure",
  );
  const artifacts = new FileNativeArtifactStore(root);
  const preset = followupPlayPreset();
  preset.definition.followups = preset.definition.followups.slice(0, 1);
  preset.definition.followups[0]!.artifacts[0]!.required = false;
  preset.definition.followups[0]!.artifacts[0]!.invalidation = "never";
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
  );
  const first = await chains.start({
    worldId,
    chainId: "optional-panels",
    exchangeId: "first",
    playerText: "Open.",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        { outcome: "response", text: "Alex opens." },
        {
          outcome: "response",
          toolCalls: [
            {
              id: "valid-panel",
              name: "artifact_emit",
              arguments: { output: "status_bar", payload: { hp: 9 } },
            },
          ],
        },
      ],
    }),
  });
  await chains.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "second",
    playerText: "Wait.",
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        { outcome: "response", text: "Alex waits." },
        {
          outcome: "response",
          toolCalls: [
            {
              id: "invalid-panel",
              name: "artifact_emit",
              arguments: { output: "undeclared", payload: { hp: 0 } },
            },
          ],
        },
      ],
    }),
  });
  expect(await artifacts.readActiveProjection(worldId)).toMatchObject([
    { payload: { hp: 9 } },
  ]);
  expect(
    (await artifacts.readExtensionSummaries(worldId)).flatMap(
      (item) => item.requests ?? [],
    ),
  ).toContainEqual(
    expect.objectContaining({ requestId: "status", status: "failed" }),
  );
});

test("后置结算通知可读取同端点产物，失败和冷 Runtime 恢复不推进 Authority", async () => {
  const { worlds, root, worldId } = await createWorld("followup-observation");
  const artifacts = new FileNativeArtifactStore(root);
  let releasePanel!: () => void;
  let releaseFailure!: () => void;
  const panelGate = new Promise<void>((resolve) => {
    releasePanel = resolve;
  });
  const failureGate = new Promise<void>((resolve) => {
    releaseFailure = resolve;
  });
  let markPanelStarted!: () => void;
  let markFailureStarted!: () => void;
  const panelStarted = new Promise<void>((resolve) => {
    markPanelStarted = resolve;
  });
  const failureStarted = new Promise<void>((resolve) => {
    markFailureStarted = resolve;
  });
  let calls = 0;
  const scripted = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex opens the door." },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "panel",
            name: "artifact_emit",
            arguments: { output: "status_bar", payload: { hp: 9 } },
          },
        ],
      },
      { outcome: "failure", message: "second panel failed" },
    ],
  });
  const modelHost: ModelHost = {
    binding: () => scripted.binding(),
    exchange: async (request, options) => {
      calls += 1;
      if (calls === 2) {
        markPanelStarted();
        await panelGate;
      }
      if (calls === 3) {
        markFailureStarted();
        await failureGate;
      }
      return scripted.exchange(request, options);
    },
  };
  const changes: Promise<V1PlayCallChainView | null>[] = [];
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    artifacts,
    undefined,
    () => {
      changes.push(chains.observeWorld(worldId));
    },
  );
  const run = chains.start({
    worldId,
    chainId: "observed-panels",
    exchangeId: "first",
    playerText: "Open the door.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  await panelStarted;
  const head = await worlds.currentHead(worldId);
  expect(await artifacts.readActiveProjection(worldId)).toEqual([]);
  releasePanel();
  await failureStarted;
  expect(
    (await Promise.all(changes)).some(
      (view) =>
        view?.status === "running" &&
        view.events.some(
          (event) => event.kind === "followup" && event.followupId === "status",
        ),
    ),
  ).toBe(true);
  expect(await artifacts.readActiveProjection(worldId)).toMatchObject([
    { payload: { hp: 9 }, head },
  ]);
  expect(await worlds.currentHead(worldId)).toBe(head);
  releaseFailure();
  const completed = await run;
  expect(completed.events).toContainEqual(
    expect.objectContaining({
      kind: "followup",
      followupId: "options",
      failure: expect.any(String) as unknown,
    }),
  );
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  expect(
    await runtime.handle({ type: "world.play-decorations.read", worldId }),
  ).toMatchObject({
    result: {
      head,
      artifacts: [
        {
          payload: { hp: 9 },
          reply: { chainId: "observed-panels", eventId: 2 },
          attachment: {
            contextId: "observed-panels",
            eventId: 2,
            runId: expect.any(String) as unknown,
          },
        },
      ],
      extensions: [{ status: "recovery_required" }],
    },
  });
  expect(
    (await runtime.handle({ type: "world.read", worldId })).result,
  ).toMatchObject({ head, artifacts: [] });
  expect(await worlds.currentHead(worldId)).toBe(head);
  const fork = await chains.deriveWorld({
    operationId: "artifact-fork",
    sourceWorldId: worldId,
    sourceHead: head,
    hostPresetId: "host-main",
  });
  const forkId = fork.world.worldId;
  const forkDecorations = await runtime.handle({
    type: "world.play-decorations.read",
    worldId: forkId,
  });
  expect(forkDecorations).toMatchObject({
    result: {
      head,
      artifacts: [
        {
          payload: { hp: 9 },
          reply: { eventId: 2 },
          frontend: { status: "ready" },
        },
      ],
    },
  });
  const player = completed.events.find((event) => event.kind === "player")!;
  await chains.revisePlayer({
    operationId: "artifact-revise",
    worldId,
    chainId: completed.chainId,
    eventId: player.id,
    replacementExchangeId: "replacement",
    replacementText: "Stay outside.",
    continuation: "continue_context",
  });
  expect(
    await runtime.handle({ type: "artifacts.read", worldId }),
  ).toMatchObject({ result: [] });
  // The discarded round's artifact records are removed from disk, not merely
  // superseded, so the debug view no longer carries them (ADR-0045).
  expect(
    await runtime.handle({ type: "artifacts.debug", worldId }),
  ).toMatchObject({ result: [] });
  await worlds.deleteWorld(worldId);
  const cold = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await cold.initialize();
  expect(
    await cold.handle({ type: "world.play-decorations.read", worldId: forkId }),
  ).toMatchObject({
    result: {
      head,
      artifacts: [
        {
          payload: { hp: 9 },
          reply: { eventId: 2 },
          frontend: { status: "ready" },
        },
      ],
    },
  });
  expect(await worlds.currentHead(forkId)).toBe(head);
  expect(calls).toBe(3);
});

/** Two follow-ups on top of the shipped default call chain. */
function followupPlayPreset(
  multipleOutputs = false,
  optionsRequired = true,
): PlayPresetBinding {
  const files = legacyDefaultPlayPresetFilesForLocale("en");
  files["preset.yaml"] = `format: narraeon.play-preset/v1
name: followup-test
callChain: call-chain.yaml
mounts:
  panel.status: sidebar
  panel.other: story
  player.options: composer_below
extensions: []
`;
  files["call-chain.yaml"] = `format: narraeon.play-call-chain/v1
narrative:
  - markdown: prompts/narrate.md
followups:
${followupEntry("status", "状态栏", "status_bar", "panel.status")}${followupEntry(
    "options",
    "行动选项",
    "options",
    "player.options",
    optionsRequired,
  )}`;
  if (multipleOutputs) {
    files["preset.yaml"] = files["preset.yaml"].replace(
      "extensions: []",
      "extensions:\n  - renderers/status.html",
    );
    files["renderers/status.html"] = "<main>Frozen Google panel</main>";
    files["call-chain.yaml"] = files["call-chain.yaml"].replace(
      "channel: panel.status\n        strategy: replace",
      "channel: panel.status\n        renderer: renderers/status.html\n        rendererRevision: v1\n        strategy: replace",
    );
    files["call-chain.yaml"] = files["call-chain.yaml"].replace(
      "  - id: options",
      `      - name: other
        channel: panel.other
        strategy: replace
        contentType: application/json
        save: commit
        invalidation: new_operation
        required: true
        maxEmits: 1
  - id: options`,
    );
  }
  files["prompts/status.md"] = "# Status panel\n\nOutput the current status.\n";
  files["prompts/options.md"] =
    "# Action options\n\nSuggest possible next actions.\n";
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id: "followup-test-preset",
    name: "followup-test",
    revision: "followup-test-v1",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

function followupEntry(
  id: string,
  displayName: string,
  output: string,
  channel: string,
  required = true,
): string {
  return `  - id: ${id}
    displayName: ${displayName}
    prompt: { markdown: prompts/${id}.md }
    maxArtifactBytes: 32768
    artifacts:
      - name: ${output}
        channel: ${channel}
        strategy: replace
        contentType: application/json
        save: commit
        invalidation: new_operation
        required: ${required}
        maxEmits: 1
`;
}

async function readUtf8Tree(root: string): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const contents = await Promise.all(
    entries.map((entry) => {
      const path = join(root, entry.name);
      return entry.isDirectory() ? readUtf8Tree(path) : readFile(path, "utf8");
    }),
  );
  return contents.join("\n");
}

test("浏览器观察保持40项尾部并恢复活动片段，旧历史仍只能分页读取", async () => {
  const { worlds, worldId } = await createWorld("play-sse-bounded-observation");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: Array.from({ length: 25 }, (_, index) => ({
          id: `read-${index}`,
          name: "state_list",
          arguments: {},
        })),
      },
      { outcome: "response", text: "Narration after tools" },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "sse-chain",
    exchangeId: "sse-exchange-0",
    playerText: "oldest player sentinel",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const observed = await chains.observeWorld(worldId);
  expect(observed?.events).toHaveLength(40);
  expect(observed?.previousContexts).toEqual([]);
  expect(JSON.stringify(observed)).not.toContain("oldest player sentinel");
  expect(
    (await worlds.playTimeline.readPage(worldId, 10)).nextCursor,
  ).not.toBeNull();

  let started!: () => void;
  const start = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: (response: ModelHostResponse) => void;
  const result = new Promise<ModelHostResponse>((resolve) => {
    finish = resolve;
  });
  const streaming: ModelHost = {
    binding: modelBinding,
    async exchange(_request, observer) {
      observer?.onDelta?.({
        kind: "reasoning",
        text: "Provider-returned reasoning",
      });
      observer?.onDelta?.({ kind: "text", text: "Pending live text" });
      observer?.onDelta?.({ kind: "tool", text: '{"path":' });
      started();
      return await result;
    },
  };
  const running = chains.append({
    worldId,
    chainId: "sse-chain",
    exchangeId: "sse-exchange-live",
    playerText: "Observe the live response",
    modelHost: streaming,
  });
  await start;
  try {
    const reconnected = await chains.observeWorld(worldId);
    expect(reconnected?.events).toHaveLength(40);
    expect(reconnected?.events.at(-1)).toMatchObject({
      status: "streaming",
      text: "Pending live text",
      reasoning: "Provider-returned reasoning",
      toolFragment: '{"path":',
    });
  } finally {
    finish({
      text: "Complete response",
      providerState: {
        protocol: "chat_completions",
        assistantMessage: { role: "assistant", content: "Complete response" },
      },
    });
    await running;
  }
});

test("冻结旧历史工具会话冷启动后保持只读前缀，要求全新上下文", async () => {
  playToolProtocolFixture.version = 3;
  onTestFinished(() => {
    playToolProtocolFixture.version = undefined;
  });
  const { worlds, worldId, root } = await createWorld("frozen-history-upgrade");
  const initial = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "那封信已交给 Alex。" }],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "modern-fixture",
    exchangeId: "initial",
    playerText: "我递出那封信。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: initial,
  });
  const loaded = (await worlds.playTimeline.readCurrent(worldId))!.value;
  const frozen = structuredClone(loaded);
  frozen.chainId = "released-history-context";
  frozen.playToolProtocolVersion = 2;
  frozen.previousChainId = null;
  frozen.promptRuns = [];
  frozen.lastRequest = null;
  frozen.tools = frozen.tools.filter(
    ({ name }) => name !== "history_search" && name !== "history_read",
  );
  frozen.tools.find(({ name }) => name === "history_list")!.inputSchema = {
    type: "object",
    required: ["order"],
    properties: {
      order: { enum: ["newest_first", "oldest_first"] },
      cursor: { type: ["string", "null"] },
      limit: { type: "integer" },
    },
  };
  frozen.tools.find(({ name }) => name === "context_search")!.inputSchema = {
    type: "object",
    required: ["source", "query"],
    properties: {
      source: { enum: ["state", "history"] },
      query: { type: "string" },
    },
  };
  frozen.tools.find(({ name }) => name === "context_read")!.inputSchema = {
    type: "object",
    required: ["ref"],
    properties: { ref: { type: "string" } },
  };
  frozen.tools.push({
    ...structuredClone(frozen.tools[0]!),
    name: "context_list",
  });
  frozen.bootstrap.tools = structuredClone(frozen.tools);
  frozen.bootstrap.toolUniverse = structuredClone(frozen.tools);
  await worlds.playTimeline.persist(frozen);
  const prefix = structuredClone(frozen.transcript);
  const resumed = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Alex仍收着那封信。" }],
  });
  const coldWorlds = new FileNativeWorldStore(root);
  const cold = new PlayCallChain(coldWorlds);
  await expect(
    cold.append({
      worldId,
      chainId: frozen.chainId,
      exchangeId: "after-upgrade",
      playerText: "核对之前的交信。",
      modelHost: resumed,
      resolvePrompt: () =>
        Promise.resolve({
          hostBinding: hostBinding(),
          playPreset: playPreset(),
        }),
    }),
  ).rejects.toMatchObject({
    details: {
      recovery: "fresh_context",
      reason: "play_tool_protocol_changed",
    },
  });
  expect(resumed.requests).toHaveLength(0);
  expect(
    (await coldWorlds.playTimeline.readContext(worldId, frozen.chainId))!.value
      .transcript,
  ).toEqual(prefix);
  await cold.start({
    worldId,
    chainId: "fresh-after-history-upgrade",
    exchangeId: "fresh",
    playerText: "核对之前的交信。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: resumed,
  });
  expect(resumed.requests).toHaveLength(1);
  expect(resumed.requests[0]!.tools.map(({ name }) => name)).toContain(
    "history_search",
  );
  expect(
    resumed.requests[0]!.tools.find(({ name }) => name === "context_read")!
      .inputSchema,
  ).toMatchObject({ required: ["documents"] });
  expect(
    (await coldWorlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toContain("那封信已交给 Alex。");
});

test("历史查询沿真实时间线修订与分叉恢复位置，状态修正不使历史 cursor 失效", async () => {
  const { createHistoryQuery, historyEntries } =
    await import("../../src/runtime/history/HistoryTools.ts");
  const { worlds, worldId } = await createWorld("history-query-real-timeline");
  const first = await worlds.commitPlayStep({
    worldId,
    operationId: "history-first",
    parentHead: "genesis",
    stateChanges: [],
    nextMaterials: [],
    historyAppend: [{ role: "player", exactText: "那封信放在桌上。" }],
  });
  await worlds.commitPlayStep({
    worldId,
    operationId: "history-multiple",
    parentHead: first.head,
    stateChanges: [],
    nextMaterials: [],
    historyAppend: [
      { role: "narrator", exactText: "第一段主持原文。" },
      { role: "narrator", exactText: "第二段主持原文。" },
    ],
  });
  const open = async (id: string) => {
    const binding = await worlds.bindPlayCallChain(id);
    return createHistoryQuery(
      id,
      historyEntries(binding.history, binding.historyBackgrounds),
      binding.historyVersion,
    );
  };
  const before = await open(worldId);
  const page = before.list({ limit: 2 });
  expect(page).toMatchObject({
    total: 4,
    messages: [
      { position: 3, role: "narrator" },
      { position: 4, role: "narrator" },
    ],
  });
  if (!page.ok) throw new Error("Expected list");
  const { FileNativePlayDocuments } =
    await import("../../src/runtime/play/PlayDocumentTools.ts");
  const documents = new FileNativePlayDocuments(
    (await worlds.bindPlayCallChain(worldId)).files,
  );
  documents.execute(
    {
      id: "read",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    [],
  );
  expect(
    documents.execute(
      {
        id: "patch",
        name: "world_patch",
        arguments: {
          documents: [
            {
              target: "@current-situation",
              edits: [
                {
                  op: "set",
                  path: ["情况"],
                  value: "Alex在桌边。",
                },
              ],
            },
          ],
        },
      },
      [],
    ).ok,
  ).toBe(true);
  await worlds.commitPlayStep({
    historyAppend: [],
    worldId,
    operationId: "history-state-only",
    parentHead: await worlds.currentHead(worldId),
    stateChanges: documents.stateChanges(),
    nextMaterials: [],
  });
  expect(
    (await open(worldId)).list({ cursor: page.earlierCursor }),
  ).toMatchObject({ ok: true, messages: [{ position: 1 }, { position: 2 }] });
  const branch = await worlds.deriveWorld({
    operationId: "history-branch",
    sourceWorldId: worldId,
    sourceHead: first.head,
    hostPresetId: "host",
  });
  expect((await open(branch.world.worldId)).read({ latest: 21 })).toMatchObject(
    {
      total: 2,
      messages: [
        { position: 1, isOpening: true },
        { position: 2, ref: "@history-message-message.1.1.player" },
      ],
    },
  );
  expect(
    (await open(branch.world.worldId)).list({ cursor: page.earlierCursor }),
  ).toMatchObject({ code: "history_invalid_cursor" });
  await revisePlayerTimeline(worlds, {
    worldId,
    operationId: "history-revision",
    expectedCurrentHead: await worlds.currentHead(worldId),
    restoresHead: "genesis",
    replacesHead: first.head,
    replacementText: "我把那封信带走。",
  });
  const revised = await open(worldId);
  expect(revised.list({ cursor: page.earlierCursor })).toMatchObject({
    code: "history_changed",
  });
  expect(
    revised.read({ ref: "@history-message-message.1.1.player" }),
  ).toMatchObject({ code: "history_ref_not_in_current_timeline" });
  expect(revised.read({ latest: 21 })).toMatchObject({
    total: 2,
    messages: [{ position: 1 }, { position: 2, text: "我把那封信带走。" }],
  });
});

test("生产游玩工具与已提交账本使用同一历史版本，追加后可从新游标继续", async () => {
  const { createHistoryQuery, historyEntries } =
    await import("../../src/runtime/history/HistoryTools.ts");
  const { worlds, worldId } = await createWorld("live-history-version");
  await worlds.commitPlayStep({
    worldId,
    operationId: "seed-history",
    parentHead: "genesis",
    nextMaterials: [],
    stateChanges: [],
    historyAppend: [{ role: "narrator", exactText: "The earlier story." }],
  });
  const pageFromAuthority = async () => {
    const binding = await worlds.bindPlayCallChain(worldId);
    return createHistoryQuery(
      worldId,
      historyEntries(binding.history, binding.historyBackgrounds),
      binding.historyVersion,
    ).list({ limit: 1 });
  };
  const old = await pageFromAuthority();
  if (!old.ok || old.earlierCursor === null)
    throw new Error("Expected an earlier page before the player commits");

  let scripted: ScriptedModelHost | undefined;
  let currentCursor: string;
  const host: ModelHost = {
    binding: modelBinding,
    async exchange(request, observer) {
      if (scripted === undefined) {
        const page = await pageFromAuthority();
        if (!page.ok || page.earlierCursor === null)
          throw new Error("Expected an earlier page after the player commits");
        currentCursor = page.earlierCursor;
        scripted = new ScriptedModelHost({
          binding: modelBinding(),
          steps: [
            {
              outcome: "response",
              toolCalls: [
                {
                  id: "old-page",
                  name: "history_list",
                  arguments: { cursor: old.earlierCursor },
                },
                { id: "latest", name: "history_list", arguments: { limit: 1 } },
              ],
            },
            {
              outcome: "response",
              toolCalls: [
                {
                  id: "earlier",
                  name: "history_list",
                  arguments: { cursor: currentCursor },
                },
              ],
            },
            { outcome: "response", text: "The atlas is open." },
          ],
        });
      }
      return scripted.exchange(request, observer);
    },
  };
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "live-history",
    exchangeId: "first",
    playerText: "I open the atlas.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(result.status).toBe("ready");
  const tools = scripted?.requests
    .at(-1)
    ?.appended.filter((item) => item.kind === "tool");
  const receipt = (id: string) =>
    tools?.find(({ toolCallId }) => toolCallId === id)?.markdown;
  expect(receipt("old-page")).toContain("history_changed");
  expect(receipt("latest")).toContain(`earlierCursor: ${currentCursor!}`);
  expect(receipt("earlier")).toContain("The earlier story.");
});

function backgroundWorldFiles() {
  return [
    ...worldFiles().map((file) =>
      file.path === "world/current-situation.yaml"
        ? {
            ...file,
            path: "world/scene.yaml",
            contents:
              file.contents +
              "背景: {时间: 第一天, 地点: 客栈}\n长局面: " +
              "不属于历史背景".repeat(2000) +
              "\n",
          }
        : file,
    ),
    {
      path: "world/alternate.yaml",
      contents:
        "$document:\n  id: situation.alternate\n  ref: alternate\n  title: Alternate\n  summary: Another scene.\n  aliases: []\n背景: {时间: 第九天, 地点: 城门}\n",
    },
  ];
}
function backgroundPatch(
  id: string,
  day: string,
): NonNullable<ModelHostResponse["toolCalls"]> {
  return [
    {
      id,
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [
              {
                op: "set",
                path: ["背景"],
                value: { 时间: day, 地点: "山门" },
              },
            ],
          },
        ],
      },
    },
  ];
}
function backgroundStart(
  worldId: string,
  chainId: string,
  modelHost: ModelHost,
) {
  return {
    worldId,
    chainId,
    exchangeId: "first",
    playerText: "明天再走，后天回来。\n",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  };
}

test("历史背景在工具前冻结，多次工具后提交终点，冷续写与真实预览共用原记录", async () => {
  const { worlds, worldId, root } = await createWorld(
    "history-background-origin",
    backgroundWorldFiles(),
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        text: "这份中间正文不进入历史",
        toolCalls: backgroundPatch("day-two", "第二天"),
      },
      {
        outcome: "response",
        toolCalls: backgroundPatch("day-three", "第三天"),
      },
      {
        outcome: "response",
        toolCalls: backgroundPatch("unchanged", "第三天"),
      },
      { outcome: "response", text: "  他说明天到这里。\n\n" },
      { outcome: "response", text: "维护既有记录，没有推进时间。" },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const first = await chains.start(
    backgroundStart(worldId, "background-origin", host),
  );
  expect(first.status).toBe("ready");
  const origin = "时间: 第一天\n地点: 客栈";
  const after = "时间: 第三天\n地点: 山门";
  const endpoint = await worlds.recoverEndpoint(worldId);
  expect(endpoint.history.map(({ background }) => background)).toEqual([
    { kind: "snapshot", value: origin },
    { kind: "snapshot", value: origin },
    { kind: "narrative", before: origin, after },
  ]);
  expect(endpoint.history.at(-1)?.exactText).toBe("  他说明天到这里。\n\n");
  expect(JSON.stringify(endpoint.history)).not.toContain("不属于历史背景");
  expect(endpoint.history).toHaveLength(3);
  await new PlayCallChain(worlds).append({
    worldId,
    chainId: first.chainId,
    exchangeId: "continuation",
    playerText: "",
    modelHost: host,
  });
  const current = await new FileNativeWorldStore(root).recoverEndpoint(worldId);
  expect(current.history.at(-1)?.background).toEqual({
    kind: "narrative",
    before: after,
    after,
  });
  expect(current.history.filter(({ role }) => role === "player")).toHaveLength(
    1,
  );
  const fresh = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "继续。" }],
  });
  await new PlayCallChain(worlds).start({
    ...backgroundStart(worldId, "background-fresh", fresh),
    playerText: "确认旧约定。",
  });
  const injected = fresh.requests[0]!.bootstrap.logicalMessages.flatMap(
    ({ blocks }) => blocks,
  )
    .filter(({ source }) => source.startsWith("runtime:checkpoint-history"))
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(injected).toContain(origin);
  expect(injected).toContain(after);
  expect(injected).not.toContain("不属于历史背景");
  const binding = await worlds.bindPlayCallChain(worldId);
  const documents = new FileNativePlayDocuments(binding.files);
  const preview = new FileNativePromptCompiler().preview({
    endpoint: { id: "preview", commit: binding.parentHead },
    hostBinding: hostBinding(),
    world: {
      controlFingerprint: "preview",
      documentSnapshot: documents.snapshot,
      history: binding.history,
      historyBackgrounds: binding.historyBackgrounds ?? {},
      additionalMaterials: binding.additionalMaterials,
      replayHistory: true,
    },
    playerInputPlacement: "append",
    playerInput: "预览",
    modelBinding: modelBinding(),
  });
  expect(JSON.stringify(preview)).toContain("第一天");
  const read = documents.execute(
    {
      id: "read",
      name: "history_read",
      arguments: { ref: "@history-message-message.4.1.narrator" },
    },
    Object.entries(binding.history).map(([path, contents]) => ({
      path,
      contents,
      ...(binding.historyBackgrounds?.[path] === undefined
        ? {}
        : { background: binding.historyBackgrounds[path] }),
    })),
  );
  expect(read.ok).toBe(true);
  expect(read.markdown).toContain(origin);
  expect(read.markdown).toContain(after);
});

test("历史背景投影丢失时从 Authority 修复，不用修订后的当前情境回填", async () => {
  const { worlds, worldId, root } = await createWorld(
    "background-projection-repair",
    backgroundWorldFiles(),
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "明天见。" }],
  });
  await new PlayCallChain(worlds).start(
    backgroundStart(worldId, "background-projection", host),
  );
  const original = await worlds.recoverEndpoint(worldId);
  const binding = await worlds.bindPlayCallChain(worldId);
  const documents = new FileNativePlayDocuments(binding.files);
  documents.execute(
    {
      id: "read",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    [],
  );
  documents.execute(
    {
      id: "patch",
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "set", path: ["背景"], value: "十年后" }],
          },
        ],
      },
    },
    [],
  );
  await worlds.commitPlayStep({
    historyAppend: [],
    operationId: "background-correction",
    worldId,
    parentHead: binding.parentHead,
    nextMaterials: binding.additionalMaterials,
    stateChanges: documents.stateChanges(),
  });
  await rm(
    join(root, "worlds-file-native", worldId, "runtime", "history-backgrounds"),
    { recursive: true },
  );
  const repaired = await new FileNativeWorldStore(root).bindPlayCallChain(
    worldId,
  );
  expect(repaired.historyBackgrounds).toEqual(
    Object.fromEntries(
      original.history.map(({ messageId, background }) => [
        messageId,
        background,
      ]),
    ),
  );
  expect(JSON.stringify(repaired.historyBackgrounds)).not.toContain("十年后");
});

test("工具端点分叉的新叙事从所选状态采集背景，原世界记录保持不变", async () => {
  const { worlds, worldId } = await createWorld(
    "background-tool-fork",
    backgroundWorldFiles(),
  );
  const chains = new PlayCallChain(worlds);
  const source = await chains.start(
    backgroundStart(
      worldId,
      "background-tool-source",
      new ScriptedModelHost({
        binding: modelBinding(),
        steps: [
          {
            outcome: "response",
            toolCalls: backgroundPatch("day-three", "第三天"),
          },
          { outcome: "response", text: "原世界的最终叙事。" },
        ],
      }),
    ),
  );
  const toolStep = source.events.find(
    (event) => event.kind === "assistant" && event.responseKind === "tool_step",
  );
  if (toolStep?.kind !== "assistant" || toolStep.committedHead === undefined)
    throw new Error("Tool step did not commit");
  const original = await worlds.recoverEndpoint(worldId);
  const branch = await chains.deriveWorld({
    operationId: "background-tool-fork",
    sourceWorldId: worldId,
    sourceHead: toolStep.committedHead,
    hostPresetId: "host",
  });
  const fork = await chains.inspectWorld(branch.world.worldId);
  if (fork === null) throw new Error("Fork context missing");
  await chains.append({
    worldId: branch.world.worldId,
    chainId: fork.chainId,
    exchangeId: "fork-continuation",
    playerText: "",
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "分叉的新叙事。" }],
    }),
  });
  const forked = await worlds.recoverEndpoint(branch.world.worldId);
  expect(forked.history.at(-1)?.background).toEqual({
    kind: "narrative",
    before: "时间: 第三天\n地点: 山门",
    after: "时间: 第三天\n地点: 山门",
  });
  expect(forked.history.slice(0, 2)).toEqual(original.history.slice(0, 2));
  expect(forked.history).toHaveLength(3);
  expect((await worlds.recoverEndpoint(worldId)).history).toEqual(
    original.history,
  );
});

test("世界外修订改名并更换绑定不改历史背景或游标，新消息重新采集", async () => {
  const { worlds, worldId, root } = await createWorld(
    "background-world-revision",
    backgroundWorldFiles(),
  );
  await new PlayCallChain(worlds).start(
    backgroundStart(
      worldId,
      "background-before-revision",
      new ScriptedModelHost({
        binding: modelBinding(),
        steps: [{ outcome: "response", text: "明天见，后天回来。" }],
      }),
    ),
  );
  const { HistoryQuery, historyInputs } =
    await import("../../src/runtime/history/HistoryQuery.ts");
  const query = (
    binding: Awaited<ReturnType<typeof worlds.bindPlayCallChain>>,
  ) =>
    new HistoryQuery(
      worldId,
      historyInputs(
        Object.entries(binding.history).map(([path, contents]) => ({
          path,
          contents,
          ...(binding.historyBackgrounds?.[path] === undefined
            ? {}
            : { background: binding.historyBackgrounds[path] }),
        })),
      ),
    );
  const original = await worlds.bindPlayCallChain(worldId);
  const page = query(original).list({ limit: 1 });
  if (!page.ok) throw new Error("History listing failed");
  const workspace = new WorldRevisionWorkspace({
    store: new FileNativeWorldRevisionStore(root),
    worlds,
  });
  let epoch = await workspace.open(worldId);
  epoch = await workspace.replace({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: epoch.files.map((file) => {
      if (file.path === "state/scene.yaml")
        return {
          ...file,
          contents: file.contents
            .replace(/title: .*/u, "title: 十年后的码头")
            .replace("第一天", "十年后"),
        };
      if (file.path === "control/frame.yaml")
        return {
          ...file,
          contents: file.contents.replace(
            "currentSituation: situation.current",
            'currentSituation: "@alternate"',
          ),
        };
      return file;
    }),
  });
  await workspace.apply({
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
  });
  const revised = await new FileNativeWorldStore(root).bindPlayCallChain(
    worldId,
  );
  expect(revised.files["state/scene.yaml"]).toContain("title: 十年后的码头");
  expect(revised.history).toEqual(original.history);
  expect(revised.historyBackgrounds).toEqual(original.historyBackgrounds);
  expect(query(revised).list({ cursor: page.earlierCursor })).toMatchObject({
    ok: true,
  });
  await new PlayCallChain(worlds).start(
    backgroundStart(
      worldId,
      "background-after-revision",
      new ScriptedModelHost({
        binding: modelBinding(),
        steps: [{ outcome: "response", text: "新的约定。" }],
      }),
    ),
  );
  const current = await worlds.recoverEndpoint(worldId);
  expect(current.history.at(-2)?.background).toEqual({
    kind: "snapshot",
    value: "时间: 第九天\n地点: 城门",
  });
  expect(current.history.at(-1)?.background).toEqual({
    kind: "narrative",
    before: "时间: 第九天\n地点: 城门",
    after: "时间: 第九天\n地点: 城门",
  });
  expect(
    current.history.slice(0, 3).map(({ background }) => background),
  ).toEqual(
    Object.keys(original.history).map((id) => original.historyBackgrounds![id]),
  );
});

/** Play surface of a fiction context; artifact tools belong to follow-up requests. */
const fictionPlayToolNames = [
  "state_list",
  "history_list",
  "history_search",
  "history_read",
  "context_search",
  "context_read",
  "world_patch",
  "world_create",
  "world_retire",
  "world_checkpoint",
  "media_propose",
];

/** Resolution scenarios run in a tabletop d20 world, so its universe carries the check. */
function tabletopWorldFiles(): ContentTreeFile[] {
  return [...worldFiles(), gameplayFile({ mode: "tabletop", scheme: "d20" })];
}

function resolutionCompiler(): FileNativePromptCompiler {
  return new FileNativePromptCompiler();
}

function d20ToolStep(id = "roll-1") {
  return {
    outcome: "response" as const,
    toolCalls: [
      {
        id,
        name: "d20_check",
        arguments: { goal: "推开石门", modifier: 3, difficulty: 15 },
      },
    ],
  };
}

test("冻结宇宙含判定工具时执行判定，回执与持久种子逐位复算一致", async () => {
  const label = "play-chain-resolution-receipt";
  const { worlds, worldId } = await createWorld(label, tabletopWorldFiles());
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [d20ToolStep(), { outcome: "response", text: "石门缓缓开启。" }],
  });
  const view = await new PlayCallChain(worlds, resolutionCompiler()).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  expect(modelHost.requests[0]?.tools.map(({ name }) => name)).toContain(
    "d20_check",
  );
  const result = view.events.find(
    (event) => event.kind === "tool_result" && event.callId === "roll-1",
  );
  expect(result).toMatchObject({
    kind: "tool_result",
    name: "d20_check",
    ok: true,
    resolution: {
      kind: "d20",
      goal: "推开石门",
      modifier: 3,
      difficulty: 15,
      mode: "normal",
    },
  });
  const receipt = (result as { resolution: ResolutionReceipt }).resolution;
  expect(isResolutionReceipt(receipt)).toBe(true);
  // Rolls are generated in memory per settlement and not persisted, so the
  // receipt is checked by its shape and by the markdown fed back to the model.
  expect(sent(modelHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "roll-1",
    markdown: resolutionMarkdown(receipt, "en"),
  });
  expect(modelHost.requests[1]?.appended.at(-1)).not.toHaveProperty("isError");
});

test("持久化判定回执被篡改后，时间线读取拒绝该回执", async () => {
  const label = "play-chain-resolution-tampered-receipt";
  const { worlds, worldId, root } = await createWorld(
    label,
    tabletopWorldFiles(),
  );
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [d20ToolStep(), { outcome: "response", text: "石门缓缓开启。" }],
  });
  await new PlayCallChain(worlds, resolutionCompiler()).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  let tampered = 0;
  for (const entry of await readdir(root, {
    withFileTypes: true,
    recursive: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    const path = join(entry.parentPath, entry.name);
    const text = await readFile(path, "utf8");
    if (!text.includes('"resolution"')) continue;
    const parsed = JSON.parse(text) as unknown;
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        if (
          record.kind === "tool_result" &&
          typeof record.resolution === "object"
        ) {
          (record.resolution as Record<string, unknown>).total = 999;
          tampered += 1;
        }
        Object.values(record).forEach(walk);
      }
    };
    walk(parsed);
    await writeFile(path, `${JSON.stringify(parsed, null, 2)}\n`);
  }
  expect(tampered).toBeGreaterThan(0);
  await expect(
    new PlayCallChain(worlds, resolutionCompiler()).inspectWorld(worldId),
  ).rejects.toThrow("Invalid resolution receipt");
});

test("暗骰结算后冷重试与归档保留原回执，全新对话重放排除它", async () => {
  const chainId = "hidden-resolution-replay";
  const { worlds, worldId, root } = await createWorld(
    chainId,
    tabletopWorldFiles(),
  );
  const goal = "The courier hands over a forged key offstage";
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "hidden",
            name: "d20_check",
            arguments: {
              goal,
              modifier: 3,
              difficulty: 15,
              visibility: "hidden",
            },
          },
        ],
      },
      { outcome: "failure", message: "Rejected before completing the prose." },
    ],
  });
  const interrupted = await new PlayCallChain(
    worlds,
    resolutionCompiler(),
  ).start({
    worldId,
    chainId,
    exchangeId: "initial",
    playerText: "I wait in the inn.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  const settled = interrupted.events.find(
    (event) => event.kind === "tool_result" && event.callId === "hidden",
  )!;
  expect(settled).toMatchObject({ ok: true, hiddenResolution: true });
  expect(settled).not.toHaveProperty("resolution");
  const coldWorlds = new FileNativeWorldStore(root);
  const detail = await coldWorlds.playTimeline.readDetail(
    worldId,
    chainId,
    settled.id,
  );
  expect(detail).toMatchObject({
    kind: "tool_result",
    resolution: { goal, visibility: "hidden" },
  });
  if (detail.kind !== "tool_result" || detail.resolution?.kind !== "d20")
    throw new Error("Hidden d20 receipt is missing");
  expect(detail.resolution.dice).toHaveLength(1);

  const coldChains = new PlayCallChain(
    coldWorlds,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const coldHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "I hear the floorboards creak." },
      { outcome: "response", text: "The inn goes quiet." },
    ],
  });
  const resumed = await coldChains.append({
    worldId,
    chainId,
    exchangeId: "retry",
    playerText: "",
    modelHost: coldHost,
  });
  expect(resumed.status).toBe("ready");
  expect(coldHost.requests[0]!.appended).toEqual(host.requests[1]!.appended);
  expect(
    await coldWorlds.playTimeline.readDetail(worldId, chainId, settled.id),
  ).toEqual(detail);
  expect(
    resumed.events.filter((event) => event.kind === "tool_result"),
  ).toEqual([settled]);

  await coldChains.start({
    worldId,
    chainId: "fresh-context",
    exchangeId: "fresh-action",
    playerText: "I look around.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: coldHost,
  });
  expect(JSON.stringify(coldHost.requests[1]!)).toContain(
    "I hear the floorboards creak.",
  );
  expect(JSON.stringify(coldHost.requests[1]!)).not.toContain(goal);

  const source = archiveStores(root);
  await source.archives.initialize();
  await source.archives.exportWorld({ worldId, operationId: "hidden-export" });
  const targetRoot = await mkdtemp(join(tmpdir(), "hidden-resolution-import-"));
  roots.push(targetRoot);
  const target = archiveStores(targetRoot);
  await target.archives.initialize();
  const imported = await target.archives.importWorld({
    operationId: "hidden-import",
    ...(await target.archives.upload(
      createReadStream(
        join(root, "world-archives/exports/hidden-export/archive.zip"),
      ),
    )),
  });
  const importedId = imported.world.worldId;
  const page = await target.worlds.playTimeline.readPage(importedId, 100);
  expect(JSON.stringify(page)).not.toContain(goal);
  const importedResult = page.items.find(
    (item) =>
      item.kind === "event" &&
      item.event.kind === "tool_result" &&
      item.event.callId === "hidden",
  );
  if (importedResult?.kind !== "event")
    throw new Error("Hidden result was not imported");
  expect(importedResult.event).toMatchObject({ hiddenResolution: true });
  const importedDetail = await target.worlds.playTimeline.readDetail(
    importedId,
    importedResult.chainId,
    importedResult.event.id,
  );
  expect(importedDetail).toEqual({ ...detail, id: importedDetail.id });
});

test("判定工具不在冻结宇宙中时被拒绝，非法参数只产生工具错误", async () => {
  const rejected = await createWorld("play-chain-resolution-gating");
  const rejectedHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      d20ToolStep("not-frozen"),
      { outcome: "response", text: "石门没有开启，角色只是退后一步。" },
    ],
  });
  const view = await new PlayCallChain(rejected.worlds).start({
    worldId: rejected.worldId,
    chainId: "play-chain-resolution-gating",
    exchangeId: "play-chain-resolution-gating-player",
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: rejectedHost,
  });
  expect(rejectedHost.requests[0]?.tools.map(({ name }) => name)).not.toContain(
    "d20_check",
  );
  expect(view.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "not-frozen",
      ok: false,
    }),
  );
  expect(
    view.events.find(
      (event) => event.kind === "tool_result" && event.callId === "not-frozen",
    ),
  ).not.toHaveProperty("resolution");
  expect(sent(rejectedHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "not-frozen",
    isError: true,
  });

  const invalid = await createWorld(
    "play-chain-resolution-invalid-args",
    tabletopWorldFiles(),
  );
  const invalidHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "bad-args",
            name: "d20_check",
            arguments: { goal: "推开石门", modifier: 1.5, difficulty: 15 },
          },
        ],
      },
      { outcome: "response", text: "石门没有开启，角色只是退后一步。" },
    ],
  });
  const settled = await new PlayCallChain(
    invalid.worlds,
    resolutionCompiler(),
  ).start({
    worldId: invalid.worldId,
    chainId: "play-chain-resolution-invalid-args",
    exchangeId: "play-chain-resolution-invalid-args-player",
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: invalidHost,
  });
  expect(settled).toMatchObject({ status: "ready" });
  const result = settled.events.find(
    (event) => event.kind === "tool_result" && event.callId === "bad-args",
  );
  expect(result).toMatchObject({ ok: false, name: "d20_check" });
  expect(result).not.toHaveProperty("resolution");
  expect(sent(invalidHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "bad-args",
    isError: true,
  });
});

test("普通虚构请求包含图片登记，判定工具只存在于注册表词汇中", () => {
  expect([...baseRuntimeToolNames]).toEqual([
    ...fictionPlayToolNames,
    "artifact_emit",
    "artifact_clear",
  ]);
  for (const name of [
    "d20_check",
    "percentile_check",
    "bag_check",
    "roll_dice",
    "calculate",
  ])
    expect(registeredRuntimeToolNames).toContain(name);
  for (const name of fictionPlayToolNames)
    expect(registeredRuntimeToolNames).toContain(name);
  expect(baseRuntimeToolNames).not.toContain("d20_check");
});

test("普通虚构请求编译出当前固定游玩工具", async () => {
  const label = "play-chain-fiction-tool-list";
  const { worlds, worldId } = await createWorld(label);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "门后只有安静。" }],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  expect(modelHost.requests[0]?.tools.map(({ name }) => name)).toEqual(
    fictionPlayToolNames,
  );
});
test("世界在故事外前进后仍可修改或重新生成已提交玩家消息", async () => {
  const { worlds, worldId } = await createWorld(
    "play-chain-edit-after-out-of-story-advance",
  );
  const chains = new PlayCallChain(worlds);
  const source = await chains.start({
    worldId,
    chainId: "play-chain-edit-after-advance-source",
    exchangeId: "exchange-edit-after-advance-source",
    playerText: "I take the eastern path.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "The eastern path is quiet." }],
    }),
  });
  const selected = source.events.find(
    (event) => event.kind === "player" && event.context === "fresh",
  );
  if (selected?.kind !== "player") throw new Error("missing first player");

  // Anything that moves the world head without the chain (an applied world
  // revision, or a timeline revision whose chain publication failed) leaves
  // the persisted chain behind the current world.
  await advanceOutsidePlay(
    worlds,
    worldId,
    "out-of-story-advance",
    source.parentHead,
  );
  const advancedHead = await worlds.currentHead(worldId);
  expect(advancedHead).not.toBe(source.parentHead);
  await expect(chains.inspectWorld(worldId)).resolves.toMatchObject({
    parentHead: source.parentHead,
  });

  const revised = await chains.revisePlayer({
    operationId: "revise-after-out-of-story-advance",
    worldId,
    chainId: source.chainId,
    eventId: selected.id,
    replacementExchangeId: "exchange-edit-after-advance-replacement",
    replacementText: "I take the western path.",
    continuation: "continue_context",
  });
  const revisedHead = await worlds.currentHead(worldId);
  expect(revised.playCallChain.parentHead).toBe(revisedHead);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toEqual(["门外传来三声短促的铃响。\n", "I take the western path."]);

  const continued = await chains.append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: "exchange-edit-after-advance-continue",
    playerText: "",
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "The western path opens." }],
    }),
  });
  expect(continued.status).toBe("ready");
});

test("判定回合重新生成最新玩家消息会创建新推进，新判定重新掷骰", async () => {
  const label = "play-chain-resolution-regenerate";
  const { worlds, worldId } = await createWorld(label, tabletopWorldFiles());
  const chains = new PlayCallChain(worlds, resolutionCompiler());
  const started = await chains.start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        d20ToolStep("roll-old"),
        { outcome: "response", text: "石门缓缓开启。" },
      ],
    }),
  });
  const player = started.events.find(
    (event) => event.kind === "player" && event.context === "fresh",
  );
  if (player?.kind !== "player") throw new Error("missing first player");

  const revised = await chains.revisePlayer({
    operationId: "regenerate-resolution",
    worldId,
    chainId: label,
    eventId: player.id,
    replacementExchangeId: `${label}-regenerate`,
    replacementText: "我推开石门。",
    continuation: "continue_context",
  });
  const regenerationHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      d20ToolStep("roll-new"),
      { outcome: "response", text: "石门缓缓开启。" },
    ],
  });
  const regenerated = await chains.append({
    worldId,
    chainId: revised.playCallChain.chainId,
    exchangeId: `${label}-regenerate-continue`,
    playerText: "",
    modelHost: regenerationHost,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: playPreset() }),
  });
  expect(regenerated).toMatchObject({ status: "ready" });
  expect(regenerationHost.requests[0]?.tools.map(({ name }) => name)).toContain(
    "d20_check",
  );
  const result = regenerated.events.find(
    (event) => event.kind === "tool_result" && event.callId === "roll-new",
  );
  expect(result).toMatchObject({ ok: true, name: "d20_check" });
  const receipt = (result as { resolution: ResolutionReceipt }).resolution;
  expect(isResolutionReceipt(receipt)).toBe(true);

  expect(receipt.kind).toBe("d20");
});

test("判定回合之后导出故事只含已提交的玩家与叙事原文，判定结果不进入导出也不使导出失败", async () => {
  const label = "play-chain-resolution-story-export";
  const { worlds, worldId } = await createWorld(label, tabletopWorldFiles());
  await new PlayCallChain(worlds, resolutionCompiler()).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        d20ToolStep("roll-export"),
        { outcome: "response", text: "石门缓缓开启。" },
      ],
    }),
  });

  const text = await worlds.exportStory(worldId, "text", "zh-CN");
  expect(text.content).toContain("我：我推开石门。");
  expect(text.content).toContain("石门缓缓开启。");
  expect(text.content).not.toMatch(/d20 \d/u);
  expect(text.content).not.toContain("≥");
  const markdown = await worlds.exportStory(worldId, "markdown", "zh-CN");
  expect(markdown.content).toContain("> **我**：我推开石门。");
  expect(markdown.content).not.toMatch(/d20 \d/u);
});

test("生成中进程退出后重启标记为中断，重试重新调用模型并成功", async () => {
  const label = "interrupted-generation-retry";
  const { worlds, worldId, root } = await createWorld(label);
  const dispatched: ModelHostExchange[] = [];
  // The first runtime's dispatch never returns, as if the process exited
  // while the model was generating. The promise is simply abandoned.
  const neverReturns: ModelHost = {
    binding: () => modelBinding(),
    exchange: (request) => {
      dispatched.push(structuredClone(request));
      return new Promise<ModelHostResponse>(() => undefined);
    },
  };
  void new PlayCallChain(worlds)
    .start({
      worldId,
      chainId: label,
      exchangeId: `${label}-player`,
      playerText: "我推开石门。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: neverReturns,
    })
    .catch(() => undefined);
  await vi.waitFor(() => expect(dispatched).toHaveLength(1));

  // A new runtime over the same data directory sees the interrupted round.
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailure:
      "The service stopped while the model request was in progress; retry to call the model again.",
    lastFailureKind: "retryable",
  });

  const retryHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "石门缓缓开启。" }],
  });
  const retried = await restarted.append({
    worldId,
    chainId: label,
    exchangeId: `${label}-retry`,
    playerText: "",
    modelHost: retryHost,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: playPreset() }),
  });
  expect(retryHost.requests).toHaveLength(1);
  expect(retried).toMatchObject({ status: "ready" });
});

test("玩家阶段发送进行中重启后标记为中断且不可重试，提示文字与响应阶段的分界一致", async () => {
  const label = "interrupted-player-save";
  const { worlds, worldId, root } = await createWorld(label);
  // The player message never finishes saving, as if the process exited mid-write.
  let saving = 0;
  vi.spyOn(worlds, "commitPlayStep").mockImplementation(() => {
    saving += 1;
    return new Promise(() => undefined);
  });
  void new PlayCallChain(worlds)
    .start({
      worldId,
      chainId: label,
      exchangeId: `${label}-player`,
      playerText: "我推开石门。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: scriptedHost("石门缓缓开启。"),
    })
    .catch(() => undefined);
  await vi.waitFor(() => expect(saving).toBe(1));

  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: false,
    lastFailure:
      "The service stopped while saving the player message; use a fresh context.",
    lastFailureKind: "other",
  });
});

/**
 * Starts a chain whose response commit (the second `commitPlayStep`) rejects,
 * so the failure is recorded by the post-processing branch of the dispatch.
 */
async function startWithSettleFailure(label: string) {
  const { worlds, worldId, root } = await createWorld(label);
  const commitPlayStep = worlds.commitPlayStep.bind(worlds);
  let commits = 0;
  vi.spyOn(worlds, "commitPlayStep").mockImplementation((input) => {
    commits += 1;
    if (commits === 2) return Promise.reject(new Error("settle exploded"));
    return commitPlayStep(input);
  });
  const chains = new PlayCallChain(worlds);
  const result = await chains.start({
    worldId,
    chainId: label,
    exchangeId: `${label}-start`,
    playerText: "进入房间。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: scriptedHost("灯影摇晃。"),
  });
  return { worlds, worldId, root, chains, result };
}

test("响应结算失败后清除推进标记，同一进程的读取不把它伪造成服务停止（#108）", async () => {
  const label = "settle-failure-marker";
  const { worldId, root, chains, result } = await startWithSettleFailure(label);
  expect(result).toMatchObject({
    status: "interrupted",
    canRetry: false,
    lastFailure: "settle exploded",
  });

  expect(existsSync(advanceMarkerPath(root, worldId, label))).toBe(false);
  const inspected = await chains.inspectWorld(worldId);
  expect(inspected).toMatchObject({
    canRetry: result.canRetry,
    lastFailure: result.lastFailure,
  });
  expect(
    inspected?.events.filter((event) => event.kind === "failure"),
  ).toHaveLength(1);
});

test("响应结算失败后重启读取保持原失败，不追加服务停止事件（#108）", async () => {
  const label = "settle-failure-restart";
  const { worldId, root, result } = await startWithSettleFailure(label);
  expect(result).toMatchObject({
    status: "interrupted",
    canRetry: false,
    lastFailure: "settle exploded",
  });

  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  const inspected = await restarted.inspectWorld(worldId);
  expect(existsSync(advanceMarkerPath(root, worldId, label))).toBe(false);
  expect(inspected).toMatchObject({
    canRetry: result.canRetry,
    lastFailure: result.lastFailure,
  });
  expect(
    inspected?.events.filter((event) => event.kind === "failure"),
  ).toHaveLength(1);
});

test("发送进行中的推进标记不保存冻结请求，后续发送的标记体积不随上下文增长", async () => {
  const label = "advance-marker-size";
  const { worlds, worldId, root } = await createWorld(label);
  // Each settlement of a player message records the marker as it is on disk.
  const markers: string[] = [];
  const commitPlayStep = worlds.commitPlayStep.bind(worlds);
  vi.spyOn(worlds, "commitPlayStep").mockImplementation((input) => {
    const marker = advanceMarkerPath(root, worldId, label);
    if (existsSync(marker)) markers.push(readFileSync(marker, "utf8"));
    return commitPlayStep(input);
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: label,
    exchangeId: `${label}-start`,
    playerText: "进入房间。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: scriptedHost("灯影摇晃，墙上的字迹慢慢变淡。".repeat(40)),
  });
  await chains.append({
    worldId,
    chainId: label,
    exchangeId: `${label}-second`,
    playerText: "继续观察墙面。",
    modelHost: scriptedHost("墙面渐渐平静。"),
  });

  const playerMarkers = markers.filter(
    (raw) =>
      (JSON.parse(raw) as { advanceKind?: string }).advanceKind === "player",
  );
  expect(playerMarkers).toHaveLength(2);
  for (const raw of playerMarkers)
    expect(JSON.parse(raw)).not.toHaveProperty("nextRequest");
  const [early, late] = playerMarkers as [string, string];
  // The later marker was written after a long transcript; its request is not in it.
  expect(late).not.toContain("灯影摇晃");
  expect(Buffer.byteLength(late)).toBeLessThanOrEqual(
    Buffer.byteLength(early) + 64,
  );
});

test("含旧 nextRequest 的推进标记仍可读取，重启后照常标记为中断", async () => {
  const label = "advance-marker-legacy";
  const { worlds, worldId, root } = await createWorld(label);
  let saving = 0;
  vi.spyOn(worlds, "commitPlayStep").mockImplementation(() => {
    saving += 1;
    return new Promise(() => undefined);
  });
  void new PlayCallChain(worlds)
    .start({
      worldId,
      chainId: label,
      exchangeId: `${label}-player`,
      playerText: "我推开石门。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: scriptedHost("石门缓缓开启。"),
    })
    .catch(() => undefined);
  await vi.waitFor(() => expect(saving).toBe(1));

  // Released layouts stored the frozen request inside the marker (ADR-0034).
  const marker = advanceMarkerPath(root, worldId, label);
  const current = JSON.parse(await readFile(marker, "utf8")) as Record<
    string,
    unknown
  >;
  await writeFile(
    marker,
    `${JSON.stringify({ ...current, nextRequest: { exchange: 1, appended: [{ kind: "user", text: "我推开石门。" }] } }, null, 2)}\n`,
  );

  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  expect(await restarted.inspectWorld(worldId)).toMatchObject({
    status: "interrupted",
    canRetry: false,
    lastFailureKind: "other",
  });
  expect(existsSync(marker)).toBe(false);
});

test("旧格式操作回执文件被忽略：世界照常打开、游玩与分叉", async () => {
  const label = "legacy-operation-receipt";
  const { worldId, root } = await createWorld(label);
  const operations = join(root, "operations");
  await mkdir(operations, { recursive: true });
  const receiptPath = (operationId: string) =>
    join(
      operations,
      `outcome-${createHash("sha256").update(operationId).digest("hex")}.json`,
    );
  // Shapes written by earlier releases: an acceptance-prepared stage, and a
  // committed record whose head does not exist in Authority.
  await writeFile(
    receiptPath("legacy-fork"),
    `${JSON.stringify({
      outcome: "acceptance_prepared",
      worldId,
      parentHead: "genesis",
      head: "commit:9",
      commitDigest: "f".repeat(64),
      historyAppend: [],
      nextAdditionalMaterials: [],
      mode: "play",
    })}\n`,
  );
  await writeFile(receiptPath("legacy-committed"), '{"outcome":"committed"}\n');

  const restarted = new FileNativeWorldStore(root);
  const played = await new PlayCallChain(restarted).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "石门缓缓开启。" }],
    }),
  });
  expect(played).toMatchObject({ status: "ready" });

  const fork = await restarted.deriveWorld({
    operationId: "legacy-fork",
    sourceWorldId: worldId,
    sourceHead: "genesis",
    hostPresetId: "host-1",
  });
  expect(fork.outcome).toBe("derived");
  expect(await new FileNativeWorldStore(root).listWorlds()).toHaveLength(2);
});

test("文档授权只在内存中：重启后回放对话记录里的精读，未读过的文档仍被拒绝", async () => {
  const { worlds, worldId, root } = await createWorld("memory-only-read", [
    ...worldFiles(),
    {
      path: "world/characters/qin.yaml",
      contents:
        "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\nrelationship: Just met\n",
    },
    {
      path: "world/characters/wei.yaml",
      contents:
        "$document:\n  id: person.wei\n  ref: wei\n  title: Wei\n  summary: Innkeeper\n  aliases: []\nrelationship: Stranger\n",
    },
  ]);
  const patch = (id: string, target: string) => ({
    id,
    name: "world_patch",
    arguments: {
      documents: [
        {
          target,
          edits: [
            {
              op: "set",
              path: ["relationship"],
              value: "Trusted",
            },
          ],
        },
      ],
    },
  });
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "first-read",
            name: "context_read",
            arguments: { documents: ["@qin#/relationship"] },
          },
        ],
      },
      { outcome: "response", text: "Qin greets you." },
      {
        outcome: "response",
        toolCalls: [
          patch("replayed-write", "@qin"),
          patch("blind-write", "@wei"),
        ],
      },
      { outcome: "response", text: "Qin smiles." },
    ],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "memory-only-read",
    exchangeId: "first",
    playerText: "Hello",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  // A new process has no persisted proof; it rebuilds read authority from the
  // bootstrap plus the exact reads the retained transcript still shows the model.
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  const view = await restarted.append({
    worldId,
    chainId: "memory-only-read",
    exchangeId: "second",
    playerText: "I lend the umbrella",
    modelHost: host,
  });
  expect(
    view.events.find(
      (event) =>
        event.kind === "tool_result" && event.callId === "replayed-write",
    ),
  ).toMatchObject({ ok: true });
  expect(
    view.events.find(
      (event) => event.kind === "tool_result" && event.callId === "blind-write",
    ),
  ).toMatchObject({ ok: false });
  const files = (await worlds.bindPlayCallChain(worldId)).files;
  expect(files["state/characters/qin.yaml"]).toContain("Trusted");
  expect(files["state/characters/wei.yaml"]).toContain("Stranger");
});

test.each([
  {
    stage: "intent written",
    rewound: false,
    committed: false,
    continuation: "continue_context" as const,
  },
  {
    stage: "world rewound",
    rewound: true,
    committed: false,
    continuation: "continue_context" as const,
  },
  {
    stage: "replacement committed",
    rewound: true,
    committed: true,
    continuation: "continue_context" as const,
  },
  {
    stage: "intent written, fresh context",
    rewound: false,
    committed: false,
    continuation: "fresh_context" as const,
  },
  {
    stage: "replacement committed, fresh context",
    rewound: true,
    committed: true,
    continuation: "fresh_context" as const,
  },
])(
  "编辑在进程退出后于阶段「$stage」恢复：加载时补完回退与提交，丢弃的上下文从磁盘删除，之后可继续游玩",
  async ({ rewound, committed, continuation }) => {
    const { worlds, worldId, root } = await createWorld(
      `edit-recovery-${rewound}-${committed}`,
    );
    const sourceHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        { outcome: "response", text: "Alex says to meet downstairs at eight." },
        {
          outcome: "response",
          text: "Alex nods and says he will arrive five minutes early.",
        },
      ],
    });
    const chainId = "edit-recovery";
    const sourceChains = new PlayCallChain(worlds);
    await sourceChains.start({
      worldId,
      chainId,
      exchangeId: "exchange-first",
      playerText: "I ask Alex when we are meeting.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: sourceHost,
    });
    const source = await sourceChains.append({
      worldId,
      chainId,
      exchangeId: "exchange-second",
      playerText: "Then I will go downstairs five minutes early.",
      modelHost: sourceHost,
    });
    const edited = source.events.find(
      (event) =>
        event.kind === "player" && event.exchangeId === "exchange-second",
    )!;
    const replacementText = "Then let's meet fifteen minutes early.";
    const operationId = "edit-interrupted";
    // Stages before the replacement commit leave the old endpoint in place.
    if (rewound) await worlds.rewindPlayerRevision(worldId, "commit:2");
    if (committed && continuation === "continue_context")
      await revisePlayerTimeline(worlds, {
        operationId,
        worldId,
        restoresHead: "commit:2",
        replacementText,
      });
    await worlds.writePlayerRevisionIntent(worldId, {
      schemaVersion: 1,
      kind: "player_revision_intent",
      operationId,
      worldId,
      chainId,
      eventId: edited.id,
      replacementExchangeId: "exchange-replacement",
      replacementText,
      continuation,
      restoresHead: "commit:2",
      discardChainIds: [chainId],
      ...(continuation === "fresh_context"
        ? {
            freshContext: {
              hostBinding: hostBinding(),
              playPreset: playPreset(),
              modelBinding: modelBinding(),
            },
          }
        : {}),
    });

    // A new process loads the world: the interrupted edit is completed first.
    const replacementHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          text: "Alex agrees to wait downstairs at seven forty-five.",
        },
      ],
    });
    const restarted = new PlayCallChain(new FileNativeWorldStore(root));
    const recovered = await restarted.inspectWorld(worldId);
    expect(
      recovered?.events.filter((event) => event.kind === "player"),
    ).toEqual(
      continuation === "fresh_context"
        ? // A fresh context keeps its earlier page only as a detached prefix.
          [expect.objectContaining({ text: replacementText })]
        : [
            expect.objectContaining({
              text: "I ask Alex when we are meeting.",
            }),
            expect.objectContaining({ text: replacementText }),
          ],
    );
    expect(await worlds.readPlayerRevisionIntent(worldId)).toBeNull();
    // The discarded context's segments and in-progress markers are gone.
    const digest = createHash("sha256").update(chainId).digest("hex");
    for (const directory of ["play-contexts", "play-advances"])
      expect(
        existsSync(
          join(
            root,
            "worlds-file-native",
            worldId,
            "runtime",
            directory,
            digest,
          ),
        ),
      ).toBe(false);
    expect(
      recovered?.events.some(
        (event) =>
          event.kind === "assistant" &&
          event.text.includes("five minutes early"),
      ),
    ).toBe(false);
    await restarted.append({
      worldId,
      chainId: recovered!.chainId,
      exchangeId: "exchange-continue",
      playerText: "",
      modelHost: replacementHost,
    });
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toEqual([
      "门外传来三声短促的铃响。\n",
      "I ask Alex when we are meeting.",
      "Alex says to meet downstairs at eight.",
      replacementText,
      "Alex agrees to wait downstairs at seven forty-five.",
    ]);
  },
);

test("编辑已发布新上下文但意图未清除时，重启只收尾，不重做回退与提交", async () => {
  const { worlds, worldId, root } = await createWorld(
    "edit-recovery-published",
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "Alex says to meet downstairs at eight." },
      { outcome: "response", text: "Alex nods." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "published-edit",
    exchangeId: "first",
    playerText: "I ask Alex when we are meeting.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const source = await chains.append({
    worldId,
    chainId: "published-edit",
    exchangeId: "second",
    playerText: "I go downstairs early.",
    modelHost: host,
  });
  const edited = source.events.findLast((event) => event.kind === "player")!;
  const writeIntent = vi.spyOn(worlds, "writePlayerRevisionIntent");
  const revised = await chains.revisePlayer({
    operationId: "edit-published",
    worldId,
    chainId: "published-edit",
    eventId: edited.id,
    replacementExchangeId: "second-revised",
    replacementText: "Let's meet fifteen minutes early.",
    continuation: "continue_context",
  });
  const history = (await worlds.recoverEndpoint(worldId)).history;
  // The process exited after publishing the revised context but before the
  // intent was cleared.
  await worlds.writePlayerRevisionIntent(
    worldId,
    writeIntent.mock.calls[0]![1],
  );

  const recovered = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(worldId);
  expect(recovered?.chainId).toBe(revised.playCallChain.chainId);
  expect(recovered?.events).toEqual(revised.playCallChain.events);
  expect(await worlds.readPlayerRevisionIntent(worldId)).toBeNull();
  expect((await worlds.recoverEndpoint(worldId)).history).toEqual(history);
});

test("持久化的游玩上下文不再写入文档授权检查点", async () => {
  const { worlds, worldId, root } = await createWorld(
    "no-checkpoint-persistence",
  );
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The lamp flickers." }],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "no-checkpoint",
    exchangeId: "first",
    playerText: "Look around.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const [contextDirectory] = await readdir(
    join(root, "worlds-file-native", worldId, "runtime", "play-contexts"),
  );
  await expect(
    stat(
      join(
        root,
        "worlds-file-native",
        worldId,
        "runtime",
        "play-contexts",
        contextDirectory!,
        "authorization",
      ),
    ),
  ).rejects.toThrow();
});

test("旧版上下文的授权检查点计数与目录被忽略，读取不报错", async () => {
  const { worlds, worldId, root } = await createWorld("legacy-checkpoint-read");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The lamp flickers." }],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "legacy-checkpoint",
    exchangeId: "first",
    playerText: "Look around.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const [contextDirectory] = await readdir(
    join(root, "worlds-file-native", worldId, "runtime", "play-contexts"),
  );
  const contextRoot = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    contextDirectory!,
  );
  const statePath = join(contextRoot, "state.json");
  const state = JSON.parse(await readFile(statePath, "utf8")) as Record<
    string,
    unknown
  >;
  await writeFile(
    statePath,
    JSON.stringify({ ...state, authorizationCheckpointCount: 2 }),
  );
  await mkdir(join(contextRoot, "authorization"));
  for (const index of [1, 2])
    await writeFile(
      join(contextRoot, "authorization", numberedFileName(index)),
      JSON.stringify({ afterEventId: 0, authorization: {} }),
    );
  const current = await worlds.playTimeline.readCurrent(worldId);
  expect(current).not.toBeNull();
  expect(current?.value.events.length).toBeGreaterThan(0);
  expect(current?.value).not.toHaveProperty("documentAuthorizationCheckpoints");
  expect(current?.cursor).not.toHaveProperty("authorizationCheckpointCount");
});

function numberedFileName(index: number): string {
  return `${String(index).padStart(10, "0")}.json`;
}

test.each([false, true])(
  "历史查询中间文本=%s时可写回绑定视图再提交最终正文",
  async (hasText) => {
    const files = worldFiles().map((file) =>
      file.path === "control/player-views.yaml"
        ? {
            ...file,
            contents: `format: narraeon.player-views/v1
views:
  - id: status
    title: 状态
    items:
      - id: situation
        label: 情况
        select: { document: situation.current, locator: { yaml: [情况] } }
`,
          }
        : file,
    );
    const { worlds, worldId } = await createWorld(
      "settlement-continues",
      files,
    );
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          ...(hasText ? { text: "I will check what happened." } : {}),
          toolCalls: [
            {
              id: "history",
              name: "history_search",
              arguments: { queries: ["铃"] },
            },
          ],
        },
        {
          outcome: "response",
          text: "I will update the view.",
          toolCalls: [
            {
              id: "patch",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["情况"],
                        value: "Alex打开了门。",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "Alex opens the door." },
      ],
    });
    const result = await new PlayCallChain(worlds).start({
      worldId,
      chainId: "settlement-continues",
      exchangeId: "first",
      playerText: "我请 Alex 开门。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: host,
    });
    expect(result.status).toBe("ready");
    expect(
      result.events.filter((event) => event.kind === "tool_result"),
    ).toEqual([
      expect.objectContaining({ callId: "history", ok: true }),
      expect.objectContaining({ callId: "patch", ok: true }),
    ]);
    expect(host.requests).toHaveLength(3);
    const mechanical = host.requests[1]!.bootstrap.logicalMessages.map(
      ({ markdown }) => markdown,
    ).join("\n");
    expect(mechanical).toContain(
      "subsequent steps remain in the same player submission, and you may keep calling tools without repeating succeeded writes",
    );
    const historyNotice = sent(host.requests[1]!).find(
      (item) => item.kind === "runtime_notice" && item.notice === "tool_step",
    );
    if (hasText) {
      expect(historyNotice?.kind).toBe("runtime_notice");
      if (historyNotice?.kind !== "runtime_notice")
        throw new Error("Expected settlement notice");
      expect(historyNotice.text).toContain(
        "Call more tools if needed (do not repeat succeeded writes)",
      );
    } else {
      expect(historyNotice).toBeUndefined();
    }
    const settlement = sent(host.requests[2]!).at(-1);
    expect(settlement).toMatchObject({
      kind: "runtime_notice",
      notice: "tool_step",
    });
    if (settlement?.kind !== "runtime_notice")
      throw new Error("Expected settlement notice");
    expect(settlement.text).toContain(
      "Call more tools if needed (do not repeat succeeded writes)",
    );
    const guide = host.requests[2]!.appended.at(-1);
    expect(guide).toMatchObject({
      kind: "runtime_notice",
      notice: "turn_guide",
    });
    if (guide?.kind !== "runtime_notice")
      throw new Error("Expected turn guide");
    expect(guide.text).toContain("when writing the final prose");
    const endpoint = await worlds.recoverEndpoint(worldId);
    expect(endpoint.history.map(({ exactText }) => exactText)).toEqual([
      "门外传来三声短促的铃响。\n",
      "我请 Alex 开门。",
      "Alex opens the door.",
    ]);
    expect(
      endpoint.state.find(({ path }) => path === "current-situation.yaml")
        ?.contents,
    ).toContain("Alex打开了门。");
  },
);

test.each(["en", "zh-CN"] as const)(
  "%s: 本轮提示只作为每次发送的尾部出现，不进入 transcript，也不出现在后续请求的前缀中",
  async (locale) => {
    const { worlds, worldId } = await createWorld("turn-guide-suffix");
    const modelHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [{ id: "list", name: "state_list", arguments: {} }],
        },
        { outcome: "response", text: "Alex looks up from the jersey." },
        { outcome: "response", text: "He waits." },
      ],
    });
    const chains = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    );
    await chains.start({
      worldId,
      chainId: "turn-guide",
      exchangeId: "first",
      playerText: "I nod to Alex.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
    await chains.append({
      worldId,
      chainId: "turn-guide",
      exchangeId: "continue",
      playerText: "",
      modelHost,
    });
    const isGuide = (item: ModelHostExchange["appended"][number]) =>
      item.kind === "runtime_notice" && item.notice === "turn_guide";
    expect(modelHost.requests).toHaveLength(3);
    for (const [index, request] of modelHost.requests.entries()) {
      // Exactly one suffix per dispatch, after everything else the request
      // appends, with the text the bootstrap compiled.
      expect(request.appended.filter(isGuide)).toHaveLength(1);
      expect(request.appended.at(-1)).toEqual({
        kind: "runtime_notice",
        notice: "turn_guide",
        text: request.bootstrap.turnGuide!.text.replace(
          turnGuideHeader(locale),
          turnGuideHeader(locale, index < 2),
        ),
      });
      expect(
        request.bootstrap.turnGuide!.text.startsWith(turnGuideHeader(locale)),
      ).toBe(true);
    }
    expect(sent(modelHost.requests[0]!).map(({ kind }) => kind)).toEqual([
      "player",
    ]);
    expect(sent(modelHost.requests[1]!).map(({ kind }) => kind)).toEqual([
      "player",
      "assistant",
      "tool",
    ]);
    expect(
      sent(modelHost.requests[2]!).map((item) =>
        item.kind === "runtime_notice" ? `notice:${item.notice}` : item.kind,
      ),
    ).toEqual([
      "player",
      "assistant",
      "tool",
      "assistant",
      "notice:continuation",
    ]);
    // The stored transcript never contains the suffix, so later requests and
    // forks are built without it.
    const stored = (await worlds.playTimeline.readCurrent(worldId))!.value
      .transcript;
    expect(stored.some(isGuide)).toBe(false);
    expect(stored.slice(0, sent(modelHost.requests[2]!).length)).toEqual(
      sent(modelHost.requests[2]!),
    );
    expect(stored.at(-1)).toMatchObject({
      kind: "assistant",
      text: "He waits.",
    });

    // A legacy v1 preset compiles no turn guide, so nothing is appended.
    const legacyHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "Quiet." }],
    });
    const legacy = await createWorld("turn-guide-legacy");
    await new PlayCallChain(legacy.worlds).start({
      worldId: legacy.worldId,
      chainId: "turn-guide-legacy",
      exchangeId: "first",
      playerText: "I nod to Alex.",
      hostBinding: hostBinding(),
      playPreset: playPreset(legacyDefaultPlayPresetFilesForLocale("en")),
      modelBinding: modelBinding(),
      modelHost: legacyHost,
    });
    expect(legacyHost.requests[0]!.bootstrap.turnGuide).toBeUndefined();
    expect(legacyHost.requests[0]!.appended).toEqual([
      { kind: "player", text: "I nod to Alex.", inputBoundary: "en" },
    ]);
  },
);

test("玩家本轮要求只进入本轮派发的尾部：工具步骤与空输入续写沿用，下一轮不带，转录与历史不含", async () => {
  const { worlds, worldId } = await createWorld("turn-note-flow");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [{ id: "list", name: "state_list", arguments: {} }],
      },
      { outcome: "response", text: "Alex looks up from the jersey." },
      { outcome: "response", text: "He waits." },
      { outcome: "response", text: "He still waits." },
      { outcome: "response", text: "The door creaks." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const note = "Keep the fight in short beats.";
  const noteLine = `- Player's request for this turn: ${note}`;
  const isGuide = (item: ModelHostExchange["appended"][number]) =>
    item.kind === "runtime_notice" && item.notice === "turn_guide";
  await chains.start({
    worldId,
    chainId: "turn-note",
    exchangeId: "first",
    playerText: "I nod to Alex.",
    turnNote: `  ${note}  `,
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  // The tool-step dispatch of the same send carries the request too, and an
  // empty-input continuation carries whatever the box still holds.
  await chains.append({
    worldId,
    chainId: "turn-note",
    exchangeId: "continue",
    playerText: "",
    turnNote: note,
    modelHost,
  });
  expect(modelHost.requests).toHaveLength(3);
  for (const request of modelHost.requests.slice(0, 3)) {
    expect(request.appended.filter(isGuide)).toHaveLength(1);
    const suffix = request.appended.at(-1);
    expect(suffix).toMatchObject({
      kind: "runtime_notice",
      notice: "turn_guide",
    });
    expect((suffix as { text: string }).text.endsWith(`\n${noteLine}`)).toBe(
      true,
    );
  }
  // The bootstrap snapshot is never the carrier of the request.
  expect(modelHost.requests[0]!.bootstrap.turnGuide!.text).not.toContain(
    "Player's request for this turn",
  );

  // An empty-input continuation without a request does not inherit the
  // previous turn's line: the box was cleared once that turn settled.
  await chains.append({
    worldId,
    chainId: "turn-note",
    exchangeId: "continue-bare",
    playerText: "",
    modelHost,
  });
  expect(JSON.stringify(modelHost.requests.at(-1)!.appended)).not.toContain(
    note,
  );

  // A new player message without a request is a new turn: no trace of it.
  await chains.append({
    worldId,
    chainId: "turn-note",
    exchangeId: "next",
    playerText: "I open the door.",
    modelHost,
  });
  const next = modelHost.requests.at(-1)!;
  expect(JSON.stringify(next.appended)).not.toContain(note);
  expect(next.appended.at(-1)).toEqual({
    kind: "runtime_notice",
    notice: "turn_guide",
    text: next.bootstrap.turnGuide!.text,
  });

  // Never stored in the transcript, which later requests and exports read.
  const stored = (await worlds.playTimeline.readCurrent(worldId))!.value;
  expect(JSON.stringify(stored.transcript)).not.toContain(note);
  // New revision anchors remember the original one-turn note, not part of
  // model transcript or story history.
  expect(
    stored.events.filter(
      (e) => e.kind === "assistant" && e.generationStart?.turnNote === note,
    ),
  ).toHaveLength(2);
  expect(
    JSON.stringify((await worlds.recoverEndpoint(worldId)).history),
  ).not.toContain(note);
});

test.each([false, true])(
  "Responses 本轮指令开关 %s：工具步骤沿用本轮要求、更改和清除只影响新一轮",
  async (responsesTurnInstructions) => {
    const requests: {
      input: { role?: string; type?: string; content?: string }[];
      instructions: string;
    }[] = [];
    const host = new FileNativeModelHost(
      {
        provider: "openai_responses",
        baseUrl: "https://provider.invalid/v1",
        apiKey: "test",
        modelId: "aliased-model",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
        responsesTurnInstructions,
      },
      (_url, init) => {
        if (typeof init?.body !== "string")
          throw new Error("Expected a JSON body");
        requests.push(JSON.parse(init.body) as (typeof requests)[number]);
        const output =
          requests.length === 1
            ? [
                {
                  type: "function_call",
                  call_id: "list",
                  name: "state_list",
                  arguments: "{}",
                },
              ]
            : [
                {
                  type: "message",
                  role: "assistant",
                  content: [{ type: "output_text", text: "Alex waits." }],
                },
              ];
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: `r-${requests.length}`,
              status: "completed",
              output,
            }),
          ),
        );
      },
    );
    const { worlds, worldId } = await createWorld(
      "responses-guide-flow",
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const chainId = "responses-guide-flow";
    const firstNote = "Focus on the footsteps.";
    const secondNote = "Describe the weather.";
    expect(
      (
        await chains.start({
          worldId,
          chainId,
          exchangeId: "first",
          playerText: "I enter.",
          turnNote: firstNote,
          hostBinding: hostBinding(),
          playPreset: playPreset(),
          modelBinding: host.binding(),
          modelHost: host,
        })
      ).status,
    ).toBe("ready");
    expect(
      (
        await chains.append({
          worldId,
          chainId,
          exchangeId: "second",
          playerText: "I wait.",
          turnNote: secondNote,
          modelHost: host,
        })
      ).status,
    ).toBe("ready");
    expect(
      (
        await chains.append({
          worldId,
          chainId,
          exchangeId: "third",
          playerText: "I turn around.",
          modelHost: host,
        })
      ).status,
    ).toBe("ready");
    expect(requests).toHaveLength(4);
    const [first, toolStep, second, third] = requests;
    expect(
      toolStep!.input.some((item) => item.type === "function_call_output"),
    ).toBe(true);
    expect(toolStep!.instructions).toBe(first!.instructions);
    for (const [index, request] of requests.slice(0, 3).entries()) {
      const note = index < 2 ? firstNote : secondNote;
      if (responsesTurnInstructions) {
        expect(request.instructions).toContain(
          `Player's request for this turn: ${note}`,
        );
        expect(JSON.stringify(request.input)).not.toContain(note);
      } else {
        expect(request.instructions).toBe(third!.instructions);
        expect(request.input.at(-1)?.role).toBe("user");
        expect(request.input.at(-1)?.content).toContain(
          `Player's request for this turn: ${note}`,
        );
        expect(JSON.stringify(request.input.slice(0, -1))).not.toContain(note);
      }
    }
    expect(JSON.stringify(second)).not.toContain(firstNote);
    expect(third!.instructions).toContain("[Runtime turn guide]");
    expect(third!.input.at(-1)?.role).toBe("user");
    expect(third!.input.at(-1)?.content).toContain("I turn around.");
    const transcript = (await worlds.playTimeline.readCurrent(worldId))!.value
      .transcript;
    for (const note of [firstNote, secondNote]) {
      expect(JSON.stringify(third)).not.toContain(note);
      expect(JSON.stringify(transcript)).not.toContain(note);
    }
  },
);

test("原样重试使用冻结请求中的玩家本轮要求，不读取当前输入框", async () => {
  const { worlds, worldId } = await createWorld("turn-note-retry");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "failure", message: "Rejected before generation." },
      { outcome: "response", text: "Recovered story." },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const interrupted = await chains.start({
    worldId,
    chainId: "turn-note-retry",
    exchangeId: "first",
    playerText: "Start.",
    turnNote: "Original request.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  await chains.append({
    worldId,
    chainId: "turn-note-retry",
    exchangeId: "first",
    playerText: "",
    turnNote: "Edited in the box.",
    modelHost,
  });
  expect(modelHost.requests).toHaveLength(2);
  expect(modelHost.requests[1]!.appended).toEqual(
    modelHost.requests[0]!.appended,
  );
  expect(JSON.stringify(modelHost.requests[1]!.appended)).toContain(
    "Original request.",
  );
  expect(JSON.stringify(modelHost.requests[1]!.appended)).not.toContain(
    "Edited in the box.",
  );
});

test("玩家本轮要求含换行、控制字符或超过 1000 字时被拒绝，恰好 1000 字时接受", async () => {
  const { worlds, worldId } = await createWorld("turn-note-validation");
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Quiet." }],
  });
  const start = (chainId: string, turnNote: string) =>
    new PlayCallChain(worlds).start({
      worldId,
      chainId,
      exchangeId: "first",
      playerText: "I nod to Alex.",
      turnNote,
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
  await expect(start("note-newline", "one\ntwo")).rejects.toThrow(
    PlayCallChainError,
  );
  await expect(start("note-nul", "one\0two")).rejects.toThrow(
    PlayCallChainError,
  );
  await expect(start("note-long", "x".repeat(1001))).rejects.toThrow(
    PlayCallChainError,
  );
  expect(modelHost.requests).toHaveLength(0);
  await expect(start("note-limit", "x".repeat(1000))).resolves.toMatchObject({
    status: "ready",
  });
  expect(modelHost.requests).toHaveLength(1);
  expect(JSON.stringify(modelHost.requests[0]!.appended)).toContain(
    "x".repeat(1000),
  );
});

/**
 * Cache-reuse simulation. A scripted Anthropic provider sits behind the
 * production encoder, and PlayCallChain drives every dispatch. Each request
 * body is replayed through Anthropic's prefix-cache rules: cache entries are
 * written at every cache_control breakpoint and at the request end, and each
 * breakpoint looks back at most 20 blocks for an existing entry.
 */
type CacheSimStep = { text: string } | { toolId: string };

function cacheSimReply(): string {
  return `Alex keeps his eyes on the jersey while the hallway light hums. ${"他把球衣折了一次，又放回桌上。".repeat(300)}`;
}

function anthropicSseFrame(event: string, value: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(value)}\n\n`;
}

function cacheSimResponse(step: CacheSimStep): Response {
  const isText = "text" in step;
  const block = isText
    ? { type: "text", text: "" }
    : { type: "tool_use", id: step.toolId, name: "state_list", input: {} };
  const delta = isText
    ? { type: "text_delta", text: step.text }
    : { type: "input_json_delta", partial_json: "{}" };
  const frames = [
    anthropicSseFrame("message_start", {
      type: "message_start",
      message: {
        id: "cache-sim",
        role: "assistant",
        model: "claude-cache-sim",
        content: [],
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    }),
    anthropicSseFrame("content_block_start", {
      type: "content_block_start",
      index: 0,
      content_block: block,
    }),
    anthropicSseFrame("content_block_delta", {
      type: "content_block_delta",
      index: 0,
      delta,
    }),
    anthropicSseFrame("content_block_stop", {
      type: "content_block_stop",
      index: 0,
    }),
    anthropicSseFrame("message_delta", {
      type: "message_delta",
      delta: {
        stop_reason: isText ? "end_turn" : "tool_use",
        stop_sequence: null,
      },
      usage: { output_tokens: 1 },
    }),
    anthropicSseFrame("message_stop", { type: "message_stop" }),
  ];
  return new Response(frames.join(""), {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function cacheSimHost(steps: CacheSimStep[]) {
  const queue = [...steps];
  const fetch_ = vi.fn<typeof fetch>().mockImplementation(() => {
    const step = queue.shift();
    if (step === undefined)
      return Promise.reject(new Error("scripted provider ran out of steps"));
    return Promise.resolve(cacheSimResponse(step));
  });
  const host = new FileNativeModelHost(
    {
      provider: "anthropic_messages",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "cache-sim-key",
      modelId: "claude-cache-sim",
      reasoningEffort: "provider_default",
      reasoningSummary: "provider_default",
      thinkingMode: "disabled",
      contextWindowTokens: 1_000_000,
      maxOutputTokens: 8_192,
    },
    fetch_,
  );
  return { host, fetch_ };
}

function sentRequestBodies(
  fetch_: ReturnType<typeof vi.fn<typeof fetch>>,
): Record<string, unknown>[] {
  return fetch_.mock.calls.map(
    ([, init]) => JSON.parse(init!.body as string) as Record<string, unknown>,
  );
}

interface CacheSimRequest {
  keys: string[];
  chars: number[];
  breakpoints: number[];
  /** Blocks before the request-level suffix; the suffix is never part of the sent prefix. */
  prefix: number;
  hashes: string[];
}

function cacheSimRequest(body: Record<string, unknown>): CacheSimRequest {
  const keys: string[] = [];
  const chars: number[] = [];
  const breakpoints: number[] = [];
  let prefix = -1;
  const push = (role: string, block: unknown) => {
    const { cache_control: marker, ...content } = block as Record<
      string,
      unknown
    >;
    if (marker !== undefined) breakpoints.push(keys.length);
    const key = JSON.stringify({ role, content });
    keys.push(key);
    chars.push(key.length);
  };
  for (const tool of (body.tools as unknown[] | undefined) ?? [])
    push("tool", tool);
  for (const block of (body.system as unknown[] | undefined) ?? [])
    push("system", block);
  for (const message of body.messages as {
    role: string;
    content: unknown;
  }[]) {
    if (
      typeof message.content === "string" &&
      message.content.startsWith("[Runtime turn guide]\n")
    )
      prefix = keys.length;
    const content =
      typeof message.content === "string"
        ? [{ type: "text", text: message.content }]
        : (message.content as unknown[]);
    for (const block of content) push(message.role, block);
  }
  return {
    keys,
    chars,
    breakpoints,
    prefix: prefix < 0 ? keys.length : prefix,
    hashes: cacheSimHashes(keys),
  };
}

function cacheSimHashes(keys: readonly string[]): string[] {
  let previous = "";
  return keys.map((key) => {
    previous = createHash("sha256")
      .update(previous)
      .update("\0")
      .update(key)
      .digest("hex");
    return previous;
  });
}

/** Share of each request's sent prefix that the next request reads from cache. */
function cacheReuseRatios(
  bodies: readonly Record<string, unknown>[],
): number[] {
  const written = new Set<string>();
  const ratios: number[] = [];
  let previous: CacheSimRequest | undefined;
  for (const body of bodies) {
    const request = cacheSimRequest(body);
    if (previous !== undefined) {
      // Index of the last cached block; -1 when nothing matches.
      let hit = -1;
      for (const breakpoint of request.breakpoints)
        for (
          let index = breakpoint;
          index >= Math.max(0, breakpoint - 20);
          index -= 1
        )
          if (written.has(request.hashes[index]!)) {
            hit = Math.max(hit, index);
            break;
          }
      const sum = (values: readonly number[]) =>
        values.reduce((total, value) => total + value, 0);
      const sent = sum(previous.chars.slice(0, previous.prefix));
      const reused = sum(
        previous.chars.slice(0, Math.min(hit + 1, previous.prefix)),
      );
      ratios.push(sent === 0 ? 1 : reused / sent);
    }
    for (const breakpoint of request.breakpoints)
      written.add(request.hashes[breakpoint]!);
    written.add(request.hashes.at(-1)!);
    previous = request;
  }
  return ratios;
}

const cacheReusePercent = (ratio: number) => Math.floor(ratio * 100);

test.each(["legacy", "ordered"] as const)(
  "Chat Completions %s 实际派发保留各阶段工具全集并隔离 CLIProxy 会话键",
  async (kind) => {
    const fetch_ = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(
            'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"Done."}}]}\n\ndata: {"id":"c1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "content-type": "text/event-stream" } },
          ),
        ),
      );
    const host = new FileNativeModelHost(
      {
        provider: "chat_completions",
        dialect: "cliproxyapi",
        baseUrl: "https://provider.invalid/v1",
        apiKey: "secret",
        modelId: "test",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
      },
      fetch_,
    );
    const { worlds, root, worldId } = await createWorld(
      "chat-followup-wire",
      undefined,
      host.binding(),
    );
    const preset = followupPlayPreset();
    if (kind === "ordered")
      preset.definition.playPrompts = structuredClone(
        builtinDefaultPlayPresetBinding("en").definition.playPrompts!,
      );
    const result = await new PlayCallChain(
      worlds,
      new FileNativePromptCompiler(),
      new FileNativeArtifactStore(root),
    ).start({
      worldId,
      chainId: "chat-followup-wire",
      exchangeId: "first",
      playerText: "Go.",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(result.status).toBe("ready");
    const bodies = sentRequestBodies(fetch_);
    expect(bodies).toHaveLength(3);
    expect(JSON.stringify(bodies[0]!.messages)).toContain(
      "The main call chain may not call artifact_emit or artifact_clear",
    );
    expect(bodies[1]!.tools).toEqual(bodies[0]!.tools);
    expect(bodies[2]!.tools).toEqual(bodies[0]!.tools);
    expect(bodies[1]!.prompt_cache_key).not.toBe(bodies[0]!.prompt_cache_key);
    expect(bodies[1]!.prompt_cache_key).toBe(bodies[2]!.prompt_cache_key);
  },
);

test("缓存复用模拟：两个独立后置请求都复用主请求的工具前缀", async () => {
  const { host, fetch_ } = cacheSimHost([
    { text: cacheSimReply() },
    { text: "Status." },
    { text: "Options." },
  ]);
  const { worlds, root, worldId } = await createWorld(
    "cache-followups",
    worldFiles(),
    host.binding(),
  );
  await new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  ).start({
    worldId,
    chainId: "cache-followups",
    exchangeId: "first",
    playerText: "Open.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  const bodies = sentRequestBodies(fetch_);
  expect(bodies).toHaveLength(3);
  expect(bodies[1]!.tools).toEqual(bodies[0]!.tools);
  expect(bodies[2]!.tools).toEqual(bodies[0]!.tools);
  expect(
    cacheReusePercent(cacheReuseRatios([bodies[0]!, bodies[1]!])[0]!),
  ).toBeGreaterThan(0);
  expect(
    cacheReusePercent(cacheReuseRatios([bodies[0]!, bodies[2]!])[0]!),
  ).toBeGreaterThan(0);
});

test("缓存复用模拟：连续派发复用上一次已发送的对话前缀", async () => {
  const steps: CacheSimStep[] = Array.from({ length: 6 }, () => ({
    text: cacheSimReply(),
  }));
  const { host, fetch_ } = cacheSimHost(steps);
  const { worlds, worldId } = await createWorld(
    "cache-reuse-dialogue",
    worldFiles(),
    host.binding(),
  );
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "cache-reuse-dialogue",
    exchangeId: "first",
    playerText: "I nod to Alex.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  for (const exchangeId of [
    "continue-1",
    "continue-2",
    "continue-3",
    "continue-4",
    "continue-5",
  ])
    await chains.append({
      worldId,
      chainId: "cache-reuse-dialogue",
      exchangeId,
      playerText: "",
      modelHost: host,
    });
  const bodies = sentRequestBodies(fetch_);
  expect(bodies).toHaveLength(6);
  const percents = cacheReuseRatios(bodies).map(cacheReusePercent);
  expect(percents).toHaveLength(5);
  expect(percents.filter((percent) => percent < 99)).toEqual([]);
});

test("缓存复用模拟：工具循环中的每次再次派发同样复用已发送前缀", async () => {
  const steps: CacheSimStep[] = [
    { toolId: "list-1" },
    { toolId: "list-2" },
    { text: cacheSimReply() },
    { toolId: "list-3" },
    { text: cacheSimReply() },
  ];
  const { host, fetch_ } = cacheSimHost(steps);
  const { worlds, worldId } = await createWorld(
    "cache-reuse-tools",
    worldFiles(),
    host.binding(),
  );
  const chains = new PlayCallChain(worlds);
  await chains.start({
    worldId,
    chainId: "cache-reuse-tools",
    exchangeId: "first",
    playerText: "I nod to Alex.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  await chains.append({
    worldId,
    chainId: "cache-reuse-tools",
    exchangeId: "continue",
    playerText: "",
    modelHost: host,
  });
  const bodies = sentRequestBodies(fetch_);
  expect(bodies).toHaveLength(5);
  const percents = cacheReuseRatios(bodies).map(cacheReusePercent);
  expect(percents).toHaveLength(4);
  expect(percents.filter((percent) => percent < 99)).toEqual([]);
});

/** Restored tool names (#112): the model's spelling is kept, the declared tool runs. */
test("a mangled tool name runs its declared tool, notes the restoration, and keeps the model's name on the timeline", async () => {
  const run = async (label: string, name: string) => {
    const { worlds, worldId } = await createWorld(label);
    const modelHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [{ id: "list", name, arguments: {} }],
        },
        { outcome: "response", text: "The state is listed." },
      ],
    });
    const view = await new PlayCallChain(worlds).start({
      worldId,
      chainId: label,
      exchangeId: `${label}-player`,
      playerText: "List the state.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost,
    });
    return { view, toolMessage: sent(modelHost.requests[1]!).at(-1) };
  };
  const plain = await run("play-chain-alias-direct", "state_list");
  const mangled = await run(
    "play-chain-alias-restored",
    "mcp__paddle_steel__margin_state_list",
  );

  expect(
    mangled.view.events.find(
      (event) => event.kind === "tool_call" && event.callId === "list",
    ),
  ).toMatchObject({
    name: "mcp__paddle_steel__margin_state_list",
    executedName: "state_list",
  });
  expect(
    mangled.view.events.find(
      (event) => event.kind === "tool_result" && event.callId === "list",
    ),
  ).toMatchObject({
    kind: "tool_result",
    name: "mcp__paddle_steel__margin_state_list",
    executedName: "state_list",
    ok: plain.toolMessage?.kind === "tool" && !plain.toolMessage.isError,
  });
  expect(
    plain.view.events.find(
      (event) => event.kind === "tool_result" && event.callId === "list",
    ),
  ).not.toHaveProperty("executedName");
  // Same effect: the restored result is the direct result plus the Runtime note.
  expect(mangled.toolMessage).toMatchObject({
    kind: "tool",
    toolCallId: "list",
    markdown: `${(plain.toolMessage as { markdown: string }).markdown}\n\nRuntime note: "mcp__paddle_steel__margin_state_list" is not a declared tool; it was executed as "state_list". Call tools by their declared names.`,
  });
});

test("a replayed alias call is identified by its executed name, not the model's spelling", async () => {
  const label = "play-chain-alias-replay";
  const { worlds, worldId } = await createWorld(label);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          { id: "dup", name: "margin_state_list", arguments: {} },
          // The same ID again under another spelling of the same tool: a
          // replay, so it reuses the first result instead of being rejected.
          {
            id: "dup",
            name: "mcp__paddle_steel__margin_state_list",
            arguments: {},
          },
          // The same ID under a different executed tool is still a conflict.
          {
            id: "other",
            name: "margin_world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "门已打开。",
                    },
                  ],
                },
              ],
            },
          },
          {
            id: "other",
            name: "mcp__paddle_steel__want_context_search",
            arguments: {},
          },
        ],
      },
      { outcome: "response", text: "The state is listed." },
    ],
  });
  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "List the state.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });
  const results = (callId: string) =>
    view.events.filter(
      (event) => event.kind === "tool_result" && event.callId === callId,
    );
  expect(results("dup")[0]).toMatchObject({
    name: "margin_state_list",
    executedName: "state_list",
    replayed: false,
  });
  expect(results("dup")[1]).toMatchObject({
    name: "mcp__paddle_steel__margin_state_list",
    executedName: "state_list",
    replayed: true,
    ok: (results("dup")[0] as { ok: boolean }).ok,
  });
  const rejected = results("other")[1]!;
  expect(rejected).toMatchObject({ ok: false, replayed: true });
  const toolMessages = sent(modelHost.requests[1]!).filter(
    (item) => item.kind === "tool",
  ) as { toolCallId: string; markdown: string; isError?: boolean }[];
  const dup = toolMessages.filter((item) => item.toolCallId === "dup");
  expect(dup).toHaveLength(2);
  expect(dup[1]!.markdown).toBe(dup[0]!.markdown);
  const other = toolMessages.filter((item) => item.toolCallId === "other");
  expect(other[0]?.markdown).toContain("@current-situation write succeeded");
  expect(other[1]!.markdown).toContain("already bound to another tool name");
  expect(
    await worlds.playTimeline.readDetail(worldId, view.chainId, rejected.id),
  ).toMatchObject({ ok: false, markdown: other[1]!.markdown });
});

test("a name that matches no provided tool is refused with the tools this request provides", async () => {
  const label = "play-chain-alias-refused";
  const { worlds, worldId } = await createWorld(label);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "fiction-check",
            name: "x_d20_check",
            arguments: { goal: "推开石门", modifier: 0, difficulty: 10 },
          },
        ],
      },
      { outcome: "response", text: "The door stays shut." },
    ],
  });
  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "I push the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  // Fiction worlds do not provide the check, so the suffix must not be restored.
  const provided = modelHost.requests[0]!.tools.map(({ name }) => name);
  expect(provided).not.toContain("d20_check");
  expect(
    view.events.find(
      (event) =>
        event.kind === "tool_result" && event.callId === "fiction-check",
    ),
  ).toMatchObject({ ok: false, name: "x_d20_check" });
  expect(
    view.events.find(
      (event) =>
        event.kind === "tool_result" && event.callId === "fiction-check",
    ),
  ).not.toHaveProperty("executedName");
  expect(sent(modelHost.requests[1]!).at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "fiction-check",
    isError: true,
    markdown: `# Runtime tool rejected\n\nThe current call chain does not provide x_d20_check. Available tools: ${provided.join(", ")}.`,
  });
});

test("a mangled tabletop check resolves to the declared check with a receipt the model can read", async () => {
  const label = "play-chain-alias-resolution";
  const { worlds, worldId } = await createWorld(label, tabletopWorldFiles());
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "roll-alias",
            name: "mcp__paddle_steel__margin_d20_check",
            arguments: { goal: "推开石门", modifier: 3, difficulty: 15 },
          },
        ],
      },
      { outcome: "response", text: "石门缓缓开启。" },
    ],
  });
  const view = await new PlayCallChain(worlds, resolutionCompiler()).start({
    worldId,
    chainId: label,
    exchangeId: `${label}-player`,
    playerText: "我推开石门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost,
  });

  const result = view.events.find(
    (event) => event.kind === "tool_result" && event.callId === "roll-alias",
  );
  expect(result).toMatchObject({
    kind: "tool_result",
    name: "mcp__paddle_steel__margin_d20_check",
    executedName: "d20_check",
    ok: true,
    resolution: { kind: "d20", goal: "推开石门", modifier: 3, difficulty: 15 },
  });
  const receipt = (result as { resolution: ResolutionReceipt }).resolution;
  const toolMessage = sent(modelHost.requests[1]!).at(-1);
  expect(toolMessage).toMatchObject({ kind: "tool", toolCallId: "roll-alias" });
  expect((toolMessage as { markdown: string }).markdown).toBe(
    `${resolutionMarkdown(receipt, "en")}\n\nRuntime note: "mcp__paddle_steel__margin_d20_check" is not a declared tool; it was executed as "d20_check". Call tools by their declared names.`,
  );
});

const defaultPlayPresetFiles: Record<string, string> = {
  ...appDefaultPlayPresetFiles,
  "prompts/narrate.md": "# Narrative fixture\n\nContinue the story.",
};

test("interrupted dispatch retries its frozen request after restart without committing partial output", async () => {
  const { worlds, worldId, root } = await createWorld(
    "retry-interrupted-dispatch",
  );
  const requests: ModelHostExchange[] = [];
  const successful = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "The door opens." }],
  });
  const host: ModelHost = {
    binding: modelBinding,
    exchange: async (request, observer) => {
      requests.push(structuredClone(request));
      if (requests.length === 1) {
        observer?.onDelta?.({ kind: "text", text: "Unfinished fragment" });
        throw new ModelHostOutcomeUnknownError("stream interrupted");
      }
      return successful.exchange(request, observer);
    },
  };
  const failed = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "retry-stream",
    exchangeId: "first",
    playerText: "Open the door.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(failed).toMatchObject({
    status: "interrupted",
    canRetry: true,
    lastFailureKind: "outcome_unknown",
  });
  const restarted = new PlayCallChain(new FileNativeWorldStore(root));
  const retried = await restarted.append({
    worldId,
    chainId: "retry-stream",
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
  });
  expect(retried.status).toBe("ready");
  expect(requests[1]).toEqual(requests[0]);
  expect(JSON.stringify(requests[1])).not.toContain("Unfinished fragment");
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.filter((text) => text === "Open the door.")).toHaveLength(1);
  expect(history.filter((text) => text === "The door opens.")).toHaveLength(1);
  expect(history).not.toContain("Unfinished fragment");
});

test("empty response after a settled tool step retries only its frozen continuation", async () => {
  const { worlds, worldId, root } = await createWorld("empty-after-tool");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-once",
            name: "context_read",
            arguments: { documents: ["@current-situation"] },
          },
          {
            id: "write-once",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "变化已保存",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "" },
      { outcome: "response", text: "The scene continues." },
    ],
  });
  const failed = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "empty-after-tool",
    exchangeId: "first",
    playerText: "Look around.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(failed).toMatchObject({ status: "interrupted", canRetry: true });
  expect(
    failed.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "read-once",
    ),
  ).toHaveLength(1);
  expect(
    failed.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "write-once",
    ),
  ).toHaveLength(1);
  const beforeRetry = await worlds.recoverEndpoint(worldId);
  expect(JSON.stringify(beforeRetry.state)).toContain("变化已保存");
  const persisted = await worlds.playTimeline.readCurrent(worldId);
  expect(persisted?.value.transcript).toEqual(
    host.requests[1]?.appended.filter(
      (item) => item.kind !== "runtime_notice" || item.notice !== "turn_guide",
    ),
  );
  const resumed = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).append({
    worldId,
    chainId: failed.chainId,
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
  });
  expect(resumed.status).toBe("ready");
  expect(host.requests[2]).toEqual(host.requests[1]);
  expect(
    resumed.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "read-once",
    ),
  ).toHaveLength(1);
  expect(
    resumed.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "write-once",
    ),
  ).toHaveLength(1);
  const afterRetry = await worlds.recoverEndpoint(worldId);
  expect(afterRetry.state).toEqual(beforeRetry.state);
  const history = afterRetry.history.map(({ exactText }) => exactText);
  expect(history.filter((text) => text === "Look around.")).toHaveLength(1);
  expect(
    history.filter((text) => text === "The scene continues."),
  ).toHaveLength(1);
});

test.each([
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
] as const)(
  "%s production stream interruption replays its frozen request after restart",
  async (provider) => {
    const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
    const named = (name: string, value: unknown) =>
      `event: ${name}\n${data(value)}`;
    const chatDelta = (text: string) =>
      data({ id: "c1", choices: [{ index: 0, delta: { content: text } }] });
    const responseDelta = (text: string) =>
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
    const anthropicDelta = (text: string) =>
      named("content_block_delta", {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text },
      });
    const partial =
      provider === "chat_completions"
        ? chatDelta("unfinished fragment")
        : provider === "openai_responses"
          ? responseDelta("unfinished fragment")
          : anthropicStart + anthropicDelta("unfinished fragment");
    const complete =
      provider === "chat_completions"
        ? chatDelta("The door opens.") +
          data({
            id: "c1",
            choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          }) +
          "data: [DONE]\n\n"
        : provider === "openai_responses"
          ? responseDelta("The door opens.") +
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
                    content: [{ type: "output_text", text: "The door opens." }],
                  },
                ],
              },
            })
          : anthropicStart +
            anthropicDelta("The door opens.") +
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
        apiKey: "synthetic-secret",
        modelId: "test-model",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
      },
      (_url, options) => {
        if (typeof options?.body !== "string")
          throw new Error("missing request body");
        bodies.push(options.body);
        return Promise.resolve(
          new Response(bodies.length === 1 ? partial : complete, {
            headers: { "content-type": "text/event-stream" },
          }),
        );
      },
    );
    const { worlds, worldId, root } = await createWorld(
      `stream-${provider}`,
      undefined,
      host.binding(),
    );
    const result = await new PlayCallChain(worlds).start({
      worldId,
      chainId: `stream-${provider}`,
      exchangeId: "first",
      playerText: "Open the door.",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(result).toMatchObject({
      status: "interrupted",
      canRetry: true,
      lastFailureKind: "outcome_unknown",
    });
    const retry = await new PlayCallChain(
      new FileNativeWorldStore(root),
    ).append({
      worldId,
      chainId: result.chainId,
      exchangeId: "retry",
      playerText: "",
      modelHost: host,
    });
    expect(retry.status).toBe("ready");
    expect(bodies[1]).toBe(bodies[0]);
    expect(bodies[1]).not.toContain("unfinished fragment");
    const history = (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    );
    expect(history.filter((text) => text === "Open the door.")).toHaveLength(1);
    expect(history.filter((text) => text === "The door opens.")).toHaveLength(
      1,
    );
    expect(history).not.toContain("unfinished fragment");
  },
);

test("Responses completed without output does not promote tentative text and can retry", async () => {
  const named = (name: string, value: unknown) =>
    `event: ${name}\ndata: ${JSON.stringify(value)}\n\n`;
  const delta = named("response.output_text.delta", {
    type: "response.output_text.delta",
    delta: "Tentative only",
  });
  const done = (output: unknown[]) =>
    named("response.completed", {
      type: "response.completed",
      response: { id: "r1", status: "completed", output },
    });
  let calls = 0;
  const host = new FileNativeModelHost(
    {
      provider: "openai_responses",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic-secret",
      modelId: "test-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    },
    () => {
      calls++;
      const body =
        calls === 1
          ? delta + done([])
          : done([
              {
                type: "message",
                id: "m1",
                role: "assistant",
                status: "completed",
                content: [{ type: "output_text", text: "Final answer" }],
              },
            ]);
      return Promise.resolve(
        new Response(body, {
          headers: { "content-type": "text/event-stream" },
        }),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "empty-responses-stream",
    undefined,
    host.binding(),
  );
  const first = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "empty-responses",
    exchangeId: "first",
    playerText: "Look.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first).toMatchObject({ status: "interrupted", canRetry: true });
  expect(
    JSON.stringify((await worlds.recoverEndpoint(worldId)).history),
  ).not.toContain("Tentative only");
  expect(
    JSON.stringify(
      (await worlds.playTimeline.readCurrent(worldId))?.value.transcript,
    ),
  ).not.toContain("Tentative only");
  const second = await new PlayCallChain(new FileNativeWorldStore(root)).append(
    {
      worldId,
      chainId: first.chainId,
      exchangeId: "retry",
      playerText: "",
      modelHost: host,
    },
  );
  expect(second.status).toBe("ready");
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toContain("Final answer");
});

test.each([false, true])(
  "重启后只重新生成最后叙事并保留已结算工具（格式纠错 %s）",
  async (corrected) => {
    const { worlds, worldId, root } = await createWorld("narrative-only");
    const initialHost = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "patch",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["情况"],
                        value: "门已经打开。",
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
        ...(corrected
          ? [
              {
                outcome: "response" as const,
                toolCalls: [{ id: "", name: "world_patch", arguments: {} }],
              },
            ]
          : []),
        { outcome: "response", text: "旧叙事。" },
      ],
    });
    const initial = await new PlayCallChain(worlds).start({
      worldId,
      chainId: "narrative-only",
      exchangeId: "first",
      playerText: "打开门。",
      turnNote: "保持叙事简短。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: modelBinding(),
      modelHost: initialHost,
    });
    expect(initial.status).toBe("ready");
    if (corrected)
      expect(initialHost.requests.at(-1)?.appended).toContainEqual(
        expect.objectContaining({
          kind: "runtime_notice",
          notice: "response_correction",
        }),
      );
    const narrative = initial.events.findLast(
      (event) =>
        event.kind === "assistant" && event.responseKind === "narrative",
    );
    if (narrative?.kind !== "assistant") throw new Error("Missing narrative");
    const state = await worlds.readSurface(worldId, "state");
    const coldWorlds = new FileNativeWorldStore(root);
    const host = new ScriptedModelHost({
      binding: modelBinding(),
      steps: [{ outcome: "response", text: "新叙事。" }],
    });
    const chain = new PlayCallChain(coldWorlds);
    const archived = vi
      .spyOn(coldWorlds, "archiveNeedsFreshContext")
      .mockResolvedValue(true);
    await expect(
      chain.regenerateNarrative({
        operationId: "archive-block",
        worldId,
        chainId: initial.chainId,
        eventId: narrative.id,
        modelHost: host,
      }),
    ).rejects.toThrow(/imported|fresh context/i);
    expect(await coldWorlds.currentHead(worldId)).toBe(initial.parentHead);
    expect(
      (await coldWorlds.playTimeline.readCurrent(worldId))?.value.chainId,
    ).toBe(initial.chainId);
    archived.mockRestore();
    if (corrected) {
      const readContext = coldWorlds.playTimeline.readContext.bind(
        coldWorlds.playTimeline,
      );
      const mismatched = vi
        .spyOn(coldWorlds.playTimeline, "readContext")
        .mockImplementation(async (...args) => {
          const loaded = await readContext(...args);
          const player = loaded?.value.lastRequest?.appended.find(
            (item) => item.kind === "player",
          );
          if (player?.kind === "player") player.text = "一条不同的行动。";
          return loaded;
        });
      await expect(
        chain.regenerateNarrative({
          operationId: "mismatched",
          worldId,
          chainId: initial.chainId,
          eventId: narrative.id,
          modelHost: host,
        }),
      ).rejects.toThrow(/does not match its timeline/u);
      mismatched.mockRestore();
      expect(await coldWorlds.currentHead(worldId)).toBe(initial.parentHead);
      expect(host.requests).toHaveLength(0);
    }
    const result = await chain.regenerateNarrative({
      operationId: "regenerate",
      worldId,
      chainId: initial.chainId,
      eventId: narrative.id,
      modelHost: host,
    });
    expect(result.status).toBe("ready");
    expect(await coldWorlds.readSurface(worldId, "state")).toEqual(state);
    expect(
      host.requests[0]?.appended.some((item) => item.kind === "tool"),
    ).toBe(true);
    expect(
      result.events.filter((event) => event.kind === "tool_result"),
    ).toHaveLength(1);
    const history = (await coldWorlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    );
    expect(history.filter((text) => text === "打开门。")).toHaveLength(1);
    expect(history).toContain("新叙事。");
    expect(history).not.toContain("旧叙事。");
    const repeated = await chain.regenerateNarrative({
      operationId: "regenerate",
      worldId,
      chainId: initial.chainId,
      eventId: narrative.id,
      modelHost: host,
    });
    expect(repeated.parentHead).toBe(result.parentHead);
    await expect(
      chain.regenerateNarrative({
        operationId: "stale",
        worldId,
        chainId: initial.chainId,
        eventId: narrative.id,
        modelHost: host,
      }),
    ).rejects.toThrow(/stale|unavailable/i);
    expect(await coldWorlds.currentHead(worldId)).toBe(result.parentHead);
    expect(host.requests).toHaveLength(1);
  },
);

test("可重生经格式纠错的空输入续写，并保留其续写上下文", async () => {
  const { worlds, worldId } = await createWorld("corrected-continuation");
  const chain = new PlayCallChain(worlds);
  const modelHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "开门。" },
      {
        outcome: "response",
        toolCalls: [{ id: "", name: "world_patch", arguments: {} }],
      },
      { outcome: "response", text: "门后有一条长廊。" },
      { outcome: "response", text: "门后是一间教室。" },
      { outcome: "response", text: "门后是一间图书馆。" },
    ],
  });
  const first = await chain.start({
    worldId,
    chainId: "corrected-continuation",
    exchangeId: "first",
    playerText: "推门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelHost.binding(),
    modelHost,
  });
  let view = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "continue",
    playerText: "",
    modelHost,
  });
  for (const operationId of ["regenerate-once", "regenerate-again"]) {
    const narrative = view.events.findLast(
      (event) =>
        event.kind === "assistant" && event.responseKind === "narrative",
    );
    view = await chain.regenerateNarrative({
      operationId,
      worldId,
      chainId: view.chainId,
      eventId: narrative!.id,
      modelHost,
    });
    expect(view.status).toBe("ready");
    expect(modelHost.requests.at(-1)?.appended).toContainEqual(
      expect.objectContaining({
        kind: "runtime_notice",
        notice: "continuation",
      }),
    );
  }
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.slice(-3)).toEqual(["推门。", "开门。", "门后是一间图书馆。"]);
});

test("Google 只重写正文沿用原阶段白名单并拒绝执行模型发来的工具", async () => {
  const { host, sent } = googleAuthoringHost([
    googleText("Original story."),
    googleTools([{ id: "unwanted", name: "state_list", arguments: {} }]),
    googleText("Rewritten story."),
  ]);
  const { worlds, worldId, root } = await createWorld(
    "google-rewrite",
    undefined,
    host.binding(),
  );
  const original = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-rewrite",
    exchangeId: "first",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  const narrative = original.events.findLast(
    (event) => event.kind === "assistant" && event.responseKind === "narrative",
  )!;
  const reopened = new FileNativeWorldStore(root);
  const before = await reopened.readSurface(worldId, "state");
  const rewritten = await new PlayCallChain(reopened).regenerateNarrative({
    operationId: "rewrite",
    worldId,
    chainId: original.chainId,
    eventId: narrative.id,
    modelHost: host,
  });
  expect(rewritten.status).toBe("ready");
  expect(rewritten.events.filter(({ kind }) => kind === "tool_result")).toEqual(
    [],
  );
  expect(await reopened.readSurface(worldId, "state")).toEqual(before);
  expect(sent).toHaveLength(3);
  const config = sent[0]!.generation_config;
  expect(config).toMatchObject({
    tool_choice: { allowed_tools: { mode: "validated" } },
  });
  expect(
    sent.slice(1).map(({ generation_config }) => generation_config),
  ).toEqual([config, config]);
  expect(
    (await reopened.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).toContain("Rewritten story.");
});

test("只重新生成叙事时拒绝工具调用并能在重启后重试", async () => {
  const { worlds, worldId, root } = await createWorld("narrative-no-tools");
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "旧叙事。" }],
  });
  const original = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "narrative-no-tools",
    exchangeId: "first",
    playerText: "行动。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  const narrative = original.events.findLast(
    (event) => event.kind === "assistant" && event.responseKind === "narrative",
  );
  if (narrative?.kind !== "assistant") throw new Error("Missing narrative");
  const state = await worlds.readSurface(worldId, "state");
  const malicious = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "again",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "不应执行。",
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
      { outcome: "failure", message: "503 service unavailable" },
    ],
  });
  const interrupted = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).regenerateNarrative({
    operationId: "reject-tool",
    worldId,
    chainId: original.chainId,
    eventId: narrative.id,
    modelHost: malicious,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  expect(await worlds.readSurface(worldId, "state")).toEqual(state);
  expect(
    interrupted.events.filter((event) => event.kind === "tool_result"),
  ).toHaveLength(0);
  const coldWorlds = new FileNativeWorldStore(root);
  const retry = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "新叙事。" }],
  });
  const finished = await new PlayCallChain(coldWorlds).append({
    worldId,
    chainId: interrupted.chainId,
    exchangeId: "retry",
    playerText: "",
    modelHost: retry,
  });
  expect(finished.status).toBe("ready");
  expect(await coldWorlds.readSurface(worldId, "state")).toEqual(state);
});

test("151 play cold resumes after settled Google tools", async () => {
  const calls = [
    {
      id: "read",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    {
      id: "write",
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "set", path: ["情况"], value: "已提交的变化" }],
          },
        ],
      },
    },
    {
      id: "bad",
      name: "world_patch",
      arguments: { documents: [{ target: "@missing", edits: [] }] },
    },
  ];
  const requestBodies: unknown[] = [];
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "synthetic-secret",
      modelId: "manual-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_000,
    },
    (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Missing request body");
      requestBodies.push(JSON.parse(options.body) as unknown);
      const events =
        requestBodies.length === 1
          ? [
              {
                event_type: "step.start",
                index: 0,
                step: { type: "model_output", extension: { order: [3, 1] } },
              },
              {
                event_type: "step.delta",
                index: 0,
                delta: { type: "text", text: "诊断文字" },
              },
              { event_type: "step.stop", index: 0 },
              ...calls.flatMap((call, index) => [
                {
                  event_type: "step.start",
                  index: index + 1,
                  step: {
                    type: "function_call",
                    ...call,
                    extension: { original: index },
                  },
                },
                { event_type: "step.stop", index: index + 1 },
              ]),
              {
                event_type: "interaction.completed",
                interaction: { status: "requires_action" },
              },
            ]
          : requestBodies.length === 2
            ? [
                {
                  event_type: "step.start",
                  index: 0,
                  step: { type: "model_output" },
                },
                {
                  event_type: "step.delta",
                  index: 0,
                  delta: { type: "text", text: "UNCOMMITTED_FRAGMENT_151" },
                },
              ]
            : googleText("COMPLETED_151");
      return Promise.resolve(
        new Response(
          events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
          { headers: { "content-type": "text/event-stream" } },
        ),
      );
    },
  );
  const { worlds, worldId, root } = await createWorld(
    "google-tool-incomplete",
    undefined,
    host.binding(),
  );
  const result = await new PlayCallChain(worlds).start({
    worldId,
    chainId: "google-tool-incomplete",
    exchangeId: "first",
    playerText: "推开门。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });

  expect(result).toMatchObject({ status: "interrupted", canRetry: true });
  const coldWorlds = new FileNativeWorldStore(root);
  const before = await coldWorlds.readAuthorityHistory(worldId);
  const resumed = await new PlayCallChain(coldWorlds).append({
    worldId,
    chainId: "google-tool-incomplete",
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
  });
  expect(resumed).toMatchObject({ status: "ready" });
  expect(requestBodies).toHaveLength(3);
  expect(JSON.stringify(requestBodies[2])).toContain('"call_id":"write"');
  expect(JSON.stringify(requestBodies[2])).not.toContain(
    "UNCOMMITTED_FRAGMENT_151",
  );
  expect(
    resumed.events.filter(
      (e) => e.kind === "tool_result" && e.callId === "write",
    ),
  ).toHaveLength(1);
  const after = await coldWorlds.readAuthorityHistory(worldId);
  expect(after.commits.slice(0, -1).map((c) => c.head)).toEqual(
    before.commits.map((c) => c.head),
  );
  expect(after.commits.at(-1)?.historyAppend[0]?.exactText).toBe(
    "COMPLETED_151",
  );
});

test.each([
  ["retry", "en"],
  ["continue", "en"],
  ["prompt", "en"],
  ["prompt", "zh-CN"],
] as const)(
  "继续发送逐字保留正文并在重启和再次中断后累计；%s恢复（%s）",
  async (recovery, locale) => {
    const renderPrompt = (prefix: string) =>
      locale === "zh-CN"
        ? `Runtime：上一条响应已中断。请从下方正文中断的位置接着写，只返回后续正文，不要重复已写部分或添加开场说明。\n\n${prefix}`
        : continuationPrompt(prefix);
    const { prefillHost } = await import("./support/prefill-host.ts");
    const { host, sent } = prefillHost(
      [
        { text: " \n半🙂", extra: { reasoning_content: "私有推理" } },
        { text: "\n续 " },
        { text: "重写。", finish: "stop" },
        { text: "下一幕。", finish: "stop" },
      ],
      recovery === "prompt" ? "disabled" : "assistant",
    );
    const { worlds, worldId, root } = await createWorld(
      "prefill-repeat",
      undefined,
      host.binding(),
    );
    let chains = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale }),
    );
    const first = await chains.start({
      worldId,
      chainId: "prefill",
      exchangeId: "first",
      playerText: "开始",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(first).toMatchObject({
      status: "interrupted",
      canContinuePartial: true,
    });
    const frozen = (await worlds.playTimeline.readContext(worldId, "prefill"))
      ?.value.lastRequest;
    chains = new PlayCallChain(
      new FileNativeWorldStore(root),
      new FileNativePromptCompiler({
        locale: locale === "zh-CN" ? "en" : "zh-CN",
      }),
    );
    const cold = await chains.inspectWorld(worldId);
    expect(cold).toMatchObject({ canContinuePartial: true });
    const second = await chains.append({
      worldId,
      chainId: "prefill",
      exchangeId: "continue",
      playerText: "",
      recovery: "continue_partial",
      modelHost: host,
    });
    expect(second).toMatchObject({
      status: "interrupted",
      canContinuePartial: true,
    });
    expect(second.parentHead).toBe(first.parentHead);
    await expect(
      chains.acceptPartial({
        worldId,
        chainId: first.chainId,
        expectedHead: first.parentHead,
        eventId: first.acceptablePartialEventId!,
      }),
    ).rejects.toMatchObject({ code: "operation_conflict" });
    expect(
      second.events.findLast((event) => event.kind === "assistant"),
    ).toMatchObject({ text: " \n半🙂\n续 " });
    expect((sent[1]?.messages as unknown[]).at(-1)).toEqual({
      role: recovery === "prompt" ? "user" : "assistant",
      content: recovery === "prompt" ? renderPrompt(" \n半🙂") : " \n半🙂",
    });
    expect((sent[1]?.messages as unknown[]).slice(0, -1)).toEqual(
      sent[0]?.messages,
    );
    expect(frozen?.bootstrap).toEqual(
      (await worlds.playTimeline.readContext(worldId, "prefill"))?.value
        .lastRequest?.bootstrap,
    );
    const done = await chains.append({
      worldId,
      chainId: "prefill",
      exchangeId: "retry",
      playerText: "",
      ...(recovery !== "retry"
        ? { recovery: "continue_partial" as const }
        : {}),
      modelHost: host,
    });
    expect(done.status).toBe("ready");
    if (recovery === "retry")
      expect(sent[2]?.messages).toEqual(sent[0]?.messages);
    else
      expect((sent[2]?.messages as unknown[]).at(-1)).toEqual({
        role: recovery === "prompt" ? "user" : "assistant",
        content:
          recovery === "prompt" ? renderPrompt(" \n半🙂\n续 ") : " \n半🙂\n续 ",
      });
    const history = (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    );
    expect(history).toContain(
      recovery === "retry" ? "重写。" : " \n半🙂\n续 重写。",
    );
    expect(history.filter((text) => text === "开始")).toHaveLength(1);
    const native = (
      await worlds.playTimeline.readContext(worldId, "prefill")
    )?.value.transcript.at(-1);
    expect(native).toMatchObject({
      kind: "assistant",
      providerState: {
        assistantMessage: {
          content:
            recovery === "retry" || recovery === "prompt"
              ? "重写。"
              : " \n半🙂\n续 重写。",
        },
      },
    });
    expect(history).not.toContain(" \n半🙂\n续 ");
    if (recovery === "prompt") {
      const restarted = new PlayCallChain(new FileNativeWorldStore(root));
      await restarted.append({
        worldId,
        chainId: "prefill",
        exchangeId: "next",
        playerText: "接下来？",
        modelHost: host,
      });
      expect(sent[3]?.messages).toEqual(
        expect.arrayContaining([
          { role: "user", content: renderPrompt(" \n半🙂\n续 ") },
          { role: "assistant", content: "重写。" },
        ]),
      );
    }
  },
);

test("续写响应格式无效时，纠错派发从原请求开始并移除旧前缀", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host, sent } = prefillHost([
    { text: "尚未提交的旧前缀" },
    { text: "", finish: "stop", json: true, extra: { content: 42 } },
    { text: "重新生成的完整叙事。", finish: "stop" },
  ]);
  const dispatch = vi.spyOn(host, "exchange");
  const { worlds, worldId } = await createWorld(
    "prefill-format-correction",
    undefined,
    host.binding(),
  );
  const chain = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const first = await chain.start({
    worldId,
    chainId: "prefill-correction",
    exchangeId: "first",
    playerText: "开始。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first.canContinuePartial).toBe(true);
  const done = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "continue",
    playerText: "",
    recovery: "continue_partial",
    modelHost: host,
  });
  expect(sent).toHaveLength(3);
  expect((sent[1]?.messages as unknown[]).at(-1)).toEqual({
    role: "assistant",
    content: "尚未提交的旧前缀",
  });
  expect(dispatch.mock.calls[2]?.[0]).not.toHaveProperty("assistantPrefill");
  expect(JSON.stringify(sent[2]?.messages)).not.toContain("尚未提交的旧前缀");
  expect(JSON.stringify(sent[2]?.messages)).toContain(
    "请针对原请求返回格式正确的响应",
  );
  expect(done.status).toBe("ready");
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.slice(-2)).toEqual(["开始。", "重新生成的完整叙事。"]);
});

test("正文 token 截断继续发送只结算合并后的完整正文", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host, sent } = prefillHost(
    [
      { text: "  上半\n", finish: "length", json: true },
      { text: "下半。", finish: "stop" },
    ],
    "partial",
  );
  const { worlds, worldId } = await createWorld(
    "prefill-limit",
    undefined,
    host.binding(),
  );
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "prefill",
    exchangeId: "first",
    playerText: "开始",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first).toMatchObject({
    canRetry: true,
    canContinuePartial: true,
    lastFailureKind: "output_limit",
  });
  const done = await chains.append({
    worldId,
    chainId: "prefill",
    exchangeId: "continue",
    playerText: "",
    recovery: "continue_partial",
    modelHost: host,
  });
  expect(done.status).toBe("ready");
  expect((sent[1]?.messages as unknown[]).at(-1)).toEqual({
    role: "assistant",
    content: "  上半\n",
    partial: true,
  });
  expect(
    done.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({ text: "  上半\n下半。", status: "completed" });
  const event = done.events.findLast(({ kind }) => kind === "assistant")!;
  const context = await worlds.playTimeline.readRequestContext(
    worldId,
    "prefill",
    event.id,
  );
  expect(context.status).toBe("available");
  expect(context.messages).toContainEqual({
    role: "assistant · prefill",
    text: "  上半\n",
  });
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.filter((text) => text === "  上半\n下半。")).toHaveLength(1);
});

test.each([
  { text: "" },
  {
    text: "正文",
    extra: {
      tool_calls: [{ index: 0, id: "call", function: { name: "world_patch" } }],
    },
  },
])("没有完整普通正文时拒绝继续发送：%j", async (step) => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host } = prefillHost([step]);
  const { worlds, worldId } = await createWorld(
    "prefill-reject",
    undefined,
    host.binding(),
  );
  const chains = new PlayCallChain(worlds);
  const first = await chains.start({
    worldId,
    chainId: "prefill",
    exchangeId: "first",
    playerText: "开始",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first.canContinuePartial).toBe(false);
  const event = first.events.find((event) => event.kind === "assistant")!;
  expect(first.acceptablePartialEventId).toBeUndefined();
  if ("extra" in step && step.extra) {
    expect(event).toMatchObject({ toolFragmentRecorded: true });
    const page = await worlds.playTimeline.readPage(worldId, 40);
    const item = page.items.find(
      (item) => item.kind === "event" && item.event.id === event.id,
    );
    expect(item?.kind === "event" && item.event).toMatchObject({
      hasToolFragment: true,
    });
  }
  await expect(
    chains.acceptPartial({
      worldId,
      chainId: first.chainId,
      expectedHead: first.parentHead,
      eventId: event.id,
    }),
  ).rejects.toThrow();
  await expect(
    chains.append({
      worldId,
      chainId: "prefill",
      exchangeId: "continue",
      playerText: "",
      recovery: "continue_partial",
      modelHost: host,
    }),
  ).rejects.toThrow(/no supported/iu);
});

test("automatic backoff keeps player, tool settlement and narrative unique across main and followup requests", async () => {
  const { retryChat } = await import("./support/retry-chat.ts");
  const { host, bodies } = retryChat([
    "rate_limit",
    "rate_limit",
    {
      content: null,
      tool_calls: [
        {
          id: "write-once",
          type: "function",
          function: {
            name: "world_patch",
            arguments: JSON.stringify({
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["情况"],
                      value: "已安全结算",
                    },
                  ],
                },
              ],
            }),
          },
        },
      ],
    },
    "connect_timeout",
    { content: "恢复后叙事" },
    "rate_limit",
    { content: "后置完成" },
    { content: "第二后置完成" },
  ]);
  const { worlds, worldId, root } = await createWorld(
    "automatic-backoff",
    undefined,
    host.binding(),
  );
  const chain = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler(),
    new FileNativeArtifactStore(root),
  );
  const snapshots: V1PlayCallChainView[] = [];
  const result = await chain.start({
    worldId,
    chainId: "automatic-backoff",
    exchangeId: "send",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: followupPlayPreset(),
    modelBinding: host.binding(),
    modelHost: host,
    observer: {
      onSnapshot: (view) => {
        snapshots.push(structuredClone(view));
      },
    },
  });
  expect(result.status).toBe("ready");
  expect(result.events.filter(({ kind }) => kind === "player")).toHaveLength(1);
  expect(
    result.events.filter(
      (event) => event.kind === "tool_call" && event.callId === "write-once",
    ),
  ).toHaveLength(1);
  expect(
    result.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "write-once",
    ),
  ).toMatchObject([{ ok: true }]);
  expect(result.events.filter(({ kind }) => kind === "failure")).toHaveLength(
    0,
  );
  expect(bodies).toHaveLength(8);
  expect(bodies[0]).toBe(bodies[1]);
  expect(bodies[1]).toBe(bodies[2]);
  expect(bodies[3]).toBe(bodies[4]);
  expect(bodies[5]).toBe(bodies[6]);
  const history = (await worlds.recoverEndpoint(worldId)).history.map(
    ({ exactText }) => exactText,
  );
  expect(history.filter((text) => text === "Go.")).toHaveLength(1);
  expect(history.filter((text) => text === "恢复后叙事")).toHaveLength(1);
  const receipts = result.events.flatMap((event) =>
    event.kind === "assistant" || event.kind === "followup"
      ? (event.retries ?? [])
      : [],
  );
  expect(receipts).toEqual([]);
  expect(
    snapshots.some((view) =>
      view.events.some(
        (event) =>
          (event.kind === "assistant" || event.kind === "followup") &&
          event.retries?.at(-1)?.status === "waiting",
      ),
    ),
  ).toBe(true);
  const reopened = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(worldId);
  expect(
    reopened?.events.flatMap((event) =>
      event.kind === "assistant" || event.kind === "followup"
        ? (event.retries ?? [])
        : [],
    ),
  ).toEqual(receipts);
}, 15000);

test("manual retry links survive real failure, cancellation, success and cold timeline reads", async () => {
  const { ModelHostCancelledError } =
    await import("../../src/runtime/model/ModelHost.ts");
  const script = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "failure", message: "first failure" },
      { outcome: "failure", message: "second failure" },
      { outcome: "response", text: "Recovered." },
    ],
  });
  let dispatches = 0;
  const host: ModelHost = {
    binding: () => script.binding(),
    exchange: (request, observer) => {
      dispatches++;
      if (dispatches === 2)
        return Promise.reject(new ModelHostCancelledError("Stopped"));
      return script.exchange(request, observer);
    },
  };
  const { worlds, worldId, root } = await createWorld("retry-links");
  const chains = new PlayCallChain(worlds);
  let view = await chains.start({
    worldId,
    chainId: "retry-links",
    exchangeId: "initial",
    playerText: "Go.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  for (let retry = 0; retry < 3; retry++) {
    const previous = view.events.findLast(
      (event) => event.kind === "assistant",
    )!;
    view = await chains.append({
      worldId,
      chainId: "retry-links",
      exchangeId: `retry-${retry}`,
      playerText: "",
      modelHost: host,
      resolvePrompt: () => {
        throw new Error("Retry must retain its frozen prompt");
      },
    });
    const current = view.events.findLast((event) => event.kind === "assistant");
    expect(current?.kind === "assistant" && current.retryOf).toBeUndefined();
    expect(view.events.some((event) => event.id === previous.id)).toBe(false);
    expect(
      view.events.filter((event) => event.kind === "assistant"),
    ).toHaveLength(1);
    await expect(
      worlds.playTimeline.readDetail(worldId, "retry-links", previous.id),
    ).rejects.toThrow("superseded");
    expect(
      (
        await worlds.playTimeline.readRequestContext(
          worldId,
          "retry-links",
          previous.id,
        )
      ).status,
    ).toBe("unavailable");
  }
  expect(view.status).toBe("ready");
  const calls = view.events.filter((event) => event.kind === "assistant");
  expect(calls).toHaveLength(1);
  expect(calls.map(({ attempt }) => attempt)).toEqual([4]);
  expect(calls.map(({ status }) => status)).toEqual(["completed"]);
  expect(
    view.events.some(
      (event) => event.kind === "cancellation" || event.kind === "failure",
    ),
  ).toBe(false);
  const raw = (await worlds.playTimeline.readCurrent(worldId))!.value;
  expect(raw.events.filter((event) => event.kind === "assistant")).toHaveLength(
    4,
  );
  const statePath = join(
    root,
    "worlds-file-native",
    worldId,
    "runtime",
    "play-contexts",
    createHash("sha256").update("retry-links").digest("hex"),
    "state.json",
  );
  const legacyState = JSON.parse(await readFile(statePath, "utf8")) as Record<
    string,
    unknown
  >;
  delete legacyState.supersededEventIds;
  await writeFile(statePath, JSON.stringify(legacyState));
  const pages: V1PlayTimelineItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await worlds.playTimeline.readPage(worldId, 1, cursor);
    pages.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  expect(
    pages.filter(
      (item) => item.kind === "event" && item.event.kind === "assistant",
    ),
  ).toHaveLength(1);
  const reopened = await new PlayCallChain(
    new FileNativeWorldStore(root),
  ).inspectWorld(worldId);
  expect(
    reopened?.events.filter((event) => event.kind === "assistant"),
  ).toEqual(calls);
});

test.each(["", "那接下来呢？"])(
  "玩家可本地采用中断正文并从原文继续游玩 %j",
  async (nextInput) => {
    const { prefillHost } = await import("./support/prefill-host.ts");
    const text = "  第一段🙂\n\n第二段在这里。  ";
    const { host, sent } = prefillHost(
      [
        { text, extra: { reasoning_content: "diagnostic only" } },
        { text: "之后。", finish: "stop" },
      ],
      "disabled",
    );
    const { worlds, worldId, root } = await createWorld(
      "accept-partial",
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const first = await chains.start({
      worldId,
      chainId: "accept-partial",
      exchangeId: "first",
      playerText: "我等着。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    const partial = first.events.find((event) => event.kind === "assistant")!;
    const input = {
      worldId,
      chainId: first.chainId,
      eventId: partial.id,
      expectedHead: first.parentHead,
    };
    expect(first.acceptablePartialEventId).toBe(partial.id);
    if (nextInput === "") {
      // Reopen an interrupted state persisted by a version without the adoption projection.
      const statePath = join(
        root,
        "worlds-file-native",
        worldId,
        "runtime",
        "play-contexts",
        createHash("sha256").update(first.chainId).digest("hex"),
        "state.json",
      );
      const state = JSON.parse(await readFile(statePath, "utf8")) as Record<
        string,
        unknown
      >;
      delete state.acceptablePartialEventId;
      await writeFile(statePath, JSON.stringify(state));
    }
    expect(
      (await worlds.playTimeline.readPage(worldId, 40))
        .activeAcceptablePartialEventId,
    ).toBe(partial.id);
    await expect(
      chains.acceptPartial({ ...input, eventId: partial.id + 1 }),
    ).rejects.toThrow();
    await expect(
      chains.acceptPartial({ ...input, expectedHead: "genesis" }),
    ).rejects.toThrow();
    const accepted = await chains.acceptPartial(input);
    expect(accepted.status).toBe("ready");
    expect(accepted.lastFailure).toBeNull();
    expect(accepted.acceptablePartialEventId).toBeUndefined();
    expect(accepted.events.filter((e) => e.kind === "assistant")).toMatchObject(
      [
        {
          text,
          status: "completed",
          responseKind: "narrative",
          acceptedPartial: true,
          committedHead: accepted.parentHead,
        },
      ],
    );
    expect(accepted.events.some((e) => e.kind === "failure")).toBe(false);
    expect(sent).toHaveLength(1);
    const restoredWorlds = new FileNativeWorldStore(root);
    const restored = new PlayCallChain(restoredWorlds);
    expect((await restored.acceptPartial(input)).parentHead).toBe(
      accepted.parentHead,
    );
    expect(
      (await restoredWorlds.recoverEndpoint(worldId)).history
        .map((m) => m.exactText)
        .slice(-2),
    ).toEqual(["我等着。", text]);
    const saved = (await restoredWorlds.playTimeline.readCurrent(worldId))!
      .value;
    expect(saved.transcript.map((item) => item.kind)).toEqual([
      "player",
      "runtime_notice",
    ]);
    expect(saved.transcript.at(-1)).toMatchObject({
      notice: "accepted_partial",
    });
    expect(JSON.stringify(saved.transcript)).not.toContain("diagnostic only");
    const retained = prepareForkTrace(
      saved,
      saved.events.filter((e) => e.id <= partial.id),
    );
    expect(
      retained.atEndpoint({
        baseline: await restoredWorlds.recoverEndpoint(
          worldId,
          saved.baselineHead,
        ),
        selected: await restoredWorlds.recoverEndpoint(
          worldId,
          saved.parentHead,
        ),
        binding: await restoredWorlds.bindPlayCallChain(worldId),
      }).transcript,
    ).toEqual(saved.transcript);
    const next = await restored.append({
      worldId,
      chainId: first.chainId,
      playerText: nextInput,
      exchangeId: "next",
      modelHost: host,
    });
    expect(next.status).toBe("ready");
    const messages = sent[1]!.messages as { role: string; content: unknown }[];
    expect(
      messages
        .filter(
          (m) => typeof m.content === "string" && m.content.includes(text),
        )
        .map((m) => m.role),
    ).toEqual(["user"]);
    expect(sent).toHaveLength(2);
    expect(
      (await restoredWorlds.recoverEndpoint(worldId)).history.filter(
        (m) => m.exactText === text,
      ),
    ).toHaveLength(1);
  },
);

test.each(["history", "timeline"] as const)(
  "采用正文发布 %s 时进程退出，首次读取恢复同一次采用",
  async (stage) => {
    const { prefillHost } = await import("./support/prefill-host.ts");
    const { host, sent } = prefillHost([{ text: "我看到桥的另一端。" }]);
    const { worlds, worldId, root } = await createWorld(
      "accept-crash",
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const failed = await chains.start({
      worldId,
      chainId: "accept-recover",
      exchangeId: "first",
      playerText: "我回头。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    const accept = {
      worldId,
      chainId: failed.chainId,
      eventId: failed.acceptablePartialEventId!,
      expectedHead: failed.parentHead,
    };
    if (stage === "history")
      vi.spyOn(worlds, "commitPlayStep").mockRejectedValueOnce(
        new Error("stop before world update"),
      );
    else
      vi.spyOn(worlds.playTimeline, "persist").mockRejectedValueOnce(
        new Error("stop after world update"),
      );
    await expect(chains.acceptPartial(accept)).rejects.toThrow(/stop/u);
    const coldWorlds = new FileNativeWorldStore(root);
    const cold = new PlayCallChain(coldWorlds);
    const runtime = new V1Runtime({
      dataRoot: root,
      configRoot: join(root, "config"),
    });
    await runtime.initialize();
    const page = (await runtime.handle({ type: "world.read", worldId }))
      .result as { head: string; playTimeline: V1PlayTimelinePage };
    expect(page.head).toBe(page.playTimeline.activeParentHead);
    expect(page.playTimeline.activeStatus).toBe("ready");
    expect(page.playTimeline.activeAcceptablePartialEventId).toBeUndefined();
    expect(page.playTimeline.activeLastFailure).toBeNull();
    expect((await cold.acceptPartial(accept)).parentHead).toBe(
      page.playTimeline.activeParentHead,
    );
    expect(
      (await coldWorlds.recoverEndpoint(worldId)).history
        .map((e) => e.exactText)
        .slice(-2),
    ).toEqual(["我回头。", "我看到桥的另一端。"]);
    expect(sent).toHaveLength(1);
  },
);

test.each(["server_error", "content_filter"])(
  "普通正文后流内返回 %s，玩家能看到原文且仅可采用可用的文本",
  async (code) => {
    const prose = "钟声落定。";
    const fetch_ = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        [
          {
            choices: [
              { index: 0, delta: { role: "assistant", content: prose } },
            ],
          },
          { error: { code, message: "The upstream connection closed." } },
        ]
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      ),
    );
    const host = new FileNativeModelHost(
      {
        provider: "chat_completions",
        baseUrl: "https://provider.invalid/v1",
        apiKey: "fixture",
        modelId: "fixture",
        contextWindowTokens: 32000,
        maxOutputTokens: 2000,
      },
      fetch_,
    );
    const { worlds, worldId } = await createWorld(
      "accept-stream-error",
      undefined,
      host.binding(),
    );
    const chains = new PlayCallChain(worlds);
    const view = await chains.start({
      worldId,
      chainId: "error-stream",
      exchangeId: "start",
      playerText: "仔细听。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    const event = view.events.find((e) => e.kind === "assistant")!;
    expect(event).toMatchObject({ status: "interrupted", text: prose });
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map((m) => m.exactText),
    ).not.toContain(prose);
    const target = {
      worldId,
      chainId: view.chainId,
      expectedHead: view.parentHead,
      eventId: event.id,
    };
    if (code === "server_error") {
      expect(view.acceptablePartialEventId).toBe(event.id);
      const adopted = await chains.acceptPartial(target);
      expect(adopted.status).toBe("ready");
      expect(
        (await worlds.recoverEndpoint(worldId)).history.filter(
          (m) => m.exactText === prose,
        ),
      ).toHaveLength(1);
    } else {
      expect(view.acceptablePartialEventId).toBeUndefined();
      await expect(chains.acceptPartial(target)).rejects.toThrow();
    }
    expect(fetch_).toHaveBeenCalledTimes(1);
  },
);

test.each(["content_filter", "refusal"] as const)(
  "明确的 %s 草稿只能供完整新回复参考，反复拒绝不结算或累计原稿",
  async (reason) => {
    const { prefillHost } = await import("./support/prefill-host.ts");
    const first = "未被采用的草稿甲。";
    const second = "未被采用的草稿乙。";
    const accepted = "新的完整正文。";
    const rejected = (text: string) =>
      reason === "content_filter"
        ? { text, finish: "content_filter" as const }
        : { text, extra: { refusal: "Provider declined" } };
    const { host, sent } = prefillHost([
      {
        text: "",
        finish: "tool_calls",
        extra: {
          tool_calls: [
            {
              index: 0,
              id: "settled-write",
              type: "function",
              function: {
                name: "world_patch",
                arguments: JSON.stringify({
                  documents: [
                    {
                      target: "@current-situation",
                      edits: [
                        {
                          op: "set",
                          path: ["marker"],
                          value: "already settled",
                        },
                      ],
                    },
                  ],
                }),
              },
            },
          ],
        },
      },
      rejected(first),
      rejected(second),
      { text: accepted, finish: "stop" },
    ]);
    const { worlds, worldId, root } = await createWorld(
      "rejected-draft-recovery",
      undefined,
      host.binding(),
    );
    let chain = new PlayCallChain(worlds);
    const initial = await chain.start({
      worldId,
      chainId: "recover-refused",
      exchangeId: "first",
      playerText: "仔细听。",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(initial).toMatchObject({
      status: "interrupted",
      canRetry: true,
      canContinuePartial: true,
    });
    expect(initial.acceptablePartialEventId).toBeUndefined();
    expect(
      initial.events.find(
        (event) =>
          event.kind === "tool_result" && event.callId === "settled-write",
      ),
    ).toMatchObject({ ok: true });
    const before = await worlds.readAuthorityHistory(worldId);
    const rejectedEvent = initial.events.findLast(
      (event) => event.kind === "assistant",
    )!;
    expect(rejectedEvent).toMatchObject({
      text: first,
      responseKind: "empty",
      providerRefused: true,
    });
    await expect(
      chain.acceptPartial({
        worldId,
        chainId: initial.chainId,
        expectedHead: initial.parentHead,
        eventId: rejectedEvent.id,
      }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(2);
    // The refusal evidence and the recovery availability survive reload.
    chain = new PlayCallChain(new FileNativeWorldStore(root));
    expect(await chain.inspectWorld(worldId)).toMatchObject({
      canContinuePartial: true,
    });
    const stillRejected = await chain.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "manual-one",
      playerText: "",
      recovery: "continue_partial",
      modelHost: host,
    });
    expect(stillRejected).toMatchObject({
      canContinuePartial: true,
      status: "interrupted",
      parentHead: initial.parentHead,
    });
    expect(stillRejected.acceptablePartialEventId).toBeUndefined();
    expect(sent).toHaveLength(3);
    expect((await worlds.readAuthorityHistory(worldId)).commits).toEqual(
      before.commits,
    );
    const firstReference = (
      sent[2]?.messages as { role: string; content?: string }[]
    ).at(-1);
    expect(firstReference).toMatchObject({ role: "user" });
    expect(firstReference?.content).toContain(first);
    const done = await chain.append({
      worldId,
      chainId: initial.chainId,
      exchangeId: "manual-two",
      playerText: "",
      recovery: "continue_partial",
      modelHost: host,
    });
    expect(done).toMatchObject({ status: "ready" });
    expect(sent).toHaveLength(4);
    const messages = sent[3]?.messages as { role: string; content?: string }[];
    expect(messages.at(-1)).toMatchObject({ role: "user" });
    expect(messages.at(-1)?.content).toContain(second);
    expect(JSON.stringify(messages)).not.toContain(first);
    expect(JSON.stringify(messages)).toContain("settled-write");
    expect(
      done.events.filter(
        (event) =>
          event.kind === "tool_result" && event.callId === "settled-write",
      ),
    ).toHaveLength(1);
    const after = await worlds.readAuthorityHistory(worldId);
    expect(after.commits.slice(0, -1)).toEqual(before.commits);
    expect(after.commits.at(-1)?.historyAppend[0]?.exactText).toBe(accepted);
    const saved = (await worlds.recoverEndpoint(worldId)).history.map(
      (entry) => entry.exactText,
    );
    expect(saved).not.toContain(first);
    expect(saved).not.toContain(second);
    expect(saved).toContain(accepted);
    expect(saved.filter((text) => text === "仔细听。")).toHaveLength(1);
  },
);

test("无玩家行动的续写被拒绝后重新生成，原稿仅属于本次请求", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const draft = "未被接受的续写草稿。";
  const { host, sent } = prefillHost([
    { text: "开场后正文。", finish: "stop" },
    { text: draft, finish: "content_filter" },
    { text: "合格的完整续写。", finish: "stop" },
    { text: "下一幕。", finish: "stop" },
  ]);
  const { worlds, worldId, root } = await createWorld(
    "refused-continuation",
    undefined,
    host.binding(),
  );
  const chain = new PlayCallChain(worlds);
  const first = await chain.start({
    worldId,
    chainId: "refused-continuation",
    exchangeId: "begin",
    playerText: "看看。",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first.status).toBe("ready");
  const interrupted = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "continue",
    playerText: "",
    modelHost: host,
  });
  expect(interrupted).toMatchObject({
    status: "interrupted",
    canContinuePartial: true,
  });
  const regenerated = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "manual",
    playerText: "",
    recovery: "continue_partial",
    modelHost: host,
  });
  expect(regenerated.status).toBe("ready");
  expect(JSON.stringify(sent[2]?.messages)).toContain(draft);
  const saved = (await worlds.playTimeline.readContext(worldId, first.chainId))
    ?.value;
  expect(JSON.stringify(saved?.transcript)).not.toContain(draft);
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      ({ exactText }) => exactText,
    ),
  ).not.toContain(draft);
  const reopened = new PlayCallChain(new FileNativeWorldStore(root));
  await reopened.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "next",
    playerText: "然后呢？",
    modelHost: host,
  });
  expect(sent).toHaveLength(4);
  expect(JSON.stringify(sent[3]?.messages)).not.toContain(draft);
  expect(JSON.stringify(sent[3]?.messages)).toContain("合格的完整续写。");
});

test.each(["no prose", "partial tool"] as const)(
  "明确拒绝且 %s 时仍不能参考草稿重新生成",
  async (variant) => {
    const { prefillHost } = await import("./support/prefill-host.ts");
    const { host, sent } = prefillHost([
      {
        text: variant === "no prose" ? "" : "尚未结算的草稿。",
        finish: "content_filter",
        ...(variant === "partial tool"
          ? {
              extra: {
                tool_calls: [
                  {
                    index: 0,
                    id: "unfinished",
                    function: { name: "world_patch", arguments: "{" },
                  },
                ],
              },
            }
          : {}),
      },
    ]);
    const { worlds, worldId } = await createWorld(
      "refused-ineligible",
      undefined,
      host.binding(),
    );
    const chain = new PlayCallChain(worlds);
    const failed = await chain.start({
      worldId,
      chainId: "refused-ineligible",
      exchangeId: "first",
      playerText: "开始",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(failed).toMatchObject({
      status: "interrupted",
      canContinuePartial: false,
    });
    expect(failed.acceptablePartialEventId).toBeUndefined();
    await expect(
      chain.append({
        worldId,
        chainId: failed.chainId,
        exchangeId: "manual",
        playerText: "",
        recovery: "continue_partial",
        modelHost: host,
      }),
    ).rejects.toThrow();
    expect(sent).toHaveLength(1);
  },
);

test.each(["continue", "insert", "fresh"] as const)(
  "recorded generation replay preserves A/B, drops C/D before first dispatch: %s",
  async (variant) => {
    const { worlds, worldId } = await createWorld(
      "generation-replay-" + variant,
    );
    const chains = new PlayCallChain(worlds);
    const preset = playPreset();
    const binding = modelBinding();
    const steps = ["A", "B", "C", "D"].flatMap((letter) => [
      {
        outcome: "response" as const,
        toolCalls: [
          {
            id: "set-" + letter,
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: [letter], value: letter }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response" as const, text: "Story " + letter },
    ]);
    const sourceHost = new ScriptedModelHost({ binding, steps });
    await chains.start({
      worldId,
      chainId: "generation-source",
      exchangeId: "first",
      playerText: "Original action",
      turnNote: "note A",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: binding,
      modelHost: sourceHost,
    });
    for (const letter of ["B", "C", "D"])
      await chains.append({
        worldId,
        chainId: "generation-source",
        exchangeId: "continue-" + letter,
        playerText: "",
        turnNote: "note " + letter,
        modelHost: sourceHost,
      });
    const source = (await worlds.playTimeline.readCurrent(worldId))!.value;
    const c = source.events.find(
      (event) => event.kind === "assistant" && event.text === "Story C",
    )!;
    expect(c).toMatchObject({
      generationStart: {
        trigger: "continue",
        exchangeId: "continue-C",
        turnNote: "note C",
      },
    });
    const b = source.events.find(
      (event) => event.kind === "assistant" && event.text === "Story B",
    )!;
    if (b.kind !== "assistant" || c.kind !== "assistant")
      throw new Error("No story");
    expect(c.generationStart?.parentHead).toBe(b.committedHead);
    const selected = await worlds.recoverEndpoint(worldId, b.committedHead);
    const replayBinding =
      variant === "fresh"
        ? { ...binding, provider: "openai_responses" as const }
        : binding;
    const replay = new ScriptedModelHost({
      binding: replayBinding,
      steps: [{ outcome: "response", text: "New C" }],
    });
    const host: ModelHost = {
      binding: () => replay.binding(),
      exchange: async (request, options) => {
        const current = await worlds.recoverEndpoint(worldId);
        expect(current.state).toEqual(selected.state);
        expect(current.history.map(({ exactText }) => exactText)).toEqual([
          ...selected.history.map(({ exactText }) => exactText),
          ...(variant === "insert" ? ["Inserted action"] : []),
        ]);
        expect(JSON.stringify(request)).not.toContain("Story D");
        expect(JSON.stringify(request.appended)).not.toContain("Story C");
        expect(JSON.stringify(request.appended)).toContain(
          variant === "insert" ? "note insertion" : "note C",
        );
        const streaming = (await worlds.playTimeline.readCurrent(worldId))!
          .value;
        const event = streaming.events.findLast(
          (e) => e.kind === "assistant" && e.status === "streaming",
        )!;
        const details = await worlds.playTimeline.readRequestContext(
          worldId,
          streaming.chainId,
          event.id,
        );
        expect(details.status).toBe("available");
        expect(JSON.stringify(details.messages)).toContain(
          variant === "insert" ? "note insertion" : "note C",
        );
        return replay.exchange(request, options);
      },
    };
    const request = {
      operationId: "replay-C",
      worldId,
      chainId: source.chainId,
      eventId: c.id,
      expectedHead: source.parentHead,
      ...(variant === "insert"
        ? { replacementText: "Inserted action", turnNote: "note insertion" }
        : {}),
      modelHost: host,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: replayBinding,
      },
    };
    const revised = await chains.replayGeneration(request);
    expect(revised.continuation).toBe(
      variant === "fresh" ? "fresh_context" : "continue_context",
    );
    expect(revised.playCallChain.status).toBe("ready");
    expect(replay.requests).toHaveLength(1);
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map(
        ({ exactText }) => exactText,
      ),
    ).toEqual([
      ...selected.history.map(({ exactText }) => exactText),
      ...(variant === "insert" ? ["Inserted action"] : []),
      "New C",
    ]);
    expect(
      revised.playCallChain.events.find(
        (event) => event.kind === "assistant" && event.text === "New C",
      ),
    ).toMatchObject({
      generationStart: {
        trigger: variant === "insert" ? "player" : "continue",
        turnNote: variant === "insert" ? "note insertion" : "note C",
      },
    });
    await chains.replayGeneration(request);
    expect(replay.requests).toHaveLength(1);
  },
);

test.each(
  (["retry", "abandon-continue", "abandon-action"] as const).flatMap((choice) =>
    (["before-publication", "after-streaming", "after-advance"] as const).map(
      (stage) => ({ choice, stage }),
    ),
  ),
)(
  "local replay intent recovers at $stage before first dispatch; subsequent choice $choice never resumes old operation",
  async ({ choice, stage }) => {
    const { worlds, worldId, root } = await createWorld(
      "replay-recover-" + choice,
    );
    const binding = modelBinding();
    const preset = playPreset();
    const chains = new PlayCallChain(worlds);
    const original = new ScriptedModelHost({
      binding,
      steps: [
        { outcome: "response", text: "A" },
        { outcome: "response", text: "B" },
        { outcome: "response", text: "C" },
        { outcome: "response", text: "D" },
      ],
    });
    await chains.start({
      worldId,
      chainId: "original",
      exchangeId: "A",
      playerText: "Start",
      modelHost: original,
      modelBinding: binding,
      playPreset: preset,
      hostBinding: hostBinding(),
    });
    for (const letter of ["B", "C", "D"])
      await chains.append({
        worldId,
        chainId: "original",
        exchangeId: letter,
        playerText: "",
        turnNote: "note " + letter,
        modelHost: original,
      });
    const source = (await worlds.playTimeline.readCurrent(worldId))!.value;
    const c = source.events.find(
      (e) => e.kind === "assistant" && e.text === "C",
    )!;
    const host = new ScriptedModelHost({
      binding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "one-write",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [{ op: "set", path: ["after"], value: "one" }],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "failure", message: "After first settled step" },
        { outcome: "response", text: "New story" },
      ],
    });
    const request = {
      worldId,
      chainId: source.chainId,
      eventId: c.id,
      expectedHead: source.parentHead,
      operationId: "replay-crash",
      modelHost: host,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    };
    const persisted = worlds.playTimeline.persist.bind(worlds.playTimeline);
    const crash = vi
      .spyOn(worlds.playTimeline, "persist")
      .mockImplementation(async (value, cursor) => {
        if (stage === "before-publication" && value.chainId !== source.chainId)
          throw new Error("simulated process stopped before publication");
        const result = await persisted(value, cursor);
        if (
          stage === "after-streaming" &&
          value.chainId !== source.chainId &&
          value.status === "running"
        )
          throw new Error("simulated process stopped after streaming save");
        return result;
      });
    const begin = worlds.playAdvances.begin.bind(worlds.playAdvances);
    const advanceCrash = vi
      .spyOn(worlds.playAdvances, "begin")
      .mockImplementation(async (advance) => {
        await begin(advance);
        if (
          stage === "after-advance" &&
          advance.chainId !== source.chainId &&
          advance.advanceKind === "response"
        )
          throw new Error("simulated process stopped after advance save");
      });
    await expect(chains.replayGeneration(request)).rejects.toThrow(
      "simulated process",
    );
    crash.mockRestore();
    advanceCrash.mockRestore();
    expect(host.requests).toHaveLength(0);
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map((m) => m.exactText),
    ).toEqual(["门外传来三声短促的铃响。\n", "Start", "A", "B"]);
    const recoveredWorlds = new FileNativeWorldStore(root);
    const recoveredChains = new PlayCallChain(recoveredWorlds);
    const view = (await recoveredChains.inspectWorld(worldId))!;
    expect(view).toMatchObject({
      pendingReplay: true,
      status: "interrupted",
      canRetry: true,
    });
    expect(
      (await recoveredWorlds.playTimeline.readPage(worldId, 1))
        .activePendingReplay,
    ).toBe(true);
    expect(await recoveredWorlds.readPlayerRevisionIntent(worldId)).toBeNull();
    const pending = (await recoveredWorlds.playTimeline.readCurrent(worldId))!
      .value;
    expect(
      pending.transcript.filter(
        (item) =>
          item.kind === "runtime_notice" && item.notice === "continuation",
      ),
    ).toHaveLength(1);
    expect(
      await recoveredWorlds.playAdvances.readCurrent(worldId, view.chainId),
    ).toBeNull();
    if (choice !== "retry") {
      await recoveredChains.abandonReplay({
        worldId,
        chainId: view.chainId,
        expectedHead: view.parentHead,
      });
      const afterAbandon = new PlayCallChain(new FileNativeWorldStore(root));
      await afterAbandon.append({
        worldId,
        chainId: view.chainId,
        exchangeId: "new",
        playerText: choice === "abandon-action" ? "New action" : "",
        turnNote: "new note",
        modelHost: host,
      });
      expect(JSON.stringify(host.requests[0]!.appended)).not.toContain(
        "note C",
      );
      expect(JSON.stringify(host.requests[0]!.appended)).toContain("new note");
      // The abandoned target is gone; resending the old operation never dispatches.
      await recoveredChains.replayGeneration(request);
      expect(host.requests).toHaveLength(2);
      return;
    }
    const interrupted = await recoveredChains.append({
      worldId,
      chainId: view.chainId,
      exchangeId: "retry-first",
      playerText: "",
      modelHost: host,
    });
    expect(interrupted.status).toBe("interrupted");
    expect(interrupted.pendingReplay).toBeUndefined();
    expect(JSON.stringify(host.requests[0]!.appended)).toContain("note C");
    const firstCommit = (await recoveredWorlds.recoverEndpoint(worldId)).state;
    const retry = new PlayCallChain(new FileNativeWorldStore(root));
    const final = await retry.append({
      worldId,
      chainId: view.chainId,
      exchangeId: "retry-second",
      playerText: "",
      modelHost: host,
    });
    expect(final.status).toBe("ready");
    expect((await recoveredWorlds.recoverEndpoint(worldId)).state).toEqual(
      firstCommit,
    );
    expect(
      final.events.filter(
        (e) => e.kind === "tool_result" && e.callId === "one-write",
      ),
    ).toHaveLength(1);
    expect(host.requests).toHaveLength(3);
  },
);

test.each(["original", "modified-clear", "modified-note"] as const)(
  "recorded player action replays or modifies exactly once: %s",
  async (variant) => {
    const { worlds, worldId } = await createWorld(
      "generation-player-" + variant,
    );
    const binding = modelBinding();
    const preset = playPreset();
    const chains = new PlayCallChain(worlds);
    const initial = new ScriptedModelHost({
      binding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "change",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [{ op: "set", path: ["resource"], value: 10 }],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "A" },
      ],
    });
    const source = await chains.start({
      worldId,
      chainId: "player-round",
      exchangeId: "first",
      playerText: "Original action",
      turnNote: "original note",
      modelHost: initial,
      modelBinding: binding,
      hostBinding: hostBinding(),
      playPreset: preset,
    });
    const narrative = source.events.find(
      (e) => e.kind === "assistant" && e.text === "A",
    )!;
    const rewriteHost = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "Rewritten A" }],
    });
    const rewritten = await chains.regenerateNarrative({
      operationId: "rewrite",
      worldId,
      chainId: source.chainId,
      eventId: narrative.id,
      modelHost: rewriteHost,
    });
    expect(
      (await worlds.bindPlayCallChain(worldId)).files[
        "state/current-situation.yaml"
      ],
    ).toContain("resource: 10");
    const target = rewritten.events.find(
      (e) => e.kind === "assistant" && e.text === "Rewritten A",
    )!;
    expect(target).toMatchObject({
      generationStart: {
        trigger: "player",
        parentHead: "genesis",
        turnNote: "original note",
      },
    });
    const replayHost = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "New A" }],
    });
    const replay = await chains.replayGeneration({
      operationId: "replay",
      worldId,
      chainId: rewritten.chainId,
      eventId: target.id,
      expectedHead: rewritten.parentHead,
      ...(variant === "original" ? {} : { replacementText: "Modified action" }),
      ...(variant === "modified-note" ? { turnNote: "new note" } : {}),
      modelHost: replayHost,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    });
    expect(replay.playCallChain.status).toBe("ready");
    expect(
      (await worlds.bindPlayCallChain(worldId)).files[
        "state/current-situation.yaml"
      ],
    ).not.toContain("resource: 10");
    const history = (await worlds.recoverEndpoint(worldId)).history.map(
      (m) => m.exactText,
    );
    expect(history).toEqual([
      "门外传来三声短促的铃响。\n",
      variant === "original" ? "Original action" : "Modified action",
      "New A",
    ]);
    expect(JSON.stringify(replayHost.requests[0]!.appended)).not.toContain(
      "Rewritten A",
    );
    if (variant === "original")
      expect(JSON.stringify(replayHost.requests[0]!.appended)).toContain(
        "original note",
      );
    else
      expect(JSON.stringify(replayHost.requests[0]!.appended)).not.toContain(
        "original note",
      );
    if (variant === "modified-note")
      expect(JSON.stringify(replayHost.requests[0]!.appended)).toContain(
        "new note",
      );
  },
);

test("adopted prose retains a generation start before already settled tools", async () => {
  const { worlds, worldId, root } = await createWorld("replay-adopted-prose");
  const binding = modelBinding();
  const preset = playPreset();
  const chains = new PlayCallChain(worlds);
  const original = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "spend",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["spent"], value: 1 }],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const host: ModelHost = {
    binding: () => binding,
    exchange: (request, observer) => {
      if (original.requests.length === 0)
        return original.exchange(request, observer);
      observer?.onDelta?.({ kind: "text", text: "Adopt this partial" });
      return Promise.reject(new ModelHostFailureError("Interrupted"));
    },
  };
  const interrupted = await chains.start({
    worldId,
    chainId: "adopt",
    exchangeId: "original-action",
    playerText: "Spend a resource",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
    turnNote: "adopt note",
  });
  expect(interrupted.acceptablePartialEventId).toBeDefined();
  expect(
    (await worlds.bindPlayCallChain(worldId)).files[
      "state/current-situation.yaml"
    ],
  ).toContain("spent: 1");
  const cold = new PlayCallChain(new FileNativeWorldStore(root));
  const adopted = await cold.acceptPartial({
    worldId,
    chainId: interrupted.chainId,
    eventId: interrupted.acceptablePartialEventId!,
    expectedHead: interrupted.parentHead,
  });
  const target = adopted.events.find(
    (e) => e.kind === "assistant" && e.acceptedPartial,
  )!;
  expect(target).toMatchObject({
    generationStart: {
      parentHead: "genesis",
      trigger: "player",
      turnNote: "adopt note",
    },
  });
  const replay = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "New full prose" }],
  });
  const result = await cold.replayGeneration({
    worldId,
    chainId: adopted.chainId,
    eventId: target.id,
    expectedHead: adopted.parentHead,
    operationId: "replay-partial",
    modelHost: {
      binding: () => binding,
      exchange: async (request, observer) => {
        expect(
          (await worlds.bindPlayCallChain(worldId)).files[
            "state/current-situation.yaml"
          ],
        ).not.toContain("spent: 1");
        return replay.exchange(request, observer);
      },
    },
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: binding,
    },
  });
  expect(result.playCallChain.status).toBe("ready");
});

test("generation anchors survive fork and archive, stale and missing-model targets leave state intact", async () => {
  const { worlds, worldId, root } = await createWorld("replay-fork-archive");
  const binding = modelBinding();
  const preset = playPreset();
  const chains = new PlayCallChain(worlds);
  const original = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "A" },
      { outcome: "response", text: "B" },
      { outcome: "response", text: "C" },
    ],
  });
  await chains.start({
    worldId,
    chainId: "source",
    exchangeId: "first",
    playerText: "Original",
    modelHost: original,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
  });
  const b = await chains.append({
    worldId,
    chainId: "source",
    exchangeId: "B",
    playerText: "",
    modelHost: original,
  });
  const c = await chains.append({
    worldId,
    chainId: "source",
    exchangeId: "C",
    playerText: "",
    modelHost: original,
  });
  const bEvent = b.events.find(
    (e) => e.kind === "assistant" && e.text === "B",
  )!;
  const unused = new ScriptedModelHost({ binding, steps: [] });
  await expect(
    chains.replayGeneration({
      worldId,
      chainId: b.chainId,
      eventId: bEvent.id,
      expectedHead: b.parentHead,
      operationId: "stale",
      modelHost: unused,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    }),
  ).rejects.toThrow(/stale/i);
  expect(await worlds.currentHead(worldId)).toBe(c.parentHead);
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  await expect(
    runtime.handle({
      type: "play.chain.replay-generation",
      worldId,
      chainId: c.chainId,
      eventId: bEvent.id,
      expectedHead: c.parentHead,
      operationId: "no-model",
    }),
  ).rejects.toThrow(/model connection/i);
  expect(await worlds.currentHead(worldId)).toBe(c.parentHead);
  expect(await worlds.readPlayerRevisionIntent(worldId)).toBeNull();

  const derived = await chains.deriveWorld({
    operationId: "fork-at-B",
    sourceWorldId: worldId,
    sourceHead: b.parentHead,
    hostPresetId: preset.id,
  });
  const forkId = derived.world.worldId;
  const fork = (await chains.inspectWorld(forkId))!;
  const forkEvent = fork.events.find(
    (e) => e.kind === "assistant" && e.text === "B",
  )!;
  expect(forkEvent).toMatchObject({ generationStart: { trigger: "continue" } });
  const forkReplay = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Fork B" }],
  });
  const revised = await chains.replayGeneration({
    worldId: forkId,
    chainId: fork.chainId,
    eventId: forkEvent.id,
    expectedHead: fork.parentHead,
    operationId: "replay-fork",
    modelHost: forkReplay,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: binding,
    },
  });
  expect(revised.playCallChain.status).toBe("ready");
  expect(await worlds.currentHead(worldId)).toBe(c.parentHead);

  const source = archiveStores(root);
  await source.archives.initialize();
  await source.archives.exportWorld({
    worldId,
    operationId: "generation-anchor-export",
  });
  const targetRoot = await mkdtemp(join(tmpdir(), "generation-anchor-import-"));
  roots.push(targetRoot);
  const target = archiveStores(targetRoot);
  await target.archives.initialize();
  const imported = await target.archives.importWorld({
    operationId: "generation-anchor-import",
    ...(await target.archives.upload(
      createReadStream(
        join(
          root,
          "world-archives/exports/generation-anchor-export/archive.zip",
        ),
      ),
    )),
  });
  const importedWorld = imported.world.worldId;
  const importedChains = new PlayCallChain(target.worlds);
  const importedView = (await importedChains.inspectWorld(importedWorld))!;
  const importedEvent = importedView.events.find(
    (e) => e.kind === "assistant" && e.text === "B",
  )!;
  expect(importedEvent).toMatchObject({
    generationStart: { trigger: "continue" },
  });
  const importedHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Imported B" }],
  });
  const beforeArchiveFlag = vi
    .spyOn(target.worlds, "completeArchiveFreshContext")
    .mockRejectedValueOnce(new Error("stop after publishing fresh context"));
  await expect(
    importedChains.replayGeneration({
      worldId: importedWorld,
      chainId: importedView.chainId,
      eventId: importedEvent.id,
      expectedHead: importedView.parentHead,
      operationId: "replay-imported",
      modelHost: importedHost,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    }),
  ).rejects.toThrow("stop after publishing fresh context");
  beforeArchiveFlag.mockRestore();
  expect(importedHost.requests).toHaveLength(0);
  const reopenedWorlds = new FileNativeWorldStore(targetRoot);
  const reopenedChains = new PlayCallChain(reopenedWorlds);
  const pending = (await reopenedChains.inspectWorld(importedWorld))!;
  expect(pending).toMatchObject({ pendingReplay: true, canRetry: true });
  expect(await reopenedWorlds.archiveNeedsFreshContext(importedWorld)).toBe(
    false,
  );
  const importedRevised = await reopenedChains.append({
    worldId: importedWorld,
    chainId: pending.chainId,
    exchangeId: "imported-retry",
    playerText: "",
    modelHost: importedHost,
  });
  expect(importedRevised.status).toBe("ready");
  expect(
    importedHost.requests[0]!.appended.find(
      (item) =>
        item.kind === "runtime_notice" && item.notice === "continuation",
    ),
  ).toBeDefined();
  expect(
    (await target.worlds.recoverEndpoint(importedWorld)).history.map(
      (m) => m.exactText,
    ),
  ).toEqual(["门外传来三声短促的铃响。\n", "Original", "A", "Imported B"]);
});

test.each(["public", "hidden"] as const)(
  "active replay reruns a %s roll without exposing hidden receipts",
  async (visibility) => {
    const { worlds, worldId } = await createWorld(
      "generation-dice-" + visibility,
      tabletopWorldFiles(),
    );
    const binding = modelBinding();
    const preset = playPreset();
    const tool = (id: string, goal: string) => ({
      outcome: "response" as const,
      toolCalls: [
        {
          id,
          name: "d20_check",
          arguments: { goal, modifier: 3, difficulty: 15, visibility },
        },
      ],
    });
    const original = new ScriptedModelHost({
      binding,
      steps: [
        tool("original-roll", "SECRET goal old"),
        { outcome: "response", text: "A narrative" },
      ],
    });
    const chains = new PlayCallChain(worlds);
    const initial = await chains.start({
      worldId,
      chainId: "dice",
      exchangeId: "original",
      playerText: "I wait",
      modelHost: original,
      modelBinding: binding,
      hostBinding: hostBinding(),
      playPreset: preset,
    });
    const narrative = initial.events.find(
      (e) => e.kind === "assistant" && e.text === "A narrative",
    )!;
    expect(narrative).toMatchObject({
      generationStart: { trigger: "player", parentHead: "genesis" },
    });
    const newHost = new ScriptedModelHost({
      binding,
      steps: [
        tool("new-roll", "SECRET goal new"),
        { outcome: "response", text: "New narrative" },
      ],
    });
    const result = await chains.replayGeneration({
      worldId,
      chainId: initial.chainId,
      eventId: narrative.id,
      expectedHead: initial.parentHead,
      operationId: "replay-roll",
      modelHost: newHost,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    });
    expect(result.playCallChain.status).toBe("ready");
    const rolls = result.playCallChain.events.filter(
      (e) => e.kind === "tool_result",
    );
    expect(rolls).toHaveLength(1);
    expect(rolls[0]).toMatchObject({
      callId: "new-roll",
      ok: true,
      replayed: false,
    });
    expect(JSON.stringify(newHost.requests[0]!.appended)).not.toContain(
      "original-roll",
    );
    if (visibility === "hidden") {
      expect(JSON.stringify(result.playCallChain)).not.toContain(
        "SECRET goal new",
      );
      expect(rolls[0]).toMatchObject({ hiddenResolution: true });
    }
    const detail = await worlds.playTimeline.readDetail(
      worldId,
      result.playCallChain.chainId,
      rolls[0]!.id,
    );
    expect(detail).toMatchObject({
      resolution: { goal: "SECRET goal new", visibility },
    });
  },
);

test("an old timeline without generation start remains playable and gains only new anchors", async () => {
  const { worlds, worldId, root } = await createWorld("pre-anchor-timeline");
  const binding = modelBinding();
  const preset = playPreset();
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "Old story" },
      { outcome: "response", text: "New story" },
    ],
  });
  await new PlayCallChain(worlds).start({
    worldId,
    chainId: "old",
    exchangeId: "old",
    playerText: "Old input",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
  });
  const persisted = (await worlds.playTimeline.readCurrent(worldId))!.value;
  delete persisted.generationStart;
  for (const event of persisted.events)
    if (event.kind === "assistant") delete event.generationStart;
  await worlds.playTimeline.persist(persisted);
  const cold = new PlayCallChain(new FileNativeWorldStore(root));
  const old = (await cold.inspectWorld(worldId))!;
  const oldNarrative = old.events.find((e) => e.kind === "assistant")!;
  await expect(
    cold.replayGeneration({
      worldId,
      chainId: old.chainId,
      eventId: oldNarrative.id,
      expectedHead: old.parentHead,
      operationId: "old-replay",
      modelHost: host,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    }),
  ).rejects.toThrow(/no recorded generation start/u);
  expect(host.requests).toHaveLength(1);
  const next = await cold.append({
    worldId,
    chainId: old.chainId,
    exchangeId: "new",
    playerText: "",
    modelHost: host,
  });
  expect(
    next.events.find((e) => e.kind === "assistant" && e.text === "Old story"),
  ).not.toHaveProperty("generationStart");
  expect(
    next.events.find((e) => e.kind === "assistant" && e.text === "New story"),
  ).toMatchObject({
    generationStart: { trigger: "continue", parentHead: old.parentHead },
  });
});

test.each(["player", "tool"] as const)(
  "a fork stopped inside a recorded generation (%s) retains its pre-generation cut",
  async (where) => {
    const { worlds, worldId } = await createWorld(
      "fork-in-generation-" + where,
    );
    const binding = modelBinding();
    const preset = playPreset();
    const chains = new PlayCallChain(worlds);
    const host = new ScriptedModelHost({
      binding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "spend",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [{ op: "set", path: ["spent"], value: 1 }],
                  },
                ],
              },
            },
          ],
        },
        { outcome: "response", text: "Original prose" },
      ],
    });
    const original = await chains.start({
      worldId,
      chainId: "origin",
      exchangeId: "player",
      playerText: "Original action",
      modelHost: host,
      modelBinding: binding,
      hostBinding: hostBinding(),
      playPreset: preset,
    });
    const cut = original.events.find((event) =>
      where === "player"
        ? event.kind === "player"
        : event.kind === "assistant" && event.responseKind === "tool_step",
    )!;
    if (cut.kind !== "player" && cut.kind !== "assistant")
      throw new Error("no cut");
    expect(cut.committedHead).toBeDefined();
    const child = await chains.deriveWorld({
      operationId: "inside",
      sourceWorldId: worldId,
      sourceHead: cut.committedHead!,
      hostPresetId: preset.id,
    });
    const forkId = child.world.worldId;
    const fork = (await chains.inspectWorld(forkId))!;
    const resumeHost = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "Fork prose" }],
    });
    const resumed = await chains.append({
      worldId: forkId,
      chainId: fork.chainId,
      exchangeId: "resume",
      playerText: "",
      modelHost: resumeHost,
    });
    const narrative = resumed.events.find(
      (event) => event.kind === "assistant" && event.text === "Fork prose",
    )!;
    expect(narrative).toMatchObject({
      generationStart: { trigger: "player", parentHead: "genesis" },
    });
    const redo = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "New fork prose" }],
    });
    const revised = await chains.replayGeneration({
      worldId: forkId,
      chainId: resumed.chainId,
      eventId: narrative.id,
      expectedHead: resumed.parentHead,
      operationId: "redo-fork",
      modelHost: redo,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    });
    expect(revised.playCallChain.status).toBe("ready");
    expect(
      (await worlds.bindPlayCallChain(forkId)).files[
        "state/current-situation.yaml"
      ],
    ).not.toContain("spent: 1");
    expect(
      (await worlds.recoverEndpoint(forkId)).history.map((m) => m.exactText),
    ).toEqual([
      "门外传来三声短促的铃响。\n",
      "Original action",
      "New fork prose",
    ]);
  },
);

test.each(["continue", "continue-after-tool", "player"] as const)(
  "history revision ignores an unrecorded empty response before a successful retry (%s)",
  async (variant) => {
    const { worlds, worldId, root } = await createWorld(
      "replay-empty-" + variant,
    );
    const binding = modelBinding();
    const preset = playPreset();
    const original = new ScriptedModelHost({
      binding,
      steps: [
        { outcome: "response", reasoningContent: "Unsettled attempt" },
        ...(variant === "continue-after-tool"
          ? [
              {
                outcome: "response" as const,
                toolCalls: [
                  {
                    id: "retained-write",
                    name: "world_patch",
                    arguments: {
                      documents: [
                        {
                          target: "@current-situation",
                          edits: [
                            { op: "set", path: ["retained"], value: true },
                          ],
                        },
                      ],
                    },
                  },
                ],
              },
            ]
          : []),
        { outcome: "response", text: "Story A" },
        { outcome: "response", text: "Story B" },
      ],
    });
    const chains = new PlayCallChain(worlds);
    const failed = await chains.start({
      worldId,
      chainId: "source",
      exchangeId: "A",
      playerText: "Action A",
      modelHost: original,
      modelBinding: binding,
      hostBinding: hostBinding(),
      playPreset: preset,
    });
    expect(failed).toMatchObject({ status: "interrupted", canRetry: true });
    const cold = new PlayCallChain(new FileNativeWorldStore(root));
    const a = await cold.append({
      worldId,
      chainId: "source",
      exchangeId: "retry-A",
      playerText: "",
      modelHost: original,
    });
    expect(a.status).toBe("ready");
    const b = await cold.append({
      worldId,
      chainId: "source",
      exchangeId: "B",
      playerText: variant === "player" ? "Action B" : "",
      modelHost: original,
    });
    expect(b.status).toBe("ready");
    const stored = (await worlds.playTimeline.readCurrent(worldId))!.value;
    expect(
      stored.events.find(
        (event) => event.kind === "assistant" && event.responseKind === "empty",
      ),
    ).toMatchObject({ status: "completed" });
    expect(
      stored.transcript.filter(
        (item) => item.kind === "assistant" && item.text === "",
      ),
    ).toHaveLength(variant === "continue-after-tool" ? 1 : 0);
    const expectedState = (await worlds.recoverEndpoint(worldId, a.parentHead))
      .state;
    const replacement = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "New story B" }],
    });
    const resumed = new PlayCallChain(new FileNativeWorldStore(root));
    let revised: { playCallChain: V1PlayCallChainView };
    if (variant === "player") {
      const target = stored.events.find(
        (event) => event.kind === "player" && event.text === "Action B",
      )!;
      revised = await resumed.reviseAndAppend(
        {
          operationId: "revise-B",
          worldId,
          chainId: b.chainId,
          eventId: target.id,
          continuation: "continue_context",
          replacementExchangeId: "new-B",
          replacementText: "New action B",
          modelHost: replacement,
        },
        replacement,
        () =>
          Promise.resolve({ hostBinding: hostBinding(), playPreset: preset }),
      );
    } else {
      const target = stored.events.find(
        (event) => event.kind === "assistant" && event.text === "Story B",
      )!;
      revised = await resumed.replayGeneration({
        operationId: "replay-B",
        worldId,
        chainId: b.chainId,
        eventId: target.id,
        expectedHead: b.parentHead,
        modelHost: replacement,
        freshContext: {
          hostBinding: hostBinding(),
          playPreset: preset,
          modelBinding: binding,
        },
      });
    }
    expect(revised.playCallChain.status).toBe("ready");
    expect(replacement.requests).toHaveLength(1);
    expect(JSON.stringify(replacement.requests[0]!.appended)).toContain(
      "Story A",
    );
    expect(JSON.stringify(replacement.requests[0]!.appended)).not.toContain(
      "Unsettled attempt",
    );
    expect(JSON.stringify(replacement.requests[0]!.appended)).not.toContain(
      '"text":"Story B"',
    );
    expect((await worlds.recoverEndpoint(worldId)).state).toEqual(
      expectedState,
    );
    expect(
      (await worlds.recoverEndpoint(worldId)).history.map((m) => m.exactText),
    ).toEqual([
      "门外传来三声短促的铃响。\n",
      "Action A",
      "Story A",
      ...(variant === "player" ? ["New action B"] : []),
      "New story B",
    ]);
  },
);

test("a recorded Google empty response retains its opaque continuation in the native prefix", async () => {
  const binding: ModelHostBinding = {
    ...modelBinding(),
    provider: "google_interactions",
  };
  const { worlds, worldId } = await createWorld(
    "replay-recorded-google-empty",
    undefined,
    binding,
  );
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        text: "Story A",
        providerState: {
          protocol: "google_interactions",
          steps: [
            {
              type: "model_output",
              content: [{ type: "text", text: "Story A" }],
            },
          ],
        },
      },
      {
        outcome: "response",
        reasoningContent: "Native reasoning",
        providerState: {
          protocol: "google_interactions",
          steps: [{ type: "thought", signature: "opaque-test-signature" }],
        },
      },
    ],
  });
  const chains = new PlayCallChain(worlds);
  const a = await chains.start({
    worldId,
    chainId: "google-source",
    exchangeId: "A",
    playerText: "Action A",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: playPreset(),
  });
  expect(a.status).toBe("ready");
  const b = await chains.append({
    worldId,
    chainId: a.chainId,
    exchangeId: "B",
    playerText: "",
    modelHost: host,
  });
  expect(b.status).toBe("interrupted");
  const stored = (await worlds.playTimeline.readCurrent(worldId))!.value;
  const empty = stored.events.find(
    (event) => event.kind === "assistant" && event.responseKind === "empty",
  );
  expect(empty).toBeDefined();
  expect(stored.transcript.at(-1)).toMatchObject({
    kind: "assistant",
    text: "",
    toolCalls: [],
    providerState: { protocol: "google_interactions" },
  });
  expect(transcriptThroughEvents(stored.transcript, stored.events)).toEqual(
    stored.transcript,
  );
  const aIndex = stored.events.findIndex(
    (event) => event.kind === "assistant" && event.text === "Story A",
  );
  expect(
    transcriptThroughEvents(
      stored.transcript,
      stored.events.slice(0, aIndex + 1),
    ),
  ).toEqual(stored.transcript.slice(0, -2));
});

test("a generation world cut must match its retained event prefix before any revision write", async () => {
  const { worlds, worldId } = await createWorld("inconsistent-generation-cut");
  const binding = modelBinding();
  const preset = playPreset();
  const chains = new PlayCallChain(worlds);
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "Story A" },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "write-B",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["valueB"], value: "B" }],
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Story B" },
      { outcome: "response", text: "Story C" },
      { outcome: "response", text: "Story D" },
    ],
  });
  const a = await chains.start({
    worldId,
    chainId: "original",
    exchangeId: "A",
    playerText: "Action",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
  });
  for (const letter of ["B", "C", "D"])
    await chains.append({
      worldId,
      chainId: "original",
      exchangeId: letter,
      playerText: "",
      modelHost: host,
    });
  const source = (await worlds.playTimeline.readCurrent(worldId))!.value;
  const c = source.events.find(
    (event) => event.kind === "assistant" && event.text === "Story C",
  );
  if (c?.kind !== "assistant" || c.generationStart === undefined)
    throw new Error("missing recorded C");
  const endpointBefore = await worlds.recoverEndpoint(worldId);
  const originalAnchor = structuredClone(c.generationStart);
  c.generationStart.parentHead = a.parentHead;
  await worlds.playTimeline.persist(source);
  const revisedHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "New Story C" }],
  });
  const request = {
    worldId,
    chainId: source.chainId,
    eventId: c.id,
    expectedHead: source.parentHead,
    operationId: "replay-C",
    modelHost: revisedHost,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: binding,
    },
  };
  const writes = vi.spyOn(worlds, "writePlayerRevisionIntent");
  await expect(
    new PlayCallChain(worlds).replayGeneration(request),
  ).rejects.toThrow(/generation start is inconsistent/u);
  expect(writes).not.toHaveBeenCalled();
  expect(await worlds.recoverEndpoint(worldId)).toEqual(endpointBefore);
  expect(revisedHost.requests).toHaveLength(0);
  c.generationStart = originalAnchor;
  await worlds.playTimeline.persist(source);
  const result = await new PlayCallChain(worlds).replayGeneration(request);
  expect(result.playCallChain.status).toBe("ready");
  expect(
    (await worlds.bindPlayCallChain(worldId)).files[
      "state/current-situation.yaml"
    ],
  ).toContain("valueB: B");
  expect(
    (await worlds.recoverEndpoint(worldId)).history.map(
      (message) => message.exactText,
    ),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "Action",
    "Story A",
    "Story B",
    "New Story C",
  ]);
});

test("abandoning an inserted replay after its first advance was prepared preserves the committed player action", async () => {
  const { worlds, worldId, root } = await createWorld(
    "abandon-committed-replacement",
  );
  const binding = modelBinding();
  const preset = playPreset();
  const chains = new PlayCallChain(worlds);
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "Story A" },
      { outcome: "response", text: "Story B" },
    ],
  });
  await chains.start({
    worldId,
    chainId: "source",
    exchangeId: "first",
    playerText: "Action A",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
  });
  const b = await chains.append({
    worldId,
    chainId: "source",
    exchangeId: "B",
    playerText: "",
    modelHost: host,
  });
  const target = b.events.find(
    (e) => e.kind === "assistant" && e.text === "Story B",
  )!;
  const next = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "New story" }],
  });
  const begin = worlds.playAdvances.begin.bind(worlds.playAdvances);
  const crash = vi
    .spyOn(worlds.playAdvances, "begin")
    .mockImplementation(async (advance) => {
      await begin(advance);
      if (advance.advanceKind === "response")
        throw new Error("stop before provider");
    });
  await expect(
    chains.replayGeneration({
      worldId,
      chainId: b.chainId,
      eventId: target.id,
      expectedHead: b.parentHead,
      operationId: "replacement",
      replacementText: "Inserted action",
      turnNote: "abandoned note",
      modelHost: next,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    }),
  ).rejects.toThrow("stop before provider");
  crash.mockRestore();
  expect(next.requests).toHaveLength(0);
  const reopened = new FileNativeWorldStore(root);
  const recovering = new PlayCallChain(reopened);
  const pending = (await recovering.inspectWorld(worldId))!;
  expect(pending).toMatchObject({ pendingReplay: true, canRetry: true });
  await recovering.abandonReplay({
    worldId,
    chainId: pending.chainId,
    expectedHead: pending.parentHead,
  });
  const final = await recovering.append({
    worldId,
    chainId: pending.chainId,
    exchangeId: "new-action",
    playerText: "Another action",
    modelHost: next,
  });
  expect(final.status).toBe("ready");
  expect(next.requests).toHaveLength(1);
  expect(JSON.stringify(next.requests[0]!.appended)).not.toContain(
    "abandoned note",
  );
  expect(
    (await reopened.recoverEndpoint(worldId)).history.map((m) => m.exactText),
  ).toEqual([
    "门外传来三声短促的铃响。\n",
    "Action A",
    "Story A",
    "Inserted action",
    "Another action",
    "New story",
  ]);
});

test("a replay whose first tool settlement already moved Authority is not a pending replay after restart", async () => {
  const { worlds, worldId, root } = await createWorld(
    "settled-before-pending-save",
  );
  const binding = modelBinding();
  const preset = playPreset();
  const chains = new PlayCallChain(worlds);
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "Story A" },
      { outcome: "response", text: "Story B" },
    ],
  });
  const a = await chains.start({
    worldId,
    chainId: "source",
    exchangeId: "first",
    playerText: "Action A",
    modelHost: host,
    modelBinding: binding,
    hostBinding: hostBinding(),
    playPreset: preset,
  });
  const b = await chains.append({
    worldId,
    chainId: "source",
    exchangeId: "B",
    playerText: "",
    modelHost: host,
  });
  const target = b.events.find(
    (e) => e.kind === "assistant" && e.text === "Story B",
  )!;
  const next = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "settled",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [{ op: "set", path: ["already"], value: "settled" }],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const persist = worlds.playTimeline.persist.bind(worlds.playTimeline);
  const crash = vi
    .spyOn(worlds.playTimeline, "persist")
    .mockImplementation(async (value, cursor) => {
      if (value.chainId !== b.chainId && value.parentHead !== a.parentHead)
        throw new Error("stop after tool authority commit");
      return persist(value, cursor);
    });
  await expect(
    chains.replayGeneration({
      worldId,
      chainId: b.chainId,
      eventId: target.id,
      expectedHead: b.parentHead,
      operationId: "replay-tool",
      modelHost: next,
      freshContext: {
        hostBinding: hostBinding(),
        playPreset: preset,
        modelBinding: binding,
      },
    }),
  ).rejects.toThrow("stop after tool authority commit");
  crash.mockRestore();
  expect(next.requests).toHaveLength(1);
  const reopenedWorlds = new FileNativeWorldStore(root);
  const reopened = new PlayCallChain(reopenedWorlds);
  const recovered = (await reopened.inspectWorld(worldId))!;
  expect(recovered).toMatchObject({
    status: "interrupted",
    canRetry: false,
    freshContextReason: "world_changed",
  });
  expect(recovered.pendingReplay).toBeUndefined();
  expect(
    (await reopenedWorlds.playTimeline.readCurrent(worldId))!.value
      .pendingReplay,
  ).toBeUndefined();
  expect(
    (await reopenedWorlds.bindPlayCallChain(worldId)).files[
      "state/current-situation.yaml"
    ],
  ).toContain("already: settled");
  expect(next.requests).toHaveLength(1);
});

test.each(["en", "zh-CN"] as const)(
  "%s role-neutral continuation and historical replay use only selected agency",
  async (locale) => {
    for (const limited of [true, false]) {
      const { worlds, worldId } = await createWorld(
        "role-neutral-" + locale + limited,
      );
      const preset = builtinDefaultPlayPresetBinding(locale);
      if (!limited) {
        preset.definition.playPrompts = preset.definition.playPrompts!.map(
          (entry) =>
            entry.kind === "builtin" &&
            [
              "play.agency-default",
              "play.viewpoint-limited",
              "play.person-second",
              "play.continue-stage",
              "play.stop-beat",
            ].includes(entry.builtin)
              ? { ...entry, enabled: false }
              : entry,
        );
      }
      const binding = modelBinding();
      const chains = new PlayCallChain(
        worlds,
        new FileNativePromptCompiler({ locale }),
      );
      const modelHost = new ScriptedModelHost({
        binding,
        steps: [
          { outcome: "response", text: "A door opens." },
          { outcome: "response", text: "A courier arrives." },
          { outcome: "response", text: "Two guards enter." },
        ],
      });
      const first = await chains.start({
        worldId,
        chainId: "role-neutral",
        exchangeId: "initial",
        playerText: "Begin.",
        hostBinding: presetHostBinding(preset),
        playPreset: preset,
        modelBinding: binding,
        modelHost,
      });
      const second = await chains.append({
        worldId,
        chainId: first.chainId,
        exchangeId: "continue",
        playerText: "",
        modelHost,
      });
      const event = second.events.find(
        (e) => e.kind === "assistant" && e.text === "A courier arrives.",
      )!;
      await chains.replayGeneration({
        operationId: "role-neutral-replay",
        worldId,
        chainId: second.chainId,
        eventId: event.id,
        expectedHead: second.parentHead,
        modelHost,
        freshContext: {
          hostBinding: presetHostBinding(preset),
          playPreset: preset,
          modelBinding: binding,
        },
      });
      expect(modelHost.requests).toHaveLength(3);
      for (const request of modelHost.requests.slice(1)) {
        const notice = request.appended.find(
          (item) =>
            item.kind === "runtime_notice" && item.notice === "continuation",
        );
        expect(notice).toBeDefined();
        const noticeText = JSON.stringify(notice);
        expect(noticeText).not.toMatch(
          /玩家角色|NPC|替玩家|on their behalf|decision for the player/u,
        );
        expect(noticeText).toContain(
          locale === "en"
            ? "do not answer an already answered question again"
            : "不重新回答已经回应的问题",
        );
        const sources = request.bootstrap.logicalMessages.flatMap(
          ({ blocks }) => blocks.map(({ source }) => source),
        );
        expect(sources.includes("runtime:ordered/play.agency-default")).toBe(
          limited,
        );
        expect(sources.includes("runtime:ordered/play.viewpoint-limited")).toBe(
          limited,
        );
        expect(
          request.bootstrap.turnGuide?.lines.some(
            ({ source }) => source === "preset:builtin/play.agency-default",
          ) ?? false,
        ).toBe(limited);
      }
    }
  },
);

test("frozen action identities survive changed orchestration, locale, replays, forks and archives", async () => {
  const { worlds, worldId, root } = await createWorld(
    "action-identity-roundtrip",
  );
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const { modelHostInputText } =
    await import("../../src/runtime/model/ModelHost.ts");
  const { renderHistoryResult } =
    await import("../../src/runtime/history/HistoryRendering.ts");
  const directFiles =
    builtinOrchestrationTemplates["dialogue-roleplay"].files("en");
  const direct = playPreset(directFiles);
  const plain = playPreset(
    builtinOrchestrationTemplates["interactive-fiction"].files("en"),
  );
  const compiler = new FileNativePromptCompiler({ locale: "en" });
  const chains = new PlayCallChain(worlds, compiler);
  const binding = modelBinding();
  const actionA = {
    intent: "roleplay" as const,
    actorName: "Alice",
    actorRef: "@alice",
    channel: "Study",
  };
  const actionB = {
    intent: "roleplay" as const,
    actorName: "Bob",
    actorRef: "@bob",
  };
  const host = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "[Bob]: Welcome." },
      { outcome: "response", text: "Weather: cloudy" },
    ],
  });
  const first = await chains.start({
    worldId,
    chainId: "identity-a",
    exchangeId: "A",
    playerText: "Hello",
    action: { ...actionA, channel: " Study " },
    hostBinding: hostBinding(),
    playPreset: direct,
    modelHost: host,
    modelBinding: binding,
  });
  const expected = {
    ...actionA,
    presentation: "direct",
    locale: "en",
    version: 1,
  };
  expect(first.events[0]).toMatchObject({
    text: "Hello",
    action: expected,
    textFormat: "dialogue-v1",
  });
  expect(first.events[1]).toMatchObject({
    textFormat: "dialogue-v1",
    generationStart: { action: expected, textFormat: "dialogue-v1" },
  });
  const encodedA = host.requests[0]!.appended.find(
    (item) => item.kind === "player",
  )!;
  expect(encodedA.kind === "player" && modelHostInputText(encodedA)).toBe(
    "<current_player_input>\n[Action identity: Roleplay Alice (@alice) · Channel: Study]\nHello\n</current_player_input>",
  );

  // The normalized action and the untrimmed submission represent the same
  // exchange; neither may cause another model dispatch.
  const duplicate = await chains.start({
    worldId,
    chainId: "identity-a",
    exchangeId: "A",
    playerText: "Hello",
    action: actionA,
    hostBinding: hostBinding(),
    playPreset: direct,
    modelHost: host,
    modelBinding: binding,
  });
  expect(duplicate.events).toEqual(first.events);
  expect(host.requests).toHaveLength(1);

  const second = await chains.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "B",
    playerText: "Check the door",
    action: actionB,
    modelHost: host,
    resolvePrompt: () =>
      Promise.resolve({ hostBinding: hostBinding(), playPreset: plain }),
  });
  expect(
    second.events.find(
      (event) => event.kind === "player" && event.exchangeId === "A",
    ),
  ).toMatchObject({ action: expected, textFormat: "dialogue-v1" });
  expect(
    second.events.find(
      (event) => event.kind === "player" && event.exchangeId === "B",
    ),
  ).toMatchObject({ action: { ...actionB, presentation: "staged" } });
  expect(
    second.events.find(
      (event) => event.kind === "assistant" && event.text === "Weather: cloudy",
    ),
  ).not.toHaveProperty("textFormat");
  const endpoint = await worlds.recoverEndpoint(worldId);
  expect(
    endpoint.history.find(({ exactText }) => exactText === "Hello"),
  ).toMatchObject({ action: expected, textFormat: "dialogue-v1" });
  expect(
    endpoint.history.find(({ exactText }) => exactText === "[Bob]: Welcome."),
  ).toMatchObject({ textFormat: "dialogue-v1" });
  const coldWorlds = new FileNativeWorldStore(root);
  const query = await coldWorlds.openHistoryQuery(worldId);
  const result = renderHistoryResult(query.read({ latest: 10 }), "zh-CN");
  expect(result.markdown).toContain(
    "[Action identity: Roleplay Alice (@alice) · Channel: Study]",
  );
  const story = (await coldWorlds.exportStory(worldId, "text", "en")).content;
  expect(story).toContain("Alice · Channel: Study: Hello");
  expect(story).toContain("Bob: Check the door");
  expect(story).not.toContain("Action identity:");

  const cold = new PlayCallChain(
    coldWorlds,
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const rebuild = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-identity-history",
            name: "history_read",
            arguments: { latest: 10 },
          },
        ],
      },
      { outcome: "response", text: "New context response" },
    ],
  });
  const fresh = await cold.start({
    worldId,
    chainId: "identity-fresh",
    exchangeId: "OOC",
    playerText: "Question",
    action: { intent: "ooc" },
    hostBinding: hostBinding(),
    playPreset: plain,
    modelHost: rebuild,
    modelBinding: binding,
  });
  expect(JSON.stringify(rebuild.requests[0]!.bootstrap)).toContain(
    "[Action identity: Roleplay Alice (@alice) · Channel: Study]",
  );
  const historyTool = rebuild.requests[1]!.appended.find(
    (item) =>
      item.kind === "tool" && item.toolCallId === "read-identity-history",
  );
  expect(historyTool?.kind === "tool" && historyTool.markdown).toContain(
    "[Action identity: Roleplay Alice (@alice) · Channel: Study]",
  );
  const encodedOoc = rebuild.requests[0]!.appended.find(
    (item) => item.kind === "player",
  )!;
  expect(
    encodedOoc.kind === "player" && modelHostInputText(encodedOoc),
  ).toContain("[行动身份：场外]");

  const fork = await cold.deriveWorld({
    operationId: "identity-fork",
    sourceWorldId: worldId,
    sourceHead: first.parentHead,
    hostPresetId: direct.id,
  });
  const forkEndpoint = await coldWorlds.recoverEndpoint(fork.world.worldId);
  expect(
    forkEndpoint.history.find(({ exactText }) => exactText === "Hello"),
  ).toMatchObject({ action: expected, textFormat: "dialogue-v1" });
  const source = archiveStores(root);
  await source.archives.initialize();
  await source.archives.exportWorld({
    worldId,
    operationId: "identity-export",
  });
  const targetRoot = await mkdtemp(join(tmpdir(), "identity-import-"));
  roots.push(targetRoot);
  const target = archiveStores(targetRoot);
  await target.archives.initialize();
  const imported = await target.archives.importWorld({
    operationId: "identity-import",
    ...(await target.archives.upload(
      createReadStream(
        join(root, "world-archives/exports/identity-export/archive.zip"),
      ),
    )),
  });
  expect(
    (await target.worlds.recoverEndpoint(imported.world.worldId)).history,
  ).toEqual((await coldWorlds.recoverEndpoint(worldId)).history);

  const replayHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Replay in prose" }],
  });
  const targetA = first.events.find((event) => event.kind === "assistant")!;
  const replay = await cold.replayGeneration({
    worldId,
    chainId: first.chainId,
    eventId: targetA.id,
    expectedHead: fresh.parentHead,
    operationId: "identity-replay",
    modelHost: replayHost,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: plain,
      modelBinding: binding,
    },
  });
  const replayedPlayer = replay.playCallChain.events.find(
    (event) => event.kind === "player",
  );
  expect(replayedPlayer).toMatchObject({
    text: "Hello",
    action: { ...expected, presentation: "staged" },
  });
  expect(replayedPlayer).not.toHaveProperty("textFormat");
  const replaySources =
    replayHost.requests[0]!.bootstrap.logicalMessages.flatMap(({ blocks }) =>
      blocks.map(({ source }) => source),
    );
  expect(replaySources).toContain("runtime:ordered/play.continue-stage");
  expect(replaySources).not.toContain("runtime:ordered/play.continue-advance");
  expect(
    (await coldWorlds.recoverEndpoint(worldId)).history.find(
      ({ exactText }) => exactText === "Hello",
    ),
  ).toMatchObject({ action: { ...expected, presentation: "staged" } });
  expect(
    (await coldWorlds.recoverEndpoint(fork.world.worldId)).history.find(
      ({ exactText }) => exactText === "Hello",
    ),
  ).toMatchObject({ action: expected, textFormat: "dialogue-v1" });
  expect(
    replay.playCallChain.events.find(
      (event) => event.kind === "assistant" && event.text === "Replay in prose",
    ),
  ).not.toHaveProperty("textFormat");
  const repeated = replayHost.requests[0]!.appended.find(
    (item) => item.kind === "player",
  )!;
  expect(repeated.kind === "player" && modelHostInputText(repeated)).toBe(
    "<current_player_input>\n[Action identity: Roleplay Alice (@alice) · Channel: Study]\nHello\n</current_player_input>",
  );

  const newNarrative = replay.playCallChain.events.findLast(
    (event) => event.kind === "assistant",
  )!;
  const stagedFiles =
    builtinOrchestrationTemplates["dialogue-roleplay"].files("en");
  const { parseDocument } = await import("yaml");
  const stagedManifest = parseDocument(stagedFiles["orchestration.yaml"]!);
  const stagedMembers = (
    stagedManifest.toJS() as { playPrompts: OrderedPlayPrompt[] }
  ).playPrompts;
  for (const member of stagedMembers) {
    if (member.kind === "builtin" && member.builtin === "play.continue-stage")
      member.enabled = true;
    if (member.kind === "builtin" && member.builtin === "play.continue-advance")
      member.enabled = false;
  }
  stagedManifest.set("playPrompts", stagedMembers);
  stagedFiles["orchestration.yaml"] = stagedManifest.toString();
  const stagedDialogue = playPreset(stagedFiles);
  const stagedHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "[Alice]: Hello.\n[Bob]: Welcome." }],
  });
  const staged = await cold.replayGeneration({
    worldId,
    chainId: replay.playCallChain.chainId,
    eventId: newNarrative.id,
    expectedHead: replay.playCallChain.parentHead,
    operationId: "identity-replay-staged",
    modelHost: stagedHost,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: stagedDialogue,
      modelBinding: binding,
    },
  });
  const stagedPlayer = staged.playCallChain.events.find(
    (event) => event.kind === "player",
  );
  expect(stagedPlayer).toMatchObject({
    text: "Hello",
    action: { ...expected, presentation: "staged" },
    textFormat: "dialogue-v1",
  });
  expect(
    stagedHost.requests[0]!.bootstrap.logicalMessages.flatMap(({ blocks }) =>
      blocks.map(({ source }) => source),
    ),
  ).toContain("runtime:ordered/play.continue-stage");
  const stagedItem = stagedHost.requests[0]!.appended.find(
    (item) => item.kind === "player",
  )!;
  expect(stagedItem.kind === "player" && modelHostInputText(stagedItem)).toBe(
    "<current_player_input>\n[Action identity: Roleplay Alice (@alice) · Channel: Study]\nHello\n</current_player_input>",
  );
  const stagedNarrative = staged.playCallChain.events.findLast(
    (event) => event.kind === "assistant",
  )!;
  const editedHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Edited reply" }],
  });
  const edited = await cold.replayGeneration({
    worldId,
    chainId: staged.playCallChain.chainId,
    eventId: stagedNarrative.id,
    expectedHead: staged.playCallChain.parentHead,
    operationId: "identity-edit",
    replacementText: "Hello again",
    action: actionB,
    modelHost: editedHost,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: plain,
      modelBinding: binding,
    },
  });
  expect(
    edited.playCallChain.events.find((event) => event.kind === "player"),
  ).toMatchObject({
    action: { ...actionB, presentation: "staged", locale: "zh-CN" },
  });
  expect(
    (await coldWorlds.recoverEndpoint(worldId)).history.find(
      ({ exactText }) => exactText === "Hello again",
    ),
  ).toMatchObject({ action: { ...actionB, locale: "zh-CN" } });
  const nextHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Continue narrative" }],
  });
  const continued = await cold.append({
    worldId,
    chainId: edited.playCallChain.chainId,
    exchangeId: "identity-continue",
    playerText: "",
    modelHost: nextHost,
  });
  const continuedEvent = continued.events.findLast(
    (event) => event.kind === "assistant",
  )!;
  const insertHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Thunder sounds." }],
  });
  const inserted = await cold.replayGeneration({
    worldId,
    chainId: continued.chainId,
    eventId: continuedEvent.id,
    expectedHead: continued.parentHead,
    operationId: "identity-insert",
    replacementText: "A thunderstorm begins.",
    action: { intent: "director_event" },
    modelHost: insertHost,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: plain,
      modelBinding: binding,
    },
  });
  expect(
    inserted.playCallChain.events.findLast((event) => event.kind === "player"),
  ).toMatchObject({
    text: "A thunderstorm begins.",
    action: {
      intent: "director_event",
      presentation: "staged",
      locale: "zh-CN",
    },
  });
  expect(
    (await coldWorlds.recoverEndpoint(worldId)).history.find(
      ({ exactText }) => exactText === "A thunderstorm begins.",
    ),
  ).toMatchObject({ action: { intent: "director_event" } });
  const directorRequest = insertHost.requests[0]!;
  const directorInput = directorRequest.appended.findLast(
    (item) => item.kind === "player",
  )!;
  expect(
    directorInput.kind === "player" && modelHostInputText(directorInput),
  ).toContain("[行动身份：导演 / 世界事件]");
  const directorGuide = directorRequest.appended.find(
    (item) => item.kind === "runtime_notice" && item.notice === "turn_guide",
  );
  expect(
    directorGuide?.kind === "runtime_notice" && directorGuide.text,
  ).toContain("输入来源为导演 / 世界事件，不是角色的发言或行动。");
});

test("explicit empty observe is a new committed turn, frozen retry remains one dispatch and no hidden loops", async () => {
  const { worlds, worldId, root } = await createWorld("empty-observe");
  const { modelHostInputText } =
    await import("../../src/runtime/model/ModelHost.ts");
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const preset = playPreset(
    builtinOrchestrationTemplates["director-dialogue"].files("en"),
  );
  const binding = modelBinding();
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler({ locale: "en" }),
  );
  const firstHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "failure", message: "temporarily disconnected" }],
  });
  const interrupted = await chains.start({
    worldId,
    chainId: "observe",
    exchangeId: "first",
    playerText: "",
    action: { intent: "observe" },
    hostBinding: hostBinding(),
    modelBinding: binding,
    modelHost: firstHost,
    playPreset: preset,
  });
  expect(interrupted.status).toBe("interrupted");
  expect(interrupted.events[0]).toMatchObject({
    kind: "player",
    text: "",
    action: { intent: "observe", presentation: "staged" },
    textFormat: "dialogue-v1",
  });
  const firstInput = firstHost.requests[0]!.appended.find(
    (item) => item.kind === "player",
  )!;
  expect(firstInput.kind === "player" && modelHostInputText(firstInput)).toBe(
    "<current_player_input>\n[Action identity: Observe]\nAdvance the current situation.\n</current_player_input>",
  );
  expect(JSON.stringify(firstHost.requests[0]!.appended)).toContain(
    "upper bound",
  );
  const cold = new PlayCallChain(
    new FileNativeWorldStore(root),
    new FileNativePromptCompiler({ locale: "zh-CN" }),
  );
  const nextHost = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: "[Alice]: Look." },
      { outcome: "response", text: "[Bob]: Wait." },
      { outcome: "response", text: "[Bob]: Still here." },
    ],
  });
  const retried = await cold.append({
    worldId,
    chainId: "observe",
    exchangeId: "retry",
    playerText: "",
    modelHost: nextHost,
  });
  expect(
    retried.events.filter((event) => event.kind === "player"),
  ).toHaveLength(1);
  expect(nextHost.requests).toHaveLength(1);
  expect(nextHost.requests[0]!.appended).toEqual(
    firstHost.requests[0]!.appended,
  );
  expect(
    retried.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({
    textFormat: "dialogue-v1",
    generationStart: {
      trigger: "player",
      action: { intent: "observe", locale: "en" },
    },
  });
  const next = await cold.append({
    worldId,
    chainId: "observe",
    exchangeId: "stop",
    playerText: "Until dinner",
    action: { intent: "observe" },
    modelHost: nextHost,
  });
  expect(next.events.filter((event) => event.kind === "player")).toHaveLength(
    2,
  );
  expect(nextHost.requests).toHaveLength(2);
  const observeSuffix = nextHost.requests[1]!.appended.findLast(
    (item) => item.kind === "runtime_notice" && item.notice === "turn_guide",
  );
  if (observeSuffix?.kind !== "runtime_notice")
    throw new Error("Missing observation turn guide");
  expect(observeSuffix.text).toContain(
    "The player delegates this turn’s performance to the host",
  );
  const continued = await cold.append({
    worldId,
    chainId: "observe",
    exchangeId: "ordinary",
    playerText: "",
    modelHost: nextHost,
  });
  expect(continued.status).toBe("ready");
  expect(continued.events.filter(({ kind }) => kind === "player")).toHaveLength(
    2,
  );
  expect(nextHost.requests).toHaveLength(3);
  const current = nextHost.requests[2]!.appended;
  expect(current.filter(({ kind }) => kind === "player")).toEqual(
    nextHost.requests[1]!.appended.filter(({ kind }) => kind === "player"),
  );
  const continuation = current.findLast(
    (item) => item.kind === "runtime_notice" && item.notice === "continuation",
  );
  if (continuation?.kind !== "runtime_notice")
    throw new Error("Missing current continuation notice");
  expect(continuation.text).toContain(
    "本次是普通续写，没有追加新的玩家原文，也没有新的角色托管请求",
  );
  const ordinarySuffix = current.findLast(
    (item) => item.kind === "runtime_notice" && item.notice === "turn_guide",
  );
  expect(ordinarySuffix).toBeDefined();
  if (ordinarySuffix?.kind !== "runtime_notice")
    throw new Error("Missing current turn guide");
  expect(ordinarySuffix.text).not.toContain("玩家把本轮演出交给主持");
  expect(ordinarySuffix.text).not.toContain("delegates this turn");
  expect(
    (await worlds.recoverEndpoint(worldId)).history
      .filter(({ role }) => role === "player")
      .map(({ exactText, action }) => [exactText, action?.intent]),
  ).toEqual([
    ["", "observe"],
    ["Until dinner", "observe"],
  ]);
  const exported = (await worlds.exportStory(worldId, "text", "en")).content;
  expect(exported).toContain("\n\nObserve\n\n[Alice]: Look.");
  expect(exported).toContain("\n\nObserve: Until dinner\n\n[Bob]: Wait.");
  expect(exported).not.toContain("Advance the current situation.");
  expect(exported).not.toContain("Action identity:");
});

test("Runtime decodes a first empty observe, passes provider headers without polluting authority, and keeps unmarked roleplay byte-identical", async () => {
  const { worldId, runtime } =
    await createRuntimeWithModel("observe-runtime-v1");
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Expected encoded request");
      requests.push(options.body);
      return Promise.resolve(playNarrativeResponse("[Alice]: Done."));
    }),
  );
  await runtime.handle({
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: { kind: "preset", id: "builtin-template-director-dialogue" },
  });
  const observe = await runtime.handle({
    type: "play.chain.start",
    worldId,
    chainId: "obs",
    exchangeId: "observe",
    playerText: "",
    action: { intent: "observe" },
  });
  expect(observe.result).toMatchObject({
    events: [
      expect.objectContaining({
        text: "",
        action: {
          intent: "observe",
          presentation: "staged",
          locale: "en",
          version: 1,
        },
      }),
      expect.objectContaining({ textFormat: "dialogue-v1" }),
    ],
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]).toContain("[Action identity: Observe]");
  const next = await runtime.handle({
    type: "play.chain.append",
    worldId,
    chainId: "obs",
    exchangeId: "unmarked",
    playerText: "Original raw text",
  });
  expect(next.result).toMatchObject({ status: "ready" });
  const body = JSON.parse(requests[1]!) as {
    messages: { role: string; content: string }[];
  };
  expect(
    body.messages.findLast(
      ({ role, content }) =>
        role === "user" &&
        typeof content === "string" &&
        content.includes("Original raw text"),
    )?.content,
  ).toBe("<current_player_input>\nOriginal raw text\n</current_player_input>");
  const story = await runtime.handle({
    type: "world.story.export",
    worldId,
    format: "text",
  });
  expect(JSON.stringify(story.result)).not.toContain("Action identity:");
});

test("streaming and adopted partial freeze the dialogue format; explicit player edit can change identity and form", async () => {
  const { worlds, worldId, root } = await createWorld("dialogue-partial");
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const preset = playPreset(
    builtinOrchestrationTemplates["director-dialogue"].files("en"),
  );
  const binding = modelBinding();
  const chains = new PlayCallChain(
    worlds,
    new FileNativePromptCompiler({ locale: "en" }),
  );
  const interrupted = await chains.start({
    worldId,
    chainId: "partial",
    exchangeId: "original",
    playerText: "Hi",
    action: { intent: "roleplay", actorName: "Alice" },
    hostBinding: hostBinding(),
    modelBinding: binding,
    playPreset: preset,
    modelHost: {
      binding: () => binding,
      exchange: async (_request, observer) => {
        const live = (await worlds.playTimeline.readCurrent(
          worldId,
        ))!.value.events.at(-1);
        expect(live).toMatchObject({
          kind: "assistant",
          status: "streaming",
          textFormat: "dialogue-v1",
        });
        observer?.onDelta?.({ kind: "text", text: "[Bob]: Welcome." });
        throw new ModelHostFailureError("Interrupted");
      },
    },
  });
  expect(
    interrupted.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({
    text: "[Bob]: Welcome.",
    status: "interrupted",
    textFormat: "dialogue-v1",
  });
  const cold = new PlayCallChain(
    new FileNativeWorldStore(root),
    new FileNativePromptCompiler({ locale: "en" }),
  );
  const adopted = await cold.acceptPartial({
    worldId,
    chainId: "partial",
    eventId: interrupted.acceptablePartialEventId!,
    expectedHead: interrupted.parentHead,
  });
  expect(
    adopted.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({
    text: "[Bob]: Welcome.",
    textFormat: "dialogue-v1",
    acceptedPartial: true,
    generationStart: { textFormat: "dialogue-v1" },
  });
  expect((await worlds.recoverEndpoint(worldId)).history.at(-1)).toMatchObject({
    exactText: "[Bob]: Welcome.",
    textFormat: "dialogue-v1",
  });
  const plain = playPreset();
  const player = adopted.events.find((event) => event.kind === "player")!;
  const edited = await cold.revisePlayer({
    worldId,
    chainId: adopted.chainId,
    eventId: player.id,
    operationId: "revision",
    replacementExchangeId: "edit-A",
    replacementText: "A question",
    continuation: "continue_context",
    action: { intent: "ooc" },
    actionPreset: plain,
  });
  expect(
    edited.playCallChain.events.find((event) => event.kind === "player"),
  ).toMatchObject({
    text: "A question",
    action: { intent: "ooc", presentation: "staged" },
  });
  expect(
    edited.playCallChain.events.find((event) => event.kind === "player"),
  ).not.toHaveProperty("textFormat");
  expect((await worlds.recoverEndpoint(worldId)).history.at(-1)).toMatchObject({
    exactText: "A question",
    action: { intent: "ooc" },
  });
});

test("v2 rejects a default-enabled stage-player and direct continuation combination", async () => {
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const { parseDocument } = await import("yaml");
  const files = builtinOrchestrationTemplates["dialogue-roleplay"].files("en");
  const manifest = parseDocument(files["orchestration.yaml"]!);
  const members = (manifest.toJS() as { playPrompts: OrderedPlayPrompt[] })
    .playPrompts;
  const staged = members.find((entry) => entry.id === "play.continue-stage")!;
  if (staged.kind === "builtin") staged.enabled = true;
  manifest.set("playPrompts", members);
  files["orchestration.yaml"] = manifest.toString();
  expect(parsePlayPresetFiles(files).kind).toBe("invalid");
});

test("editing an unmarked historical player input only freezes the new dialogue arrangement when sending", async () => {
  const { root, worldId, runtime } = await createRuntimeWithModel(
    "identity-edit-unmarked",
  );
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>((_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Expected encoded request");
      requests.push(options.body);
      return Promise.resolve(playNarrativeResponse("[Alice]: Done."));
    }),
  );
  await runtime.handle({
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: { kind: "preset", id: "builtin-template-interactive-fiction" },
  });
  const original = (
    await runtime.handle({
      type: "play.chain.start",
      worldId,
      chainId: "legacy-plain",
      exchangeId: "old",
      playerText: "Old input",
    })
  ).result as V1PlayCallChainView;
  const previousPlayer = original.events.find(
    (event) => event.kind === "player",
  )!;
  expect(previousPlayer).not.toHaveProperty("action");
  expect(previousPlayer).not.toHaveProperty("textFormat");
  const directFiles =
    builtinOrchestrationTemplates["dialogue-roleplay"].files("en");
  const created = (
    await runtime.handle({
      type: "play.create",
      name: "Direct dialogue",
      files: directFiles,
    })
  ).result as { preset: { id: string } };
  await runtime.handle({
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: { kind: "preset", id: created.preset.id },
  });
  // Saving without a model dispatch is not a re-performance.
  const saved = (
    await runtime.handle({
      type: "play.chain.revise-player",
      worldId,
      chainId: original.chainId,
      eventId: previousPlayer.id,
      operationId: "save-without-send",
      replacementExchangeId: "saved",
      replacementText: "Edited draft",
      continuation: "auto",
      sendAfterRevision: false,
    })
  ).result as { playCallChain: V1PlayCallChainView };
  const savedPlayer = saved.playCallChain.events.find(
    (event) => event.kind === "player",
  )!;
  expect(savedPlayer).not.toHaveProperty("action");
  expect(savedPlayer).not.toHaveProperty("textFormat");
  expect(requests).toHaveLength(1);
  // Now the real edit-and-send path uses the new effective arrangement,
  // even though the original unmarked roleplay submitted no action DTO.
  const sent = (
    await runtime.handle({
      type: "play.chain.revise-player",
      worldId,
      chainId: saved.playCallChain.chainId,
      eventId: savedPlayer.id,
      operationId: "save-and-send",
      replacementExchangeId: "resent",
      replacementText: "Edited original",
      continuation: "auto",
      sendAfterRevision: true,
    })
  ).result as {
    playCallChain: V1PlayCallChainView;
    sentAfterRevision?: boolean;
  };
  expect(sent.sentAfterRevision).toBe(true);
  expect(
    sent.playCallChain.events.find((event) => event.kind === "player"),
  ).toMatchObject({
    text: "Edited original",
    action: { intent: "roleplay", presentation: "direct" },
    textFormat: "dialogue-v1",
  });
  expect(
    sent.playCallChain.events.findLast((event) => event.kind === "assistant"),
  ).toMatchObject({ textFormat: "dialogue-v1" });
  expect(requests).toHaveLength(2);
  const body = JSON.parse(requests[1]!) as {
    messages: { role: string; content: unknown }[];
  };
  expect(
    body.messages.findLast(
      ({ role, content }) =>
        role === "user" &&
        typeof content === "string" &&
        content.includes("Edited original"),
    )?.content,
  ).toBe("<current_player_input>\nEdited original\n</current_player_input>");
  expect(
    (
      await new FileNativeWorldStore(root).recoverEndpoint(worldId)
    ).history.find(({ exactText }) => exactText === "Edited original"),
  ).toMatchObject({
    action: { intent: "roleplay", presentation: "direct" },
    textFormat: "dialogue-v1",
  });
});

test("a persisted play run predating behavior metadata retains its compiled presentation when edited after restart", async () => {
  const { worlds, worldId, root } = await createWorld("old-frozen-behavior");
  const { builtinOrchestrationTemplates } =
    await import("../../src/shared/builtin-orchestration-templates.ts");
  const preset = playPreset(
    builtinOrchestrationTemplates["dialogue-roleplay"].files("en"),
  );
  class OldCompiler extends FileNativePromptCompiler {
    override compilePlayCallChain(
      ...args: Parameters<FileNativePromptCompiler["compilePlayCallChain"]>
    ) {
      const result = super.compilePlayCallChain(...args);
      delete result.bootstrap.playBehavior;
      return result;
    }
  }
  const binding = modelBinding();
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "[Alice]: Hello." }],
  });
  const initial = await new PlayCallChain(
    worlds,
    new OldCompiler({ locale: "en" }),
  ).start({
    worldId,
    chainId: "old-frozen-behavior",
    exchangeId: "old-send",
    playerText: "Hi",
    action: { intent: "roleplay", actorName: "Bob" },
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: binding,
    modelHost: host,
  });
  expect(host.requests[0]!.bootstrap).not.toHaveProperty("playBehavior");
  expect(initial.events.find((event) => event.kind === "player")).toMatchObject(
    {
      action: { presentation: "direct" },
      textFormat: "dialogue-v1",
    },
  );
  const cold = new PlayCallChain(
    new FileNativeWorldStore(root),
    new FileNativePromptCompiler({ locale: "en" }),
  );
  const event = initial.events.find((item) => item.kind === "player")!;
  const edited = await cold.revisePlayer({
    worldId,
    chainId: initial.chainId,
    eventId: event.id,
    operationId: "old-frozen-edit",
    replacementExchangeId: "edited",
    replacementText: "Hello again",
    continuation: "continue_context",
    action: { intent: "roleplay", actorName: "Bob" },
  });
  expect(
    edited.playCallChain.events.find((item) => item.kind === "player"),
  ).toMatchObject({
    text: "Hello again",
    action: { presentation: "direct" },
    textFormat: "dialogue-v1",
  });
});

test("batched document receipts match Authority, reading diagnostics and restored write scopes", async () => {
  const label = "batched-world-document-settlement";
  const { worlds, worldId, root } = await createWorld(label, [
    ...worldFiles(),
    {
      path: "world/characters/qin.yaml",
      contents:
        "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\nrelationship: Just met\nprivate: Hidden\n",
    },
  ]);
  const create = (
    ref: string,
    body: string,
    codec: "yaml" | "markdown" = "yaml",
  ) => ({
    parent: "@dir-/",
    codec,
    ref,
    title: ref,
    summary: "A fixture document.",
    aliases: [],
    body,
  });
  const edit = (target: string, path: string[], value: unknown) => ({
    target,
    edits: [{ op: "set", path, value }],
  });
  const model = (
    toolCalls: { id: string; name: string; arguments: unknown }[],
  ) =>
    new ScriptedModelHost({
      binding: modelBinding(),
      steps: [
        { outcome: "response", toolCalls },
        { outcome: "response", text: "The records are tended to." },
      ],
    });
  const host = model([
    {
      id: "invalid-create",
      name: "world_create",
      arguments: {
        documents: [
          create("gamma", "status: waiting"),
          create("delta", 'peer: {$ref: "@not-present"}'),
        ],
      },
    },
    {
      id: "create",
      name: "world_create",
      arguments: {
        documents: [
          create(
            "alpha",
            'peer: {$ref: "@beta"}\nsource: {$ref: "@chronicle"}\nstatus: waiting',
          ),
          create("beta", 'peer: {$ref: "@alpha"}\nstatus: waiting'),
          create("chronicle", "# chronicle\n\nOriginal entry.", "markdown"),
        ],
      },
    },
    {
      id: "read",
      name: "context_read",
      arguments: {
        documents: ["@qin#/relationship", "@chronicle", "@qin#/missing"],
      },
    },
    {
      id: "patch",
      name: "proxy_world_patch",
      arguments: {
        documents: [
          {
            target: "@alpha",
            edits: JSON.stringify([
              { op: "set", path: '["status"]', value: "done" },
            ]),
          },
          edit("@qin", ["private"], "Denied"),
          edit("@qin", ["relationship"], "Friendly"),
          edit("@beta", ["status"], "ready"),
        ],
      },
    },
    {
      id: "retire",
      name: "world_retire",
      arguments: {
        documents: [
          { target: "@beta", retired: true },
          { target: "@not-present", retired: true },
        ],
      },
    },
  ]);
  const live = new PlayCallChain(worlds);
  const view = await live.start({
    worldId,
    chainId: label,
    exchangeId: "first",
    playerText: "Make records.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(view.status).toBe("ready");
  const callbacks = sent(host.requests[1]!).filter(
    (item) => item.kind === "tool",
  );
  const receipt = (id: string) =>
    callbacks.find((item) => item.toolCallId === id)!;
  expect(receipt("invalid-create").isError).toBe(true);
  expect(receipt("invalid-create").markdown).toContain("@not-present");
  expect(receipt("create").markdown).toContain("@alpha write succeeded");
  expect(receipt("create").markdown).toContain("@beta write succeeded");
  expect(receipt("create").markdown).toContain("@chronicle write succeeded");
  expect(receipt("patch").markdown).toContain("Document #2 · @qin · failed");
  expect(receipt("patch").markdown).toContain("@alpha write succeeded");
  expect(receipt("patch").markdown).toContain('"documents[0].edits"');
  expect(receipt("patch").markdown).toContain('"documents[0].edits[0].path"');
  expect(receipt("patch").markdown).toContain('"proxy_world_patch"');
  expect(receipt("retire").markdown).toContain("@beta retired");

  const bound = await worlds.bindPlayCallChain(worldId);
  expect(bound.files["state/gamma.yaml"]).toBeUndefined();
  expect(bound.files["state/delta.yaml"]).toBeUndefined();
  expect(bound.files["state/alpha.yaml"]).toContain("status: done");
  expect(bound.files["state/beta.yaml"]).toContain("retired: true");
  expect(bound.files["state/characters/qin.yaml"]).toContain(
    "relationship: Friendly",
  );
  expect(bound.files["state/characters/qin.yaml"]).toContain("private: Hidden");

  const { value } = (await worlds.playTimeline.readCurrent(worldId))!;
  const results = (id: string) =>
    value.completedTools.find(({ key }) => key.endsWith(`:${id}`))!.result;
  expect(
    results("create").documentResults?.map(({ createdDocumentId, target }) => [
      target,
      typeof createdDocumentId,
    ]),
  ).toEqual([
    ["@alpha", "string"],
    ["@beta", "string"],
    ["@chronicle", "string"],
  ]);
  expect(results("patch").documentResults?.map(({ ok }) => ok)).toEqual([
    true,
    false,
    true,
    true,
  ]);
  expect(results("patch").documentResults?.[1]).not.toHaveProperty(
    "patchAuthorization",
  );
  expect(
    value.completedTools
      .flatMap(({ result }) => result.documentResults ?? [])
      .every((item) => item.candidateWrite === undefined),
  ).toBe(true);

  const coldWorlds = new FileNativeWorldStore(root);
  const cold = new PlayCallChain(coldWorlds);
  const reading = await cold.inspectReading(worldId, view.parentHead);
  const rows = reading?.reads.filter(({ callId }) => callId === "read");
  expect(
    rows?.map(({ ref, ok, complete, documentIndex }) => ({
      ref,
      ok,
      complete,
      documentIndex,
    })),
  ).toEqual([
    { ref: "@qin#/relationship", ok: true, complete: true, documentIndex: 0 },
    { ref: "@chronicle", ok: true, complete: true, documentIndex: 1 },
    { ref: "@qin#/missing", ok: false, complete: false, documentIndex: 2 },
  ]);
  expect(new Set(rows?.map(({ eventId }) => eventId)).size).toBe(1);

  const revisit = model([
    {
      id: "patch-again",
      name: "world_patch",
      arguments: {
        documents: [
          edit("@alpha", ["status"], "again"),
          edit("@beta", ["status"], "again"),
          edit("@qin", ["relationship"], "Old friends"),
          edit("@qin", ["private"], "Still denied"),
        ],
      },
    },
    {
      id: "unretire",
      name: "world_retire",
      arguments: { documents: [{ target: "@beta", retired: false }] },
    },
    {
      id: "rewrite",
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@chronicle",
            edits: [
              { op: "replace_body", markdown: "# chronicle\n\nUpdated." },
            ],
          },
        ],
      },
    },
  ]);
  const appended = await cold.append({
    worldId,
    chainId: label,
    exchangeId: "second",
    playerText: "Continue.",
    modelHost: revisit,
  });
  expect(appended.status).toBe("ready");
  const after = (await coldWorlds.playTimeline.readCurrent(worldId))!.value
    .completedTools;
  expect(
    after
      .find(({ key }) => key.endsWith(":patch-again"))!
      .result.documentResults?.map(({ ok }) => ok),
  ).toEqual([true, true, true, false]);
  const state = (await coldWorlds.bindPlayCallChain(worldId)).files;
  expect(state["state/alpha.yaml"]).toContain("status: again");
  expect(state["state/beta.yaml"]).toContain("status: again");
  expect(state["state/beta.yaml"]).not.toContain("retired: true");
  expect(state["state/chronicle.md"]).toContain("Updated.");
  expect(state["state/characters/qin.yaml"]).toContain(
    "relationship: Old friends",
  );
  expect(state["state/characters/qin.yaml"]).toContain("private: Hidden");
});

test("media index initial snapshot, change-only notices, frozen retry, cold replay and fresh replacement", async () => {
  const { worlds, root, worldId } = await createWorld("media-index");
  const gif = Buffer.from(
    "R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==",
    "base64",
  );
  const add = (ref: string, description: string) =>
    worlds.mediaOperation(worldId, (store) =>
      store.add({ ref, title: ref, description, bytes: gif }, () => undefined),
    );
  const update = (id: string, input: { title?: string; retired?: boolean }) =>
    worlds.mediaOperation(worldId, (store) => store.update(id, input));
  const initialHead = await worlds.currentHead(worldId);
  const a = await add("old-photo", "Sunlit window");
  const retired = await add("unused-photo", "Outdated costume");
  await update(retired.id, { retired: true });
  expect(await worlds.currentHead(worldId)).toBe(initialHead);
  const preset = playPreset();
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      { outcome: "response", text: "First scene." },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "photo-read",
            name: "context_read",
            arguments: { documents: ["@new-photo"] },
          },
          {
            id: "photo-bind",
            name: "world_patch",
            arguments: {
              documents: [
                {
                  target: "@current-situation",
                  edits: [
                    {
                      op: "set",
                      path: ["场景图"],
                      value: { $ref: "@new-photo" },
                    },
                  ],
                },
              ],
            },
          },
          {
            id: "photo-change-failed",
            name: "world_retire",
            arguments: { documents: [{ target: "@new-photo", retired: true }] },
          },
        ],
      },
      { outcome: "response", text: "Second scene." },
      { outcome: "failure", message: "Synthetic retryable interruption" },
      { outcome: "response", text: "Third scene." },
      { outcome: "response", text: "Continued scene." },
      { outcome: "response", text: "Replayed scene." },
      { outcome: "response", text: "Fresh scene." },
    ],
  });
  let chain = new PlayCallChain(worlds);
  const first = await chain.start({
    worldId,
    chainId: "media-chain",
    exchangeId: "first",
    playerText: "Begin",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(first.status).toBe("ready");
  const initial = host.requests[0]!;
  expect(initial.bootstrap.provider.preload?.markdown).toContain(
    "@old-photo｜old-photo｜Sunlit window",
  );
  expect(initial.bootstrap.provider.preload?.markdown).not.toContain(
    "@unused-photo",
  );
  expect(initial.bootstrap.mediaIndex).toMatchObject([
    { ref: "old-photo", title: "old-photo", description: "Sunlit window" },
  ]);
  expect(JSON.stringify(initial)).not.toContain(a.blobId);
  expect(JSON.stringify(initial)).not.toContain(a.id);
  const changes = (request: ModelHostExchange) =>
    request.appended.filter(
      (item) => item.kind === "runtime_notice" && item.notice === "media_index",
    );
  expect(changes(initial)).toHaveLength(0);

  const b = await add("new-photo", "Moonlit stage");
  await update(a.id, { retired: true });
  expect(await worlds.currentHead(worldId)).toBe(first.parentHead);
  const second = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "second",
    playerText: "Another scene",
    modelHost: host,
  });
  expect(second.status).toBe("ready");
  expect(changes(host.requests[1]!)).toHaveLength(1);
  expect(changes(host.requests[1]!)[0]).toMatchObject({
    mediaIndexUpdate: { upsert: [{ ref: "new-photo" }], remove: ["old-photo"] },
  });
  expect(changes(host.requests[2]!)).toEqual(changes(host.requests[1]!));
  const tools = host.requests[2]!.appended.filter(
    (item) => item.kind === "tool",
  );
  expect(
    tools.find((item) => item.toolCallId === "photo-read")?.markdown,
  ).toContain("Moonlit stage");
  expect(
    tools.find((item) => item.toolCallId === "photo-read")?.markdown,
  ).toContain("read-only");
  expect(
    tools.find((item) => item.toolCallId === "photo-bind")?.isError,
  ).not.toBe(true);
  expect(
    tools.find((item) => item.toolCallId === "photo-change-failed")?.isError,
  ).toBe(true);
  expect(
    (await worlds.bindPlayCallChain(worldId)).files[
      "state/current-situation.yaml"
    ],
  ).toContain(b.id);
  expect(JSON.stringify(host.requests[2]!.appended)).not.toContain(b.blobId);

  const interrupted = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "third",
    playerText: "Next",
    modelHost: host,
  });
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  expect(changes(host.requests[3]!)).toHaveLength(1);
  await update(b.id, { title: "Updated photo" });
  const coldWorlds = new FileNativeWorldStore(root);
  chain = new PlayCallChain(coldWorlds);
  const resumed = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "retry",
    playerText: "",
    modelHost: host,
  });
  expect(resumed.status).toBe("ready");
  expect(changes(host.requests[4]!)).toEqual(changes(host.requests[3]!));
  const continued = await chain.append({
    worldId,
    chainId: first.chainId,
    exchangeId: "continue",
    playerText: "",
    modelHost: host,
  });
  expect(continued.status).toBe("ready");
  expect(changes(host.requests[5]!)).toHaveLength(2);
  expect(changes(host.requests[5]!)[1]).toMatchObject({
    mediaIndexUpdate: {
      upsert: [{ ref: "new-photo", title: "Updated photo" }],
      remove: [],
    },
  });
  const continuedSaved = (await coldWorlds.playTimeline.readCurrent(worldId))!
    .value;
  expect(
    transcriptThroughEvents(continuedSaved.transcript, continuedSaved.events),
  ).toEqual(continuedSaved.transcript);

  // A fork from the first committed scene retains only the original index,
  // while independently managed media remains available to its new branch.
  const fork = await chain.deriveWorld({
    operationId: "media-index-fork",
    sourceWorldId: worldId,
    sourceHead: first.parentHead,
    hostPresetId: preset.id,
  });
  const forkId = fork.world.worldId;
  const forkChain = new PlayCallChain(new FileNativeWorldStore(root));
  const forkView = (await forkChain.inspectWorld(forkId))!;
  const forkHost = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [{ outcome: "response", text: "Fork scene." }],
  });
  const forked = await forkChain.append({
    worldId: forkId,
    chainId: forkView.chainId,
    exchangeId: "fork",
    playerText: "Fork scene",
    modelHost: forkHost,
  });
  expect(forked.status).toBe("ready");
  expect(changes(forkHost.requests[0]!)).toHaveLength(1);
  expect(changes(forkHost.requests[0]!)[0]).toMatchObject({
    mediaIndexUpdate: {
      upsert: [{ ref: "new-photo", title: "Updated photo" }],
      remove: ["old-photo"],
    },
  });

  // Replaying the second scene retains the first round but cuts all later
  // notices. The available assets are independent of the story head.
  const secondReply = second.events.find(
    (e) => e.kind === "assistant" && e.text === "Second scene.",
  )!;
  const replay = await chain.replayGeneration({
    worldId,
    chainId: first.chainId,
    eventId: secondReply.id,
    expectedHead: continued.parentHead,
    operationId: "media-replay",
    modelHost: host,
    freshContext: {
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
    },
  });
  expect(replay.playCallChain.status).toBe("ready");
  expect(replay.continuation).toBe("continue_context");
  expect(changes(host.requests[6]!)).toHaveLength(1);
  expect(changes(host.requests[6]!)[0]).toMatchObject({
    mediaIndexUpdate: {
      upsert: [{ ref: "new-photo", title: "Updated photo" }],
      remove: ["old-photo"],
    },
  });
  const replaySaved = (await coldWorlds.playTimeline.readCurrent(worldId))!
    .value;
  expect(
    transcriptThroughEvents(replaySaved.transcript, replaySaved.events),
  ).toEqual(replaySaved.transcript);

  const fresh = await chain.start({
    worldId,
    chainId: "fresh-media",
    exchangeId: "fresh",
    playerText: "After restart",
    hostBinding: hostBinding(),
    playPreset: preset,
    modelBinding: host.binding(),
    modelHost: host,
  });
  expect(fresh.status).toBe("ready");
  expect(host.requests[7]!.bootstrap.provider.preload?.markdown).toContain(
    "@new-photo｜Updated photo｜Moonlit stage",
  );
  expect(host.requests[7]!.bootstrap.provider.preload?.markdown).not.toContain(
    "@old-photo",
  );
  expect(changes(host.requests[7]!)).toHaveLength(0);
});

test.each([
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
  "google_interactions",
] as const)(
  "%s media index sends only model-facing rows and the retained delta through its real encoder",
  async (provider) => {
    const wireHost = new FileNativeModelHost({
      provider,
      baseUrl: "https://provider.invalid/v1",
      apiKey: "not-a-real-key",
      modelId: "fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    });
    const { worlds, worldId } = await createWorld(
      `media-wire-${provider}`,
      undefined,
      wireHost.binding(),
    );
    const gif = Buffer.from(
      "R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==",
      "base64",
    );
    const original = await worlds.mediaOperation(worldId, (store) =>
      store.add(
        {
          ref: "wire-photo",
          title: "Old",
          description: "A".repeat(120) + " old detail",
          bytes: gif,
        },
        () => undefined,
      ),
    );
    const host = new ScriptedModelHost({
      binding: wireHost.binding(),
      steps: ["First", "Second"].map((text) => ({
        outcome: "response",
        text,
        ...(provider === "google_interactions"
          ? {
              providerState: {
                protocol: "google_interactions",
                steps: [
                  { type: "model_output", content: [{ type: "text", text }] },
                ],
              },
            }
          : {}),
      })),
    });
    const chain = new PlayCallChain(worlds);
    const first = await chain.start({
      worldId,
      chainId: "wire-chain",
      exchangeId: "first",
      playerText: "First",
      hostBinding: hostBinding(),
      playPreset: playPreset(),
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(first.status).toBe("ready");
    // Only the unlisted tail of the description changed: still notify so the
    // model can tell an earlier detailed read may be stale.
    await worlds.mediaOperation(worldId, (store) =>
      store.update(original.id, {
        description: "A".repeat(120) + " new detail",
      }),
    );
    const second = await chain.append({
      worldId,
      chainId: "wire-chain",
      exchangeId: "second",
      playerText: "Second",
      modelHost: host,
    });
    expect(second.status).toBe("ready");
    const initialWire = JSON.stringify(
      wireHost.previewRequest(host.requests[0]!).body,
    );
    const appended = host.requests[1]!;
    const nextWire = JSON.stringify(wireHost.previewRequest(appended).body);
    expect(initialWire).toContain("@wire-photo｜Old｜");
    expect(nextWire.match(/@wire-photo｜Old｜/gu)).toHaveLength(2);
    expect(nextWire.match(/Runtime image index update/gu)).toHaveLength(1);
    expect(nextWire).not.toContain("mediaIndexUpdate");
    expect(nextWire).not.toContain(original.blobId);
    expect(nextWire).not.toContain(original.id);
    expect(nextWire).not.toContain("old detail");
    expect(nextWire).not.toContain("new detail");
  },
);

test.each([false, true])(
  "planned images register before all ordinary document calls in one response (proposal first: %s)",
  async (proposalFirst) => {
    const { worlds, root, worldId } = await createWorld("media-proposal");
    const preset = playPreset();
    const proposal = {
      id: "propose-night",
      name: "media_propose",
      arguments: {
        ref: "rainy-inn",
        title: "Rainy inn",
        description: "Warm window on a rainy night",
        prompt: "Paint the inn",
        aspect: "3:2",
      },
    };
    const create = {
      id: "create-inn",
      name: "world_create",
      arguments: {
        documents: [
          {
            parent: "@dir-/",
            codec: "yaml",
            ref: "inn",
            title: "Inn",
            summary: "An inn",
            aliases: [],
            body: 'Picture: {$ref: "@rainy-inn"}',
          },
        ],
      },
    };
    const patch = {
      id: "patch-scene",
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [
              { op: "set", path: ["场景图"], value: { $ref: "@rainy-inn" } },
            ],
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
      binding: modelBinding(),
      steps: [
        {
          outcome: "response",
          toolCalls: proposalFirst
            ? [proposal, create, patch]
            : [create, patch, proposal],
        },
        { outcome: "response", text: "![The inn](@rainy-inn)" },
        {
          outcome: "response",
          toolCalls: [
            ...(proposalFirst ? [collision] : []),
            { id: "root", name: "state_list", arguments: { parent: "@dir-/" } },
            {
              id: "media",
              name: "state_list",
              arguments: { parent: "@dir-media" },
            },
            {
              id: "search",
              name: "context_search",
              arguments: {
                source: "state",
                query: "rainy night",
                within: "@dir-media",
              },
            },
            {
              id: "wrong-create",
              name: "world_create",
              arguments: {
                documents: [
                  { ...create.arguments.documents[0]!, ref: "wrong-inn" },
                ],
              },
            },
            {
              id: "independent-create",
              name: "world_create",
              arguments: {
                documents: [
                  {
                    ...create.arguments.documents[0]!,
                    ref: "unrelated",
                    body: "Independent: true",
                  },
                ],
              },
            },
            {
              id: "existing-read",
              name: "context_read",
              arguments: { documents: ["@current-situation", "@rainy-inn"] },
            },
            {
              id: "partly-valid-patch",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      {
                        op: "set",
                        path: ["错误图"],
                        value: { $ref: "@rainy-inn" },
                      },
                      { op: "set", path: ["独立"], value: true },
                    ],
                  },
                ],
              },
            },
            ...(!proposalFirst ? [collision] : []),
          ],
        },
        { outcome: "response", text: "The inn waits." },
        { outcome: "response", text: "Now the image is available." },
      ],
    });
    let chain = new PlayCallChain(worlds);
    const first = await chain.start({
      worldId,
      chainId: "proposal-chain",
      exchangeId: "first",
      playerText: "Describe the inn",
      hostBinding: hostBinding(),
      playPreset: preset,
      modelBinding: host.binding(),
      modelHost: host,
    });
    expect(first.status).toBe("ready");
    expect(host.requests[0]?.tools.map(({ name }) => name)).toContain(
      "media_propose",
    );
    const receipts = host.requests[1]!.appended.filter(
      (item) => item.kind === "tool",
    );
    expect(receipts.map(({ toolCallId }) => toolCallId)).toEqual(
      proposalFirst
        ? ["propose-night", "create-inn", "patch-scene"]
        : ["create-inn", "patch-scene", "propose-night"],
    );
    expect(receipts.every(({ isError }) => isError !== true)).toBe(true);
    expect(
      receipts.find(({ toolCallId }) => toolCallId === "propose-night"),
    ).toMatchObject({
      mediaIndexUpdate: {
        upsert: [{ ref: "rainy-inn", state: "planned" }],
        remove: [],
      },
    });
    const images = await worlds.readMediaAssets(worldId);
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({
      ref: "rainy-inn",
      state: "planned",
      prompt: "Paint the inn",
    });
    expect(JSON.stringify(host.requests[1])).not.toContain(images[0]!.id);
    expect(
      (await worlds.bindPlayCallChain(worldId)).files["state/inn.yaml"],
    ).toContain(images[0]!.id);
    // Restart from durable transcript; model should not receive its own receipt again as an index delta.
    chain = new PlayCallChain(new FileNativeWorldStore(root));
    const continued = await chain.append({
      worldId,
      chainId: "proposal-chain",
      exchangeId: "second",
      playerText: "Continue",
      modelHost: host,
    });
    expect(continued.status).toBe("ready");
    expect(
      host.requests[2]!.appended.filter(
        (item) =>
          item.kind === "runtime_notice" && item.notice === "media_index",
      ),
    ).toHaveLength(0);
    const nextReceipts = host.requests[3]!.appended.filter(
      (item) => item.kind === "tool",
    );
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "root")?.markdown,
    ).toContain("@dir-media");
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "media")?.markdown,
    ).toContain("@rainy-inn");
    expect(
      nextReceipts.find(({ toolCallId }) => toolCallId === "search")?.markdown,
    ).toContain("@rainy-inn");
    const duplicate = nextReceipts.find(
      ({ toolCallId }) => toolCallId === "duplicate",
    );
    expect(duplicate?.isError).not.toBe(true);
    expect(duplicate?.markdown).toContain("@rainy-inn-2");
    const allocated = (await worlds.readMediaAssets(worldId)).find(
      ({ ref }) => ref === "rainy-inn-2",
    )!;
    expect(allocated.title).toBe("Different image");
    expect(allocated.id).not.toBe(images[0]!.id);
    const created = nextReceipts.find(
      ({ toolCallId }) => toolCallId === "wrong-create",
    );
    expect(created?.isError).not.toBe(true);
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
    expect(mixed?.markdown).toContain("错误图");
    const files = (await worlds.bindPlayCallChain(worldId)).files;
    expect(files["state/wrong-inn.yaml"]).toContain(allocated.id);
    expect(files["state/wrong-inn.yaml"]).not.toContain(images[0]!.id);
    expect(files["state/inn.yaml"]).toContain(images[0]!.id);
    expect(files["state/unrelated.yaml"]).toContain("Independent: true");
    expect(files["state/current-situation.yaml"]).toContain("错误图");
    expect(files["state/current-situation.yaml"]).toContain(allocated.id);
    expect(files["state/current-situation.yaml"]).toContain(images[0]!.id);
    expect(files["state/current-situation.yaml"]).toContain("独立: true");
    const beforeFill = await worlds.currentHead(worldId);
    await worlds.mediaOperation(worldId, (store) =>
      store.fill(
        images[0]!.id,
        Buffer.from(
          "R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==",
          "base64",
        ),
      ),
    );
    expect(await worlds.currentHead(worldId)).toBe(beforeFill);
    await chain.append({
      worldId,
      chainId: "proposal-chain",
      exchangeId: "third",
      playerText: "Continue",
      modelHost: host,
    });
    const delta = host.requests[4]!.appended.filter(
      (item) => item.kind === "runtime_notice" && item.notice === "media_index",
    );
    expect(delta).toHaveLength(1);
    expect(delta[0]).toMatchObject({
      mediaIndexUpdate: {
        upsert: [{ ref: "rainy-inn", state: "ready" }],
        remove: [],
      },
    });
  },
);

test("malformed JSON and missing targets receive actionable receipts without replaying accepted writes", async () => {
  const label = "tool-argument-diagnostics";
  const { worlds, worldId } = await createWorld(label, [
    ...worldFiles(),
    {
      path: "world/characters/qin.yaml",
      contents:
        "$document:\n  id: person.qin\n  ref: qin\n  title: Qin\n  summary: Courier\n  aliases: []\ntasks: []\nlocation: Home\n",
    },
  ]);
  const setLocation = { op: "set", path: ["location"], value: "Library" };
  const host = new ScriptedModelHost({
    binding: modelBinding(),
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "context_read",
            arguments: { documents: ["@qin"] },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "syntax",
            name: "world_patch",
            arguments: { $invalidToolArgumentsJson: '{"documents":[' },
          },
          {
            id: "checkpoint",
            name: "world_checkpoint",
            arguments: { $invalidToolArgumentsJson: "{" },
          },
          {
            id: "list",
            name: "state_list",
            arguments: { $invalidToolArgumentsJson: "{" },
          },
          {
            id: "media",
            name: "media_propose",
            arguments: { $invalidToolArgumentsJson: "{" },
          },
          {
            id: "partial",
            name: "world_patch",
            arguments: {
              documents: [
                { edits: [setLocation] },
                {
                  target: "@qin",
                  edits: [{ op: "append", path: ["tasks"], value: "Buy milk" }],
                },
                { target: "@qin", edits: "[{" },
              ],
            },
          },
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          {
            id: "corrected",
            name: "world_patch",
            arguments: {
              documents: [{ target: "@qin", edits: [setLocation] }],
            },
          },
        ],
      },
      { outcome: "response", text: "Qin goes to the library." },
    ],
  });
  const view = await new PlayCallChain(worlds).start({
    worldId,
    chainId: label,
    exchangeId: "first",
    playerText: "Continue.",
    hostBinding: hostBinding(),
    playPreset: playPreset(),
    modelBinding: modelBinding(),
    modelHost: host,
  });
  expect(view.status).toBe("ready");
  const receipts = sent(host.requests[2]!).filter(
    (item) => item.kind === "tool",
  );
  for (const id of ["syntax", "checkpoint", "list", "media"]) {
    const receipt = receipts.find((item) => item.toolCallId === id)!;
    expect(receipt.isError).toBe(true);
    expect(receipt.markdown).toContain("JSON syntax error");
  }
  const partial = receipts.find((item) => item.toolCallId === "partial")!;
  expect(partial.isError).not.toBe(true);
  expect(partial.markdown).toContain("Document #1 · (missing target) · failed");
  expect(partial.markdown).toContain("Document #2 · @qin · accepted");
  expect(partial.markdown).toContain("Document #3 · @qin · failed");
  expect(partial.markdown).not.toContain("(invalid ref)");
  expect(partial.markdown).not.toContain("context_read(");
  const file = (await worlds.bindPlayCallChain(worldId)).files[
    "state/characters/qin.yaml"
  ]!;
  expect(file).toContain("location: Library");
  expect(file.match(/Buy milk/gu)).toHaveLength(1);
});
