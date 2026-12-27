import type { V1OrchestrationView } from "../../src/protocol/orchestrationSession.ts";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { parseDocument } from "yaml";
import {
  parsePlayPresetFiles,
  revisionForPlayPresetFiles,
  FileNativePlayPresetStore,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { afterEach, expect, test } from "vitest";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type {
  ObjectPreferenceChange,
  ObjectPreferencesView,
  ObjectTarget,
} from "../../src/protocol/objectPreferences.ts";
import type {
  ContentTreeFile,
  V1PlayCallChainView,
  V1PlayContextReadingView,
  V1PlayTimelinePage,
  V1Request,
  V1SettingImprovementView,
  V1WorldRevisionView,
} from "../../src/protocol/v1.ts";
import type {
  FileNativePlayPresetLibrary,
  FileNativePlayPresetView,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import type {
  PromptCompilation,
  PromptPreview,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  readObjectPreferences,
  writeObjectPreferences,
} from "../../src/runtime/config/ObjectPreferencesFile.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("creation copies P and its play switch, follows the workspace model, and saves later choices independently", async () => {
  const fixture = await setup();
  const { target, p, q, config, choose, createWorld, send, calls } = fixture;
  expect(await config(target)).toMatchObject({
    preset: {
      source: "fallback",
      id: builtinOrchestrationId("interactive-fiction"),
    },
    connection: { source: "workspace", id: null },
  });
  await choose(target, { kind: "preset", id: p.id });
  await choose(target, promptSwitch(p, false));
  const a = await createWorld("a");
  await choose(target, { kind: "preset", id: q.id });
  const b = await createWorld("b");
  expect(calls).toHaveLength(0);
  expect(await config(a)).toMatchObject({
    preset: { id: p.id, name: p.name, source: "local" },
    connection: { source: "workspace" },
  });
  expect(monologue(await config(a))).toMatchObject({
    enabled: false,
    local: false,
  });
  expect(await config(b)).toMatchObject({
    preset: { id: q.id, source: "local" },
  });
  expect(monologue(await config(b))).toMatchObject({
    enabled: true,
    local: null,
  });
  const first = await fixture.connection("first");
  const second = await fixture.connection("second");
  await send({ type: "model.select", connectionId: first });
  await choose(a, { kind: "connection", id: second });
  await choose(a, { kind: "preset", id: q.id });
  await choose(a, promptSwitch(q, false));
  await fixture.reopen();
  expect(await config(a)).toMatchObject({
    preset: { id: q.id, name: q.name, source: "local" },
    connection: {
      id: second,
      name: "second",
      source: "local",
      available: true,
    },
  });
  expect(monologue(await config(a))).toMatchObject({
    enabled: false,
    local: false,
  });
  for (const object of [b, target]) {
    expect(await config(object)).toMatchObject({
      preset: { id: q.id, source: "local" },
      connection: {
        id: first,
        name: "first",
        source: "workspace",
        available: true,
      },
    });
    expect(monologue(await config(object))).toMatchObject({
      enabled: true,
      local: null,
    });
  }
  await send({ type: "model.select", connectionId: second });
  expect((await config(b)).connection).toMatchObject({
    id: second,
    source: "workspace",
  });
  await choose(a, { kind: "preset", id: p.id });
  expect(
    (await config(a)).prompts.play.find(
      ({ entry }) => entry === "entry:monologue",
    )?.local,
  ).toBeNull();
});

test("shared applied bodies, local prompt identity, required entries, exclusive groups, and gameplay govern real play", async () => {
  const {
    choose,
    target,
    p,
    q,
    createWorld,
    connection,
    start,
    send,
    calls,
    config,
  } = await setup();
  await connection("same");
  await choose(target, { kind: "preset", id: p.id });
  const a = await createWorld("a");
  const b = await createWorld("b");
  await choose(a, promptSwitch(p, false));
  await start(a, "a-1");
  await start(b, "b-1");
  expect(calls[0]?.body).not.toContain("P INNER MONOLOGUE");
  expect(calls[1]?.body).toContain("P INNER MONOLOGUE");
  await send({
    type: "play.save",
    presetId: p.id,
    name: p.name,
    files: p.files,
    structure: {
      ...p.structure,
      playPrompts: p.structure!.playPrompts!.map((entry) =>
        entry.kind === "user" && entry.id === "monologue"
          ? { ...entry, body: "P APPLIED REVISION" }
          : entry,
      ),
    },
  });
  await send({ type: "play.apply", presetId: p.id });
  await start(a, "a-2");
  await start(b, "b-2");
  expect(calls[2]?.body).not.toContain("P APPLIED REVISION");
  expect(calls[3]?.body).toContain("P APPLIED REVISION");
  await choose(a, { kind: "preset", id: q.id });
  await start(a, "a-3");
  expect(calls[4]?.body).toContain("Q INNER MONOLOGUE");
  await choose(a, { kind: "preset", id: p.id });
  expect(
    (await config(a)).prompts.play.find(
      ({ entry }) => entry === "entry:monologue",
    )?.local,
  ).toBeNull();
  await choose(a, promptSwitch(p, null));
  await expect(
    choose(a, { ...promptSwitch(p, false), entry: "builtin:play.mechanics" }),
  ).rejects.toThrow(/cannot be switched/u);
  await choose(a, {
    ...promptSwitch(p, true),
    entry: "builtin:play.agency-strict",
  });
  await choose(a, {
    ...promptSwitch(p, true),
    entry: "builtin:play.agency-open",
  });
  await choose(a, { ...promptSwitch(p, true), entry: "entry:tabletop-only" });
  const { prompts } = await config(a);
  expect(
    prompts.play
      .filter(
        ({ entry, enabled }) =>
          entry.startsWith("builtin:play.agency-") && enabled,
      )
      .map(({ entry }) => entry),
  ).toEqual(["builtin:play.agency-open"]);
  expect(
    prompts.play.find(({ entry }) => entry === "entry:tabletop-only"),
  ).toMatchObject({ local: true, applies: false, enabled: false });
  await start(a, "a-4");
  expect(calls[5]?.body).toContain("P APPLIED REVISION");
  expect(calls[5]?.body).not.toContain("TABLETOP FIXTURE ONLY");
});

test("object-bound previews and production setting, play, and revision dispatch use the same effective prompts and model", async () => {
  const {
    choose,
    config,
    target,
    p,
    q,
    createWorld,
    connection,
    start,
    send,
    calls,
  } = await setup();
  const local = await connection("local");
  await connection("default");
  await choose(target, { kind: "preset", id: p.id });
  await choose(target, { kind: "connection", id: local });
  await choose(target, promptSwitch(p, false));
  const world = await createWorld("preview");
  await choose(world, { kind: "preset", id: q.id });
  await choose(world, { kind: "connection", id: null });
  await choose(world, {
    ...promptSwitch(q, false),
    surface: "author",
    entry: "entry:author-extra",
  });
  const modelMarker = (name: string) =>
    name.toUpperCase() + " CONNECTION PROMPT";
  const packagePlay = await send<
    PromptPreview & { wireRequest: { body: unknown } }
  >({
    type: "prompt.preview",
    packageId: target.id,
    playerInput: "Inspect the opening.",
  });
  expect(packagePlay.diagnosticBinding.playPresetId).toBe(p.id);
  expect(JSON.stringify(packagePlay.wireRequest.body)).toContain(
    modelMarker("local"),
  );
  expect(JSON.stringify(packagePlay.wireRequest.body)).not.toContain(
    "P INNER MONOLOGUE",
  );
  const settingPreview = await send<PromptCompilation>({
    type: "setting-improvement.preview",
    packageId: target.id,
  });
  const setting = await send<V1SettingImprovementView>({
    type: "setting-improvement.message",
    packageId: target.id,
    requestId: "setting",
    message: "Check the package.",
    continuation: { kind: "fresh_context" },
  });
  expect(setting.runStatus).toBe("ready");
  const settingBody = settingPreview.logicalMessages
    .map(({ markdown }) => markdown)
    .join("\n");
  for (const content of [settingBody, calls[0]!.body]) {
    expect(content).toContain("P AUTHOR RULE");
    expect(content).toContain(modelMarker("local"));
    expect(content.split(modelMarker("local"))).toHaveLength(2);
    expect(content).not.toContain("P INNER MONOLOGUE");
  }
  expect(calls[0]?.url).toContain("local.provider.invalid");
  await choose(target, promptSwitch(p, null));
  const reference = await send<PromptCompilation>({
    type: "setting-improvement.preview",
    packageId: target.id,
  });
  expect(JSON.stringify(reference.logicalMessages)).toContain(
    "P INNER MONOLOGUE",
  );

  const worldPreview = await send<V1PlayContextReadingView>({
    type: "world.play-context.read",
    worldId: world.id,
  });
  const playBody = JSON.stringify(
    worldPreview.nextFreshContext?.preview.compilation.logicalMessages,
  );
  await start(world, "played");
  for (const content of [playBody, calls[1]!.body]) {
    expect(content).toContain("Q INNER MONOLOGUE");
    expect(content).toContain(modelMarker("default"));
  }
  const revisionPreview = await send<PromptCompilation>({
    type: "world.revision.preview",
    worldId: world.id,
  });
  const revision = await send<V1WorldRevisionView>({
    type: "world.revision.message",
    worldId: world.id,
    requestId: "revision",
    message: "Check the world.",
    continuation: { kind: "fresh_context" },
  });
  expect(revision.runStatus).toBe("ready");
  for (const content of [
    JSON.stringify(revisionPreview.logicalMessages),
    calls[2]!.body,
  ]) {
    expect(content).toContain("Q INNER MONOLOGUE");
    expect(content).toContain(modelMarker("default"));
    expect(content).not.toContain("Q AUTHOR RULE");
  }
  expect(
    calls.slice(1).every(({ url }) => url.includes("default.provider.invalid")),
  ).toBe(true);
  expect((await config(world)).connection.source).toBe("workspace");
});

test("an in-flight tool loop keeps its route while a cold manual retry uses the current connection and saved prompt", async () => {
  const fixture = await setup();
  const { target, p, q, choose, createWorld, connection, start, send, calls } =
    fixture;
  const first = await connection("first");
  const second = await connection("second");
  const otherProtocol = await connection("different", "anthropic_messages");
  await send({ type: "model.select", connectionId: second });
  await choose(target, { kind: "connection", id: first });
  await choose(target, { kind: "preset", id: p.id });
  const world = await createWorld("retry");
  fixture.onSend(async (count) => {
    if (count === 1) {
      await choose(world, promptSwitch(p, false));
      await choose(world, { kind: "preset", id: q.id });
      await choose(world, { kind: "connection", id: second });
      return tool();
    }
    if (count === 2) return reply("Partial response", "length");
    return reply();
  });
  const interrupted = await start(world, "frozen");
  expect(interrupted).toMatchObject({ status: "interrupted", canRetry: true });
  expect(
    calls
      .slice(0, 2)
      .every(
        ({ body, url }) =>
          body.includes("P INNER MONOLOGUE") &&
          body.includes("FIRST CONNECTION PROMPT") &&
          url.includes("first.provider.invalid"),
      ),
  ).toBe(true);
  await fixture.reopen();
  const append = (exchangeId: string, playerText: string) =>
    send<V1PlayCallChainView>({
      type: "play.chain.append",
      worldId: world.id,
      chainId: interrupted.chainId,
      exchangeId,
      playerText,
    });
  expect(await append("retry", "")).toMatchObject({ status: "ready" });
  expect(calls[2]?.url).toContain("second.provider.invalid");
  expect(calls[2]?.body).toContain("P INNER MONOLOGUE");
  expect(calls[2]?.body).toContain("FIRST CONNECTION PROMPT");
  expect(
    (
      JSON.parse(calls[2]!.body) as { messages: { role: string }[] }
    ).messages.filter((item: { role: string }) => item.role === "tool"),
  ).toEqual(
    (
      JSON.parse(calls[1]!.body) as { messages: { role: string }[] }
    ).messages.filter((item: { role: string }) => item.role === "tool"),
  );
  await append("next", "Read my next action.");
  expect(calls[3]?.url).toContain("second.provider.invalid");
  expect(calls[3]?.body).toContain("SECOND CONNECTION PROMPT");
  expect(calls[3]?.body).toContain("Q INNER MONOLOGUE");
  expect(calls[3]?.body).not.toContain("P INNER MONOLOGUE");
  await choose(world, { kind: "connection", id: otherProtocol });
  await expect(
    append("mismatch", "This must be blocked."),
  ).rejects.toMatchObject({ code: "model_protocol_mismatch" });
  await send({ type: "model.delete", connectionId: otherProtocol });
  expect((await fixture.config(world)).connection).toMatchObject({
    source: "local",
    name: null,
    available: false,
  });
  await expect(start(world, "missing")).rejects.toThrow(
    /specified model connection.*missing/u,
  );
  expect(calls).toHaveLength(4);
  await choose(world, { kind: "connection", id: null });
  expect(await start(world, "fresh")).toMatchObject({ status: "ready" });
});

test.each(["setting", "revision"] as const)(
  "%s retries saved authoring input on the current connection after a cold reopen",
  async (surface) => {
    const fixture = await setup();
    const { target, p, q, createWorld, choose, connection, calls, send } =
      fixture;
    const first = await connection("first");
    const second = await connection("second");
    await choose(target, { kind: "preset", id: p.id });
    await choose(target, { kind: "connection", id: first });
    const object =
      surface === "setting" ? target : await createWorld("author-retry");
    const dispatch = (
      requestId: string,
      continuation:
        | { kind: "fresh_context" }
        | { kind: "continue_context"; sessionId: string },
    ) =>
      send<V1SettingImprovementView | V1WorldRevisionView>(
        surface === "setting"
          ? {
              type: "setting-improvement.message",
              packageId: object.id,
              message: requestId,
              requestId,
              continuation,
            }
          : {
              type: "world.revision.message",
              worldId: object.id,
              message: requestId,
              requestId,
              continuation,
            },
      );
    fixture.onSend(async (count) => {
      if (count !== 1) return reply();
      await choose(object, { kind: "connection", id: second });
      await choose(object, { kind: "preset", id: q.id });
      return reply("Interrupted authoring", "length");
    });
    const interrupted = await dispatch("author-send", {
      kind: "fresh_context",
    });
    expect(interrupted).toMatchObject({
      runStatus: "interrupted",
      canRetry: true,
    });
    expect(calls[0]?.url).toContain("first.provider.invalid");
    expect(calls[0]?.body).toContain("P AUTHOR RULE");
    await fixture.reopen();
    const { sessionId } = interrupted;
    const resumed = await send<V1SettingImprovementView | V1WorldRevisionView>(
      surface === "setting"
        ? {
            type: "setting-improvement.resume",
            packageId: object.id,
            sessionId,
            requestId: "author-retry",
          }
        : {
            type: "world.revision.resume",
            worldId: object.id,
            sessionId,
            requestId: "author-retry",
          },
    );
    expect(resumed.runStatus).toBe("ready");
    expect(calls[1]?.url).toContain("second.provider.invalid");
    expect(calls[1]?.body).toContain("P AUTHOR RULE");
    expect(calls[1]?.body).not.toContain("Q AUTHOR RULE");
    await dispatch("new-author-send", { kind: "continue_context", sessionId });
    expect(calls[2]?.url).toContain("second.provider.invalid");
    expect(calls[2]?.body).toContain("Q AUTHOR RULE");
    expect(calls[2]?.body).not.toContain("P AUTHOR RULE");
  },
);

test.each([
  ["play", false],
  ["play", true],
  ["setting", false],
  ["setting", true],
  ["revision", false],
  ["revision", true],
  ["orchestration", false],
] as const)(
  "%s manual retry follows the current effective connection (object override: %s) after the old one is deleted",
  async (surface, local) => {
    const f = await setup();
    const first = await f.connection("first");
    const second = await f.connection("second", "chat_completions", 777);
    const fallback = await f.connection("fallback");
    const incompatible = await f.connection(
      "incompatible",
      "anthropic_messages",
    );
    await f.send({ type: "model.select", connectionId: first });
    const object =
      surface === "setting" ? f.target : await f.createWorld("retry-effective");
    type View =
      | V1PlayCallChainView
      | V1SettingImprovementView
      | V1WorldRevisionView
      | V1OrchestrationView;
    const dispatch = () =>
      surface === "play"
        ? f.start(object, "failed")
        : f.send<View>(
            surface === "setting"
              ? {
                  type: "setting-improvement.message",
                  packageId: object.id,
                  requestId: "failed",
                  message: "Preserve this failed input",
                  continuation: { kind: "fresh_context" },
                }
              : surface === "revision"
                ? {
                    type: "world.revision.message",
                    worldId: object.id,
                    requestId: "failed",
                    message: "Preserve this failed input",
                    continuation: { kind: "fresh_context" },
                  }
                : {
                    type: "orchestration.message",
                    presetId: f.q.id,
                    expectedRevision: f.q.revision,
                    surface: "playPrompts",
                    requestId: "failed",
                    message: "Preserve this failed input",
                    continuation: { kind: "fresh_context" },
                  },
          );
    const toolName =
      surface === "play"
        ? "state_list"
        : surface === "setting"
          ? "setting_list"
          : surface === "revision"
            ? "world_revision_list"
            : "orchestration_list";
    f.onSend(async (count) => {
      if (count === 1) return tool(toolName, "settled-on-a");
      if (count === 2) return reply("Interrupted", "length");
      if (count === 3) {
        await f.send({ type: "model.select", connectionId: fallback });
        if (local) await f.choose(object, { kind: "connection", id: fallback });
        return tool(toolName, "settled-on-b");
      }
      return reply();
    });
    const failed = await dispatch();
    expect(failed.canRetry).toBe(true);
    // Object overrides beat the workspace default; orchestration uses that default.
    await f.send({
      type: "model.select",
      connectionId: !local ? second : fallback,
    });
    if (local) await f.choose(object, { kind: "connection", id: second });
    await f.send({ type: "model.delete", connectionId: first });
    await f.reopen();
    const resume = (): Promise<View> => {
      if (surface === "play")
        return f.send({
          type: "play.chain.append",
          worldId: object.id,
          chainId: (failed as V1PlayCallChainView).chainId,
          exchangeId: "retry",
          playerText: "",
        });
      const sessionId = (failed as V1SettingImprovementView).sessionId;
      return f.send(
        surface === "setting"
          ? {
              type: "setting-improvement.resume",
              packageId: object.id,
              sessionId,
              requestId: "retry",
            }
          : surface === "revision"
            ? {
                type: "world.revision.resume",
                worldId: object.id,
                sessionId,
                requestId: "retry",
              }
            : {
                type: "orchestration.resume",
                presetId: f.q.id,
                sessionId,
                requestId: "retry",
              },
      );
    };
    await f.send({ type: "model.select", connectionId: incompatible });
    if (local) await f.choose(object, { kind: "connection", id: incompatible });
    await expect(resume()).rejects.toMatchObject({
      code: "model_protocol_mismatch",
    });
    expect(f.calls).toHaveLength(2);
    await f.send({
      type: "model.select",
      connectionId: !local ? second : fallback,
    });
    if (local) await f.choose(object, { kind: "connection", id: second });
    const recovered = await resume();
    expect("status" in recovered ? recovered.status : recovered.runStatus).toBe(
      "ready",
    );
    expect(f.calls).toHaveLength(4);
    expect(f.calls[0]?.url).toContain("first.provider.invalid");
    expect(f.calls[1]?.url).toContain("first.provider.invalid");
    expect(f.calls[2]?.url).toContain("second.provider.invalid");
    expect(f.calls[3]?.url).toContain("second.provider.invalid");
    expect(JSON.parse(f.calls[2]!.body)).toMatchObject({
      model: "second-model",
      max_tokens: 777,
    });
    expect(JSON.parse(f.calls[3]!.body)).toMatchObject({
      model: "second-model",
      max_tokens: 777,
    });
    expect(f.calls[2]?.body).toContain(
      surface === "play" ? "I check the scene." : "Preserve this failed input",
    );
    expect(f.calls[2]?.body).toContain("FIRST CONNECTION PROMPT");
    const settledTools = (index: number) =>
      (
        JSON.parse(f.calls[index]!.body) as {
          messages: { role: string; tool_call_id?: string }[];
        }
      ).messages.filter(({ role }) => role === "tool");
    expect(settledTools(2)).toEqual(settledTools(1));
    expect(
      settledTools(2).some(
        ({ tool_call_id }) => tool_call_id === "settled-on-a",
      ),
    ).toBe(true);
    expect(
      f.calls.filter(({ url }) => url.includes("first.provider.invalid")),
    ).toHaveLength(2);
    await f.reopen();
  },
);

test("missing applied orchestration blocks normal sends and previews but keeps a saved retry and allows restoring defaults", async () => {
  const fixture = await setup();
  const {
    target,
    p,
    choose,
    createWorld,
    connection,
    start,
    send,
    calls,
    config,
  } = fixture;
  await connection("first");
  await choose(target, { kind: "preset", id: p.id });
  const world = await createWorld("disabled");
  fixture.onSend((count) =>
    count === 1 ? reply("Interrupted result", "length") : reply(),
  );
  const interrupted = await start(world, "interrupted");
  expect(interrupted.canRetry).toBe(true);
  await send({ type: "play.delete", presetId: p.id });
  await fixture.reopen();
  expect((await config(world)).preset).toMatchObject({
    source: "local",
    name: null,
    revision: null,
  });
  await expect(choose(world, { kind: "preset", id: p.id })).rejects.toThrow(
    /unavailable/u,
  );
  await expect(start(world, "blocked")).rejects.toThrow(
    /specified orchestration.*missing/u,
  );
  await expect(
    send({
      type: "prompt.preview",
      packageId: target.id,
      playerInput: "Inspect.",
    }),
  ).rejects.toThrow(/specified orchestration.*missing/u);
  await expect(
    send({ type: "world.play-context.read", worldId: world.id }),
  ).rejects.toThrow(/specified orchestration.*missing/u);
  expect(calls).toHaveLength(1);
  await send<V1PlayCallChainView>({
    type: "play.chain.append",
    worldId: world.id,
    chainId: interrupted.chainId,
    exchangeId: "frozen-retry",
    playerText: "",
  });
  expect(calls[1]).toEqual(calls[0]);
  await choose(world, { kind: "preset", id: null });
  expect((await config(world)).preset).toMatchObject({
    source: "local",
    id: builtinOrchestrationId("interactive-fiction"),
  });
  await start(world, "restored");
  expect(calls[2]?.body).not.toContain("P INNER MONOLOGUE");
  expect(calls[2]?.body).not.toContain("Q INNER MONOLOGUE");
});

test("no-connection worlds can read their opening and portable exports start with local defaults on import", async () => {
  const {
    target,
    p,
    choose,
    createWorld,
    connection,
    start,
    send,
    config,
    calls,
    archiveRoundTrip,
  } = await setup();
  const world = await createWorld("legacy");
  const timeline = await send<V1PlayTimelinePage>({
    type: "play.timeline.page",
    worldId: world.id,
    limit: 40,
  });
  expect(timeline.items.find(({ kind }) => kind === "genesis")).toMatchObject({
    role: "narrator",
  });
  expect(calls).toHaveLength(0);
  const id = await connection("workspace");
  await start(world, "legacy-default");
  expect(calls[0]?.body).toContain("WORKSPACE CONNECTION PROMPT");
  for (const object of [target, world]) {
    await choose(object, { kind: "preset", id: p.id });
    await choose(object, { kind: "connection", id });
    await choose(object, promptSwitch(p, false));
  }
  const { base64 } = await send<{ base64: string }>({
    type: "content.export",
    packageId: target.id,
  });
  const { localId } = await send<{ localId: string }>({
    type: "content.import",
    archiveBase64: base64,
  });
  const archived = await archiveRoundTrip(world.id);
  for (const object of [
    { kind: "package" as const, id: localId },
    { kind: "world" as const, id: archived },
  ]) {
    const view = await config(object);
    expect(view).toMatchObject({
      preset: {
        source: object.kind === "package" ? "fallback" : "local",
        id: builtinOrchestrationId("interactive-fiction"),
      },
      connection: { source: "workspace" },
    });
    expect(
      [...view.prompts.play, ...view.prompts.author].every(
        ({ local }) => local === null,
      ),
    ).toBe(true);
  }
});

test("portable recommendations bind two independent worlds before model setup", async () => {
  const f = await setup();
  const { send, config, choose, calls } = f;
  const fiction = builtinOrchestrationId("interactive-fiction");
  const tabletop = builtinOrchestrationId("tabletop-host");
  const importRecommendedPackage = async (templateKey: string) => {
    const { localId } = await send<{ localId: string }>({
      type: "content.create",
    });
    await send({
      type: "content.orchestration.set",
      packageId: localId,
      templateKey,
    });
    const { base64 } = await send<{ base64: string }>({
      type: "content.export",
      packageId: localId,
    });
    const imported = await send<{ localId: string }>({
      type: "content.import",
      archiveBase64: base64,
    });
    return { kind: "package" as const, id: imported.localId };
  };
  const a = await importRecommendedPackage("interactive-fiction");
  const b = await importRecommendedPackage("tabletop-host");
  expect((await config(a)).preset).toMatchObject({
    source: "recommendation",
    id: fiction,
  });
  expect((await config(b)).preset).toMatchObject({
    source: "recommendation",
    id: tabletop,
  });
  const switchable = (await config(a)).prompts.play.find(
    ({ entry, required, enabled, applies }) =>
      entry.startsWith("builtin:") && !required && enabled && applies,
  )!;
  expect(switchable).toBeDefined();
  await choose(a, {
    kind: "prompt",
    presetId: fiction,
    surface: "play",
    entry: switchable.entry,
    enabled: false,
  });
  const create = async (target: ObjectTarget, operationId: string) => {
    const created = await send<{ world: { worldId: string } }>({
      type: "world.create",
      packageId: target.id,
      operationId,
    });
    return { kind: "world" as const, id: created.world.worldId };
  };
  const worldA = await create(a, "a-no-model");
  const worldB = await create(b, "b-no-model");
  const raw = (target: ObjectTarget) =>
    readObjectPreferences(
      join(f.root, "data", "worlds-file-native", target.id),
    );
  expect(await raw(worldA)).toMatchObject({ presetId: fiction });
  expect(await raw(worldB)).toMatchObject({ presetId: tabletop });
  expect(
    (await config(worldA)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    ),
  ).toMatchObject({ enabled: false, local: false });
  expect(
    (await config(worldB)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    )?.local,
  ).toBeNull();
  expect(calls).toHaveLength(0);
  await send({
    type: "content.orchestration.set",
    packageId: a.id,
    templateKey: "tabletop-host",
  });
  await choose(worldA, {
    kind: "prompt",
    presetId: fiction,
    surface: "play",
    entry: switchable.entry,
    enabled: true,
  });
  await f.reopen();
  expect((await config(a)).preset.id).toBe(tabletop);
  expect((await config(worldA)).preset).toMatchObject({
    id: fiction,
    source: "local",
  });
  expect((await config(worldB)).preset).toMatchObject({
    id: tabletop,
    source: "local",
  });
  expect(
    (await config(worldB)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    )?.local,
  ).toBeNull();
  expect(
    (await config(worldA)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    ),
  ).toMatchObject({ enabled: true, local: true });
  const derived = await send<{ world: { worldId: string } }>({
    type: "world.derive",
    operationId: "derive-world-a",
    sourceWorldId: worldA.id,
    sourceHead: "genesis",
  });
  const fork = { kind: "world" as const, id: derived.world.worldId };
  expect((await config(fork)).preset).toMatchObject({
    id: fiction,
    source: "local",
  });
  expect(
    (await config(fork)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    ),
  ).toMatchObject({ local: true });
  await choose(fork, {
    kind: "prompt",
    presetId: fiction,
    surface: "play",
    entry: switchable.entry,
    enabled: false,
  });
  expect(
    (await config(worldA)).prompts.play.find(
      ({ entry }) => entry === switchable.entry,
    ),
  ).toMatchObject({ local: true });
  await f.connection("same");
  for (const target of [a, b]) {
    const preview = await send<PromptPreview>({
      type: "prompt.preview",
      packageId: target.id,
      playerInput: "Look around.",
    });
    expect(preview.diagnosticBinding.playPresetId).toBe(tabletop);
    expect(JSON.stringify(preview.compilation.logicalMessages)).not.toContain(
      "control/orchestration.yaml",
    );
    expect(
      JSON.stringify(
        (
          await send<PromptCompilation>({
            type: "setting-improvement.preview",
            packageId: target.id,
          })
        ).logicalMessages,
      ),
    ).not.toContain("control/orchestration.yaml");
  }
  for (const [target, expected] of [
    [worldA, fiction],
    [worldB, tabletop],
  ] as const) {
    const preview = await send<V1PlayContextReadingView>({
      type: "world.play-context.read",
      worldId: target.id,
    });
    expect(preview.nextFreshContext?.preview.diagnosticBinding).toMatchObject({
      playPresetId: expected,
    });
  }
  const archived = await f.archiveRoundTrip(worldB.id);
  expect((await config({ kind: "world", id: archived })).preset).toMatchObject({
    id: tabletop,
    source: "local",
  });
});

test("an unknown portable recommendation visibly falls back and stays portable across world archives", async () => {
  const f = await setup();
  const { send, config, target } = f;
  const { files, treeRevision } = await send<{
    files: ContentTreeFile[];
    treeRevision: string;
  }>({ type: "content.read", packageId: target.id });
  await send({
    type: "content.replace",
    packageId: target.id,
    baseTreeRevision: treeRevision,
    files: [
      ...files,
      {
        path: "control/orchestration.yaml",
        contents: "recommended: future-ensemble\n",
      },
    ],
  });
  const fallback = {
    id: builtinOrchestrationId("interactive-fiction"),
    source: "fallback",
    unknownTemplateKey: "future-ensemble",
  };
  expect((await config(target)).preset).toMatchObject(fallback);
  const world = await f.createWorld("future-key");
  expect((await config(world)).preset).toMatchObject(fallback);
  await f.reopen();
  const archiveId = await f.archiveRoundTrip(world.id);
  expect((await config({ kind: "world", id: archiveId })).preset).toMatchObject(
    fallback,
  );
});

test("reading old unbound worlds does not bind them; normal entry binds the gameplay default once", async () => {
  const f = await setup();
  const world = await f.createWorld("legacy-unbound");
  const root = join(f.root, "data", "worlds-file-native", world.id);
  // The pre-upgrade representation lacked presetId, while retaining other preferences.
  await writeObjectPreferences(root, {});
  await f.reopen();
  const expected = builtinOrchestrationId("interactive-fiction");
  expect((await f.config(world)).preset).toMatchObject({
    id: expected,
    source: "fallback",
  });
  expect((await readObjectPreferences(root)).presetId).toBeUndefined();
  await f.send({ type: "world.read", worldId: world.id });
  expect((await readObjectPreferences(root)).presetId).toBe(expected);
  await f.reopen();
  expect((await f.config(world)).preset).toMatchObject({
    id: expected,
    source: "local",
  });
});

test("binding a world uses the published revision; applying a draft only updates bound worlds", async () => {
  const f = await setup();
  const { p, q, send, choose, config, target } = f;
  await choose(target, { kind: "preset", id: p.id });
  const world = await f.createWorld("applied-binding");
  const read = () => send<FileNativePlayPresetLibrary>({ type: "play.read" });
  expect(await read()).not.toHaveProperty("currentPresetId");
  await send({
    type: "play.save",
    presetId: p.id,
    name: p.name,
    files: p.files,
    structure: {
      ...p.structure,
      playPrompts: p.structure!.playPrompts!.map((entry) =>
        entry.kind === "user" && entry.id === "monologue"
          ? { ...entry, body: "NEW EXPLICITLY APPLIED BODY" }
          : entry,
      ),
    },
  });
  let library = await read();
  let scheme = library.presets.find(({ id }) => id === p.id)!;
  expect(scheme.revision).toBe(p.revision);
  expect(scheme.draft?.revision).toBeDefined();
  const draftRevision = scheme.draft!.revision;
  expect(draftRevision).not.toBe(p.revision);
  await choose(world, { kind: "preset", id: p.id });
  library = await read();
  expect((await config(world)).preset.revision).toBe(p.revision);
  expect(library.presets.find(({ id }) => id === p.id)).toMatchObject({
    revision: p.revision,
    draft: { revision: draftRevision },
  });
  await choose(target, { kind: "preset", id: q.id });
  await send({ type: "play.apply", presetId: p.id });
  library = await read();
  scheme = library.presets.find(({ id }) => id === p.id)!;
  expect((await config(target)).preset.id).toBe(q.id);
  expect(scheme.revision).toBe(draftRevision);
  expect(scheme.draft).toBeUndefined();
  expect((await config(world)).preset).toMatchObject({
    id: p.id,
    revision: draftRevision,
  });
  await f.connection("same");
  await f.start(world, "after-apply");
  expect(f.calls.at(-1)?.body).toContain("NEW EXPLICITLY APPLIED BODY");
});

function monologue(view: ObjectPreferencesView) {
  return view.prompts.play.find(({ entry }) => entry === "entry:monologue");
}

function promptSwitch(
  preset: FileNativePlayPresetView,
  enabled: boolean | null,
) {
  return {
    kind: "prompt" as const,
    presetId: preset.id,
    surface: "play" as const,
    entry: "entry:monologue",
    enabled,
  };
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "narraeon-object-preferences-"));
  roots.push(root);
  const calls: { url: string; body: string }[] = [];
  let respond: (count: number) => Response | Promise<Response> = () => reply();
  let runtime: V1Runtime;
  async function reopen() {
    runtime = new V1Runtime({
      dataRoot: join(root, "data"),
      configRoot: join(root, "config"),
      modelFetch: async (url, request) => {
        if (typeof request?.body !== "string")
          throw new Error("Fixture expects a JSON request body");
        calls.push({
          url: url instanceof Request ? url.url : url.toString(),
          body: request.body,
        });
        return respond(calls.length);
      },
    });
    await runtime.initialize();
  }
  await reopen();
  const send = async <T = unknown>(request: V1Request) =>
    (await runtime.handle(request)).result as T;
  await send({ type: "preferences.save", locale: "en" });
  const { localId } = await send<{ localId: string }>({
    type: "content.create",
    gameplay: fictionGameplay,
  });
  const target = { kind: "package" as const, id: localId };
  async function scheme(name: string): Promise<FileNativePlayPresetView> {
    const { preset } = await send<{ preset: FileNativePlayPresetView }>({
      type: "play.create",
      name,
    });
    const { structure } = preset;
    await send({
      type: "play.save",
      presetId: preset.id,
      name,
      files: preset.files,
      structure: {
        ...structure,
        playPrompts: [
          ...structure!.playPrompts!,
          {
            id: "monologue",
            kind: "user",
            name: "Inner monologue",
            enabled: true,
            body: name + " INNER MONOLOGUE",
          },
          {
            id: "tabletop-only",
            kind: "user",
            name: "Tabletop only",
            enabled: false,
            body: "TABLETOP FIXTURE ONLY",
            gameplay: "tabletop",
          },
        ],
        authorPrompts: [
          ...structure!.authorPrompts!,
          {
            id: "author-extra",
            kind: "user",
            name: "Local author rule",
            enabled: true,
            body: name + " AUTHOR RULE",
          },
        ],
      },
    });
    const applied = await send<{ preset: FileNativePlayPresetView }>({
      type: "play.apply",
      presetId: preset.id,
    });
    return applied.preset;
  }
  const p = await scheme("P");
  const q = await scheme("Q");
  return {
    root,
    calls,
    send,
    target,
    p,
    q,
    reopen,
    onSend: (response: (count: number) => Response | Promise<Response>) => {
      respond = response;
    },
    choose: (object: ObjectTarget, change: ObjectPreferenceChange) =>
      send<ObjectPreferencesView>({
        type: "object-preferences.set",
        target: object,
        change,
      }),
    config: (object: ObjectTarget) =>
      send<ObjectPreferencesView>({
        type: "object-preferences.read",
        target: object,
      }),
    async connection(
      this: void,
      name: string,
      provider: "chat_completions" | "anthropic_messages" = "chat_completions",
      maxOutputTokens = 10_000,
    ) {
      const library = await send<ModelConnectionLibraryView>({
        type: "model.save",
        activate: true,
        connection: {
          name,
          provider,
          presetId: "custom",
          baseUrl: `https://${name}.provider.invalid/v1`,
          apiKey: "test-only",
          modelId: `${name}-model`,
          modelPrompt: name.toUpperCase() + " CONNECTION PROMPT",
          contextWindowTokens: 128_000,
          maxOutputTokens,
        },
      });
      return library.activeConnectionId!;
    },
    async createWorld(this: void, operationId: string) {
      const { world } = await send<{ world: { worldId: string } }>({
        type: "world.create",
        operationId,
        packageId: target.id,
      });
      return { kind: "world" as const, id: world.worldId };
    },
    start: (world: ObjectTarget, chainId: string) =>
      send<V1PlayCallChainView>({
        type: "play.chain.start",
        worldId: world.id,
        chainId,
        exchangeId: chainId,
        playerText: "I check the scene.",
      }),
    async archiveRoundTrip(this: void, worldId: string) {
      const { archiveId } = await send<{ archiveId: string }>({
        type: "world.archive.export",
        worldId,
        operationId: "export",
      });
      const { stream, cleanup } =
        await runtime.worldArchives.download(archiveId);
      try {
        const bytes = await buffer(stream);
        expect(bytes.includes(Buffer.from("local-preferences.json"))).toBe(
          false,
        );
        const { uploadId } = await runtime.worldArchives.upload(
          Readable.from([bytes]),
        );
        const { world } = await send<{ world: { worldId: string } }>({
          type: "world.archive.import",
          uploadId,
          operationId: "import",
        });
        return world.worldId;
      } finally {
        await cleanup();
      }
    },
  };
}

function reply(content = "Fixture response.", finish = "stop") {
  return Response.json({
    choices: [
      { message: { role: "assistant", content }, finish_reason: finish },
    ],
  });
}

function tool(name = "state_list", id = "fixture-tool") {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name, arguments: "{}" },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
  });
}

test("member selection is one atomic delta; removed members stay removed from unopened objects", async () => {
  const f = await setup();
  const { target, p, q, choose, config, send } = f;
  const A = "builtin:play.agency-default",
    B = "builtin:play.agency-open";
  const select = (selection: string | false | null) => ({
    kind: "prompt-group" as const,
    presetId: p.id,
    surface: "play" as const,
    group: "agency" as const,
    selection,
  });
  const raw = (object: ObjectTarget) =>
    readObjectPreferences(
      object.kind === "world"
        ? join(f.root, "data", "worlds-file-native", object.id)
        : join(f.root, "data", "content", "packages", object.id),
    );
  await choose(target, { kind: "preset", id: p.id });
  const a = await f.createWorld("a-members");
  const b = await f.createWorld("b-members");
  await choose(a, select(B));
  await choose(target, select(B));
  await choose(a, {
    kind: "prompt",
    presetId: p.id,
    surface: "play",
    entry: A,
    enabled: false,
  });
  await choose(target, {
    kind: "prompt",
    presetId: p.id,
    surface: "play",
    entry: A,
    enabled: false,
  });
  expect((await raw(a)).promptOverride?.switches).toEqual([
    { surface: "play", entry: B, enabled: true },
  ]);
  expect((await raw(target)).promptOverride?.switches).toEqual([
    { surface: "play", entry: B, enabled: true },
  ]);
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === A),
  ).toMatchObject({ defaultEnabled: true, local: null, enabled: false });
  expect(
    (await config(b)).prompts.play.find(({ entry }) => entry === A),
  ).toMatchObject({ defaultEnabled: true, local: null, enabled: true });
  const current = p.structure!;
  const removed = {
    ...current,
    playPrompts: current.playPrompts!.filter(
      ({ id }) => id !== "play.agency-open",
    ),
  };
  await send({
    type: "play.save",
    presetId: p.id,
    name: p.name,
    files: p.files,
    structure: removed,
  });
  // Objects use the applied revision, not this draft.
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === B)?.enabled,
  ).toBe(true);
  const { preset } = await send<{ preset: FileNativePlayPresetView }>({
    type: "play.apply",
    presetId: p.id,
  });
  expect((await raw(a)).promptOverride).toBeUndefined();
  expect((await raw(target)).promptOverride).toBeUndefined();
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === A),
  ).toMatchObject({ enabled: true, local: null });
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === B),
  ).toBeUndefined();
  await expect(choose(a, select(B))).rejects.toThrow(
    /not in the orchestration/,
  );
  await send({
    type: "play.save",
    presetId: p.id,
    name: p.name,
    files: preset.files,
    structure: { ...current },
  });
  await send({ type: "play.apply", presetId: p.id });
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === B),
  ).toMatchObject({ local: null, enabled: false });
  expect(
    (await config(target)).prompts.play.find(({ entry }) => entry === B),
  ).toMatchObject({ local: null, enabled: false });
  const none = await choose(a, select(false));
  const choices = none.prompts.play.filter(({ group }) => group === "agency");
  expect(choices.length).toBeGreaterThan(1);
  expect(
    choices.every(({ local, enabled }) => local === false && !enabled),
  ).toBe(true);
  expect((await raw(a)).promptOverride?.switches).toHaveLength(choices.length);
  await choose(a, select(null));
  expect((await raw(a)).promptOverride).toBeUndefined();
  await choose(a, select(B));
  await choose(a, { kind: "preset", id: q.id });
  await choose(a, { kind: "preset", id: p.id });
  expect((await raw(a)).promptOverride).toBeUndefined();
  expect(
    (await config(a)).prompts.play.find(({ entry }) => entry === A)?.enabled,
  ).toBe(true);
});

test("a model prompt is optional in v2; order and real runtime messages follow the selected scheme", async () => {
  const f = await setup();
  const { p, target, choose, send } = f;
  await f.connection("explicit-members");
  await choose(target, { kind: "preset", id: p.id });
  const w = await f.createWorld("without-model-slot");
  const structure = p.structure!;
  const revised = {
    ...structure,
    playPrompts: structure.playPrompts!.filter(
      ({ id }) => id !== "play.model-prompt",
    ),
    authorPrompts: structure.authorPrompts!.filter(
      ({ id }) => id !== "author.model-prompt",
    ),
  };
  await send({
    type: "play.save",
    presetId: p.id,
    name: p.name,
    files: p.files,
    structure: revised,
  });
  await send({ type: "play.apply", presetId: p.id });
  await f.start(w, "ordinary");
  expect(f.calls.at(-1)?.body).not.toContain(
    "EXPLICIT-MEMBERS CONNECTION PROMPT",
  );
  const config = await f.config(w);
  expect(
    config.prompts.play.some(
      ({ entry }) => entry === "builtin:play.model-prompt",
    ),
  ).toBe(false);
  expect(
    config.prompts.play.find(({ entry }) => entry === "builtin:play.mechanics"),
  ).toMatchObject({ enabled: true, required: true });
  const preview = await send<PromptCompilation>({
    type: "setting-improvement.preview",
    packageId: target.id,
  });
  expect(JSON.stringify(preview.provider)).not.toContain(
    "EXPLICIT-MEMBERS CONNECTION PROMPT",
  );
});

test("changing a recommendation resets package deltas without touching existing worlds", async () => {
  const f = await setup();
  const fiction = builtinOrchestrationId("interactive-fiction");
  const A = "builtin:play.agency-default";
  await f.send({
    type: "content.orchestration.set",
    packageId: f.target.id,
    templateKey: "interactive-fiction",
  });
  await f.choose(f.target, {
    kind: "prompt",
    surface: "play",
    presetId: fiction,
    entry: A,
    enabled: false,
  });
  const world = await f.createWorld("recommendation-local");
  await f.send({
    type: "content.orchestration.set",
    packageId: f.target.id,
    templateKey: "tabletop-host",
  });
  await f.send({
    type: "content.orchestration.set",
    packageId: f.target.id,
    templateKey: "interactive-fiction",
  });
  expect(
    (await f.config(f.target)).prompts.play.find(({ entry }) => entry === A)
      ?.local,
  ).toBeNull();
  expect(
    (await f.config(world)).prompts.play.find(({ entry }) => entry === A)
      ?.local,
  ).toBe(false);
});

test("legacy active and draft overlays migrate once, preserving meaningful local use but not all catalog defaults", async () => {
  const f = await setup();
  const { target, p, q, choose, config } = f;
  await choose(target, { kind: "preset", id: p.id });
  const world = await f.createWorld("legacy-members");
  const rawLibraryPath = join(
    f.root,
    "config",
    "file-native-orchestrations.json",
  );
  const stored = JSON.parse(await readFile(rawLibraryPath, "utf8")) as {
    schemaVersion: number;
    currentOrchestrationId?: string;
    orchestrations: {
      id: string;
      enabled?: boolean;
      currentRevision: string;
      revisions: Record<string, Record<string, string>>;
    }[];
  };
  const rawPreset = stored.orchestrations.find(({ id }) => id === p.id)!;
  const legacyFiles = { ...p.files };
  const manifest = parseDocument(legacyFiles["orchestration.yaml"]!);
  manifest.set("format", "narraeon.orchestration/v1");
  manifest.set("playPrompts", {
    entries: [
      {
        kind: "user",
        id: "old-rule",
        body: "OLD AUTHOR RULE",
        name: "Legacy rule",
        enabled: true,
      },
    ],
    overrides: [
      {
        builtin: "play.style-intimate",
        turnGuide: "explicit disabled customization",
      },
    ],
  });
  manifest.set("authorPrompts", {});
  legacyFiles["orchestration.yaml"] = manifest.toString();
  expect(parsePlayPresetFiles(legacyFiles).kind).toBe("valid");
  const oldRevision = revisionForPlayPresetFiles(legacyFiles);
  manifest.set("playPrompts", {
    entries: [
      {
        kind: "user",
        id: "old-rule",
        body: "DRAFT AUTHOR RULE",
        name: "Legacy rule",
        enabled: true,
      },
    ],
  });
  const draftFiles = {
    ...legacyFiles,
    "orchestration.yaml": manifest.toString(),
  };
  const draftRevision = revisionForPlayPresetFiles(draftFiles);
  Object.assign(rawPreset, {
    currentRevision: oldRevision,
    draftRevision,
    enabled: false,
    revisions: { [oldRevision]: legacyFiles, [draftRevision]: draftFiles },
  });
  stored.schemaVersion = 1;
  stored.currentOrchestrationId = q.id;
  for (const entry of stored.orchestrations) entry.enabled ??= true;
  await writeFile(rawLibraryPath, JSON.stringify(stored));
  const oldWorldRoot = join(f.root, "data", "worlds-file-native", world.id);
  await writeFile(
    join(oldWorldRoot, "local-preferences.json"),
    JSON.stringify({
      schemaVersion: 1,
      presetId: p.id,
      prompts: [
        {
          presetId: p.id,
          switches: [
            {
              surface: "play",
              entry: "builtin:play.agency-default",
              enabled: false,
            },
            {
              surface: "play",
              entry: "builtin:play.agency-open",
              enabled: true,
            },
            {
              surface: "play",
              entry: "builtin:play.style-noir",
              enabled: true,
            },
          ],
        },
        {
          presetId: q.id,
          switches: [
            {
              surface: "play",
              entry: "builtin:play.style-literary",
              enabled: true,
            },
          ],
        },
      ],
    }),
  );
  await f.reopen();
  const read = await f.send<FileNativePlayPresetLibrary>({ type: "play.read" });
  expect(read.schemaVersion).toBe(2);
  expect(read).not.toHaveProperty("currentPresetId");
  const result = read.presets.find(({ id }) => id === p.id)!;
  expect(result).not.toHaveProperty("enabled");
  const ids = result.structure!.playPrompts!.map(({ id }) => id);
  expect(ids).toContain("old-rule");
  expect(ids).toContain("play.style-intimate"); // explicit tail customization
  expect(ids).toContain("play.style-noir"); // used by bound world
  expect(ids).not.toContain("play.style-literary");
  expect(ids).not.toContain("play.person-first");
  expect(result.draft?.files["orchestration.yaml"]).toContain(
    "DRAFT AUTHOR RULE",
  );
  expect(result.files["orchestration.yaml"]).toContain("OLD AUTHOR RULE");
  const currentPrefs = await readObjectPreferences(oldWorldRoot);
  expect(currentPrefs.prompts).toBeUndefined();
  expect(currentPrefs.promptOverride?.switches).toEqual([
    { surface: "play", entry: "builtin:play.agency-open", enabled: true },
    { surface: "play", entry: "builtin:play.style-noir", enabled: true },
  ]);
  expect(
    (await config(world)).prompts.play.find(
      ({ entry }) => entry === "builtin:play.agency-default",
    )?.enabled,
  ).toBe(false);
  const store = new FileNativePlayPresetStore(join(f.root, "config"));
  expect((await store.bindRevision(p.id, oldRevision)).files).toEqual(
    legacyFiles,
  );
  expect((await store.bindRevision(p.id, draftRevision)).files).toEqual(
    draftFiles,
  );
  const bytes = await readFile(rawLibraryPath, "utf8");
  await f.reopen();
  expect(await readFile(rawLibraryPath, "utf8")).toBe(bytes);
});

test("forking a legacy unbound tabletop world pins its own gameplay scheme without model setup", async () => {
  const f = await setup();
  const { localId } = await f.send<{ localId: string }>({
    type: "content.create",
    gameplay: { mode: "tabletop", scheme: "d100" },
  });
  const { world } = await f.send<{ world: { worldId: string } }>({
    type: "world.create",
    packageId: localId,
    operationId: "legacy-tabletop",
  });
  const sourceRoot = join(f.root, "data", "worlds-file-native", world.worldId);
  const expected = builtinOrchestrationId("tabletop-host");
  await writeObjectPreferences(sourceRoot, {});
  const source = { kind: "world" as const, id: world.worldId };
  await f.reopen();
  expect((await f.config(source)).preset.id).toBe(expected);
  expect((await readObjectPreferences(sourceRoot)).presetId).toBeUndefined();
  const result = await f.send<{ world: { worldId: string } }>({
    type: "world.derive",
    sourceWorldId: source.id,
    sourceHead: "genesis",
    operationId: "legacy-tabletop-fork",
  });
  const forkRoot = join(
    f.root,
    "data",
    "worlds-file-native",
    result.world.worldId,
  );
  expect((await readObjectPreferences(sourceRoot)).presetId).toBe(expected);
  expect((await readObjectPreferences(forkRoot)).presetId).toBe(expected);
  expect(f.calls).toHaveLength(0);
});

test("startup resumes preference migration after the v2 library was already published", async () => {
  const f = await setup();
  await f.choose(f.target, { kind: "preset", id: f.p.id });
  const world = await f.createWorld("interrupted-member-migration");
  const root = join(f.root, "data", "worlds-file-native", world.id);
  const switches = [
    { surface: "play", entry: "builtin:play.prose", enabled: false },
  ];
  // This is the durable boundary after library publication and before object migration.
  await writeFile(
    join(root, "local-preferences.json"),
    JSON.stringify({
      schemaVersion: 1,
      presetId: f.p.id,
      prompts: [{ presetId: f.p.id, switches }],
    }),
  );
  await f.reopen();
  expect(await readObjectPreferences(root)).toMatchObject({
    promptOverride: { presetId: f.p.id, switches },
  });
  expect((await readObjectPreferences(root)).prompts).toBeUndefined();
  await f.choose(world, { kind: "connection", id: null });
  expect(
    (await f.config(world)).prompts.play.find(
      ({ entry }) => entry === "builtin:play.prose",
    ),
  ).toMatchObject({ enabled: false, local: false });
  const bytes = await readFile(join(root, "local-preferences.json"), "utf8");
  await f.reopen();
  expect(await readFile(join(root, "local-preferences.json"), "utf8")).toBe(
    bytes,
  );
});

test("unresolved legacy scheme keeps its preferences on an unrelated model edit", async () => {
  const f = await setup();
  const world = await f.createWorld("legacy-missing-binding");
  const root = join(f.root, "data", "worlds-file-native", world.id);
  const prompts = [
    {
      presetId: "missing-scheme",
      switches: [
        { surface: "play", entry: "builtin:play.prose", enabled: false },
      ],
    },
  ];
  await writeFile(
    join(root, "local-preferences.json"),
    JSON.stringify({
      schemaVersion: 1,
      presetId: "missing-scheme",
      prompts,
    }),
  );
  await f.reopen();
  await f.choose(world, { kind: "connection", id: null });
  expect((await readObjectPreferences(root)).prompts).toEqual(prompts);
  await f.choose(world, { kind: "preset", id: f.p.id });
  expect((await readObjectPreferences(root)).prompts).toBeUndefined();
});

test("removed legacy ensemble group selection returns to the new applied default", async () => {
  const f = await setup();
  const world = await f.createWorld("legacy-ensemble");
  const root = join(f.root, "data", "worlds-file-native", world.id);
  const presetId = builtinOrchestrationId("director-sandbox");
  const other = {
    surface: "play",
    entry: "builtin:play.prose",
    enabled: false,
  };
  await writeFile(
    join(root, "local-preferences.json"),
    JSON.stringify({
      schemaVersion: 1,
      presetId,
      prompts: [
        {
          presetId,
          switches: [
            {
              surface: "play",
              entry: "builtin:play.person-ensemble",
              enabled: false,
            },
            {
              surface: "play",
              entry: "builtin:play.person-second",
              enabled: true,
            },
            other,
          ],
        },
      ],
    }),
  );
  await f.reopen();
  expect((await readObjectPreferences(root)).promptOverride?.switches).toEqual([
    other,
  ]);
  const entries = (await f.config(world)).prompts.play;
  expect(
    entries.find(({ entry }) => entry === "builtin:play.person-ensemble"),
  ).toMatchObject({ enabled: true, local: null });
  expect(
    entries.some(({ entry }) => entry === "builtin:play.person-second"),
  ).toBe(false);
  expect(entries.find(({ entry }) => entry === other.entry)?.enabled).toBe(
    false,
  );
});

test("publishing skips damaged packages without applicable local switches", async () => {
  const f = await setup();
  const { localId } = await f.send<{ localId: string }>({
    type: "content.create",
    gameplay: fictionGameplay,
  });
  const root = join(f.root, "data", "content", "packages", localId);
  await rm(join(root, "local.json"));
  const unrelated = await f.send<{ localId: string }>({
    type: "content.create",
    gameplay: fictionGameplay,
  });
  const otherRoot = join(
    f.root,
    "data",
    "content",
    "packages",
    unrelated.localId,
  );
  await f.choose(
    { kind: "package", id: unrelated.localId },
    { kind: "preset", id: f.q.id },
  );
  await f.choose(
    { kind: "package", id: unrelated.localId },
    promptSwitch(f.q, false),
  );
  const otherPrefs = await readFile(
    join(otherRoot, "local-preferences.json"),
    "utf8",
  );
  await rm(join(otherRoot, "local.json"));
  await f.send({
    type: "play.save",
    presetId: f.p.id,
    name: f.p.name,
    files: f.p.files,
    structure: {
      ...f.p.structure!,
      playPrompts: f.p.structure!.playPrompts!.filter(
        ({ id }) => id !== "monologue",
      ),
    },
  });
  const { preset } = await f.send<{ preset: FileNativePlayPresetView }>({
    type: "play.apply",
    presetId: f.p.id,
  });
  expect(
    preset.structure?.playPrompts?.some(({ id }) => id === "monologue"),
  ).toBe(false);
  await f.reopen();
  expect(
    await readFile(join(otherRoot, "local-preferences.json"), "utf8"),
  ).toBe(otherPrefs);
});

test("custom groups project scoped behavior into real requests and reconcile changed/removed selections", async () => {
  const f = await setup();
  const { p, target, choose, config, send } = f;
  const save = async (
    preset: FileNativePlayPresetView,
    playPrompts: NonNullable<
      NonNullable<FileNativePlayPresetView["structure"]>["playPrompts"]
    >,
  ) => {
    await send({
      type: "play.save",
      presetId: p.id,
      name: p.name,
      files: preset.files,
      structure: { ...preset.structure!, playPrompts },
    });
    return (
      await send<{ preset: FileNativePlayPresetView }>({
        type: "play.apply",
        presetId: p.id,
      })
    ).preset;
  };
  const prepared = await save(
    p,
    p
      .structure!.playPrompts!.map((entry) => {
        if (entry.kind === "user" && entry.id === "monologue")
          return {
            ...entry,
            enabled: false,
            group: "agency" as const,
            defaultIntent: "observe" as const,
            showIdentitySelector: true,
            offerObserveShortcut: true,
          };
        if (entry.kind === "user" && entry.id === "tabletop-only")
          return {
            ...entry,
            group: "format" as const,
            textFormat: "dialogue-v1" as const,
          };
        return entry;
      })
      .concat([
        {
          id: "custom-continue",
          kind: "user",
          name: "Continuation",
          body: "Start with the direct result.",
          enabled: false,
          group: "continue",
          playerPresentation: "direct",
        },
        {
          id: "custom-format",
          kind: "user",
          name: "Dialogue",
          body: "Write dialogue format.",
          enabled: false,
          group: "format",
          textFormat: "dialogue-v1",
        },
      ]),
  );
  await choose(target, { kind: "preset", id: p.id });
  const world = await f.createWorld("behavior-world");
  const select = (
    group: "agency" | "continue" | "format",
    selection: string | false | null,
  ) =>
    choose(world, {
      kind: "prompt-group",
      presetId: p.id,
      surface: "play",
      group,
      selection,
    });
  await select("agency", "entry:monologue");
  await select("continue", "entry:custom-continue");
  await select("format", "entry:tabletop-only");
  const scoped = await config(world);
  expect(scoped.playBehavior).toEqual({
    defaultIntent: "observe",
    showIdentitySelector: true,
    offerObserveShortcut: true,
    playerPresentation: "direct",
    textFormat: "markdown",
  });
  expect(
    scoped.prompts.play.find(({ entry }) => entry === "entry:tabletop-only"),
  ).toMatchObject({
    group: "format",
    enabled: false,
    applies: false,
    local: true,
  });
  await f.connection("behavior");
  const preview = await send<V1PlayContextReadingView>({
    type: "world.play-context.read",
    worldId: world.id,
  });
  expect(preview.nextFreshContext?.preview.compilation.playBehavior).toEqual(
    scoped.playBehavior,
  );
  const plain = await f.start(world, "behavior-plain");
  expect(plain.events.find((event) => event.kind === "player")).toMatchObject({
    action: { presentation: "direct" },
  });
  expect(
    plain.events.find((event) => event.kind === "assistant"),
  ).not.toHaveProperty("textFormat");
  expect(f.calls.at(-1)?.body).toContain("P INNER MONOLOGUE");
  expect(f.calls.at(-1)?.body).not.toContain("TABLETOP FIXTURE ONLY");

  await select("format", "entry:custom-format");
  const formatted = await f.start(world, "behavior-formatted");
  expect(
    formatted.events.find((event) => event.kind === "player"),
  ).toMatchObject({
    action: { presentation: "direct" },
    textFormat: "dialogue-v1",
  });
  expect(
    formatted.events.find((event) => event.kind === "assistant"),
  ).toMatchObject({
    textFormat: "dialogue-v1",
  });
  // Both the old agency choice and new format choice are local. Moving one
  // member across groups removes its old delta, not the unaffected local format choice.
  const regrouped = await save(
    prepared,
    prepared.structure!.playPrompts!.map((entry) =>
      entry.kind === "user" && entry.id === "monologue"
        ? {
            id: entry.id,
            kind: entry.kind,
            name: entry.name,
            body: entry.body,
            enabled: false,
            group: "format" as const,
            textFormat: "markdown" as const,
          }
        : entry,
    ),
  );
  let view = await config(world);
  expect(view.playBehavior).toEqual({
    defaultIntent: "roleplay",
    showIdentitySelector: false,
    offerObserveShortcut: false,
    playerPresentation: "direct",
    textFormat: "dialogue-v1",
  });
  expect(
    view.prompts.play.find(({ entry }) => entry === "entry:monologue"),
  ).toMatchObject({
    local: null,
    group: "format",
    enabled: false,
  });
  await save(
    regrouped,
    regrouped.structure!.playPrompts!.filter(
      ({ id }) => id !== "custom-format",
    ),
  );
  await f.reopen();
  view = await config(world);
  expect(view.playBehavior).toMatchObject({
    playerPresentation: "direct",
    textFormat: "markdown",
  });
  expect(
    view.prompts.play.some(({ entry }) => entry === "entry:custom-format"),
  ).toBe(false);
  const historical = await send<V1PlayTimelinePage>({
    type: "play.timeline.page",
    worldId: world.id,
    limit: 40,
  });
  const oldNarration = historical.items.find(
    (item) =>
      item.kind === "event" &&
      item.chainId === formatted.chainId &&
      item.event.kind === "assistant",
  );
  expect(oldNarration).toMatchObject({ event: { textFormat: "dialogue-v1" } });

  expect(
    await readObjectPreferences(
      join(f.root, "data", "worlds-file-native", world.id),
    ),
  ).toMatchObject({
    promptOverride: {
      presetId: p.id,
      switches: [
        { surface: "play", entry: "entry:custom-continue", enabled: true },
      ],
    },
  });
});
