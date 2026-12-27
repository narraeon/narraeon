import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";

import { gameplayPath } from "../../src/protocol/gameplay.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import type {
  V1Request,
  V1SettingImprovementView,
} from "../../src/protocol/v1.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { readPackageOrchestrationRecommendation } from "../../src/shared/package-orchestration.ts";
import type { EditableContentPackageDetail } from "../../src/runtime/content/CurrentTreeContentLibrary.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { ContentWorkspace } from "../../src/runtime/content/ContentWorkspace.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("creating a package declares the recommended playstyle and resolution tools independently", async () => {
  const fixture = await setup();
  const send = fixture.send;
  for (const [templateKey, gameplay] of [
    ["dialogue-roleplay", { mode: "tabletop", scheme: "d100" }],
    ["tabletop-host", { mode: "interactive-fiction" }],
  ] as const) {
    const { localId } = await send<{ localId: string }>({
      type: "content.create",
      templateKey,
      gameplay,
    });
    const detail = await send<EditableContentPackageDetail>({
      type: "content.read",
      packageId: localId,
    });
    expect(detail.gameplay).toEqual(gameplay);
    expect(readPackageOrchestrationRecommendation(detail.files)).toBe(
      templateKey,
    );
    expect((await fixture.config(localId)).preset).toMatchObject({
      source: "recommendation",
      id: builtinOrchestrationId(templateKey),
    });
    const preview = await send<{
      tools: { name: string }[];
      logicalMessages: unknown;
    }>({
      type: "setting-improvement.preview",
      packageId: localId,
    });
    const prompt = JSON.stringify(preview.logicalMessages);
    if (gameplay.mode === "tabletop")
      expect(prompt).toContain("percentile_check");
    else {
      expect(prompt).not.toContain("percentile_check");
      expect(prompt).not.toContain("d20_check");
    }
  }
});

test("a failed creation or resolution publication exposes neither a partial recommendation nor a changed authoring boundary", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-resolution-atomic-"));
  roots.push(root);
  let failCreate = true;
  let failReplace = true;
  const content = new ContentWorkspace(root, {
    currentTree: {
      beforePackagePublish: () => {
        if (failCreate) throw new Error("create failure");
      },
      beforeCurrentTreeReplace: () => {
        if (failReplace) throw new Error("replace failure");
      },
    },
  });
  await expect(
    content.createCurrentTreeContentPackage(
      { mode: "tabletop", scheme: "bag" },
      "director-dialogue",
    ),
  ).rejects.toThrow();
  expect(await content.listCurrentTreeContentPackages()).toEqual([]);
  failCreate = false;
  // Legacy package: changing tools would also make its implicit recommendation explicit.
  const { localId } = await content.createCurrentTreeContentPackage();
  const before = await content.readCurrentTreeContentPackage(localId);
  await expect(
    content.setCurrentTreeContentGameplayScheme(localId, "d20"),
  ).rejects.toThrow();
  expect(await content.readCurrentTreeContentPackage(localId)).toEqual(before);
  failReplace = false;
  const changed = await content.setCurrentTreeContentGameplayScheme(
    localId,
    "d20",
  );
  expect(changed.resolutionRevision).toBeTypeOf("string");
  expect(changed.gameplay).toEqual({ mode: "tabletop", scheme: "d20" });
  expect(readPackageOrchestrationRecommendation(changed.files)).toBe(
    "interactive-fiction",
  );
});

test("changing a legacy package's resolution tools preserves its old implicit playstyle, local switches, documents and existing worlds", async () => {
  const fixture = await setup();
  const send = fixture.send;
  // Legacy caller did not declare a portable recommendation.
  const { localId } = await send<{ localId: string }>({
    type: "content.create",
    gameplay: { mode: "tabletop", scheme: "bag" },
  });
  const before = await send<EditableContentPackageDetail>({
    type: "content.read",
    packageId: localId,
  });
  expect(readPackageOrchestrationRecommendation(before.files)).toBeUndefined();
  const presetId = builtinOrchestrationId("tabletop-host");
  const configBefore = await fixture.config(localId);
  expect(configBefore.preset).toMatchObject({
    id: presetId,
    source: "fallback",
  });
  await send({
    type: "object-preferences.set",
    target: { kind: "package", id: localId },
    change: {
      kind: "prompt-group",
      presetId,
      surface: "play",
      group: "agency",
      selection: "builtin:play.agency-open",
    },
  });
  const oldChoice = await fixture.config(localId);
  expect(
    oldChoice.prompts.play.find(
      ({ entry }) => entry === "builtin:play.agency-open",
    ),
  ).toMatchObject({ enabled: true, local: true });
  const { world: oldWorld } = await send<{
    world: { worldId: string; gameplay: unknown };
  }>({
    type: "world.create",
    packageId: localId,
    operationId: "before-switch",
  });
  await send({
    type: "content.gameplay.set",
    packageId: localId,
    scheme: null,
  });
  const changed = await send<EditableContentPackageDetail>({
    type: "content.read",
    packageId: localId,
  });
  expect(changed.gameplay).toEqual({ mode: "interactive-fiction" });
  expect(readPackageOrchestrationRecommendation(changed.files)).toBe(
    "tabletop-host",
  );
  expect(
    changed.files.filter(({ path }) => path !== "control/orchestration.yaml"),
  ).toEqual(before.files.filter(({ path }) => path !== gameplayPath));
  const currentChoice = await fixture.config(localId);
  expect(currentChoice.preset.id).toBe(presetId);
  expect(
    currentChoice.prompts.play.find(
      ({ entry }) => entry === "builtin:play.agency-open",
    ),
  ).toMatchObject({ enabled: true, local: true });
  const { world: laterWorld } = await send<{
    world: { worldId: string; gameplay: unknown };
  }>({
    type: "world.create",
    packageId: localId,
    operationId: "after-switch",
  });
  expect(oldWorld.gameplay).toEqual({ mode: "tabletop", scheme: "bag" });
  expect(laterWorld.gameplay).toEqual({ mode: "interactive-fiction" });
  await fixture.reopen();
  const workspace = await send<{
    worlds: { worldId: string; gameplay: unknown }[];
  }>({ type: "workspace.read" });
  expect(workspace.worlds).toEqual(
    expect.arrayContaining([
      expect.objectContaining(oldWorld),
      expect.objectContaining(laterWorld),
    ]),
  );
  expect(
    (await fixture.config(localId)).prompts.play.find(
      ({ entry }) => entry === "builtin:play.agency-open",
    ),
  ).toMatchObject({ enabled: true, local: true });
});

test("historical authoring tool changes remain readable but cannot be rolled back after a resolution switch", async () => {
  const fixture = await setup();
  const send = fixture.send;
  const { localId } = await send<{ localId: string }>({
    type: "content.create",
    templateKey: "interactive-fiction",
  });
  let first = true;
  const notePath = "control/blocks/fixture-note.md";
  fixture.respond(() => {
    if (!first) return reply();
    first = false;
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "fixture-write",
                type: "function",
                function: {
                  name: "setting_write_file",
                  arguments: JSON.stringify({
                    documents: [
                      {
                        path: notePath,
                        contents: "Test note.\n",
                      },
                    ],
                  }),
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    });
  });
  const old = await send<V1SettingImprovementView>({
    type: "setting-improvement.message",
    packageId: localId,
    requestId: "old-write",
    message: "Add note.",
    continuation: { kind: "fresh_context" },
  });
  const change = old.turns
    .flatMap(({ exchanges }) => exchanges)
    .flatMap(({ toolCalls }) => toolCalls)
    .find(({ callId }) => callId === "fixture-write")?.result;
  expect(change?.isError).toBe(false);
  expect(change?.changeSetId).toBeTypeOf("string");
  await send({
    type: "content.gameplay.set",
    packageId: localId,
    scheme: "bag",
  });
  const before = await send<EditableContentPackageDetail>({
    type: "content.read",
    packageId: localId,
  });
  expect(before.files).toContainEqual({
    path: notePath,
    contents: "Test note.\n",
  });
  await expect(
    send({
      type: "setting-improvement.rollback",
      packageId: localId,
      sessionId: old.sessionId,
      changeSetId: change!.changeSetId!,
      path: notePath,
    }),
  ).rejects.toThrow(/fresh authoring context/u);
  expect(
    await send<EditableContentPackageDetail>({
      type: "content.read",
      packageId: localId,
    }),
  ).toEqual(before);
});

test("idle switch seals all existing authoring contexts and compiles subsequent real requests with the new tools", async () => {
  const fixture = await setup();
  const send = fixture.send;
  const { localId } = await send<{ localId: string }>({
    type: "content.create",
    templateKey: "director-sandbox",
    gameplay: { mode: "interactive-fiction" },
  });
  const gate = Promise.withResolvers<void>();
  const dispatched = Promise.withResolvers<void>();
  fixture.respond(async () => {
    dispatched.resolve();
    await gate.promise;
    return reply();
  });
  const oldRun = send<V1SettingImprovementView>({
    type: "setting-improvement.message",
    packageId: localId,
    requestId: "old",
    message: "Look at this package.",
    continuation: { kind: "fresh_context" },
  });
  await dispatched.promise;
  try {
    // CurrentTree's authoring lease is no longer held while waiting for this
    // Provider reply; the live conversation still makes a switch invalid.
    await expect(
      send({ type: "content.gameplay.set", packageId: localId, scheme: "d20" }),
    ).rejects.toMatchObject({ code: "operation_conflict" });
  } finally {
    gate.resolve();
  }
  const old = await oldRun;
  expect(old.runStatus).toBe("ready");
  expect(fixture.requests).toHaveLength(1);
  expect(fixture.requests[0]).not.toContain("d20_check");
  fixture.respond(() => reply());
  // A same-identity (no-op) click does not invalidate the conversation.
  await send({
    type: "content.gameplay.set",
    packageId: localId,
    scheme: null,
  });
  expect(
    await send<V1SettingImprovementView>({
      type: "setting-improvement.session.read",
      packageId: localId,
      sessionId: old.sessionId,
    }),
  ).not.toHaveProperty("freshContextReason");
  await send({
    type: "content.gameplay.set",
    packageId: localId,
    scheme: "d20",
  });
  expect(fixture.requests).toHaveLength(1); // No auto-resend.
  const readOld = await send<V1SettingImprovementView>({
    type: "setting-improvement.session.read",
    packageId: localId,
    sessionId: old.sessionId,
  });
  expect(readOld).toMatchObject({
    sessionId: old.sessionId,
    messages: old.messages,
    freshContextReason: "resolution_tools_changed",
    canRetry: false,
    canContinuePartial: false,
  });
  const carry = {
    packageId: localId,
    requestId: "cannot-continue",
    message: "Continue this context.",
    continuation: { kind: "continue_context", sessionId: old.sessionId },
  } as const;
  await expect(
    send({ type: "setting-improvement.message", ...carry }),
  ).rejects.toThrow(/fresh authoring context/u);
  await expect(
    send({
      type: "setting-improvement.resume",
      packageId: localId,
      sessionId: old.sessionId,
      requestId: "cannot-resume",
    }),
  ).rejects.toThrow(/fresh authoring context/u);
  await expect(
    send({
      type: "setting-improvement.message.edit",
      packageId: localId,
      sessionId: old.sessionId,
      messageId: old.turns[0]!.user.id,
      requestId: "cannot-edit",
      message: "Change old.",
      filePolicy: "keep",
    }),
  ).rejects.toThrow(/fresh authoring context/u);
  const newContext = await send<V1SettingImprovementView>({
    type: "setting-improvement.message",
    packageId: localId,
    requestId: "new",
    message: "Review this package.",
    continuation: { kind: "fresh_context" },
  });
  expect(newContext.sessionId).not.toBe(old.sessionId);
  expect(fixture.requests).toHaveLength(2);
  expect(fixture.requests[1]).toContain("d20_check");
  expect(fixture.requests[1]).toContain("read-only");
  // Exported/ordinary package saves must not erase the local context boundary.
  const beforeEdit = await send<EditableContentPackageDetail>({
    type: "content.read",
    packageId: localId,
  });
  await send({
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: beforeEdit.treeRevision,
    files: [
      ...beforeEdit.files,
      { path: "control/blocks/author-note.md", contents: "Author note.\n" },
    ],
  });
  await send({
    type: "setting-improvement.message",
    packageId: localId,
    requestId: "new-followup",
    message: "Follow up.",
    continuation: { kind: "continue_context", sessionId: newContext.sessionId },
  });
  expect(fixture.requests).toHaveLength(3);
  await send({
    type: "content.gameplay.set",
    packageId: localId,
    scheme: null,
  });
  await fixture.reopen();
  // Identity matches the original package again, but the old contexts remain
  // historical across restart rather than reviving.
  for (const sessionId of [old.sessionId, newContext.sessionId])
    expect(
      await send<V1SettingImprovementView>({
        type: "setting-improvement.session.read",
        packageId: localId,
        sessionId,
      }),
    ).toMatchObject({ freshContextReason: "resolution_tools_changed" });
  await expect(
    send({ type: "setting-improvement.message", ...carry }),
  ).rejects.toThrow(/fresh authoring context/u);
  await send<V1SettingImprovementView>({
    type: "setting-improvement.message",
    packageId: localId,
    requestId: "latest",
    message: "Review again.",
    continuation: { kind: "fresh_context" },
  });
  expect(fixture.requests).toHaveLength(4);
  expect(fixture.requests[3]).not.toContain("d20_check");
});

function reply() {
  return Response.json({
    choices: [
      {
        message: { role: "assistant", content: "Fixture response." },
        finish_reason: "stop",
      },
    ],
  });
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "narraeon-resolution-workflow-"));
  roots.push(root);
  const requests: string[] = [];
  let respond: () => Promise<Response> | Response = reply;
  let runtime: V1Runtime;
  async function reopen() {
    runtime = new V1Runtime({
      dataRoot: join(root, "data"),
      configRoot: join(root, "config"),
      modelFetch: async (_url, request) => {
        if (typeof request?.body !== "string")
          throw new Error("Fixture expects JSON request");
        requests.push(request.body);
        return respond();
      },
    });
    await runtime.initialize();
  }
  await reopen();
  const send = async <T = unknown>(request: V1Request) =>
    (await runtime.handle(request)).result as T;
  await send({ type: "preferences.save", locale: "en" });
  await send({
    type: "model.save",
    activate: true,
    connection: {
      name: "fixture",
      provider: "chat_completions",
      presetId: "custom",
      baseUrl: "https://fixture.invalid/v1",
      apiKey: "test-only",
      modelId: "fixture-model",
      contextWindowTokens: 128_000,
      maxOutputTokens: 10_000,
    },
  });
  return {
    send,
    reopen,
    requests,
    respond: (callback: () => Response | Promise<Response>) => {
      respond = callback;
    },
    config: (id: string) =>
      send<ObjectPreferencesView>({
        type: "object-preferences.read",
        target: { kind: "package", id },
      }),
  };
}
