import { previewChat } from "../../src/runtime/model/openai-chat.ts";
import { resolveConnection } from "../../src/runtime/model/FileNativeModelConnection.ts";
import { legacyDefaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import { continuationPrompt } from "../../src/runtime/model/AssistantPrefill.ts";
import { canRetryAuthoringDispatch } from "../../src/runtime/authoring/AuthoringRetry.ts";
import { authoringTargetContract } from "./support/authoring-target-contract.ts";
import { parseDocument } from "yaml";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";

import { afterEach, expect, test, vi } from "vitest";

import { ContentWorkspace } from "../../src/runtime/content/ContentWorkspace.ts";
import { CurrentTreeContentLibrary } from "../../src/runtime/content/CurrentTreeContentLibrary.ts";
import { contentTreeFingerprint } from "../../src/runtime/content/ContentTreeFingerprint.ts";
import { FileNativeModelHost } from "../../src/runtime/model/FileNativeModelAdapters.ts";
import {
  ScriptedModelHost,
  ModelHostBindingMismatchError,
  ModelHostContinuationError,
  ModelHostFailureError,
  ModelHostOutcomeUnknownError,
  type ModelHost,
  type ModelHostBinding,
  type ScriptedModelHostStep,
} from "../../src/runtime/model/ModelHost.ts";
import {
  builtinDefaultPlayPresetBinding,
  parsePlayPresetFiles,
  revisionForPlayPresetFiles,
  presetHostBinding,
  type PlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { FileNativeSettingImprovementStore } from "../../src/runtime/setting/FileNativeSettingImprovementStore.ts";
import { SettingImprovementSession } from "../../src/runtime/setting/SettingImprovementSession.ts";
import { SettingAuthoringTransaction } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import {
  googleAuthoringHost,
  googleInterruptedHost,
  googleSignedText,
  googleText,
  googleTools,
  interruptedGoogleWrite,
} from "./support/google-authoring.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const binding: ModelHostBinding = {
  provider: "chat_completions",
  endpointFingerprint: "endpoint:test",
  modelId: "model:test",
  contextWindowTokens: 32_000,
  maxOutputTokens: 4_096,
  protocolConfigFingerprint: "protocol:test",
  cacheStrategy: "provider_managed",
};

test("editing a historical message while keeping files replaces the later dialogue and preserves the native prefix", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First answer." },
    { outcome: "response", text: "Second answer." },
    { outcome: "response", text: "Revised answer." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "First message.",
  );
  const second = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "second",
    message: "Second message.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const files = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  const result = await fixture.session.editMessage({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "edit",
    messageId: second.turns[1]!.user.id,
    message: "Revised message.",
    filePolicy: "keep",
  });
  expect(result.messages.map(({ text }) => text)).toEqual([
    "First message.",
    "First answer.",
    "Revised message.",
    "Revised answer.",
  ]);
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(files);
  expect(fixture.host.requests[2]!.appended).toEqual([
    ...fixture.host.requests[1]!.appended.slice(0, -1),
    { kind: "user", text: "Revised message." },
  ]);
});

test("editing can revert only this conversation's later AI changes, once", async () => {
  const write = (id: string, contents: string) => ({
    outcome: "response" as const,
    toolCalls: [
      {
        id: `read-${id}`,
        name: "setting_read",
        arguments: { documents: ["opening.md"] },
      },
      {
        id: `write-${id}`,
        name: "setting_write_file",
        arguments: { documents: [{ path: "opening.md", contents }] },
      },
    ],
  });
  const fixture = await createFixture([
    write("one", "First edit.\n"),
    { outcome: "response", text: "First done." },
    write("two", "Second edit.\n"),
    { outcome: "response", text: "Second done." },
    { outcome: "response", text: "Revised." },
  ]);
  const original = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "First.",
  );
  await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "second",
    message: "Second.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const current = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const manual = {
    path: "control/blocks/manual.md",
    contents: "Later manual edit.\n",
  };
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    [...current.files, manual],
    { baseTreeRevision: current.treeRevision },
  );
  const input = {
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "edit",
    messageId: first.turns[0]!.user.id,
    message: "Different.",
    filePolicy: "revert" as const,
  };
  const revised = await fixture.session.editMessage(input);
  expect(revised.messages.map(({ text }) => text)).toEqual([
    "Different.",
    "Revised.",
  ]);
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual([...original, manual].sort((a, b) => a.path.localeCompare(b.path)));
  const saved = await new FileNativeSettingImprovementStore(fixture.root).read(
    first.sessionId,
  );
  expect(saved.authorization?.revision).toBe(
    contentTreeFingerprint(
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ),
  );
  expect(await fixture.session.editMessage(input)).toEqual(revised);
  await expect(
    fixture.session.editMessage({ ...input, message: "Different payload." }),
  ).rejects.toThrow(/already used for different content/u);
  expect(fixture.host.requests).toHaveLength(5);
});

test("editing with revert reports every conflicting path and leaves files and dialogue intact", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "read",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "write",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "AI version.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "Done." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Edit.",
  );
  const current = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const manual = current.files.map((file) =>
    file.path === "opening.md"
      ? { ...file, contents: "Manual version.\n" }
      : file,
  );
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    manual,
    { baseTreeRevision: current.treeRevision },
  );
  await expect(
    fixture.session.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Revised.",
      filePolicy: "revert",
    }),
  ).rejects.toThrow(/opening\.md/u);
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(manual);
  expect(
    (await fixture.session.readSession(fixture.packageId, first.sessionId))
      .messages,
  ).toEqual(first.messages);
});

test("revert rejects a newly dangling reference from another conversation", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "create",
          name: "setting_create",
          arguments: {
            documents: [
              {
                path: "world/notes/created.yaml",
                ref: "created-note",
                title: "Created",
                summary: "Created note",
                aliases: [],
                body: "status: active\n",
              },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Created." },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "read",
          name: "setting_read",
          arguments: { documents: ["@current-situation"] },
        },
        {
          id: "reference",
          name: "setting_patch",
          arguments: {
            documents: [
              {
                target: "@current-situation",
                edits: [
                  {
                    op: "add",
                    locator: ["linkedNote"],
                    value: { $ref: "@created-note" },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Linked." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Create a note.",
  );
  const other = await sendFresh(
    fixture.session,
    fixture.packageId,
    "other",
    "Reference the note.",
  );
  expect(other.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.isError).toBe(
    false,
  );
  const before = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  await expect(
    fixture.session.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Do something else.",
      filePolicy: "revert",
    }),
  ).rejects.toThrow(/invalid|reference/iu);
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(before);
  expect(
    (await fixture.session.readSession(fixture.packageId, first.sessionId))
      .messages,
  ).toEqual(first.messages);
});

test("an edit rejects a conversation that advanced while its model binding was opening", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "read-later",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "write-later",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "Later change.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "Later response." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Original.",
  );
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const slow = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    undefined,
    async () => {
      started.resolve();
      await release.promise;
      return fixture.host;
    },
  );
  const editing = slow.editMessage({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "edit",
    messageId: first.turns[0]!.user.id,
    message: "Revised.",
    filePolicy: "revert",
  });
  await started.promise;
  const later = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "later",
    message: "Later.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  release.resolve();
  await expect(editing).rejects.toThrow(/conversation changed/iu);
  expect(
    (await slow.readSession(fixture.packageId, first.sessionId)).messages,
  ).toEqual(later.messages);
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Later change.\n");
});

test("another service cannot edit or send while a live response is in flight", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Original.",
  );
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const scripted = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "late-read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "late-write",
            name: "setting_write_file",
            arguments: {
              documents: [{ path: "opening.md", contents: "Live change.\n" }],
            },
          },
        ],
      },
      { outcome: "response", text: "Live answer." },
    ],
  });
  let firstExchange = true;
  const host: ModelHost = {
    binding: () => binding,
    exchange: async (request, observer) => {
      if (firstExchange) {
        firstExchange = false;
        started.resolve();
        await release.promise;
      }
      return scripted.exchange(request, observer);
    },
  };
  const active = serviceFor(fixture.root, fixture.content, host);
  const other = serviceFor(
    fixture.root,
    new ContentWorkspace(fixture.root, { locale: () => "en" }),
    host,
  );
  const running = active.send({
    packageId: fixture.packageId,
    requestId: "live",
    message: "Live.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  await started.promise;
  await expect(
    other.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Revised.",
      filePolicy: "revert",
    }),
  ).rejects.toThrow(/still running/iu);
  await expect(
    other.send({
      packageId: fixture.packageId,
      requestId: "other",
      message: "Other.",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/still running/iu);
  release.resolve();
  const complete = await running;
  expect(complete.messages.map(({ text }) => text)).toEqual([
    "Original.",
    "First.",
    "Live.",
    "Live answer.",
  ]);
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Live change.\n");
});

test("another service cannot recover a running state before live ownership is registered", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Original.",
  );
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const save = store.save.bind(store);
  let pause = true;
  vi.spyOn(store, "save").mockImplementation(async (session) => {
    await save(session);
    if (
      pause &&
      session.runStatus === "running" &&
      session.activeRequestId === "next"
    ) {
      pause = false;
      started.resolve();
      await release.promise;
    }
  });
  const active = serviceFor(
    fixture.root,
    fixture.content,
    host,
    undefined,
    store,
  );
  const other = serviceFor(
    fixture.root,
    new ContentWorkspace(fixture.root, { locale: () => "en" }),
    host,
  );
  const running = active.send({
    packageId: fixture.packageId,
    requestId: "next",
    message: "Continue.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  await started.promise;
  await expect(
    other.readSession(fixture.packageId, first.sessionId),
  ).rejects.toThrow(/running/iu);
  release.resolve();
  expect((await running).messages.at(-1)?.text).toBe("Finished.");
});

test.each(["applied", "apply_outcome_unknown"] as const)(
  "unattributed legacy %s file changes cannot be automatically reverted",
  async (outcome) => {
    const fixture = await createFixture([
      { outcome: "response", text: "First." },
      { outcome: "response", text: "Kept." },
    ]);
    const first = await sendFresh(
      fixture.session,
      fixture.packageId,
      "first",
      "Original.",
    );
    const store = new FileNativeSettingImprovementStore(fixture.root);
    const stored = await store.read(first.sessionId);
    stored.legacyDraft = {
      outcome,
      changes: [
        {
          path: "opening.md",
          kind: "modify",
          before: "Before",
          after: "After",
        },
      ],
    };
    await store.save(stored);
    const service = serviceFor(fixture.root, fixture.content, fixture.host);
    const before = await fixture.content.readCurrentTreeContentPackage(
      fixture.packageId,
    );
    const input = {
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Changed.",
      filePolicy: "revert" as const,
    };
    await expect(service.editMessage(input)).rejects.toMatchObject({
      reason: "unattributed",
      paths: ["opening.md"],
    });
    expect(
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ).toEqual(before.files);
    expect(
      (await service.readSession(fixture.packageId, first.sessionId)).messages,
    ).toEqual(first.messages);
    expect(
      (await service.editMessage({ ...input, filePolicy: "keep" })).runStatus,
    ).toBe("ready");
  },
);

test.each(["before publication", "after publication"] as const)(
  "%s a pending edit recovers before a new workspace accesses the package",
  async (phase) => {
    const fixture = await createFixture([
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "write",
            name: "setting_write_file",
            arguments: {
              documents: [{ path: "opening.md", contents: "AI version.\n" }],
            },
          },
        ],
      },
      { outcome: "response", text: "Done." },
    ]);
    const originalFiles = (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files;
    const first = await sendFresh(
      fixture.session,
      fixture.packageId,
      "first",
      "Edit.",
    );
    const store = new FileNativeSettingImprovementStore(fixture.root);
    const service = serviceFor(
      fixture.root,
      fixture.content,
      fixture.host,
      undefined,
      store,
    );
    vi.spyOn(store, "finishPendingEdit").mockImplementationOnce(
      async (session, lease) => {
        if (phase === "after publication")
          await lease.replace(session.pendingEdit!.afterFiles);
        throw new Error("simulated crash");
      },
    );
    await expect(
      service.editMessage({
        packageId: fixture.packageId,
        sessionId: first.sessionId,
        requestId: "edit",
        messageId: first.turns[0]!.user.id,
        message: "Revised.",
        filePolicy: "revert",
      }),
    ).rejects.toThrow("simulated crash");
    const coldContent = new ContentWorkspace(fixture.root, {
      locale: () => "en",
    });
    const recoveredTree = await coldContent.readCurrentTreeContentPackage(
      fixture.packageId,
    );
    expect(recoveredTree.files).toEqual(originalFiles);
    const retryHost = new ScriptedModelHost({
      binding,
      steps: [{ outcome: "response", text: "Recovered." }],
    });
    const cold = serviceFor(fixture.root, coldContent, retryHost);
    const recovered = await cold.readSession(
      fixture.packageId,
      first.sessionId,
    );
    expect(recovered).toMatchObject({
      runStatus: "interrupted",
      canRetry: true,
    });
    expect(recovered.messages.map(({ text }) => text)).toEqual(["Revised."]);
    const completed = await cold.resume({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "resume",
    });
    expect(completed.messages.map(({ text }) => text)).toEqual([
      "Revised.",
      "Recovered.",
    ]);
    expect(
      (await coldContent.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ).toEqual(originalFiles);
  },
);

test("a v1.0.0-readable pending edit retains its original dispatch evidence", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Old answer" },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "First",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const service = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    store,
  );
  vi.spyOn(store, "finishPendingEdit").mockRejectedValueOnce(
    new Error("simulated crash"),
  );
  await expect(
    service.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Replacement",
      filePolicy: "keep",
    }),
  ).rejects.toThrow("simulated crash");

  const intent = await store.read(first.sessionId);
  const replacement = intent.pendingEdit!.next;
  replacement.schemaVersion = 5;
  delete replacement.retryDispatch;
  for (const request of replacement.requests!) delete request.modelBinding;
  const source = JSON.stringify(intent, null, 2) + "\n";
  const root = join(fixture.root, "setting-improvements", "sessions");
  const path = join(root, first.sessionId + ".json");
  await writeFile(path, source);
  const cold = new FileNativeSettingImprovementStore(fixture.root);
  expect((await cold.read(first.sessionId)).pendingEdit!.next).toEqual(
    replacement,
  );
  await new ContentWorkspace(fixture.root).readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const recovered = await cold.read(first.sessionId);
  expect(recovered).toEqual({ ...replacement, schemaVersion: 6 });
  expect(canRetryAuthoringDispatch(recovered)).toBe(false);
  expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
    schemaVersion: 7,
  });
});

test("a marker left before edit intent is saved is safely cleared", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
    { outcome: "response", text: "Revised." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Original.",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const service = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    store,
  );
  vi.spyOn(store, "save").mockRejectedValueOnce(
    new Error("crash before intent"),
  );
  const input = {
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "edit",
    messageId: first.turns[0]!.user.id,
    message: "Revised.",
    filePolicy: "keep" as const,
  };
  await expect(service.editMessage(input)).rejects.toThrow(
    "crash before intent",
  );
  const coldContent = new ContentWorkspace(fixture.root, {
    locale: () => "en",
  });
  await expect(
    coldContent.readCurrentTreeContentPackage(fixture.packageId),
  ).resolves.toMatchObject({ localId: fixture.packageId });
  const cold = serviceFor(fixture.root, coldContent, fixture.host);
  expect(
    (await cold.readSession(fixture.packageId, first.sessionId)).messages,
  ).toEqual(first.messages);
  expect(
    (await cold.editMessage(input)).messages.map(({ text }) => text),
  ).toEqual(["Revised.", "Revised."]);
});

test("status observation recovers a pending edit before reporting its state", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Original.",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const service = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    store,
  );
  vi.spyOn(store, "finishPendingEdit").mockRejectedValueOnce(
    new Error("simulated crash"),
  );
  await expect(
    service.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Revised.",
      filePolicy: "keep",
    }),
  ).rejects.toThrow("simulated crash");
  const cold = serviceFor(
    fixture.root,
    new ContentWorkspace(fixture.root, { locale: () => "en" }),
    fixture.host,
  );
  expect(
    (await cold.status(fixture.packageId, first.sessionId)).selected?.runStatus,
  ).toBe("interrupted");
  expect(
    (await cold.readSession(fixture.packageId, first.sessionId)).messages.map(
      ({ text }) => text,
    ),
  ).toEqual(["Revised."]);
});

test("Google edit interrupted before dispatch resumes the proven-undispatched request", async () => {
  const root = await temporaryRoot("google-edit-predispatch-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const google = googleAuthoringHost([
    googleText("Initial."),
    googleText("Revised."),
  ]);
  const store = new FileNativeSettingImprovementStore(root);
  const service = serviceFor(root, content, google.host, undefined, store);
  const first = await sendFresh(service, localId, "first", "Original.");
  const finish = store.finishPendingEdit.bind(store);
  vi.spyOn(store, "finishPendingEdit").mockImplementationOnce(
    async (session, lease) => {
      await finish(session, lease);
      throw new Error("simulated crash before model dispatch");
    },
  );
  await expect(
    service.editMessage({
      packageId: localId,
      sessionId: first.sessionId,
      requestId: "edit",
      messageId: first.turns[0]!.user.id,
      message: "Revised request.",
      filePolicy: "keep",
    }),
  ).rejects.toThrow("simulated crash");
  const cold = serviceFor(
    root,
    new ContentWorkspace(root, { locale: () => "en" }),
    google.host,
  );
  const recovered = await cold.readSession(localId, first.sessionId);
  expect(recovered.runStatus).toBe("interrupted");
  const resumed = await cold.resume({
    packageId: localId,
    sessionId: first.sessionId,
    requestId: "resume",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Revised request.",
    "Revised.",
  ]);
});

test("damaged Google continuation after editing the first message remains isolated from package overview", async () => {
  const root = await temporaryRoot("google-edit-damaged-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const google = googleAuthoringHost([
    googleText("Initial."),
    googleText("Revised."),
  ]);
  const service = serviceFor(root, content, google.host);
  const first = await sendFresh(service, localId, "first", "Original.");
  await service.editMessage({
    packageId: localId,
    sessionId: first.sessionId,
    requestId: "edit",
    messageId: first.turns[0]!.user.id,
    message: "Revised request.",
    filePolicy: "keep",
  });
  const path = join(
    root,
    "setting-improvements",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    modelItems: { kind: string; providerState?: { steps: unknown } }[];
  };
  stored.modelItems.find(
    (item) => item.kind === "assistant",
  )!.providerState!.steps = [{ type: "function_call", id: 4 }];
  await writeFile(path, JSON.stringify(stored));
  const overview = await serviceFor(root, content, google.host).overview(
    localId,
  );
  expect(overview.latest).toBeNull();
  expect(overview.history[0]?.unavailableReason).toMatch(/damaged/iu);
});

test("an applied draft migrated by v1.0.0 is sealed; fresh edits retain its applied work", async () => {
  // v1.0.0 opened this applied draft and wrote the included audit record.
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL(
          "./fixtures/v1.0.0-authoring/applied-setting-draft.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { packageId: string; sessionId: string; files: Record<string, string> };
  const root = await temporaryRoot("schema1-applied-edit-");
  for (const [path, contents] of Object.entries(fixture.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const store = new FileNativeSettingImprovementStore(root);
  const migrated = await store.read(fixture.sessionId);
  expect(migrated.legacyDraft?.outcome).toBe("applied");
  const host = new ScriptedModelHost({
    binding: migrated.modelBinding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "later-read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "later-write",
            name: "setting_write_file",
            arguments: {
              documents: [{ path: "opening.md", contents: "Later change.\n" }],
            },
          },
        ],
      },
      { outcome: "response", text: "Later." },
      { outcome: "response", text: "Revised later message." },
    ],
  });
  const service = serviceFor(root, content, host);
  const before = await content.readCurrentTreeContentPackage(fixture.packageId);
  const message = migrated.messages.find((entry) => entry.role === "user")!;
  await expect(
    service.editMessage({
      packageId: fixture.packageId,
      sessionId: fixture.sessionId,
      requestId: "edit",
      messageId: message.id,
      message: "Revised.",
      filePolicy: "revert",
    }),
  ).rejects.toThrow(/fresh context/iu);
  expect(host.requests).toHaveLength(0);
  expect(
    (await content.readCurrentTreeContentPackage(fixture.packageId)).files,
  ).toEqual(before.files);
  const later = await service.send({
    packageId: fixture.packageId,
    requestId: "later",
    message: "Later change.",
    continuation: { kind: "fresh_context" },
  });
  const revised = await service.editMessage({
    packageId: fixture.packageId,
    sessionId: later.sessionId,
    requestId: "later-edit",
    messageId: later.turns.at(-1)!.user.id,
    message: "Changed later request.",
    filePolicy: "revert",
  });
  expect(revised.messages.at(-1)?.text).toBe("Revised later message.");
  expect(
    (await content.readCurrentTreeContentPackage(fixture.packageId)).files,
  ).toEqual(before.files);
});

test("a package without a pending edit does not inspect unrelated session files", async () => {
  const fixture = await createFixture([]);
  const sessions = join(fixture.root, "setting-improvements", "sessions");
  await mkdir(sessions, { recursive: true });
  await writeFile(
    join(sessions, "setting-00000000-0000-4000-8000-000000000000.json"),
    "{broken",
  );
  await expect(
    new ContentWorkspace(fixture.root).readCurrentTreeContentPackage(
      fixture.packageId,
    ),
  ).resolves.toMatchObject({ localId: fixture.packageId });
});

test("Google setting conversation settles ordered mixed calls and continues after restart", async () => {
  const root = await temporaryRoot("google-setting-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const { host, sent } = googleAuthoringHost([
    googleTools([
      {
        id: "read",
        name: "setting_read",
        arguments: { documents: ["opening.md"] },
      },
      {
        id: "write",
        name: "setting_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "First change.\n" }],
        },
      },
      {
        id: "fail",
        name: "setting_write_file",
        arguments: { documents: [{ path: "missing.md", contents: "No.\n" }] },
      },
      {
        id: "read-again",
        name: "setting_read",
        arguments: { documents: ["opening.md"] },
      },
      {
        id: "write-again",
        name: "setting_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "Final change.\n" }],
        },
      },
    ]),
    googleSignedText("The changes are live."),
    googleText("Continued after restart."),
  ]);
  const service = serviceFor(root, content, host);
  const candidate = await service.preview(localId);
  const first = await sendFresh(
    service,
    localId,
    "google-first",
    "Edit the opening.",
  );
  expect(first.runStatus).toBe("ready");
  const [firstPreview] = await service.readRequestPreviews(
    localId,
    first.sessionId,
  );
  expect(firstPreview?.compilation).toEqual(candidate);
  expect(firstPreview?.wireRequest?.body).toEqual(sent[0]);
  expect(sent[0]!.tools).toEqual(
    expect.arrayContaining([expect.objectContaining({ name: "setting_read" })]),
  );
  expect(sent[0]!.generation_config).not.toHaveProperty("tool_choice");
  const stored = await new FileNativeSettingImprovementStore(root).read(
    first.sessionId,
  );
  const corruptPreview = structuredClone(stored);
  corruptPreview.requests![0]!.wireRequest!.body = null;
  await expect(
    new FileNativeSettingImprovementStore(root).save(corruptPreview),
  ).rejects.toThrow(/durable schema/iu);
  expect(
    host.previewRequest({
      bootstrap: candidate,
      toolUniverse: candidate.toolUniverse,
      allowedTools: candidate.toolUniverse.map(({ name }) => name),
      toolStrategy: candidate.toolStrategy,
      tools: candidate.tools,
      appended: stored.modelItems.slice(0, 1),
      requestId: "google-first",
      operationId: first.sessionId,
      exchange: 1,
      maxOutputTokens: host.binding().maxOutputTokens,
    }).body,
  ).toEqual(sent[0]);
  expect(first.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { callId: "read", result: { isError: false } },
    {
      callId: "write",
      result: { isError: false, changes: [{ after: "First change.\n" }] },
    },
    { callId: "fail", result: { isError: true, changes: [] } },
    {
      callId: "read-again",
      result: {
        isError: false,
      },
    },
    {
      callId: "write-again",
      result: {
        isError: false,
        changes: [{ before: "First change.\n", after: "Final change.\n" }],
      },
    },
  ]);
  expect(
    first.turns[0]?.exchanges[0]?.toolCalls[3]?.result?.markdown,
  ).toContain("First change.");
  expect(
    (await content.readCurrentTreeContentPackage(localId)).files.find(
      ({ path }) => path === "opening.md",
    )?.contents,
  ).toBe("Final change.\n");
  expect(JSON.stringify(sent[1])).toContain('"call_id":"fail"');
  const resumed = await serviceFor(
    root,
    new ContentWorkspace(root, { locale: () => "en" }),
    host,
  ).send({
    packageId: localId,
    requestId: "google-next",
    message: "Continue.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(resumed.runStatus).toBe("ready");
  expect(resumed.messages.at(-1)?.text).toBe("Continued after restart.");
  expect(JSON.stringify(sent[2])).toContain("The changes are live.");
  expect(JSON.stringify(sent[2])).toContain("synthetic-signature-secret");
  expect(JSON.stringify(sent[2])).toContain("synthetic-opaque-secret");
  expect(
    JSON.stringify(
      await service.readRequestPreviews(localId, resumed.sessionId),
    ),
  ).not.toContain("synthetic-signature-secret");
  expect(
    JSON.stringify(
      await service.readRequestPreviews(localId, resumed.sessionId),
    ),
  ).not.toContain("synthetic-opaque-secret");
  const context = await service.readCallContext(
    localId,
    resumed.sessionId,
    resumed.turns[1]!.exchanges[0]!.id,
  );
  expect(context.status).toBe("available");
  expect(context.messages).toContainEqual({
    role: "assistant",
    text: "The changes are live.",
  });
  expect(
    context.messages.some(({ role }) => role === "tool · write-again"),
  ).toBe(true);
  expect(JSON.stringify(context)).not.toMatch(
    /synthetic-(?:signature|opaque)-secret/u,
  );
  const incompatible = new FileNativeModelHost({
    provider: "chat_completions",
    baseUrl: "https://other.invalid/v1beta",
    apiKey: "synthetic",
    modelId: "manual-model",
    contextWindowTokens: 64000,
    maxOutputTokens: 2000,
  });
  await expect(
    serviceFor(root, content, incompatible).send({
      packageId: localId,
      requestId: "incompatible",
      message: "Continue.",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    }),
  ).rejects.toThrow(/protocol|context/iu);
  expect(sent).toHaveLength(3);
});

test("Google setting 多跳证据随作者请求冷读取并遮蔽 token 和签名", async () => {
  const root = await temporaryRoot("google-setting-hops-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const firstHop = googleSignedText("Beginning. ");
  firstHop.unshift({ event_type: "interaction.created" });
  firstHop[firstHop.length - 1] = {
    event_type: "interaction.completed",
    interaction: {
      status: "requires_continuation",
      continuation_token: "author-token",
    },
  };
  const secondHop = [
    { event_type: "interaction.created" },
    ...googleText("Finished."),
  ];
  const { host, sent } = googleAuthoringHost([firstHop, secondHop]);
  const first = await sendFresh(
    serviceFor(root, content, host),
    localId,
    "multi-hop",
    "Continue.",
  );
  expect(first.runStatus).toBe("ready");
  expect(first.messages.at(-1)?.text).toBe("Beginning. Finished.");
  expect(sent[1]).toEqual({ ...sent[0], continuation_token: "author-token" });
  const saved = await new FileNativeSettingImprovementStore(root).read(
    first.sessionId,
  );
  expect(saved.requests?.[0]?.wireRequest?.googleHops).toMatchObject([
    { hop: 1, status: "requires_continuation", tokenSupplied: false },
    { hop: 2, status: "completed", tokenSupplied: true },
  ]);
  const preview = JSON.stringify(saved.requests?.[0]?.wireRequest);
  expect(preview).not.toContain("author-token");
  expect(preview).not.toContain("synthetic-signature-secret");
});

test("Google 作者续接第二跳挂起时冷读取已派发证据", async () => {
  const root = await temporaryRoot("google-setting-inflight-hops-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  let count = 0;
  let finish!: (response: Response) => void;
  const host = new FileNativeModelHost(
    {
      provider: "google_interactions",
      baseUrl: "https://provider.invalid/v1beta",
      apiKey: "secret",
      modelId: "manual-model",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    },
    () => {
      count++;
      if (count === 2)
        return new Promise<Response>((resolve) => {
          finish = resolve;
        });
      const events = [
        { event_type: "interaction.created" },
        {
          event_type: "interaction.completed",
          interaction: {
            status: "requires_continuation",
            continuation_token: "private-token",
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
  const running = sendFresh(
    serviceFor(root, content, host),
    localId,
    "inflight",
    "Continue.",
  );
  await vi.waitFor(() => expect(count).toBe(2));
  const store = new FileNativeSettingImprovementStore(root);
  await vi.waitFor(async () => {
    const saved = await store.findByCreationRequest(localId, "inflight");
    expect(saved?.requests?.[0]?.wireRequest?.googleHops).toMatchObject([
      { hop: 1, status: "requires_continuation" },
      { hop: 2, status: "attempted", tokenSupplied: true },
    ]);
    const journal = join(
      root,
      "setting-improvements",
      "sessions",
      ".google-hops",
      saved!.sessionId,
      createHash("sha256").update("inflight").digest("hex"),
    );
    const firstHop = JSON.parse(
      await readFile(join(journal, "1-1-1.json"), "utf8"),
    ) as { status: string };
    const secondHop = JSON.parse(
      await readFile(join(journal, "1-1-2.json"), "utf8"),
    ) as { status: string };
    expect(firstHop.status).toBe("requires_continuation");
    expect(secondHop.status).toBe("attempted");
  });
  finish(
    new Response(
      [{ event_type: "interaction.created" }, ...googleText("Finished.")]
        .map((event) => `data: ${JSON.stringify(event)}\n\n`)
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  expect((await running).runStatus).toBe("ready");
});

test.each(["empty", "malformed", "missing", "null"])(
  "Google setting rejects %s persisted continuation after restart",
  async (corruption) => {
    const root = await temporaryRoot("google-setting-corrupt-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const { host, sent } = googleAuthoringHost([
      googleText("Original answer."),
      googleText("Fresh context."),
    ]);
    const first = await sendFresh(
      serviceFor(root, content, host),
      localId,
      "first",
      "Discuss.",
    );
    const path = join(
      root,
      "setting-improvements",
      "sessions",
      `${first.sessionId}.json`,
    );
    const stored = JSON.parse(await readFile(path, "utf8")) as {
      modelItems: { kind: string; providerState?: { steps: unknown } | null }[];
    };
    const assistant = stored.modelItems.find(
      (item: { kind: string }) => item.kind === "assistant",
    )!;
    if (corruption === "missing") delete assistant.providerState;
    else if (corruption === "null") assistant.providerState = null;
    else
      assistant.providerState!.steps =
        corruption === "empty" ? [] : [{ type: "function_call", id: 4 }];
    const damagedBytes = JSON.stringify(stored);
    await writeFile(path, damagedBytes);
    const before = await content.readCurrentTreeContentPackage(localId);
    const send = () =>
      serviceFor(root, content, host).send({
        packageId: localId,
        requestId: "next",
        message: "Continue.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      });
    if (corruption === "empty") {
      await expect(send()).rejects.toThrow(/fresh model context/iu);
      expect(JSON.parse(await readFile(path, "utf8"))).toEqual(stored);
    } else await expect(send()).rejects.toThrow(/fresh model context/iu);
    expect(sent).toHaveLength(1);
    expect(
      (await content.readCurrentTreeContentPackage(localId)).files,
    ).toEqual(before.files);
    const overview = await serviceFor(root, content, host).overview(localId);
    expect(overview.history[0]).toMatchObject({
      sessionId: first.sessionId,
    });
    expect(overview.history[0]?.unavailableReason).toContain("damaged");
    const fresh = await sendFresh(
      serviceFor(root, content, host),
      localId,
      "fresh",
      "Start again.",
    );
    expect(fresh.runStatus).toBe("ready");
    await expect(
      sendFresh(serviceFor(root, content, host), localId, "first", "Discuss."),
    ).rejects.toThrow(/new request ID/iu);
    const reloaded = serviceFor(root, content, host);
    expect((await reloaded.overview(localId)).history).toHaveLength(2);
    expect((await reloaded.read(localId))?.sessionId).toBe(fresh.sessionId);
    expect(await readFile(path, "utf8")).toBe(damagedBytes);
    expect(sent).toHaveLength(2);
  },
);

test.each([
  ["identity", "malformed"],
  ["pending", "malformed"],
  ["owner", "malformed"],
  ["request", "malformed"],
  ["missing-proof", "malformed"],
  ["owner", "missing"],
  ["missing-proof", "null"],
  ["pending", "missing"],
] as const)(
  "Google damaged setting history with ambiguous %s and %s continuation fails closed",
  async (fault, corruption) => {
    const root = await temporaryRoot("google-setting-ambiguous-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const { host, sent } = googleAuthoringHost([googleText("Original.")]);
    const first = await sendFresh(
      serviceFor(root, content, host),
      localId,
      "first",
      "Discuss.",
    );
    const path = join(
      root,
      "setting-improvements",
      "sessions",
      `${first.sessionId}.json`,
    );
    const stored = JSON.parse(await readFile(path, "utf8")) as {
      sessionId: string;
      packageId: string;
      creationRequestId: string;
      googleIdentity?: unknown;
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
      stored.sessionId = "setting-00000000-0000-4000-8000-000000000000";
    else if (fault === "owner")
      stored.packageId = "package-00000000-0000-4000-8000-000000000000";
    else if (fault === "request")
      stored.creationRequestId = "different-valid-request";
    else if (fault === "missing-proof") delete stored.googleIdentity;
    else stored.pendingSettlement = {};
    const bytes = JSON.stringify(stored);
    await writeFile(path, bytes);
    const rejected = expect(
      sendFresh(
        serviceFor(root, content, host),
        localId,
        "fresh",
        "Start again.",
      ),
    ).rejects;
    if (fault === "owner" || fault === "request" || fault === "missing-proof")
      await rejected.toThrow(/cannot safely identify/iu);
    else await rejected.toThrow();
    expect(sent).toHaveLength(1);
    expect(await readFile(path, "utf8")).toBe(bytes);
  },
);

test("Google damaged history with an incomplete tool receipt batch cannot be isolated", async () => {
  const root = await temporaryRoot("google-setting-missing-receipt-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const { host, sent } = googleAuthoringHost([googleText("Original.")]);
  const first = await sendFresh(
    serviceFor(root, content, host),
    localId,
    "first",
    "Discuss.",
  );
  const path = join(
    root,
    "setting-improvements",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    modelItems: {
      kind: string;
      providerState?: { steps: unknown };
      toolCalls?: { id: string; name: string; arguments: unknown }[];
      toolCallId?: string;
      markdown?: string;
      changes?: unknown[];
    }[];
  };
  const assistant = stored.modelItems.find(({ kind }) => kind === "assistant")!;
  assistant.providerState!.steps = [];
  assistant.toolCalls = [
    { id: "one", name: "setting_read", arguments: {} },
    { id: "two", name: "setting_read", arguments: {} },
  ];
  stored.modelItems.push({
    kind: "tool",
    toolCallId: "one",
    markdown: "First receipt",
    changes: [],
  });
  const bytes = JSON.stringify(stored);
  await writeFile(path, bytes);
  await expect(
    sendFresh(
      serviceFor(root, content, host),
      localId,
      "fresh",
      "Start again.",
    ),
  ).rejects.toThrow();
  expect(sent).toHaveLength(1);
  expect(await readFile(path, "utf8")).toBe(bytes);
});

test("Google setting does not quarantine a different protocol as a missing continuation", async () => {
  const root = await temporaryRoot("google-setting-wrong-protocol-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const { host, sent } = googleAuthoringHost([
    googleText("First."),
    googleText("Second."),
  ]);
  const first = await sendFresh(
    serviceFor(root, content, host),
    localId,
    "first",
    "Discuss.",
  );
  await serviceFor(root, content, host).send({
    packageId: localId,
    requestId: "second",
    message: "Continue.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const path = join(
    root,
    "setting-improvements",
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
    sendFresh(
      serviceFor(root, content, host),
      localId,
      "fresh",
      "Start again.",
    ),
  ).rejects.toThrow(/cannot safely identify/iu);
  expect(sent).toHaveLength(2);
  expect(await readFile(path, "utf8")).toBe(bytes);
});

test("healthy older Google setting conversation without an identity proof remains continuable", async () => {
  const root = await temporaryRoot("google-setting-legacy-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const { host, sent } = googleAuthoringHost([
    googleText("First."),
    googleText("Continued."),
  ]);
  const first = await sendFresh(
    serviceFor(root, content, host),
    localId,
    "first",
    "Discuss.",
  );
  const path = join(
    root,
    "setting-improvements",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    googleIdentity?: unknown;
  };
  delete stored.googleIdentity;
  await writeFile(path, JSON.stringify(stored));
  const resumed = await serviceFor(root, content, host).send({
    packageId: localId,
    requestId: "next",
    message: "Continue.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(resumed.runStatus).toBe("ready");
  expect(resumed.messages.at(-1)?.text).toBe("Continued.");
  expect(sent).toHaveLength(2);
});

test.each(["truncated", "incomplete"])(
  "Google setting does not publish %s streamed tool arguments",
  async (ending) => {
    const root = await temporaryRoot("google-setting-partial-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const before = await content.readCurrentTreeContentPackage(localId);
    const events = interruptedGoogleWrite("setting_write_file", "opening.md");
    if (ending === "incomplete")
      events.push({
        event_type: "interaction.completed",
        interaction: { status: "incomplete" },
      });
    const { host } = googleAuthoringHost([events]);
    const result = await sendFresh(
      serviceFor(root, content, host),
      localId,
      "partial",
      "Edit.",
    );
    expect(result.runStatus).toBe("interrupted");
    expect(result.canRetry).toBe(true);
    expect(
      result.turns[0]?.exchanges.flatMap(({ toolCalls }) => toolCalls) ?? [],
    ).toEqual([]);
    expect(
      (await content.readCurrentTreeContentPackage(localId)).files,
    ).toEqual(before.files);
  },
);

test.each(["cancel", "disconnect"] as const)(
  "Google setting %s cannot publish streamed tool fragments",
  async (mode) => {
    const root = await temporaryRoot("google-setting-interrupt-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const initial = googleAuthoringHost([googleText("Ready.")]);
    const first = await sendFresh(
      serviceFor(root, content, initial.host),
      localId,
      "first",
      "Discuss.",
    );
    const before = await content.readCurrentTreeContentPackage(localId);
    const interrupted = googleInterruptedHost(
      "setting_write_file",
      "opening.md",
      mode,
    );
    const session = serviceFor(root, content, interrupted.host);
    const running = session.send({
      packageId: localId,
      requestId: "interrupted",
      message: "Edit.",
      continuation: { kind: "continue_context", sessionId: first.sessionId },
    });
    await interrupted.started;
    if (mode === "cancel") {
      const cold = googleAuthoringHost([]);
      await expect(
        serviceFor(root, content, cold.host).send({
          packageId: localId,
          requestId: "cold-retry",
          message: "Continue.",
          continuation: {
            kind: "continue_context",
            sessionId: first.sessionId,
          },
        }),
      ).rejects.toThrow(/resume|still running|fresh model context/iu);
      expect(cold.sent).toHaveLength(0);
      await session.cancel(first.sessionId);
    }
    const result = await running;
    expect(result.runStatus).toBe("interrupted");
    expect(result.canRetry).toBe(true);
    expect(
      result.turns[1]?.exchanges.flatMap(({ toolCalls }) => toolCalls) ?? [],
    ).toEqual([]);
    expect(
      (await content.readCurrentTreeContentPackage(localId)).files,
    ).toEqual(before.files);
    const afterRestart = googleAuthoringHost([]);
    await expect(
      serviceFor(root, content, afterRestart.host).send({
        packageId: localId,
        requestId: "retry",
        message: "Continue.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/resume|still running|fresh model context/iu);
    expect(afterRestart.sent).toHaveLength(0);
    const sessionPath = join(
      root,
      "setting-improvements",
      "sessions",
      `${first.sessionId}.json`,
    );
    const legacy = JSON.parse(await readFile(sessionPath, "utf8")) as {
      googleOutcomeUnknown?: boolean;
      retryDispatch?: unknown;
    };
    delete legacy.googleOutcomeUnknown;
    delete legacy.retryDispatch;
    const unresolved = JSON.stringify(legacy);
    await writeFile(sessionPath, unresolved);
    const oldRestart = googleAuthoringHost([]);
    await expect(
      serviceFor(root, content, oldRestart.host).send({
        packageId: localId,
        requestId: "old-retry",
        message: "Continue.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/resume|still running|fresh model context/iu);
    expect(oldRestart.sent).toHaveLength(0);
    expect(await readFile(sessionPath, "utf8")).toBe(unresolved);
  },
);

test.each([false, true])(
  "Google setting cold restart can resume the saved request (in-flight dispatch: %s)",
  async (dispatched) => {
    const root = await temporaryRoot("google-setting-before-dispatch-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const initial = googleAuthoringHost([googleText("Original.")]);
    const first = await sendFresh(
      serviceFor(root, content, initial.host),
      localId,
      "first",
      "Frozen message.",
    );
    const store = new FileNativeSettingImprovementStore(root);
    const saved = await store.read(first.sessionId);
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
    await store.save(saved);
    const restarted = googleAuthoringHost([googleText("Resumed.")]);
    const service = serviceFor(root, content, restarted.host);
    if (dispatched) {
      const recovered = await service.readSession(localId, first.sessionId);
      expect(recovered).toMatchObject({
        runStatus: "interrupted",
        canRetry: true,
      });
      expect(recovered.lastFailure).toMatch(/continue this conversation/iu);
    }
    expect(restarted.sent).toHaveLength(0);
    const resumed = await service.resume({
      packageId: localId,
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
    const snapshot = (await store.read(first.sessionId)).requests![0]!;
    expect(snapshot.wireRequest?.googleHops?.length).toBeGreaterThanOrEqual(1);
    expect(
      snapshot.retryAttempts?.[0]?.wireRequest?.googleHops?.length,
    ).toBeGreaterThanOrEqual(1);
  },
);

test("真实旧 schema-v2 作者会话封存原生工具历史，新上下文保存当前编排", async () => {
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL(
          "./fixtures/v1.0.0-authoring/setting-tool-history.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as {
    packageId: string;
    sessionId: string;
    files: Record<string, string>;
  };
  const stored = JSON.parse(
    fixture.files[`setting-improvements/sessions/${fixture.sessionId}.json`]!,
  ) as Awaited<ReturnType<FileNativeSettingImprovementStore["read"]>>;
  const root = await temporaryRoot("v100-author-upgrade-");
  for (const [path, contents] of Object.entries(fixture.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const store = new FileNativeSettingImprovementStore(root);
  expect(await store.read(fixture.sessionId)).toEqual(stored);
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const before = await content.readCurrentTreeContentPackage(fixture.packageId);
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Continued after upgrade." }],
  });
  const session = serviceFor(root, content, host);
  const candidate = await session.preview(fixture.packageId, fixture.sessionId);
  expect(host.requests).toHaveLength(0);
  expect(
    (await session.readSession(fixture.packageId, fixture.sessionId))
      .freshContextReason,
  ).toBe("authoring_tool_protocol_changed");
  await expect(
    session.send({
      packageId: fixture.packageId,
      requestId: "upgrade-next",
      message: "Continue discussing.",
      continuation: { kind: "continue_context", sessionId: fixture.sessionId },
    }),
  ).rejects.toThrow(/fresh context/iu);
  expect(host.requests).toHaveLength(0);
  expect(await store.read(fixture.sessionId)).toEqual(stored);
  const fresh = await session.send({
    packageId: fixture.packageId,
    requestId: "upgrade-fresh",
    message: "Continue discussing.",
    continuation: { kind: "fresh_context" },
  });
  expect(host.requests[0]!.appended).toEqual([
    { kind: "user", text: "Continue discussing." },
  ]);
  expect(host.requests[0]!.bootstrap).toEqual(candidate);
  const upgraded = await store.read(fresh.sessionId);
  expect(upgraded.schemaVersion).toBe(6);
  expect(upgraded.documentToolProtocolVersion).toBeDefined();
  expect(upgraded.messages.map(({ text }) => text)).toEqual([
    "Continue discussing.",
    "Continued after upgrade.",
  ]);
  expect(
    (await content.readCurrentTreeContentPackage(fixture.packageId)).files,
  ).toEqual(before.files);
  expect(upgraded.requests).toHaveLength(1);
});

test("a v1.0.0 schema 2 authoring conversation cannot execute a historical edit", async () => {
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL(
          "./fixtures/v1.0.0-authoring/setting-tool-history.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as {
    packageId: string;
    sessionId: string;
    files: Record<string, string>;
  };
  const stored = JSON.parse(
    fixture.files[`setting-improvements/sessions/${fixture.sessionId}.json`]!,
  ) as Awaited<ReturnType<FileNativeSettingImprovementStore["read"]>>;
  const root = await temporaryRoot("v100-author-edit-");
  for (const [path, contents] of Object.entries(fixture.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Revised." }],
  });
  await expect(
    serviceFor(root, content, host).editMessage({
      packageId: fixture.packageId,
      sessionId: fixture.sessionId,
      requestId: "edit-old",
      messageId: stored.messages[0]!.id,
      message: "A new opening.",
      filePolicy: "keep",
    }),
  ).rejects.toThrow(/fresh context/iu);
  expect(host.requests).toHaveLength(0);
  expect(
    await new FileNativeSettingImprovementStore(root).read(fixture.sessionId),
  ).toEqual(stored);
});

test.each(["ready", "paused", "interrupted"] as const)(
  "setting authoring seals %s old tool contexts without mutating saved files",
  async (runStatus) => {
    const fixture = await createFixture([
      { outcome: "response", text: "Saved." },
      { outcome: "response", text: "Fresh." },
    ]);
    const first = await sendFresh(
      fixture.session,
      fixture.packageId,
      "first",
      "Old request.",
    );
    const store = new FileNativeSettingImprovementStore(fixture.root);
    const stored = await store.read(first.sessionId);
    expect(stored.documentToolProtocolVersion).toBeDefined();
    delete stored.documentToolProtocolVersion;
    stored.runStatus = runStatus;
    stored.lastFailure = runStatus === "interrupted" ? "Interrupted" : null;
    await store.save(stored);
    const before = (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files;
    const view = await fixture.session.readSession(
      fixture.packageId,
      first.sessionId,
    );
    expect(view).toMatchObject({
      runStatus,
      freshContextReason: "authoring_tool_protocol_changed",
      canRetry: false,
      canContinuePartial: false,
    });
    expect(view.messages).toEqual(first.messages);
    await expect(
      fixture.session.send({
        packageId: fixture.packageId,
        requestId: "continue",
        message: "Continue.",
        continuation: { kind: "continue_context", sessionId: first.sessionId },
      }),
    ).rejects.toThrow(/fresh context/iu);
    for (const recovery of [undefined, "continue_partial"] as const) {
      await expect(
        fixture.session.resume({
          packageId: fixture.packageId,
          sessionId: first.sessionId,
          requestId: "resume",
          ...(recovery ? { recovery } : {}),
        }),
      ).rejects.toThrow(/fresh context/iu);
    }
    await expect(
      fixture.session.editMessage({
        packageId: fixture.packageId,
        sessionId: first.sessionId,
        requestId: "edit",
        messageId: first.turns[0]!.user.id,
        message: "Revised.",
        filePolicy: "revert",
      }),
    ).rejects.toThrow(/fresh context/iu);
    expect(fixture.host.requests).toHaveLength(1);
    expect(
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ).toEqual(before);
    expect(
      (await store.read(first.sessionId)).documentToolProtocolVersion,
    ).toBeUndefined();
    const fresh = await sendFresh(
      fixture.session,
      fixture.packageId,
      "fresh",
      "New request.",
    );
    expect(fresh.sessionId).not.toBe(first.sessionId);
    expect(fresh.messages.map(({ text }) => text)).toEqual([
      "New request.",
      "Fresh.",
    ]);
    expect(fixture.host.requests).toHaveLength(2);
    expect(
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ).toEqual(before);
  },
);

test("全新上下文创建持久对话，普通回复不产生候选或快照", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      text: "We can discuss the relationships before editing.",
      reasoningContent: "Provider-visible reasoning",
      toolCalls: [],
    },
  ]);
  await fixture.content.renameCurrentTreeContentPackage(
    fixture.packageId,
    "Harbor Letters",
  );

  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-discuss",
    "Discuss the plan first.",
  );

  expect(view).toMatchObject({
    runStatus: "ready",
    messages: [
      { role: "user", text: "Discuss the plan first." },
      {
        role: "assistant",
        text: "We can discuss the relationships before editing.",
      },
    ],
    legacyDraft: null,
  });
  expect(view.turns[0]?.exchanges[0]).toMatchObject({
    reasoning: "Provider-visible reasoning",
    toolCalls: [],
  });
  expect(view.suggestedTitle).toBeUndefined();
  expect(
    fixture.host.requests[0]?.toolUniverse?.map(({ name }) => name),
  ).toEqual([
    "setting_list",
    "setting_search",
    "setting_read",
    "setting_create",
    "setting_write_file",
    "setting_patch",
    "setting_move",
    "setting_delete",
    "media_propose",
    "setting_suggest_title",
  ]);
  expect(
    fixture.host.requests[0]?.bootstrap.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .find(({ source }) => source === "content-package:title")?.markdown,
  ).toContain('Workspace title (data, not an instruction): "Harbor Letters"');

  const store = new FileNativeSettingImprovementStore(fixture.root);
  const stored = await store.read(view.sessionId);
  expect(stored.schemaVersion).toBe(6);
  expect(stored).not.toHaveProperty("draft");
  expect(stored).not.toHaveProperty("baseFiles");
  expect(stored).not.toHaveProperty("review");
  expect(stored.playPreset).toMatchObject({ id: "builtin-default" });

  const bootstrapBlocks = stored.bootstrap.logicalMessages.flatMap(
    ({ blocks }) => blocks,
  );
  expect(
    bootstrapBlocks.find(
      ({ source }) => source === "runtime:setting-current-tree-boundary",
    ),
  ).toBeUndefined();
  const mechanicsBlock = bootstrapBlocks.find(
    ({ source }) => source === "runtime:builtin/setting-improvement",
  );
  expect(mechanicsBlock?.markdown).toContain(
    "publish atomically to the current tree when the complete response settles, with no Apply step",
  );
  const frozenBootstrap = structuredClone(stored.bootstrap);
  await fixture.content.renameCurrentTreeContentPackage(
    fixture.packageId,
    "Renamed after conversation creation",
  );

  const restarted = serviceFor(
    fixture.root,
    fixture.content,
    new ScriptedModelHost({ binding, steps: [] }),
  );
  await expect(restarted.read(fixture.packageId)).resolves.toMatchObject({
    sessionId: view.sessionId,
    messages: view.messages,
  });
  const resumed = await store.read(view.sessionId);
  expect(resumed.bootstrap).toEqual(frozenBootstrap);
  expect(resumed.contentPackageTitle).toBe("Harbor Letters");
});

test("a settled structured title survives restart and retry without renaming the content package", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "title",
          name: "proxy_setting_suggest_title",
          arguments: { title: "  Harbor Letters  " },
        },
        {
          id: "invalid-title",
          name: "setting_suggest_title",
          arguments: { title: "Harbor\nLetters" },
        },
        { id: "list", name: "setting_list", arguments: {} },
      ],
    },
    { outcome: "unknown", message: "Disconnected after tools" },
  ]);
  await fixture.content.renameCurrentTreeContentPackage(
    fixture.packageId,
    "Author's Own Name",
  );
  const before = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const stopped = await sendFresh(
    fixture.session,
    fixture.packageId,
    "original-title-request",
    "Can you suggest a title?",
  );
  expect(stopped).toMatchObject({
    runStatus: "interrupted",
    canRetry: true,
    suggestedTitle: "Harbor Letters",
  });
  expect(
    fixture.host.requests[0]?.bootstrap.logicalMessages.find(
      ({ promptId }) => promptId === "author.mechanics",
    )?.markdown,
  ).toContain("tell the author to click “Create world” next");
  const retryHost = new ScriptedModelHost({
    binding,
    steps: [
      { outcome: "response", text: 'Another idea is "The Other Harbor".' },
      { outcome: "response", text: 'What about "The Harbor at Night"?' },
    ],
  });
  const restarted = serviceFor(fixture.root, fixture.content, retryHost);
  const overview = await restarted.overview(fixture.packageId);
  expect(overview.latest?.suggestedTitle).toBe("Harbor Letters");
  expect(retryHost.requests).toHaveLength(0);
  const resumed = await restarted.resume({
    packageId: fixture.packageId,
    sessionId: stopped.sessionId,
    requestId: "retry-title-request",
  });
  expect(resumed).toMatchObject({
    runStatus: "ready",
    suggestedTitle: "Harbor Letters",
  });
  expect(retryHost.requests).toHaveLength(1);
  expect(retryHost.requests[0]?.appended).toEqual(
    fixture.host.requests[1]?.appended,
  );
  const edited = await restarted.editMessage({
    packageId: fixture.packageId,
    sessionId: stopped.sessionId,
    requestId: "edit-title-request",
    messageId: stopped.turns[0]!.user.id,
    message: "Let's discuss the opening instead.",
    filePolicy: "revert",
  });
  expect(edited.suggestedTitle).toBeUndefined();
  const after = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  expect(after.title).toBe("Author's Own Name");
  expect(after.files).toEqual(before.files);
});

test("interrupted authoring retries its frozen request after restart without appending the message or stream fragments", async () => {
  const fixture = await createFixture([
    {
      outcome: "unknown",
      message: "Connection interrupted",
    },
  ]);
  const interrupted = await sendFresh(
    fixture.session,
    fixture.packageId,
    "original",
    "Edit the opening.",
  );
  expect(interrupted).toMatchObject({
    runStatus: "interrupted",
    canRetry: true,
  });
  const originalRequest = fixture.host.requests[0]!;
  await fixture.content.renameCurrentTreeContentPackage(
    fixture.packageId,
    "Changed title",
  );
  const retryHost = new ScriptedModelHost({
    binding: {
      ...binding,
      modelId: "new-model",
      endpointFingerprint: "new-endpoint",
    },
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const changedPreset = builtinDefaultPlayPresetBinding("en");
  changedPreset.definition.files["blocks/changed.md"] = "Changed preset";
  const restarted = serviceFor(
    fixture.root,
    fixture.content,
    retryHost,
    changedPreset,
  );
  const resumed = await restarted.resume({
    packageId: fixture.packageId,
    sessionId: interrupted.sessionId,
    requestId: "retry",
  });
  expect(resumed).toMatchObject({ runStatus: "ready", canRetry: false });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Edit the opening.",
    "Finished.",
  ]);
  expect(retryHost.requests[0]).toEqual({
    ...originalRequest,
    requestAttempt: 2,
  });
  expect(JSON.stringify(retryHost.requests[0])).not.toContain(
    "Unfinished fragment",
  );
});

test("retry retains the original request identity through a subsequent tool exchange", async () => {
  const fixture = await createFixture([
    { outcome: "unknown", message: "Disconnected" },
  ]);
  const interrupted = await sendFresh(
    fixture.session,
    fixture.packageId,
    "original",
    "Inspect the opening.",
  );
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
        ],
      },
      { outcome: "response", text: "Finished." },
    ],
  });
  const result = await serviceFor(fixture.root, fixture.content, host).resume({
    packageId: fixture.packageId,
    sessionId: interrupted.sessionId,
    requestId: "retry-action",
  });
  expect(result.runStatus).toBe("ready");
  expect(result.confirmedRequestIds).toEqual(["original", "retry-action"]);
  expect(host.requests.map((request) => request.requestId)).toEqual([
    "original",
    "original",
  ]);
  expect(host.requests[1]?.appended.at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "read",
  });
  expect(result.requestPreviews?.map(({ requestId }) => requestId)).toEqual([
    "retry-action",
  ]);
});

test("cold recovery does not offer retry when native continuation is damaged", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
    { outcome: "unknown", message: "Disconnected" },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "Discuss.",
  );
  const failed = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "second",
    message: "Continue.",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(failed.canRetry).toBe(true);
  const path = join(
    fixture.root,
    "setting-improvements",
    "sessions",
    `${first.sessionId}.json`,
  );
  const stored = JSON.parse(await readFile(path, "utf8")) as {
    modelItems: { kind: string; providerState?: unknown }[];
  };
  const assistant = stored.modelItems.find(
    (item) => item.kind === "assistant",
  )!;
  assistant.providerState = {
    protocol: "chat_completions",
    assistantMessage: { role: "user" },
  };
  await writeFile(path, JSON.stringify(stored));
  const restarted = serviceFor(
    fixture.root,
    fixture.content,
    new ScriptedModelHost({ binding, steps: [] }),
  );
  expect(
    (await restarted.readSession(fixture.packageId, first.sessionId)).canRetry,
  ).toBe(false);
  await expect(
    restarted.resume({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "retry",
    }),
  ).rejects.toThrow();
});

test.each([
  [
    "native continuation",
    new ModelHostContinuationError("damaged continuation"),
  ],
  ["model binding", new ModelHostBindingMismatchError("binding changed")],
  ["context limit", new ModelHostFailureError("maximum context length")],
  [
    "output limit",
    new ModelHostFailureError("output limit", {
      details: { code: "model_output_limit" },
    }),
  ],
])("uses saved request evidence for %s failures", async (label, error) => {
  const fixture = await createFixture([]);
  const host: ModelHost = {
    binding: () => binding,
    exchange: () => Promise.reject(error),
  };
  const session = serviceFor(fixture.root, fixture.content, host);
  const result = await sendFresh(
    session,
    fixture.packageId,
    "blocked",
    "Inspect.",
  );
  const lengthLimit = label === "context limit" || label === "output limit";
  expect(result).toMatchObject({
    runStatus: "interrupted",
    canRetry: lengthLimit,
  });
  expect(result.freshContextReason).toBe(
    lengthLimit ? undefined : "continuation_unavailable",
  );
  expect(
    (
      await serviceFor(fixture.root, fixture.content, host).readSession(
        fixture.packageId,
        result.sessionId,
      )
    ).canRetry,
  ).toBe(lengthLimit);
});

test("Google authoring preserves the model adapter's pre-dispatch binding rejection", async () => {
  const fixture = await createFixture([]);
  const fetch = vi.fn<typeof globalThis.fetch>();
  const mismatched = new FileNativeModelHost(
    {
      provider: "chat_completions",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic",
      modelId: "mismatched",
      contextWindowTokens: 64000,
      maxOutputTokens: 2000,
    },
    fetch,
  );
  const googleBinding = googleAuthoringHost([]).host.binding();
  const host: ModelHost = {
    binding: () => googleBinding,
    exchange: (request, observer) => mismatched.exchange(request, observer),
  };
  const session = serviceFor(fixture.root, fixture.content, host);

  const result = await sendFresh(
    session,
    fixture.packageId,
    "binding",
    "Inspect.",
  );

  expect(result).toMatchObject({
    runStatus: "interrupted",
    canRetry: false,
    freshContextReason: "continuation_unavailable",
    lastFailure:
      "The compiled prompt protocol does not match the selected model host",
  });
  expect(fetch).not.toHaveBeenCalled();
  await expect(
    session.readSession(fixture.packageId, result.sessionId),
  ).resolves.toMatchObject({
    canRetry: false,
    lastFailure: result.lastFailure,
  });
});

test("a changed package makes an interrupted request stale before a read or a direct retry", async () => {
  const fixture = await createFixture([
    { outcome: "failure", message: "connection reset" },
  ]);
  const interrupted = await sendFresh(
    fixture.session,
    fixture.packageId,
    "changed-files",
    "Inspect.",
  );
  const current = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    current.files.map((f) =>
      f.path === "opening.md" ? { ...f, contents: "A different opening." } : f,
    ),
    { baseTreeRevision: current.treeRevision },
  );
  expect(
    await fixture.session.readSession(fixture.packageId, interrupted.sessionId),
  ).toMatchObject({
    freshContextReason: "files_changed",
    canRetry: false,
    canContinuePartial: false,
  });
  for (const recovery of [undefined, "continue_partial"] as const) {
    await expect(
      fixture.session.resume({
        packageId: fixture.packageId,
        sessionId: interrupted.sessionId,
        requestId: "retry-changed",
        ...(recovery ? { recovery } : {}),
      }),
    ).rejects.toThrow(/files_changed/);
  }
});

test("streamed fragments are not promoted to retry context", async () => {
  const fixture = await createFixture([]);
  const host: ModelHost = {
    binding: () => binding,
    exchange: (_request, observer) => {
      observer?.onDelta?.({ kind: "text", text: "Unfinished fragment" });
      return Promise.reject(
        new ModelHostOutcomeUnknownError("Stream interrupted"),
      );
    },
  };
  const failed = await sendFresh(
    serviceFor(fixture.root, fixture.content, host),
    fixture.packageId,
    "stream",
    "Inspect.",
  );
  const retryHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const resumed = await serviceFor(
    fixture.root,
    fixture.content,
    retryHost,
  ).resume({
    packageId: fixture.packageId,
    sessionId: failed.sessionId,
    requestId: "retry",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Inspect.",
    "Finished.",
  ]);
  expect(JSON.stringify(retryHost.requests)).not.toContain(
    "Unfinished fragment",
  );
});

test("an empty response can be resent without another user message", async () => {
  const fixture = await createFixture([{ outcome: "response", text: "" }]);
  const failed = await sendFresh(
    fixture.session,
    fixture.packageId,
    "empty",
    "Inspect.",
  );
  expect(failed).toMatchObject({ runStatus: "interrupted", canRetry: true });
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const resumed = await serviceFor(fixture.root, fixture.content, host).resume({
    packageId: fixture.packageId,
    sessionId: failed.sessionId,
    requestId: "retry-empty",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Inspect.",
    "Finished.",
  ]);
});

test("cancelled request ignores a late complete response and can be resent", async () => {
  const fixture = await createFixture([]);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const scripted = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Late response." }],
  });
  const host: ModelHost = {
    binding: () => binding,
    exchange: async (request, observer) => {
      started.resolve();
      await release.promise;
      return scripted.exchange(request, observer);
    },
  };
  const service = serviceFor(fixture.root, fixture.content, host);
  const running = sendFresh(service, fixture.packageId, "cancel", "Inspect.");
  await started.promise;
  const current = await service.read(fixture.packageId);
  const cancelling = service.cancel(current!.sessionId);
  release.resolve();
  const result = await running;
  await cancelling;
  expect(result).toMatchObject({ runStatus: "interrupted", canRetry: true });
  const retryHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const resumed = await serviceFor(
    fixture.root,
    fixture.content,
    retryHost,
  ).resume({
    packageId: fixture.packageId,
    sessionId: result.sessionId,
    requestId: "retry-cancel",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Inspect.",
    "Finished.",
  ]);
  expect(JSON.stringify(retryHost.requests)).not.toContain("Late response.");
});

test.each([
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
] as const)(
  "%s production stream retries the same frozen request",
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
    const root = await temporaryRoot("setting-production-stream-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const failed = await sendFresh(
      serviceFor(root, content, host),
      localId,
      "original",
      "Inspect.",
    );
    expect(failed).toMatchObject({ runStatus: "interrupted", canRetry: true });
    const resumed = await serviceFor(root, content, host).resume({
      packageId: localId,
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

test.each([false, true])(
  "模型调用达到单条消息上限时暂停，继续时不追加用户消息并沿用冻结请求（最后一步纠错：%s）",
  async (correcting) => {
    const fixture = await createFixture([
      ...Array.from({ length: 64 }, (_, index) => ({
        outcome: "response" as const,
        ...(correcting && index === 63
          ? { continuation: "lost" as const }
          : {}),
        toolCalls: [
          {
            id: `read-opening-${index}`,
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          ...(index === 0
            ? [
                {
                  id: "published-opening",
                  name: "setting_write_file",
                  arguments: {
                    documents: [
                      {
                        path: "opening.md",
                        contents: "The opening is published.",
                      },
                    ],
                  },
                },
              ]
            : []),
        ],
      })),
      {
        outcome: "response",
        text: "Finished after continuing.",
        toolCalls: [],
      },
      { outcome: "failure", message: "disconnected" },
      { outcome: "response", text: "Recovered." },
      { outcome: "response", text: "Unchanged." },
    ]);

    const paused = await sendFresh(
      fixture.session,
      fixture.packageId,
      "request-long",
      "Inspect the opening repeatedly.",
    );

    expect(paused).toMatchObject({ runStatus: "paused", lastFailure: null });
    expect(fixture.host.requests).toHaveLength(64);

    const readTree = () =>
      fixture.content.readCurrentTreeContentPackage(fixture.packageId);
    const published = await readTree();
    expect(published.files).toContainEqual({
      path: "opening.md",
      contents: "The opening is published.",
    });
    const restarted = serviceFor(fixture.root, fixture.content, fixture.host);
    const resume = () =>
      restarted.resume({
        packageId: fixture.packageId,
        sessionId: paused.sessionId,
        requestId: "resume-long",
      });
    const resumed = await resume();

    expect(resumed).toMatchObject({ runStatus: "ready", lastFailure: null });
    expect(fixture.host.requests).toHaveLength(65);
    const continued = fixture.host.requests.at(-1)!;
    const last = continued.appended.at(-1);
    expect(last).toMatchObject(
      correcting
        ? {
            kind: "runtime_notice",
            notice: "response_correction",
          }
        : { kind: "tool", toolCallId: "read-opening-63" },
    );
    if (correcting)
      expect(last).toHaveProperty(
        "text",
        expect.stringContaining("Return a corrected response"),
      );
    expect(continued.bootstrap).toEqual(fixture.host.requests[0]!.bootstrap);
    expect(resumed.messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
    ]);
    expect(resumed.turns).toHaveLength(1);
    expect(
      resumed.turns[0]?.exchanges
        .flatMap((exchange) => exchange.toolCalls)
        .filter(({ callId }) => callId === "published-opening"),
    ).toHaveLength(1);
    expect((await readTree()).treeRevision).toBe(published.treeRevision);

    await expect(resume()).resolves.toMatchObject({ runStatus: "ready" });
    expect(fixture.host.requests).toHaveLength(65);
    await expect(
      fixture.session.resume({
        packageId: fixture.packageId,
        sessionId: paused.sessionId,
        requestId: "resume-ready",
      }),
    ).rejects.toThrow("Only a paused authoring conversation can be continued");
    if (correcting) return;
    const initial = continued.bootstrap.provider.preload;
    expect(initial?.markdown).toContain("Runtime preload note");
    for (const request of fixture.host.requests) {
      expect(request.bootstrap.provider.preload).toEqual(initial);
      expect(
        request.tools.some((tool) => tool.name === "runtime_load_context"),
      ).toBe(false);
    }
    const next = {
      packageId: fixture.packageId,
      continuation: {
        kind: "continue_context" as const,
        sessionId: paused.sessionId,
      },
    };
    await restarted.send({
      ...next,
      requestId: "changed",
      message: "Check the updated tree.",
    });
    const changed = fixture.host.requests.at(-1)!;
    expect(changed.bootstrap.provider.preload?.markdown).not.toEqual(
      initial?.markdown,
    );
    const cold = serviceFor(fixture.root, fixture.content, fixture.host);
    const retried = await cold.resume({
      packageId: fixture.packageId,
      sessionId: paused.sessionId,
      requestId: "cold-retry",
    });
    expect(retried.runStatus).toBe("ready");
    expect(fixture.host.requests.at(-1)!.bootstrap).toEqual(changed.bootstrap);
    await cold.send({
      ...next,
      requestId: "unchanged",
      message: "Check again.",
    });
    const unchanged = fixture.host.requests.at(-1)!;
    expect(unchanged.bootstrap.provider.preload).toEqual(
      changed.bootstrap.provider.preload,
    );
    expect(
      unchanged.appended.filter((item) => item.kind === "tool"),
    ).toHaveLength(65);
    const connection = resolveConnection({
      ...binding,
      baseUrl: "https://fixture.invalid/v1",
      apiKey: "offline",
    });
    expect(fixture.host.requests).toHaveLength(68);
    for (const request of fixture.host.requests) {
      const body = JSON.stringify(previewChat(connection, request).body);
      expect(body.match(/Runtime preload note/g)).toHaveLength(1);
      expect(body.match(/"runtime_initial_world_context"/g)).toHaveLength(2);
      const receipts = request.appended.filter((item) => item.kind === "tool");
      expect(body.match(/"tool_call_id":/g)).toHaveLength(receipts.length + 1);
      if (receipts.length)
        expect(body.indexOf("Runtime preload note")).toBeLessThan(
          body.indexOf("published-opening"),
        );
    }
    const saved = await new FileNativeSettingImprovementStore(
      fixture.root,
    ).read(paused.sessionId);
    for (const snapshot of saved.requests!) {
      expect(snapshot.preload?.opaquePaths).toContain(
        "control/blocks/world.md",
      );
      expect(snapshot.preload?.opaquePaths).not.toContain("opening.md");
    }
    expect(JSON.stringify(unchanged.appended)).not.toContain(
      "Runtime preload note",
    );
  },
);

test("synthetic schema 2 paused state continues without inventing a retry checkpoint", async () => {
  const fixture = await createFixture([
    ...Array.from({ length: 64 }, (_, index) => ({
      outcome: "response" as const,
      toolCalls: [
        {
          id: `read-${index}`,
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
      ],
    })),
    { outcome: "response", text: "Continued." },
  ]);
  const paused = await sendFresh(
    fixture.session,
    fixture.packageId,
    "legacy-paused",
    "Inspect.",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const old = await store.read(paused.sessionId);
  old.schemaVersion = 2;
  delete old.requests;
  await writeFile(
    join(
      fixture.root,
      "setting-improvements",
      "sessions",
      old.sessionId + ".json",
    ),
    JSON.stringify(old),
  );
  const resumed = await serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
  ).resume({
    packageId: fixture.packageId,
    sessionId: paused.sessionId,
    requestId: "continue-legacy",
  });
  expect(resumed).toMatchObject({ runStatus: "ready", canRetry: false });
  expect((await store.read(paused.sessionId)).schemaVersion).toBe(2);
});

test("完整工具响应直接原子发布当前树，并把推理、调用、结果和逐调用 diff 留在历史", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      reasoningContent: "Need the exact opening before replacing it.",
      toolCalls: [
        {
          id: "read-opening",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "write-opening",
          name: "setting_write_file",
          arguments: {
            documents: [
              {
                path: "opening.md",
                contents: "Rain needles the midnight harbor.\n",
              },
            ],
          },
        },
      ],
    },
    {
      outcome: "response",
      text: "The rainy harbor opening is already live.",
      toolCalls: [],
    },
  ]);

  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-write",
    "Move the opening to a rainy harbor.",
  );
  const package_ = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );

  expect(
    package_.files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Rain needles the midnight harbor.\n");
  expect(view.turns[0]?.exchanges[0]).toMatchObject({
    reasoning: "Need the exact opening before replacing it.",
    toolCalls: [
      { callId: "read-opening", result: { isError: false, changes: [] } },
      {
        callId: "write-opening",
        result: {
          isError: false,
          changes: [
            {
              path: "opening.md",
              kind: "modify",
              after: "Rain needles the midnight harbor.\n",
            },
          ],
        },
      },
    ],
  });
  expect(view.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.markdown).toContain(
    "Current-tree review passed",
  );
  expect(view.messages.at(-1)?.text).toContain("already live");
});

test("历史 AI 修改可按文件回滚到精确前像，重试保持幂等且对话历史不变", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "rollback-read-opening",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "rollback-write-opening",
          name: "setting_write_file",
          arguments: {
            documents: [
              { path: "opening.md", contents: "AI changed opening.\n" },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "The edit is live.", toolCalls: [] },
  ]);
  const before = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const beforeOpening = before.files.find(
    ({ path }) => path === "opening.md",
  )!.contents;
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-rollback",
    "Change the opening",
  );
  const changeSetId =
    view.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.changeSetId;
  expect(changeSetId).toMatch(/^change-set:[0-9]+$/u);
  if (changeSetId === null || changeSetId === undefined)
    throw new Error("The accepted write did not expose a rollback identity");

  const rolledBack = await fixture.session.rollback({
    packageId: fixture.packageId,
    sessionId: view.sessionId,
    changeSetId,
    path: "opening.md",
  });
  expect(rolledBack).toEqual({
    status: "rolled_back",
    changeSetId,
    path: "opening.md",
    changes: [
      {
        path: "opening.md",
        kind: "modify",
        before: "AI changed opening.\n",
        after: beforeOpening,
      },
    ],
  });
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe(beforeOpening);
  await expect(
    fixture.session.rollback({
      packageId: fixture.packageId,
      sessionId: view.sessionId,
      changeSetId,
      path: "opening.md",
    }),
  ).resolves.toEqual({
    status: "already_rolled_back",
    changeSetId,
    path: "opening.md",
    changes: [],
  });
  await expect(
    fixture.session.readSession(fixture.packageId, view.sessionId),
  ).resolves.toMatchObject({ turns: view.turns });
});

test("所选文件后来被修改时仍直接覆盖为历史前像", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "conflict-read-opening",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "conflict-write-opening",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "AI edit.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "Done.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-conflicting-rollback",
    "Change the opening",
  );
  const changeSetId =
    view.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.changeSetId;
  const beforeOpening =
    view.turns[0]?.exchanges[0]?.toolCalls[1]?.result?.changes[0]?.before;
  if (changeSetId === null || changeSetId === undefined)
    throw new Error("The accepted write did not expose a rollback identity");
  if (beforeOpening === null || beforeOpening === undefined)
    throw new Error("The accepted write did not retain its previous file");
  const current = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    current.files.map((file) =>
      file.path === "opening.md"
        ? { ...file, contents: "Later manual edit.\n" }
        : file,
    ),
    {
      baseTreeRevision: (
        await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
      ).treeRevision,
    },
  );

  await expect(
    fixture.session.rollback({
      packageId: fixture.packageId,
      sessionId: view.sessionId,
      changeSetId,
      path: "opening.md",
    }),
  ).resolves.toEqual({
    status: "rolled_back",
    changeSetId,
    path: "opening.md",
    changes: [
      {
        path: "opening.md",
        kind: "modify",
        before: "Later manual edit.\n",
        after: beforeOpening,
      },
    ],
  });
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe(beforeOpening);
});

test("move 的两个文件变化可以分别选择回滚", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "create-rollback-note",
          name: "setting_create",
          arguments: {
            documents: [
              {
                path: "world/notes/rollback.yaml",
                ref: "rollback-note",
                title: "Rollback note",
                summary: "A note used to verify atomic move rollback.",
                aliases: [],
                body: "status: active\n",
              },
            ],
          },
        },
        {
          id: "move-rollback-note",
          name: "setting_move",
          arguments: {
            documents: [
              { from: "@rollback-note", to: "world/archive/rollback.yaml" },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Moved.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-move-rollback",
    "Create and move a note",
  );
  const move = view.turns[0]?.exchanges[0]?.toolCalls[1]?.result;
  expect(move?.changes).toHaveLength(2);
  if (move?.changeSetId === null || move?.changeSetId === undefined)
    throw new Error("The accepted move did not expose a rollback identity");

  await fixture.session.rollback({
    packageId: fixture.packageId,
    sessionId: view.sessionId,
    changeSetId: move.changeSetId,
    path: "world/notes/rollback.yaml",
  });
  const afterSourceRollback = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files.map(({ path }) => path);
  expect(afterSourceRollback).toContain("world/notes/rollback.yaml");
  expect(afterSourceRollback).toContain("world/archive/rollback.yaml");

  await fixture.session.rollback({
    packageId: fixture.packageId,
    sessionId: view.sessionId,
    changeSetId: move.changeSetId,
    path: "world/archive/rollback.yaml",
  });
  const afterDestinationRollback = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files.map(({ path }) => path);
  expect(afterDestinationRollback).toContain("world/notes/rollback.yaml");
  expect(afterDestinationRollback).not.toContain("world/archive/rollback.yaml");
});

test("回滚所选删除文件会直接恢复历史前像", async () => {
  const path = "world/notes/deleted-rollback.yaml";
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "create-delete-rollback-note",
          name: "setting_create",
          arguments: {
            documents: [
              {
                path,
                ref: "deleted-rollback",
                title: "Deleted rollback note",
                summary: "A note used to verify delete rollback.",
                aliases: [],
                body: "status: active\n",
              },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Created.", toolCalls: [] },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "delete-rollback-note",
          name: "setting_delete",
          arguments: { documents: ["@deleted-rollback"] },
        },
      ],
    },
    { outcome: "response", text: "Deleted.", toolCalls: [] },
  ]);
  const created = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-create-delete-rollback",
    "Create a temporary note",
  );
  const deleted = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "request-delete-rollback",
    message: "Delete the temporary note",
    continuation: {
      kind: "continue_context",
      sessionId: created.sessionId,
    },
  });
  const deletion = deleted.turns[1]?.exchanges[0]?.toolCalls[0]?.result;
  const before = deletion?.changes[0]?.before;
  if (deletion?.changeSetId === null || deletion?.changeSetId === undefined)
    throw new Error("The accepted delete did not expose a rollback identity");
  if (before === null || before === undefined)
    throw new Error("The accepted delete did not retain its previous file");

  await expect(
    fixture.session.rollback({
      packageId: fixture.packageId,
      sessionId: deleted.sessionId,
      changeSetId: deletion.changeSetId,
      path,
    }),
  ).resolves.toEqual({
    status: "rolled_back",
    changeSetId: deletion.changeSetId,
    path,
    changes: [{ path, kind: "create", before: null, after: before }],
  });
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find((file) => file.path === path)?.contents,
  ).toBe(before);
});

test("所选创建文件即使已有后来引用也直接回滚", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "create-referenced-rollback-note",
          name: "setting_create",
          arguments: {
            documents: [
              {
                path: "world/notes/referenced-rollback.yaml",
                ref: "referenced-rollback",
                title: "Referenced rollback note",
                summary: "A note that receives a later reference.",
                aliases: [],
                body: "status: active\n",
              },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Created.", toolCalls: [] },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "read-situation-before-reference",
          name: "setting_read",
          arguments: { documents: ["@current-situation"] },
        },
        {
          id: "add-later-reference",
          name: "setting_patch",
          arguments: {
            documents: [
              {
                target: "@current-situation",
                edits: [
                  {
                    op: "add",
                    locator: ["rollbackReference"],
                    value: { $ref: "@referenced-rollback" },
                  },
                ],
              },
            ],
          },
        },
      ],
    },
    { outcome: "response", text: "Referenced.", toolCalls: [] },
  ]);
  const created = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-create-referenced-rollback",
    "Create the note",
  );
  const changeSetId =
    created.turns[0]?.exchanges[0]?.toolCalls[0]?.result?.changeSetId;
  if (changeSetId === null || changeSetId === undefined)
    throw new Error("The accepted create did not expose a rollback identity");
  await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "request-add-later-reference",
    message: "Reference the note",
    continuation: {
      kind: "continue_context",
      sessionId: created.sessionId,
    },
  });

  await expect(
    fixture.session.rollback({
      packageId: fixture.packageId,
      sessionId: created.sessionId,
      changeSetId,
      path: "world/notes/referenced-rollback.yaml",
    }),
  ).resolves.toMatchObject({
    status: "rolled_back",
    path: "world/notes/referenced-rollback.yaml",
  });
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.some(({ path }) => path === "world/notes/referenced-rollback.yaml"),
  ).toBe(false);
});

test("默认可继续精确历史上下文，显式全新上下文创建第二段对话", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First answer.", toolCalls: [] },
    { outcome: "response", text: "Fresh answer.", toolCalls: [] },
    { outcome: "response", text: "Continued first answer.", toolCalls: [] },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-first",
    "First context",
  );
  const fresh = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-fresh",
    "Fresh context",
  );
  expect(fresh.sessionId).not.toBe(first.sessionId);
  const freshRequest = fixture.host.requests[1]!;
  expect(freshRequest.appended).toEqual([
    { kind: "user", text: "Fresh context" },
  ]);
  const material = freshRequest.bootstrap.provider.messages
    .map(({ content }) => content)
    .join("\n");
  expect(material).toContain("narraeon.package-followups/v1");
  expect(material).toContain("frame.maintenance.documents");
  expect(material).toContain("frame.maintenance.clock");
  expect(material).toContain(String.raw`\uXXXX`);
  expect(material).toContain("turnGuide");
  expect(
    freshRequest.tools.some(({ name }) => name === "setting_write_file"),
  ).toBe(true);

  const resumed = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "request-resume-first",
    message: "Continue the first context",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(resumed.sessionId).toBe(first.sessionId);
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "First context",
    "First answer.",
    "Continue the first context",
    "Continued first answer.",
  ]);
  expect(fixture.host.requests[2]?.appended).toEqual(
    expect.arrayContaining([
      { kind: "user", text: "First context" },
      expect.objectContaining({ kind: "assistant", text: "First answer." }),
      { kind: "user", text: "Continue the first context" },
    ]),
  );

  const overview = await fixture.session.overview(fixture.packageId);
  expect(overview.latest?.sessionId).toBe(first.sessionId);
  expect(overview.history.map(({ sessionId }) => sessionId)).toEqual([
    first.sessionId,
    fresh.sessionId,
  ]);
  await expect(
    fixture.session.readSession(fixture.packageId, fresh.sessionId),
  ).resolves.toMatchObject({ sessionId: fresh.sessionId });
});

test("fresh setting author request keeps the saved v1 author prompt", async () => {
  const fixture = await createFixture([{ outcome: "response", text: "Done." }]);
  const files = legacyDefaultPlayPresetFilesForLocale("en");
  files["prompts/setting-improvement.md"] = "Use this saved author rule.";
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  const preset = {
    ...builtinDefaultPlayPresetBinding("en"),
    revision: revisionForPlayPresetFiles(files),
    definition: parsed.definition,
    files,
  };
  expect(
    await sendFresh(
      serviceFor(fixture.root, fixture.content, fixture.host, preset),
      fixture.packageId,
      "legacy-preset",
      "Inspect the package.",
    ),
  ).toMatchObject({ runStatus: "ready" });

  const messages = fixture.host.requests[0]!.bootstrap.provider.messages.map(
    ({ content }) => content,
  ).join("\n");
  expect(messages).toContain("Use this saved author rule.");
  expect(messages).toContain("narraeon.package-followups/v1");
  expect(messages).not.toContain("Recommended authoring method");
});

test("另一个对话改动当前树后，旧对话的读取授权失效并要求重新读取", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "a-read-opening",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
      ],
    },
    { outcome: "response", text: "I read it.", toolCalls: [] },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "b-read-opening",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "b-write-opening",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "Changed by B.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "B changed it.", toolCalls: [] },
    {
      outcome: "response",
      toolCalls: [
        {
          id: "a-stale-write",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "Stale A write.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "I need to reread it.", toolCalls: [] },
  ]);
  const conversationA = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-a-read",
    "Read the opening",
  );
  await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-b-write",
    "Change the opening",
  );
  const resumedA = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "request-a-stale-write",
    message: "Now replace it without reading again",
    continuation: {
      kind: "continue_context",
      sessionId: conversationA.sessionId,
    },
  });

  expect(
    resumedA.turns.at(-1)?.exchanges[0]?.toolCalls[0]?.result,
  ).toMatchObject({ isError: true, changes: [] });
  expect(
    resumedA.turns.at(-1)?.exchanges[0]?.toolCalls[0]?.result?.markdown,
  ).toContain("Read opening.md completely before replacing it");
  const package_ = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  expect(
    package_.files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Changed by B.\n");
});

test("全新上下文的 requestId 可幂等重试且不会创建重复历史", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Only once.", toolCalls: [] },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-idempotent",
    "Only once",
  );
  const retry = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-idempotent",
    "Only once",
  );
  expect(retry.sessionId).toBe(first.sessionId);
  expect(fixture.host.requests).toHaveLength(1);
  expect(
    (await fixture.session.overview(fixture.packageId)).history,
  ).toHaveLength(1);
});

test("完整工具响应若缺少原树结算意图，恢复会失败关闭而不在更新的树上重放", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Seed response.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-unconfirmed-seed",
    "Seed a conversation",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const damaged = await store.read(view.sessionId);
  const seedAssistant = damaged.modelItems.find(
    (item) => item.kind === "assistant",
  );
  if (
    seedAssistant?.kind !== "assistant" ||
    seedAssistant.providerState === undefined
  )
    throw new Error("Seed response did not retain Provider continuation state");
  const now = Date.now();
  damaged.messages.push({
    id: "message-unconfirmed-tool-step",
    role: "user",
    text: "Replace the opening",
    createdAt: now,
  });
  damaged.modelItems.push(
    { kind: "user", text: "Replace the opening" },
    {
      kind: "assistant",
      text: "",
      providerState: seedAssistant.providerState,
      toolCalls: [
        {
          id: "unconfirmed-write",
          name: "setting_write_file",
          arguments: {
            documents: [
              { path: "opening.md", contents: "Must never be replayed.\n" },
            ],
          },
        },
      ],
    },
  );
  damaged.runStatus = "running";
  damaged.activeRequestId = "request-unconfirmed-write";
  damaged.pendingSettlement = null;
  damaged.updatedAt = now;
  damaged.schemaVersion = 2;
  delete damaged.requests; // Released sessions have no per-send snapshots.
  await writeFile(
    join(
      fixture.root,
      "setting-improvements",
      "sessions",
      damaged.sessionId + ".json",
    ),
    JSON.stringify(damaged),
  );

  const current = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    current.files.map((file) =>
      file.path === "opening.md"
        ? { ...file, contents: "Newer current-tree edit.\n" }
        : file,
    ),
    {
      baseTreeRevision: (
        await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
      ).treeRevision,
    },
  );

  const recovered = await serviceFor(
    fixture.root,
    fixture.content,
    new ScriptedModelHost({ binding, steps: [] }),
  ).readSession(fixture.packageId, view.sessionId);
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Newer current-tree edit.\n");
  expect(recovered.freshContextReason).toBe("files_changed");
  expect(recovered.turns.at(-1)?.exchanges[0]?.toolCalls[0]).toMatchObject({
    callId: "unconfirmed-write",
    result: {
      isError: true,
      changes: [],
    },
  });
  expect(
    recovered.turns.at(-1)?.exchanges[0]?.toolCalls[0]?.result?.markdown,
  ).toContain("without the persisted current-tree revision");
  expect((await store.read(view.sessionId)).pendingSettlement).toBeNull();
});

test.each([false, true])(
  "完整工具响应和原树指纹落盘后，旧协议未准备发布的原始调用不得执行 (sealed: %s)",
  async (sealed) => {
    const fixture = await createFixture([
      { outcome: "response", text: "Seed response.", toolCalls: [] },
    ]);
    const view = await sendFresh(
      fixture.session,
      fixture.packageId,
      "request-confirmed-seed",
      "Seed a conversation",
    );
    const store = new FileNativeSettingImprovementStore(fixture.root);
    const confirmed = await store.read(view.sessionId);
    const seedAssistant = confirmed.modelItems.find(
      (item) => item.kind === "assistant",
    );
    if (
      seedAssistant?.kind !== "assistant" ||
      seedAssistant.providerState === undefined
    )
      throw new Error(
        "Seed response did not retain Provider continuation state",
      );
    const files = (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files;
    const now = Date.now();
    confirmed.messages.push({
      id: "message-confirmed-tool-step",
      role: "user",
      text: "Replace the opening",
      createdAt: now,
    });
    confirmed.modelItems.push({ kind: "user", text: "Replace the opening" });
    const assistantItemIndex = confirmed.modelItems.length;
    confirmed.modelItems.push({
      kind: "assistant",
      text: "",
      providerState: seedAssistant.providerState,
      toolCalls: [
        {
          id: "confirmed-read",
          name: "setting_read",
          arguments: sealed
            ? { path: "opening.md" }
            : { documents: ["opening.md"] },
        },
        {
          id: "confirmed-write",
          name: "setting_write_file",
          arguments: sealed
            ? {
                path: "opening.md",
                contents: "Recovered from confirmed response.\n",
              }
            : {
                documents: [
                  {
                    path: "opening.md",
                    contents: "Recovered from confirmed response.\n",
                  },
                ],
              },
        },
      ],
    });
    confirmed.runStatus = "running";
    confirmed.activeRequestId = "request-confirmed-tool-step";
    confirmed.pendingSettlement = {
      phase: "response_confirmed",
      assistantItemIndex,
      beforeFingerprint: contentTreeFingerprint(files),
    };
    confirmed.updatedAt = now;
    confirmed.requests!.push({
      ...structuredClone(confirmed.requests![0]!),
      requestId: confirmed.activeRequestId,
      modelItemStart: assistantItemIndex - 1,
      calls: [],
    });
    if (sealed) delete confirmed.documentToolProtocolVersion;
    await store.save(confirmed);

    const recovered = await serviceFor(
      fixture.root,
      fixture.content,
      new ScriptedModelHost({ binding, steps: [] }),
    ).readSession(fixture.packageId, view.sessionId);
    expect(
      (
        await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
      ).files.find(({ path }) => path === "opening.md")?.contents,
    ).toBe(
      sealed
        ? files.find(({ path }) => path === "opening.md")?.contents
        : "Recovered from confirmed response.\n",
    );
    if (sealed) {
      expect(recovered.freshContextReason).toBe(
        "authoring_tool_protocol_changed",
      );
      expect(
        recovered.turns
          .at(-1)
          ?.exchanges[0]?.toolCalls.every(
            ({ result }) => result?.isError && result.changes.length === 0,
          ),
      ).toBe(true);
      expect((await store.read(view.sessionId)).pendingSettlement).toBeNull();
      return;
    }
    expect(recovered.turns.at(-1)?.exchanges[0]?.toolCalls[1]).toMatchObject({
      callId: "confirmed-write",
      result: {
        isError: false,
        changes: [
          { path: "opening.md", after: "Recovered from confirmed response.\n" },
        ],
      },
    });
    expect((await store.read(view.sessionId)).pendingSettlement).toBeNull();
  },
);

test("a fresh authoring request waits for a package projection read and dispatches once", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First answer." },
    { outcome: "response", text: "Second answer." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "before-read",
    "First message.",
  );
  const reader = new CurrentTreeContentLibrary(fixture.root);
  const readingStarted = Promise.withResolvers<void>();
  const finishReading = Promise.withResolvers<void>();
  reader.setBeforeLease(async () => {
    readingStarted.resolve();
    await finishReading.promise;
  });
  let reading: Promise<unknown> | undefined;
  const read = fixture.content.readCurrentTreeContentPackage.bind(
    fixture.content,
  );
  vi.spyOn(
    fixture.content,
    "readCurrentTreeContentPackage",
  ).mockImplementationOnce(async (id) => {
    const snapshot = await read(id);
    reading = reader.readPackage(id);
    await readingStarted.promise;
    return snapshot;
  });
  const attempted = Promise.withResolvers<void>();
  const begin = fixture.content.beginCurrentTreeContentPackageOperation.bind(
    fixture.content,
  );
  const acquisition = vi
    .spyOn(fixture.content, "beginCurrentTreeContentPackageOperation")
    .mockImplementation((...args) => {
      attempted.resolve();
      return begin(...args);
    });
  const sending = sendFresh(
    fixture.session,
    fixture.packageId,
    "after-read",
    "Second message.",
  ).then(
    (view) => view,
    (error: unknown) => error,
  );
  await attempted.promise;
  expect(fixture.host.requests).toHaveLength(1);
  finishReading.resolve();
  await reading;
  const second = await sending;
  expect(second).toMatchObject({
    runStatus: "ready",
    turns: [{ user: { text: "Second message." } }],
  });
  expect(second).not.toMatchObject({ sessionId: first.sessionId });
  expect(fixture.host.requests).toHaveLength(2);
  expect(acquisition).toHaveBeenCalledTimes(1);
});

test("tool settlement waits for an overlapping package operation and persists its receipt", async () => {
  const fixture = await createFixture([]);
  const started = Promise.withResolvers<void>();
  const respond = Promise.withResolvers<void>();
  const settlementAttempted = Promise.withResolvers<void>();
  const script = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "write",
            name: "setting_write_file",
            arguments: {
              documents: [
                { path: "opening.md", contents: "Settled change.\n" },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Done." },
    ],
  });
  let first = true;
  const host: ModelHost = {
    binding: () => binding,
    exchange: async (request, observer) => {
      if (first) {
        first = false;
        started.resolve();
        await respond.promise;
      }
      return script.exchange(request, observer);
    },
  };
  const session = serviceFor(fixture.root, fixture.content, host);
  const sending = sendFresh(session, fixture.packageId, "lease-race", "Edit.");
  await started.promise;
  const lease = await fixture.content.beginCurrentTreeContentPackageOperation(
    fixture.packageId,
  );
  const begin = fixture.content.beginCurrentTreeContentPackageOperation.bind(
    fixture.content,
  );
  vi.spyOn(
    fixture.content,
    "beginCurrentTreeContentPackageOperation",
  ).mockImplementation((...args) => {
    settlementAttempted.resolve();
    return begin(...args);
  });
  try {
    respond.resolve();
    await settlementAttempted.promise;
    await new Promise((resolve) => setImmediate(resolve));
    await lease.replace(
      lease.package.files.map((file) =>
        file.path === "opening.md"
          ? { ...file, contents: "Latest tree.\n" }
          : file,
      ),
    );
  } finally {
    lease.release();
  }
  const result = await sending;
  expect(result.runStatus).toBe("ready");
  expect(result.messages.at(-1)?.text).toBe("Done.");
  expect(result.turns[0]?.exchanges[0]?.toolCalls[1]).toMatchObject({
    callId: "write",
    result: {
      isError: false,
      changes: [{ path: "opening.md", before: "Latest tree.\n" }],
    },
  });
  expect(
    (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files.find(({ path }) => path === "opening.md")?.contents,
  ).toBe("Settled change.\n");
  const stored = await new FileNativeSettingImprovementStore(fixture.root).read(
    result.sessionId,
  );
  expect(stored.pendingSettlement).toBeNull();
  expect(stored.modelItems).toContainEqual(
    expect.objectContaining({ kind: "tool", toolCallId: "write" }),
  );
});

test.each([false, true])(
  "发布前中断留下结算意图；重启恢复既有准备结果而非重放工具 (sealed: %s)",
  async (sealed) => {
    const root = await temporaryRoot("narraeon-setting-recovery-");
    let failPublish = true;
    const interruptedContent = new ContentWorkspace(root, {
      locale: () => "en",
      currentTree: {
        beforeCurrentTreeReplace: () => {
          if (!failPublish) return;
          failPublish = false;
          throw new Error("simulated crash before current-tree publish");
        },
      },
    });
    const created = await interruptedContent.createCurrentTreeContentPackage();
    const host = new ScriptedModelHost({
      binding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read-before-crash",
              name: "setting_read",
              arguments: { documents: ["opening.md"] },
            },
            {
              id: "write-before-crash",
              name: "setting_write_file",
              arguments: {
                documents: [
                  { path: "opening.md", contents: "Recovered change.\n" },
                ],
              },
            },
          ],
        },
      ],
    });
    const interrupted = serviceFor(root, interruptedContent, host);
    const failed = await sendFresh(
      interrupted,
      created.localId,
      "request-crash",
      "Change the opening",
    );
    expect(failed.runStatus).toBe("interrupted");
    const store = new FileNativeSettingImprovementStore(root);
    const pending = await store.read(failed.sessionId);
    expect(pending.pendingSettlement).toMatchObject({
      phase: "publication_prepared",
    });
    if (sealed) {
      delete pending.documentToolProtocolVersion;
      await store.save(pending);
    }

    const recoveredContent = new ContentWorkspace(root, { locale: () => "en" });
    const restarted = serviceFor(
      root,
      recoveredContent,
      new ScriptedModelHost({ binding, steps: [] }),
    );
    const execute = vi.spyOn(SettingAuthoringTransaction.prototype, "execute");
    let recovered: Awaited<
      ReturnType<SettingImprovementSession["readSession"]>
    >;
    try {
      recovered = await restarted.readSession(
        created.localId,
        failed.sessionId,
      );
      expect(execute).not.toHaveBeenCalled();
    } finally {
      execute.mockRestore();
    }
    expect(recovered.runStatus).toBe("interrupted");
    expect(recovered.freshContextReason).toBe(
      sealed ? "authoring_tool_protocol_changed" : undefined,
    );
    const recoveredCalls = recovered.turns[0]?.exchanges[0]?.toolCalls;
    expect(recoveredCalls?.[0]).toMatchObject({
      callId: "read-before-crash",
      result: { isError: false },
    });
    expect(recoveredCalls?.[1]).toMatchObject({
      callId: "write-before-crash",
      result: {
        isError: false,
        changes: [{ path: "opening.md" }],
      },
    });
    const package_ = await recoveredContent.readCurrentTreeContentPackage(
      created.localId,
    );
    expect(
      package_.files.find(({ path }) => path === "opening.md")?.contents,
    ).toBe("Recovered change.\n");
    if (pending.pendingSettlement?.phase !== "publication_prepared")
      throw new Error("Expected prepared publication");
    expect(contentTreeFingerprint(package_.files)).toBe(
      pending.pendingSettlement.afterFingerprint,
    );
    expect((await store.read(failed.sessionId)).pendingSettlement).toBeNull();
    if (sealed) {
      const changeSetId = recoveredCalls?.[1]?.result?.changeSetId;
      expect(changeSetId).toBeTruthy();
      const rollback = await restarted.rollback({
        packageId: created.localId,
        sessionId: failed.sessionId,
        changeSetId: changeSetId!,
        path: "opening.md",
      });
      expect(rollback.status).toBe("rolled_back");
    }
  },
);

test("当前树已发布但收据未落盘时，重启确认既有结算而不重复发布", async () => {
  const root = await temporaryRoot("narraeon-setting-after-publish-");
  let interruptPublish = true;
  const interruptedContent = new ContentWorkspace(root, {
    locale: () => "en",
    currentTree: {
      beforeCurrentTreeReplace: () => {
        if (!interruptPublish) return;
        interruptPublish = false;
        throw new Error("simulated crash after settlement intent");
      },
    },
  });
  const created = await interruptedContent.createCurrentTreeContentPackage();
  const interrupted = serviceFor(
    root,
    interruptedContent,
    new ScriptedModelHost({
      binding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "read-published-opening",
              name: "setting_read",
              arguments: { documents: ["opening.md"] },
            },
            {
              id: "write-published-opening",
              name: "setting_write_file",
              arguments: {
                documents: [
                  {
                    path: "opening.md",
                    contents: "Already published change.\n",
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  );
  const failed = await sendFresh(
    interrupted,
    created.localId,
    "request-after-publish",
    "Change the opening",
  );
  const store = new FileNativeSettingImprovementStore(root);
  const pending = await store.read(failed.sessionId);
  expect(pending.pendingSettlement).not.toBeNull();

  const before = await interruptedContent.readCurrentTreeContentPackage(
    created.localId,
  );
  await interruptedContent.replaceCurrentTreeContentPackage(
    created.localId,
    before.files.map((file) =>
      file.path === "opening.md"
        ? { ...file, contents: "Already published change.\n" }
        : file,
    ),
    {
      baseTreeRevision: (
        await interruptedContent.readCurrentTreeContentPackage(created.localId)
      ).treeRevision,
    },
  );

  let repeatedPublish = false;
  const recoveredContent = new ContentWorkspace(root, {
    locale: () => "en",
    currentTree: {
      beforeCurrentTreeReplace: () => {
        repeatedPublish = true;
        throw new Error("recovery must not publish an already-current tree");
      },
    },
  });
  const resumeHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Publication confirmed." }],
  });
  const recoveryService = serviceFor(root, recoveredContent, resumeHost);
  const recovered = await recoveryService.readSession(
    created.localId,
    failed.sessionId,
  );

  expect(repeatedPublish).toBe(false);
  expect(recovered.turns[0]?.exchanges[0]?.toolCalls[1]).toMatchObject({
    callId: "write-published-opening",
    result: {
      isError: false,
      changes: [{ path: "opening.md", after: "Already published change.\n" }],
    },
  });
  expect((await store.read(failed.sessionId)).pendingSettlement).toBeNull();
  expect(recovered.canRetry).toBe(true);
  const finished = await recoveryService.resume({
    packageId: created.localId,
    sessionId: failed.sessionId,
    requestId: "retry-after-publication",
  });
  expect(finished.runStatus).toBe("ready");
  expect(repeatedPublish).toBe(false);
  expect(resumeHost.requests[0]?.appended.at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "write-published-opening",
  });
});

test("当前树限制只拒绝越界调用，不回滚同响应中已接受的写入", async () => {
  const root = await temporaryRoot("narraeon-setting-limit-rejection-");
  const content = new ContentWorkspace(root, {
    locale: () => "en",
    limits: { maxFileBytes: 4_096, maxTotalBytes: 16_384 },
  });
  const created = await content.createCurrentTreeContentPackage();
  const openingBefore = (
    await content.readCurrentTreeContentPackage(created.localId)
  ).files.find(({ path }) => path === "opening.md")!.contents;
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-before-oversized-write",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "accepted-write",
            name: "setting_write_file",
            arguments: {
              documents: [
                { path: "opening.md", contents: "Accepted sibling change.\n" },
              ],
            },
          },
          {
            id: "oversized-write",
            name: "setting_write_file",
            arguments: {
              documents: [{ path: "opening.md", contents: "x".repeat(4_100) }],
            },
          },
        ],
      },
      {
        outcome: "response",
        text: "The valid edit is live; the oversized sibling was rejected.",
        toolCalls: [],
      },
    ],
  });
  const view = await sendFresh(
    serviceFor(root, content, host),
    created.localId,
    "request-oversized-write",
    "Replace the opening with a very long draft",
  );

  expect(openingBefore).not.toBe("Accepted sibling change.\n");
  expect(
    (await content.readCurrentTreeContentPackage(created.localId)).files.find(
      ({ path }) => path === "opening.md",
    )?.contents,
  ).toBe("Accepted sibling change.\n");
  expect(view.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { callId: "read-before-oversized-write", result: { isError: false } },
    {
      callId: "accepted-write",
      result: {
        isError: false,
        changes: [{ path: "opening.md", after: "Accepted sibling change.\n" }],
      },
    },
    {
      callId: "oversized-write",
      result: { isError: true, changes: [] },
    },
  ]);
  expect(view.turns[0]?.exchanges[0]?.toolCalls[2]?.result?.markdown).toContain(
    "size limit",
  );
  expect(host.requests[1]?.appended.at(-1)).toMatchObject({
    kind: "tool",
    toolCallId: "oversized-write",
    isError: true,
  });
  expect(
    (await new FileNativeSettingImprovementStore(root).read(view.sessionId))
      .pendingSettlement,
  ).toBeNull();
});

test("unconverted isolated drafts report the v1.0.0 bridge without changing any session or package file", async () => {
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL(
          "./fixtures/author-schema1-applied-ab70bf9.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { sessionId: string; files: Record<string, string> };
  const root = await temporaryRoot("unconverted-setting-draft-");
  for (const [path, contents] of Object.entries(fixture.files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
  const sessions = join(root, "setting-improvements", "sessions");
  const names = await readdir(sessions);
  await expect(
    new FileNativeSettingImprovementStore(root).read(fixture.sessionId),
  ).rejects.toThrow(/v1\.0\.0/u);
  expect(await readdir(sessions)).toEqual(names);
  for (const [path, contents] of Object.entries(fixture.files))
    expect(await readFile(join(root, path), "utf8")).toBe(contents);
});

test("状态轮询只返回所选对话的轻量进度和持久 revision", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Done.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-status",
    "Status",
  );
  const status = await fixture.session.status(
    fixture.packageId,
    view.sessionId,
  );
  expect(status).toMatchObject({
    selected: {
      sessionId: view.sessionId,
      runStatus: "ready",
      progress: { exchange: 1, toolCalls: 0 },
    },
  });
  expect(status.revision).not.toBe("");
  expect(JSON.stringify(status)).not.toContain("Done.");
  expect(JSON.stringify(status)).not.toContain("opening.md");
});

test("删除历史对话只移除会话文件，不改内容包当前树", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First conversation.", toolCalls: [] },
    { outcome: "response", text: "Second conversation.", toolCalls: [] },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-delete-first",
    "Keep this first conversation",
  );
  const second = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-delete-second",
    "Keep this second conversation",
  );
  const before = contentTreeFingerprint(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  );

  const overview = await fixture.session.deleteSession(
    fixture.packageId,
    first.sessionId,
  );

  expect(overview.latest?.sessionId).toBe(second.sessionId);
  expect(overview.history.map(({ sessionId }) => sessionId)).toEqual([
    second.sessionId,
  ]);
  await expect(
    new FileNativeSettingImprovementStore(fixture.root).read(first.sessionId),
  ).rejects.toThrow("does not exist");
  expect(
    contentTreeFingerprint(
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    ),
  ).toBe(before);
});

test("正在接收 Provider 响应的对话不能被历史删除", async () => {
  const root = await temporaryRoot("narraeon-setting-delete-running-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const created = await content.createCurrentTreeContentPackage();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const scripted = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished.", toolCalls: [] }],
  });
  const host: ModelHost = {
    binding: () => scripted.binding(),
    exchange: (request, observer) => {
      started.resolve();
      return release.promise.then(() => scripted.exchange(request, observer));
    },
  };
  const session = serviceFor(root, content, host);
  const sending = sendFresh(
    session,
    created.localId,
    "request-delete-running",
    "Wait before answering",
  );
  await started.promise;
  const running = await session.overview(created.localId);
  const sessionId = running.latest?.sessionId;
  if (sessionId === undefined) throw new Error("Running session was not saved");

  await expect(
    session.deleteSession(created.localId, sessionId),
  ).rejects.toThrow("cannot be deleted");
  release.resolve();
  await sending;
  await expect(
    session.deleteSession(created.localId, sessionId),
  ).resolves.toMatchObject({ latest: null, history: [] });
});

test("schema-v2 对未知字段和损坏的非 opaque 结构 fail closed", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Codec seed.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-v2-codec",
    "Create a strict codec fixture",
  );
  const stored = await new FileNativeSettingImprovementStore(fixture.root).read(
    view.sessionId,
  );
  const path = join(
    fixture.root,
    "setting-improvements",
    "sessions",
    `${view.sessionId}.json`,
  );
  const pendingModelItems = [
    ...stored.modelItems,
    { kind: "user", text: "Pending write" } as const,
    {
      kind: "assistant",
      text: "",
      providerState: {
        protocol: "chat_completions",
        assistantMessage: { role: "assistant", content: null },
      },
      toolCalls: [
        {
          id: "pending-write",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "Pending\n" }],
          },
        },
      ],
    } as const,
  ];
  const validPreparedSettlement = {
    phase: "publication_prepared" as const,
    assistantItemIndex: pendingModelItems.length - 1,
    beforeFingerprint: "sha256:before",
    afterFingerprint: "sha256:after",
    toolResults: [
      {
        toolCallId: "pending-write",
        markdown: "# Current-tree write accepted",
        isError: false,
        changes: [],
      },
    ],
    authorization: {
      revision: "sha256:after",
      readWorldDocumentIds: [],
      readableDamagedWorldPaths: [],
      readOpaquePaths: ["opening.md"],
    },
  };
  const validPendingSession = {
    ...stored,
    runStatus: "interrupted" as const,
    modelItems: pendingModelItems,
    pendingSettlement: validPreparedSettlement,
  };
  await writeFile(path, `${JSON.stringify(validPendingSession)}\n`, "utf8");
  await expect(
    new FileNativeSettingImprovementStore(fixture.root).read(view.sessionId),
  ).resolves.toMatchObject({
    pendingSettlement: { phase: "publication_prepared" },
  });
  const damaged: unknown[] = [
    { ...stored, unknownRootField: true },
    { ...stored, bootstrap: { ...stored.bootstrap, unknownBootstrapField: 1 } },
    { ...stored, usage: { ...stored.usage, totalTokens: "invalid" } },
    {
      ...stored,
      pendingSettlement: {
        phase: "response_confirmed",
        assistantItemIndex: 0,
        beforeFingerprint: "sha256:before",
        unknownSettlementField: true,
      },
    },
    {
      ...validPendingSession,
      pendingSettlement: {
        ...validPreparedSettlement,
        toolResults: [
          {
            ...validPreparedSettlement.toolResults[0],
            toolCallId: "different-call",
          },
        ],
      },
    },
    {
      ...validPendingSession,
      pendingSettlement: {
        ...validPreparedSettlement,
        authorization: {
          ...validPreparedSettlement.authorization,
          revision: "sha256:not-after",
        },
      },
    },
  ];
  for (const value of damaged) {
    await writeFile(path, `${JSON.stringify(value)}\n`, "utf8");
    await expect(
      new FileNativeSettingImprovementStore(fixture.root).read(view.sessionId),
    ).rejects.toThrow(
      "Setting-improvement conversation does not match its durable schema",
    );
  }
});

test("恢复写入使用 CAS，过期副本不能覆盖更新后的对话", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Durable answer.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-cas",
    "Create one durable conversation",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const stale = await store.read(view.sessionId);
  const newer = structuredClone(stale);
  newer.lastFailure = "newer state";
  newer.updatedAt += 1;
  await store.save(newer);
  const staleRecovery = structuredClone(stale);
  staleRecovery.lastFailure = "stale recovery";
  staleRecovery.updatedAt += 2;

  await expect(store.saveIfUnchanged(stale, staleRecovery)).resolves.toBe(
    false,
  );
  await expect(store.read(view.sessionId)).resolves.toMatchObject({
    lastFailure: "newer state",
  });
});

test("新内容包会话预载控制文档，未读即可修改预载文档，只列出的 opening.md 仍需先读", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "write-preloaded-control",
          name: "setting_write_file",
          arguments: {
            documents: [
              {
                path: "control/blocks/world.md",
                contents: "# 本世界\n\n预载后直接修改。",
              },
            ],
          },
        },
        {
          id: "write-listed-opening",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "未读不能写入。" }],
          },
        },
      ],
    },
    { outcome: "response", text: "Preloaded write accepted.", toolCalls: [] },
  ]);

  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request-preload",
    "Refine the world notes.",
  );

  expect(JSON.stringify(fixture.host.requests[0])).toContain(
    "Runtime preload note",
  );
  expect(view.turns[0]?.exchanges[0]?.toolCalls).toMatchObject([
    { callId: "write-preloaded-control", result: { isError: false } },
    { callId: "write-listed-opening", result: { isError: true } },
  ]);
  const stored = await new FileNativeSettingImprovementStore(fixture.root).read(
    view.sessionId,
  );
  expect(stored.requests?.[0]?.preload?.opaquePaths).toContain(
    "control/blocks/world.md",
  );
  expect(stored.requests?.[0]?.preload?.opaquePaths).not.toContain(
    "opening.md",
  );
});

test("a crash after settled receipts resumes the next frozen exchange exactly once", async () => {
  const fixture = await createFixture([]);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read",
            name: "setting_read",
            arguments: { documents: ["opening.md"] },
          },
          {
            id: "write",
            name: "setting_write_file",
            arguments: {
              documents: [{ path: "opening.md", contents: "Saved.\n" }],
            },
          },
        ],
      },
      { outcome: "failure", message: "stop after receipt" },
    ],
  });
  const originalSave = store.save.bind(store);
  let checkpoint: Parameters<typeof store.save>[0] | undefined;
  vi.spyOn(store, "save").mockImplementation(async (session) => {
    await originalSave(session);
    if (
      checkpoint === undefined &&
      session.runStatus === "running" &&
      session.pendingSettlement === null &&
      session.modelItems.at(-1)?.kind === "tool"
    )
      checkpoint = structuredClone(session);
  });
  const stopped = await sendFresh(
    serviceFor(fixture.root, fixture.content, host, undefined, store),
    fixture.packageId,
    "receipt",
    "Change.",
  );
  expect(checkpoint).toBeDefined();
  await originalSave(checkpoint!);
  const files = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  const nextHost = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const recoveredService = serviceFor(fixture.root, fixture.content, nextHost);
  const recovered = await recoveredService.readSession(
    fixture.packageId,
    stopped.sessionId,
  );
  expect(recovered.canRetry).toBe(true);
  const resumed = await recoveredService.resume({
    packageId: fixture.packageId,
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
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(files);
});

test("setting recovers the frozen request if the initial running save precedes dispatch", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "First." },
  ]);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const save = store.save.bind(store);
  let checkpoint: Parameters<typeof store.save>[0] | undefined;
  vi.spyOn(store, "save").mockImplementation(async (session) => {
    if (
      checkpoint === undefined &&
      session.runStatus === "running" &&
      session.modelItems.at(-1)?.kind === "user"
    )
      checkpoint = structuredClone(session);
    await save(session);
  });
  const stopped = await sendFresh(
    serviceFor(fixture.root, fixture.content, fixture.host, undefined, store),
    fixture.packageId,
    "original",
    "Change.",
  );
  expect(checkpoint).toBeDefined();
  await save(checkpoint!);
  const host = new ScriptedModelHost({
    binding,
    steps: [{ outcome: "response", text: "Finished." }],
  });
  const service = serviceFor(fixture.root, fixture.content, host);
  expect(
    (await service.readSession(fixture.packageId, stopped.sessionId)).canRetry,
  ).toBe(true);
  const resumed = await service.resume({
    packageId: fixture.packageId,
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

test("setting retries when the dispatch marker save fails before the host is called", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Finished." },
  ]);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const save = store.save.bind(store);
  let failed = false;
  vi.spyOn(store, "save").mockImplementation(async (session) => {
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
  const service = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    store,
  );
  const stopped = await sendFresh(
    service,
    fixture.packageId,
    "original",
    "Change.",
  );
  expect(failed).toBe(true);
  expect(fixture.host.requests).toHaveLength(0);
  expect(stopped.canRetry).toBe(true);
  const resumed = await service.resume({
    packageId: fixture.packageId,
    sessionId: stopped.sessionId,
    requestId: "resume",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Change.",
    "Finished.",
  ]);
  expect(fixture.host.requests[0]).toMatchObject({
    requestId: "original",
    exchange: 1,
  });
});

test("setting retries the next exchange after final settlement save fails once", async () => {
  const fixture = await createFixture([
    {
      outcome: "response",
      toolCalls: [
        {
          id: "read",
          name: "setting_read",
          arguments: { documents: ["opening.md"] },
        },
        {
          id: "write",
          name: "setting_write_file",
          arguments: {
            documents: [{ path: "opening.md", contents: "Saved.\n" }],
          },
        },
      ],
    },
    { outcome: "response", text: "Finished." },
  ]);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const save = store.save.bind(store);
  let failed = false;
  vi.spyOn(store, "save").mockImplementation(async (session) => {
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
  const service = serviceFor(
    fixture.root,
    fixture.content,
    fixture.host,
    undefined,
    store,
  );
  const stopped = await sendFresh(
    service,
    fixture.packageId,
    "original",
    "Change.",
  );
  expect(failed).toBe(true);
  expect(stopped.canRetry).toBe(true);
  const files = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  const resumed = await service.resume({
    packageId: fixture.packageId,
    sessionId: stopped.sessionId,
    requestId: "resume",
  });
  expect(resumed.messages.map(({ text }) => text)).toEqual([
    "Change.",
    "Finished.",
  ]);
  expect(fixture.host.requests[1]).toMatchObject({
    requestId: "original",
    exchange: 2,
  });
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(files);
});

test("inconsistent Google or unknown-outcome checkpoints never grant authoring replay", async () => {
  const fixture = await createFixture([
    { outcome: "failure", message: "disconnected" },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "request",
    "Change.",
  );
  const saved = await new FileNativeSettingImprovementStore(fixture.root).read(
    view.sessionId,
  );
  expect(canRetryAuthoringDispatch(saved)).toBe(true);
  expect(
    canRetryAuthoringDispatch({ ...saved, googleOutcomeUnknown: true }),
  ).toBe(false);
});

authoringTargetContract("content package", async (steps, delay = false) => {
  const fixture = await createFixture([]);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const write: ScriptedModelHostStep = {
    outcome: "response",
    toolCalls: [
      {
        id: "read",
        name: "setting_read",
        arguments: { documents: ["opening.md"] },
      },
      {
        id: "write",
        name: "setting_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "AI version.\n" }],
        },
      },
    ],
  };
  const script = new ScriptedModelHost({ binding, steps: steps(write) });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let first = true;
  const host: ModelHost = {
    binding: () => binding,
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
    serviceFor(fixture.root, fixture.content, host, undefined, store);
  const service = makeService();
  return {
    send: () => sendFresh(service, fixture.packageId, "original", "Change."),
    sendNext: (id) =>
      makeService().send({
        packageId: fixture.packageId,
        requestId: "next",
        message: "Different message.",
        continuation: { kind: "continue_context", sessionId: id },
      }),
    delete: (id) => service.deleteSession(fixture.packageId, id),
    status: async (id) =>
      (await service.status(fixture.packageId, id)).selected,
    preview: (id) => service.preview(fixture.packageId, id),
    previews: (id) => service.readRequestPreviews(fixture.packageId, id),
    callContext: (id, callId) =>
      service.readCallContext(fixture.packageId, id, callId),
    read: (id) => service.readSession(fixture.packageId, id),
    resume: (id) =>
      makeService().resume({
        packageId: fixture.packageId,
        sessionId: id,
        requestId: "resume",
      }),
    edit: (id, messageId) =>
      service.editMessage({
        packageId: fixture.packageId,
        sessionId: id,
        messageId,
        requestId: "edit",
        message: "Discuss.",
        filePolicy: "revert",
      }),
    activeId: async () =>
      (await service.overview(fixture.packageId)).latest!.sessionId,
    cancel: (id) => service.cancel(id),
    manualChange: async () => {
      const current = await fixture.content.readCurrentTreeContentPackage(
        fixture.packageId,
      );
      await fixture.content.replaceCurrentTreeContentPackage(
        fixture.packageId,
        current.files.map((file) =>
          file.path === "opening.md"
            ? { ...file, contents: "Manual version.\n" }
            : file,
        ),
        { baseTreeRevision: current.treeRevision },
      );
    },
    files: async () =>
      (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
        .files,
    requests: script.requests,
    started: started.promise,
    release: () => release.resolve(),
  };
});

async function createFixture(steps: ScriptedModelHostStep[]) {
  const root = await temporaryRoot("narraeon-setting-conversation-");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const created = await content.createCurrentTreeContentPackage();
  const host = new ScriptedModelHost({ binding, steps });
  return {
    root,
    content,
    packageId: created.localId,
    host,
    session: serviceFor(root, content, host),
  };
}

async function temporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function sendFresh(
  session: SettingImprovementSession,
  packageId: string,
  requestId: string,
  message: string,
) {
  return session.send({
    packageId,
    requestId,
    message,
    continuation: { kind: "fresh_context" },
  });
}

function serviceFor(
  root: string,
  content: ContentWorkspace,
  host: ModelHost,
  playPreset: PlayPresetBinding = builtinDefaultPlayPresetBinding("en"),
  store?: FileNativeSettingImprovementStore,
  bindExisting?: (binding: ModelHostBinding) => Promise<ModelHost>,
  locale: AppLocale = "en",
): SettingImprovementSession {
  const compiler = new FileNativePromptCompiler({ locale });
  return new SettingImprovementSession({
    store: store ?? new FileNativeSettingImprovementStore(root),
    content,
    compiler,
    locale: () => locale,
    bindModelHost: () =>
      bindExisting ? bindExisting(host.binding()) : Promise.resolve(host),
    bindExistingModelHost:
      bindExisting ??
      ((frozenBinding) => {
        if (JSON.stringify(frozenBinding) !== JSON.stringify(host.binding()))
          throw new Error("Frozen model binding is unavailable");
        return Promise.resolve(host);
      }),
    bindPlayPreset: () => Promise.resolve(structuredClone(playPreset)),
    preview: (snapshot, modelBinding, frozenPreset) => {
      if (frozenPreset === undefined)
        throw new Error(
          "New setting-improvement conversations freeze a preset",
        );
      const openingMessage = "setting-authoring.message.genesis.narrator";
      const opening = snapshot.files.find(({ path }) => path === "opening.md");
      return compiler.preview(
        {
          endpoint: { id: "setting-authoring", commit: "current-tree" },
          hostBinding: presetHostBinding(frozenPreset),
          world: {
            controlFingerprint: "setting-authoring",
            documentSnapshot: snapshot,
            history: { [openingMessage]: opening?.contents ?? "" },
            additionalMaterials: [
              { kind: "history_message", message: openingMessage },
            ],
          },
          playerInputPlacement: "append",
          playerInput: "Inspect the content package current tree.",
          modelBinding,
        },
        frozenPreset,
      );
    },
  });
}

test("next author send refreshes rules while retaining bootstrap and native history", async () => {
  const fixture = await createFixture([]);
  const preset = builtinDefaultPlayPresetBinding("en");
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        text: "First answer",
        reasoningContent: "Exact provider reasoning",
        toolCalls: [],
      },
      { outcome: "response", text: "Second answer", toolCalls: [] },
      { outcome: "response", text: "Replacement answer" },
    ],
  });
  const session = serviceFor(fixture.root, fixture.content, host, preset);
  const first = await sendFresh(
    session,
    fixture.packageId,
    "rules-first",
    "First",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const before = await store.read(first.sessionId);
  preset.definition.authorPrompts = [
    {
      id: "new-rule",
      kind: "user",
      name: "New rule",
      enabled: true,
      body: "AUTHOR_RULE_UPDATED",
    },
    ...preset.definition.authorPrompts!,
  ];
  const raw = parseDocument(preset.files["orchestration.yaml"]!);
  raw.set("authorPrompts", preset.definition.authorPrompts);
  preset.files["orchestration.yaml"] = raw.toString();
  const parsed = parsePlayPresetFiles(preset.files);
  if (parsed.kind !== "valid") throw parsed.error;
  preset.definition = parsed.definition;
  preset.revision = revisionForPlayPresetFiles(preset.files);
  const second = await session.send({
    packageId: fixture.packageId,
    requestId: "rules-second",
    message: "Second",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(JSON.stringify(host.requests[1]!.bootstrap)).toContain(
    "AUTHOR_RULE_UPDATED",
  );
  expect(JSON.stringify(host.requests[0]!.bootstrap)).not.toContain(
    "AUTHOR_RULE_UPDATED",
  );
  expect(host.requests[1]!.appended.slice(0, before.modelItems.length)).toEqual(
    before.modelItems,
  );
  expect((await store.read(first.sessionId)).bootstrap).toEqual(
    before.bootstrap,
  );
  const frozen = await store.read(first.sessionId);
  expect(frozen.requests!.map((request) => request.bootstrap)).toEqual(
    host.requests.map((request) => request.bootstrap),
  );
  expect(frozen.requests![1]!.playPreset).toEqual(preset);
  // Restore the original selection and replace the sole request that used the new rule.
  await serviceFor(fixture.root, fixture.content, host).editMessage({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "replace-second",
    messageId: second.turns[1]!.user.id,
    message: "Replacement",
    filePolicy: "keep",
  });
  const path = join(
    fixture.root,
    "setting-improvements",
    "sessions",
    first.sessionId + ".json",
  );
  const source = await readFile(path, "utf8");
  expect(source).not.toContain("AUTHOR_RULE_UPDATED");
  expect(JSON.parse(source)).toMatchObject({
    frozen: { presets: [expect.anything()] },
  });
});

test("new author snapshot corruption fails closed and upgrading keeps the old prompt accessible", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Original", toolCalls: [] },
    { outcome: "response", text: "Continued", toolCalls: [] },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "snapshot-first",
    "Original user",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const saved = await store.read(first.sessionId);
  for (const index of [1, 999]) {
    const corrupt = structuredClone(saved);
    corrupt.requests![0]!.modelItemStart = index;
    await expect(store.save(corrupt)).rejects.toThrow("durable schema");
  }
  await expect(store.save({ ...saved, requests: [] })).rejects.toThrow(
    "durable schema",
  );
  const wrongRequest = structuredClone(saved);
  wrongRequest.requests![0]!.requestId = "unrelated";
  await expect(store.save(wrongRequest)).rejects.toThrow("durable schema");
  const legacy = structuredClone(saved);
  delete legacy.requests;
  await writeFile(
    join(
      fixture.root,
      "setting-improvements",
      "sessions",
      legacy.sessionId + ".json",
    ),
    JSON.stringify({ ...legacy, schemaVersion: 2 }),
  );
  const candidate = await fixture.session.preview(
    fixture.packageId,
    first.sessionId,
  );
  expect(fixture.host.requests).toHaveLength(1);
  const next = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "snapshot-next",
    message: "Next",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  expect(next.requestPreviews).toHaveLength(2);
  expect(
    (
      await fixture.session.readRequestPreviews(
        fixture.packageId,
        next.sessionId,
      )
    )[0],
  ).toMatchObject({
    legacyBootstrap: true,
    compilation: saved.bootstrap,
  });
  const legacyCall = next.turns[0]!.exchanges[0]!;
  expect(legacyCall.usage).toBeUndefined();
  expect(
    (
      await fixture.session.readCallContext(
        fixture.packageId,
        first.sessionId,
        legacyCall.id,
      )
    ).status,
  ).toBe("incomplete");
  expect(fixture.host.requests[1]!.bootstrap).toEqual(candidate);
});

test("151 cold resume Google setting after published tools", async () => {
  const root = await temporaryRoot("151-setting");
  const content = new ContentWorkspace(root, { locale: () => "en" });
  const { localId } = await content.createCurrentTreeContentPackage();
  const before = googleAuthoringHost([
    googleTools([
      {
        id: "read-151",
        name: "setting_read",
        arguments: { documents: ["opening.md"] },
      },
      {
        id: "write-151",
        name: "setting_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "Only once." }],
        },
      },
    ]),
    interruptedGoogleWrite("setting_write_file", "opening.md"),
  ]);
  const stopped = await sendFresh(
    serviceFor(root, content, before.host),
    localId,
    "f151",
    "Edit.",
  );
  expect(stopped).toMatchObject({ runStatus: "interrupted", canRetry: true });
  const tree = await content.readCurrentTreeContentPackage(localId);
  const after = googleAuthoringHost([googleText("Done.")], undefined, {
    baseUrl: "https://new.invalid/other",
    modelId: "new-model",
    maxOutputTokens: 3000,
  });
  const next = await serviceFor(root, content, after.host).resume({
    packageId: localId,
    sessionId: stopped.sessionId,
    requestId: "r151",
  });
  expect(next.runStatus).toBe("ready");
  const previews = await serviceFor(
    root,
    content,
    after.host,
  ).readRequestPreviews(localId, next.sessionId);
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
  expect(JSON.stringify(after.sent[0])).toContain('"call_id":"write-151"');
  expect(
    next.turns[0]?.exchanges
      .flatMap((e) => e.toolCalls)
      .filter((c) => c.callId === "write-151"),
  ).toHaveLength(1);
  expect(
    (await content.readCurrentTreeContentPackage(localId)).treeRevision,
  ).toBe(tree.treeRevision);
});

test("editing the first author message rejects a different protocol before changing files or history", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Old answer." },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first-protocol",
    "Original.",
  );
  const before = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const nextHost = new ScriptedModelHost({
    binding: {
      ...binding,
      provider: "anthropic_messages",
      cacheStrategy: "explicit_anthropic_blocks",
    },
    steps: [],
  });
  const service = serviceFor(fixture.root, fixture.content, nextHost);
  await expect(
    service.editMessage({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "edit-protocol",
      messageId: first.turns[0]!.user.id,
      message: "Replacement.",
      filePolicy: "keep",
    }),
  ).rejects.toThrow(/protocol|fresh model context/i);
  expect(
    (await fixture.content.readCurrentTreeContentPackage(fixture.packageId))
      .files,
  ).toEqual(before.files);
  expect(
    (await service.readSession(fixture.packageId, first.sessionId)).messages,
  ).toEqual(first.messages);
  expect(nextHost.requests).toHaveLength(0);
});

test("设定完善中断正文在重启后继续发送，保持冻结请求及正文空白", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host, sent } = prefillHost([
    { text: " \n半🙂" },
    { text: "续文。", finish: "stop" },
  ]);
  const fixture = await createFixture([]);
  const service = serviceFor(fixture.root, fixture.content, host);
  const first = await sendFresh(
    service,
    fixture.packageId,
    "prefill-first",
    "Inspect.",
  );
  expect(first).toMatchObject({
    runStatus: "interrupted",
    canContinuePartial: true,
  });
  const originalCall = first.turns[0]!.exchanges[0]!;
  expect(originalCall.status).toBe("interrupted");
  expect(first.messages).toHaveLength(1);
  const cold = serviceFor(
    fixture.root,
    new ContentWorkspace(fixture.root),
    host,
  );
  const read = await cold.read(fixture.packageId);
  expect(read?.canContinuePartial).toBe(true);
  const done = await cold.resume({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "prefill-continue",
    recovery: "continue_partial",
  });
  expect(done.runStatus).toBe("ready");
  expect(done.messages.at(-1)?.text).toBe(" \n半🙂续文。");
  expect((sent[1]?.messages as unknown[]).at(-1)).toEqual({
    role: "assistant",
    content: " \n半🙂",
  });
  expect((sent[1]?.messages as unknown[]).slice(0, -1)).toEqual(
    sent[0]?.messages,
  );
  const retryCall = done.turns[0]!.exchanges[0]!;
  expect(retryCall).toMatchObject({
    status: "completed",
  });
  expect(done.turns[0]!.exchanges).toHaveLength(1);
  expect(
    (
      await cold.readCallContext(
        fixture.packageId,
        first.sessionId,
        originalCall.id,
      )
    ).status,
  ).toBe("unavailable");
  const context = await cold.readCallContext(
    fixture.packageId,
    first.sessionId,
    retryCall.id,
  );
  expect(context.status).toBe("available");
  expect(context.messages).toContainEqual({
    role: "assistant · prefill",
    text: " \n半🙂",
  });
  const originalContext = await cold.readCallContext(
    fixture.packageId,
    first.sessionId,
    originalCall.id,
  );
  expect(originalContext.status).toBe("unavailable");
  expect(
    originalContext.messages.some(({ role }) => role === "assistant · prefill"),
  ).toBe(false);
  const stored = await new FileNativeSettingImprovementStore(fixture.root).read(
    first.sessionId,
  );
  expect(stored.partialResponse).toBeUndefined();
  const assistant = stored.modelItems.at(-1);
  expect(assistant).toMatchObject({
    kind: "assistant",
    text: " \n半🙂续文。",
    providerState: { assistantMessage: { content: " \n半🙂续文。" } },
  });
});

test("设定完善 token 截断可累计继续，普通重发重新生成原请求", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host, sent } = prefillHost([
    { text: "头", finish: "length" },
    { text: "中" },
    { text: "新正文", finish: "stop" },
  ]);
  const fixture = await createFixture([]);
  const service = serviceFor(fixture.root, fixture.content, host);
  const first = await sendFresh(
    service,
    fixture.packageId,
    "first",
    "Inspect.",
  );
  expect(first).toMatchObject({ canRetry: true, canContinuePartial: true });
  const second = await service.resume({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "second",
    recovery: "continue_partial",
  });
  expect(second.canContinuePartial).toBe(true);
  const stored = await new FileNativeSettingImprovementStore(fixture.root).read(
    first.sessionId,
  );
  expect(stored.partialResponse?.text).toBe("头中");
  const done = await service.resume({
    packageId: fixture.packageId,
    sessionId: first.sessionId,
    requestId: "third",
  });
  expect(done.messages.at(-1)?.text).toBe("新正文");
  expect(sent[2]?.messages).toEqual(sent[0]?.messages);
});

test("进程在继续发送途中退出不把旧前缀冒充新响应完整保留", async () => {
  const { prefillHost } = await import("./support/prefill-host.ts");
  const { host } = prefillHost([{ text: "原前缀" }]);
  const fixture = await createFixture([]);
  const service = serviceFor(fixture.root, fixture.content, host);
  const first = await sendFresh(
    service,
    fixture.packageId,
    "first",
    "Inspect.",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const stored = await store.read(first.sessionId);
  stored.runStatus = "running";
  stored.activeRequestId = "first";
  stored.retryDispatch!.state = "dispatching";
  stored.partialResponse!.request.assistantPrefill = {
    mode: "assistant",
    text: "原前缀",
  };
  await store.save(stored);
  const cold = serviceFor(
    fixture.root,
    new ContentWorkspace(fixture.root),
    host,
  );
  const recovered = await cold.read(fixture.packageId);
  expect(recovered).toMatchObject({
    runStatus: "interrupted",
    canRetry: true,
    canContinuePartial: false,
  });
  await expect(
    cold.resume({
      packageId: fixture.packageId,
      sessionId: first.sessionId,
      requestId: "continue",
      recovery: "continue_partial",
    }),
  ).rejects.toThrow(/no supported text prefix/iu);
});

test("two author sends share identical frozen data on disk and retain independent request evidence", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "A" },
    { outcome: "response", text: "B" },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "One",
  );
  const path = join(
    fixture.root,
    "setting-improvements",
    "sessions",
    first.sessionId + ".json",
  );
  const bytes = (await readFile(path)).byteLength;
  const second = await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "second",
    message: "Two",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const source = await readFile(path);
  expect(source.byteLength - bytes).toBeLessThanOrEqual(15_000);
  const disk = JSON.parse(source.toString()) as {
    schemaVersion: number;
    bootstrap: string;
    requests: { bootstrap: string; playPreset: string }[];
    frozen: { compilations: unknown[]; presets: unknown[]; files: unknown[] };
  };
  expect(disk.schemaVersion).toBe(7);
  expect(disk.requests[0]!.bootstrap).not.toBe(disk.bootstrap);
  expect(disk.requests[1]!.bootstrap).toBe(disk.requests[0]!.bootstrap);
  expect(disk.frozen.compilations).toHaveLength(2);
  expect(disk.frozen.presets).toHaveLength(1);
  expect(disk.frozen.files).toHaveLength(1);
  const cold = serviceFor(fixture.root, fixture.content, fixture.host);
  expect(
    (await cold.readSession(fixture.packageId, first.sessionId))
      .requestPreviews,
  ).toEqual(second.requestPreviews);
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const read = await store.read(first.sessionId);
  const [a, b] = read.requests!;
  expect(a!.bootstrap).toEqual(fixture.host.requests[0]!.bootstrap);
  expect(b!.bootstrap).toEqual(fixture.host.requests[1]!.bootstrap);
  a!.bootstrap.logicalMessages.splice(0);
  expect(b!.bootstrap.logicalMessages.length).toBeGreaterThan(0);

  const reference = disk.requests[0]!.bootstrap;
  for (const invalid of ["preset/0", "compilation/999", "compilation/00", ""]) {
    disk.requests[0]!.bootstrap = invalid;
    await writeFile(path, JSON.stringify(disk));
    await expect(store.read(first.sessionId)).rejects.toThrow(
      /snapshot reference/,
    );
  }
  disk.requests[0]!.bootstrap = reference;
  disk.frozen.compilations.push({});
  await writeFile(path, JSON.stringify(disk));
  await expect(store.read(first.sessionId)).rejects.toThrow(/Unreferenced/);
});

test("changing one preloaded file preserves both prompts and stores identical long blocks and tools once", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "A" },
    { outcome: "response", text: "B" },
  ]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "One",
  );
  const tree = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  const marker = "Second version of this world instruction.";
  await fixture.content.replaceCurrentTreeContentPackage(
    fixture.packageId,
    tree.files.map((file) =>
      file.path === "control/blocks/world.md"
        ? { ...file, contents: file.contents + "\n" + marker }
        : file,
    ),
    { baseTreeRevision: tree.treeRevision },
  );
  await fixture.session.send({
    packageId: fixture.packageId,
    requestId: "second",
    message: "Two",
    continuation: { kind: "continue_context", sessionId: first.sessionId },
  });
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const frozen = await store.read(first.sessionId);
  expect(frozen.requests!.map((item) => item.bootstrap)).toEqual(
    fixture.host.requests.map((item) => item.bootstrap),
  );
  const [a, b] = frozen.requests!;
  expect(JSON.stringify(a!.bootstrap.provider)).not.toContain(marker);
  expect(JSON.stringify(b!.bootstrap.provider)).toContain(marker);
  const stable = a!.bootstrap.logicalMessages
    .flatMap((message) => message.blocks)
    .find((block) => block.markdown.length >= 256)!.markdown;
  const disk = JSON.parse(
    await readFile(
      join(
        fixture.root,
        "setting-improvements",
        "sessions",
        first.sessionId + ".json",
      ),
      "utf8",
    ),
  ) as {
    frozen: {
      texts: string[];
      toolLists: unknown[];
      compilations: {
        logicalMessages: { blocks: { markdown: unknown }[] }[];
      }[];
    };
  };
  const index = disk.frozen.texts.indexOf(stable);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(disk.frozen.texts.filter((value) => value === stable)).toHaveLength(1);
  expect(disk.frozen.toolLists).toHaveLength(1);
  expect(disk.frozen.compilations).toHaveLength(3);
  for (const compilation of disk.frozen.compilations) {
    expect(
      compilation.logicalMessages
        .flatMap((message) => message.blocks)
        .map((block) => block.markdown),
    ).toContainEqual({ ref: "text/" + index });
  }
});

test("compact text references never reinterpret opaque Provider content or literal author text", async () => {
  const fixture = await createFixture([{ outcome: "response", text: "A" }]);
  const first = await sendFresh(
    fixture.session,
    fixture.packageId,
    "first",
    "One",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const session = await store.read(first.sessionId);
  const compilation = session.requests![0]!.bootstrap;
  compilation.logicalMessages[0]!.markdown = "text/0";
  compilation.provider.messages = [
    "text/0",
    { ref: "text/0" },
    { opaque: { ref: "text/0" } },
    ["text/0"],
    [{ type: "text", text: "text/0", custom: { ref: "text/0" } }],
    [{ type: "custom", text: "M".repeat(500) }],
  ].map((content) => ({ role: "system", content }));
  await store.save(session);
  expect(await store.read(first.sessionId)).toEqual(session);
  const path = join(
    fixture.root,
    "setting-improvements",
    "sessions",
    first.sessionId + ".json",
  );
  const raw = JSON.parse(await readFile(path, "utf8")) as {
    frozen: { compilations: { logicalMessages: { markdown: unknown }[] }[] };
  };
  raw.frozen.compilations[0]!.logicalMessages[0]!.markdown = { ref: "tools/0" };
  await writeFile(path, JSON.stringify(raw));
  await expect(store.read(first.sessionId)).rejects.toThrow(
    /snapshot reference type/,
  );
});

test.each(["en", "zh-CN"] as const)(
  "Google 设定完善将中断正文和 %s 内部指令发送给模型并原样重放后缀签名",
  async (locale) => {
    const root = await temporaryRoot("google-setting-continuation-");
    const content = new ContentWorkspace(root, { locale: () => "en" });
    const { localId } = await content.createCurrentTreeContentPackage();
    const localized = (host: ModelHost, locale: AppLocale) =>
      serviceFor(
        root,
        content,
        host,
        builtinDefaultPlayPresetBinding(locale),
        undefined,
        undefined,
        locale,
      );
    const prefix = "前半🙂\n ";
    const suffix = "后半";
    const before = googleAuthoringHost([googleText(prefix).slice(0, 2)]);
    const interrupted = await sendFresh(
      localized(before.host, locale),
      localId,
      "first",
      "Explain.",
    );
    expect(interrupted.canContinuePartial).toBe(true);
    const after = googleAuthoringHost(
      [googleSignedText(suffix), googleText("Next.")],
      undefined,
      { modelId: "second-model" },
    );
    const otherLocale = locale === "zh-CN" ? "en" : "zh-CN";
    const resume = await localized(after.host, otherLocale).resume({
      sessionId: interrupted.sessionId,
      packageId: localId,
      requestId: "resume",
      recovery: "continue_partial",
    });
    expect(resume.messages.map((message) => message.text)).toEqual([
      "Explain.",
      prefix + suffix,
    ]);
    const wire = after.sent[0]!.input as unknown[];
    const instruction = {
      type: "user_input",
      content: [
        {
          type: "text",
          text:
            locale === "zh-CN"
              ? `Runtime：上一条响应已中断。请从下方正文中断的位置接着写，只返回后续正文，不要重复已写部分或添加开场说明。\n\n${prefix}`
              : continuationPrompt(prefix),
        },
      ],
    };
    expect(wire.at(-1)).toMatchObject(instruction);
    expect(wire.slice(0, -1)).toEqual(before.sent[0]!.input);
    const previews = await localized(
      after.host,
      otherLocale,
    ).readRequestPreviews(localId, resume.sessionId);
    expect(previews.at(-1)?.wireRequest?.body).toMatchObject({
      input: wire,
    });
    const next = await localized(after.host, otherLocale).send({
      packageId: localId,
      requestId: "next",
      message: "Next?",
      continuation: {
        kind: "continue_context",
        sessionId: interrupted.sessionId,
      },
    });
    expect(next.runStatus).toBe("ready");
    expect(after.sent[1]!.input).toEqual(
      expect.arrayContaining([
        instruction,
        {
          type: "model_output",
          content: [{ type: "text", text: suffix }],
        },
        expect.objectContaining({
          type: "thought",
          signature: "synthetic-signature-secret",
        }),
      ]),
    );
  },
);

test("setting authoring retries a frozen step without duplicating the author turn and preserves receipts on reopen", async () => {
  const { retryChat } = await import("./support/retry-chat.ts");
  const fixture = await createFixture([]);
  const { host, bodies } = retryChat([
    "rate_limit",
    "rate_limit",
    { content: "Recovered authoring answer." },
  ]);
  const service = serviceFor(fixture.root, fixture.content, host);
  const result = await sendFresh(
    service,
    fixture.packageId,
    "automatic-retry",
    "Discuss the setting.",
  );
  expect(result.runStatus).toBe("ready");
  expect(result.turns).toHaveLength(1);
  expect(result.turns[0]?.exchanges).toHaveLength(1);
  expect(result.turns[0]?.exchanges[0]?.retries).toBeUndefined();
  expect(new Set(bodies).size).toBe(1);
  expect(result.lastFailure).toBeNull();
  const reopened = await serviceFor(
    fixture.root,
    fixture.content,
    host,
  ).readSession(fixture.packageId, result.sessionId);
  expect(reopened.turns).toEqual(result.turns);
}, 10000);

test("one response publishes both authorized patches once despite a rejected sibling", async () => {
  const root = await temporaryRoot("narraeon-author-patches-");
  let publications = 0;
  const content = new ContentWorkspace(root, {
    locale: () => "en",
    currentTree: {
      beforeCurrentTreeReplace: () => {
        publications++;
      },
    },
  });
  const created = await content.createCurrentTreeContentPackage();
  const patch = (id: string, locator: unknown) => ({
    id,
    name: "setting_patch",
    arguments: {
      documents: [
        {
          target: "@current-situation",
          edits: [{ op: "add", locator, value: id }],
        },
      ],
    },
  });
  const host = new ScriptedModelHost({
    binding,
    steps: [
      {
        outcome: "response",
        toolCalls: [
          patch("first", ["first"]),
          patch("invalid", { yaml: ["bad"] }),
          patch("last", ["last"]),
        ],
      },
      { outcome: "response", text: "Done.", toolCalls: [] },
    ],
  });
  const view = await sendFresh(
    serviceFor(root, content, host),
    created.localId,
    "patch-batch",
    "Add two fields.",
  );
  expect(
    view.turns[0]?.exchanges[0]?.toolCalls.map((c) => c.result?.isError),
  ).toEqual([false, true, false]);
  expect(publications).toBe(1);
  const tree = await content.readCurrentTreeContentPackage(created.localId);
  const body = tree.files.find(
    (f) => f.path === "world/current-situation.yaml",
  )!.contents;
  expect(body).toContain("first: first");
  expect(body).toContain("last: last");
  expect(body).not.toContain("bad:");
});

test.each([false, true])(
  "setting creates and references a planned media asset in the same tool response (proposal first: %s)",
  async (proposalFirst) => {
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
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/inn.yaml",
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
    const fixture = await createFixture([
      {
        outcome: "response",
        toolCalls: [
          ...(proposalFirst ? [proposal, create] : [create, proposal]),
          { id: "root-list", name: "setting_list", arguments: {} },
          {
            id: "media-list",
            name: "setting_list",
            arguments: { directory: "media" },
          },
          {
            id: "media-search",
            name: "setting_search",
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
            name: "setting_create",
            arguments: {
              documents: [
                {
                  ...create.arguments.documents[0]!,
                  path: "world/wrong.yaml",
                  ref: "wrong",
                },
              ],
            },
          },
          {
            id: "independent-create",
            name: "setting_create",
            arguments: {
              documents: [
                {
                  ...create.arguments.documents[0]!,
                  path: "world/unrelated.yaml",
                  ref: "unrelated",
                  body: "Independent: true",
                },
              ],
            },
          },
          {
            id: "existing-read",
            name: "setting_read",
            arguments: { documents: ["@inn", "@inn-night"] },
          },
          {
            id: "partly-valid-patch",
            name: "setting_patch",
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
    ]);
    const result = await sendFresh(
      fixture.session,
      fixture.packageId,
      "create-inn",
      "Create an inn and an image.",
    );
    expect(result.runStatus).toBe("ready");
    expect(fixture.host.requests[0]?.tools.map(({ name }) => name)).toContain(
      "media_propose",
    );
    const receipts = fixture.host.requests[1]!.appended.filter(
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
    const nextReceipts = fixture.host.requests[2]!.appended.filter(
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
    const checkedFiles = (
      await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
    ).files;
    expect(
      checkedFiles.find(({ path }) => path === "world/unrelated.yaml")
        ?.contents,
    ).toContain("Independent: true");
    const inn = checkedFiles.find(
      ({ path }) => path === "world/inn.yaml",
    )?.contents;
    expect(inn).toContain("Wrong");
    expect(inn).toContain("Independent: true");
    const snapshot = await fixture.content.readCurrentTreeContentPackage(
      fixture.packageId,
    );
    expect(snapshot.mediaAssets).toHaveLength(2);
    const original = snapshot.mediaAssets!.find(
      ({ ref }) => ref === "inn-night",
    )!;
    const allocated = snapshot.mediaAssets!.find(
      ({ ref }) => ref === "inn-night-2",
    )!;
    expect(allocated.title).toBe("Different image");
    expect(allocated.id).not.toBe(original.id);
    expect(
      checkedFiles.find(({ path }) => path === "world/wrong.yaml")?.contents,
    ).toContain(allocated.id);
    expect(inn).toContain(allocated.id);
    expect(inn).toContain(original.id);
    expect(
      snapshot.files.find(({ path }) => path === "world/inn.yaml")?.contents,
    ).toContain(original.id);
  },
);

test("cold recovery reuses a media proposal committed before the setting publication receipt", async () => {
  const fixture = await createFixture([
    { outcome: "response", text: "Seed.", toolCalls: [] },
  ]);
  const view = await sendFresh(
    fixture.session,
    fixture.packageId,
    "seed",
    "Seed.",
  );
  const store = new FileNativeSettingImprovementStore(fixture.root);
  const confirmed = await store.read(view.sessionId);
  const seedAssistant = confirmed.modelItems.find(
    (item) => item.kind === "assistant",
  );
  if (
    seedAssistant?.kind !== "assistant" ||
    seedAssistant.providerState === undefined
  )
    throw new Error("Missing seed continuation.");
  const files = (
    await fixture.content.readCurrentTreeContentPackage(fixture.packageId)
  ).files;
  const requestId = "partial-media-registration";
  const now = Date.now();
  const proposal = {
    id: "propose",
    name: "media_propose",
    arguments: {
      ref: "recovery-image",
      title: "Recovery image",
      description: "A placeholder",
      prompt: "Paint an image",
    },
  };
  confirmed.messages.push({
    id: "message-recovery-image",
    role: "user",
    text: "Create image resource.",
    createdAt: now,
  });
  confirmed.modelItems.push({ kind: "user", text: "Create image resource." });
  const assistantItemIndex = confirmed.modelItems.length;
  confirmed.modelItems.push({
    kind: "assistant",
    text: "",
    providerState: seedAssistant.providerState,
    toolCalls: [
      {
        id: "create-ref",
        name: "setting_create",
        arguments: {
          documents: [
            {
              path: "world/image-holder.yaml",
              ref: "image-holder",
              title: "Holder",
              summary: "Holder",
              aliases: [],
              body: 'Picture: {$ref: "@recovery-image"}',
            },
          ],
        },
      },
      proposal,
    ],
  });
  confirmed.activeRequestId = requestId;
  confirmed.runStatus = "running";
  confirmed.pendingSettlement = {
    phase: "response_confirmed",
    assistantItemIndex,
    beforeFingerprint: contentTreeFingerprint(files),
  };
  confirmed.updatedAt = now;
  confirmed.requests!.push({
    ...structuredClone(confirmed.requests![0]!),
    requestId,
    modelItemStart: assistantItemIndex - 1,
    calls: [],
  });
  await store.save(confirmed);
  // Simulate the real durability boundary: image metadata published, model result
  // not yet published, while the ordinary tree still equals beforeFingerprint.
  const asset = await fixture.content.mediaOperation(
    fixture.packageId,
    (media) =>
      media.propose(
        proposal.arguments,
        () => undefined,
        JSON.stringify([
          "setting",
          confirmed.sessionId,
          requestId,
          assistantItemIndex,
          proposal.id,
        ]),
      ),
  );
  const restarted = serviceFor(
    fixture.root,
    fixture.content,
    new ScriptedModelHost({ binding, steps: [] }),
  );
  await restarted.readSession(fixture.packageId, view.sessionId);
  const saved = await fixture.content.readCurrentTreeContentPackage(
    fixture.packageId,
  );
  expect(saved.mediaAssets).toMatchObject([
    { id: asset.id, ref: "recovery-image", state: "planned" },
  ]);
  expect(
    saved.files.find(({ path }) => path === "world/image-holder.yaml")
      ?.contents,
  ).toContain(asset.id);
  const retained = await store.read(view.sessionId);
  expect(retained.pendingSettlement).toBeNull();
  expect(
    retained.modelItems
      .filter((item) => item.kind === "tool")
      .slice(-2)
      .map(({ toolCallId, isError }) => [toolCallId, isError]),
  ).toEqual([
    ["create-ref", undefined],
    ["propose", undefined],
  ]);
});

test.each([true, false])(
  "opening narrative uses same-response allocated media ref (proposal first: %s), never rewrites control prose",
  async (proposalFirst) => {
    const propose = (id: string, title: string) => ({
      id,
      name: "media_propose",
      arguments: {
        ref: "opening-image",
        title,
        description: "A street",
        prompt: "Paint a street",
      },
    });
    const read = (id: string) => ({
      id,
      name: "setting_read",
      arguments: { documents: ["opening.md"] },
    });
    const write = {
      id: "opening",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "opening.md",
            contents:
              'Morning.\n\n![New street](<@opening-image> "Caption title")\n\n' +
              "`![literal](@opening-image)`\n\n[Ordinary link](@opening-image)\n",
          },
          {
            path: "control/blocks/fixture.md",
            contents: "Control sample ![literal](@opening-image)\n",
          },
        ],
      },
    };
    const fresh = propose("new", "New street");
    const fixture = await createFixture([
      { outcome: "response", toolCalls: [propose("old", "Old street")] },
      {
        outcome: "response",
        toolCalls: [
          read("read"),
          ...(proposalFirst ? [fresh, write] : [write, fresh]),
        ],
      },
      {
        outcome: "response",
        toolCalls: [
          propose("ambiguous-a", "A"),
          propose("ambiguous-b", "B"),
          read("read-again"),
          {
            id: "ambiguous-write",
            name: "setting_write_file",
            arguments: {
              documents: [
                {
                  path: "opening.md",
                  contents: "![Ambiguous](@opening-image)\n",
                },
              ],
            },
          },
          {
            id: "independent-create",
            name: "setting_create",
            arguments: {
              documents: [
                {
                  path: "world/independent.yaml",
                  ref: "independent",
                  title: "Independent",
                  summary: "Independent",
                  aliases: [],
                  body: "Independent: true\n",
                },
              ],
            },
          },
        ],
      },
      { outcome: "response", text: "Done." },
    ]);
    const result = await sendFresh(
      fixture.session,
      fixture.packageId,
      "opening-media",
      "Create the opening and its illustration",
    );
    expect(result.runStatus).toBe("ready");
    const receipts = fixture.host.requests[2]!.appended.filter(
      (item) => item.kind === "tool",
    );
    expect(
      receipts.find((item) => item.toolCallId === "opening")?.isError,
    ).not.toBe(true);
    expect(
      receipts.find((item) => item.toolCallId === "new")?.markdown,
    ).toContain("@opening-image-2");
    const finalReceipts = fixture.host.requests[3]!.appended.filter(
      (item) => item.kind === "tool",
    );
    for (const id of ["ambiguous-a", "ambiguous-b"])
      expect(
        finalReceipts.find((item) => item.toolCallId === id)?.markdown,
      ).toContain("bare requested ref is ambiguous");
    expect(
      finalReceipts.find((item) => item.toolCallId === "ambiguous-write")
        ?.isError,
    ).toBe(true);
    expect(
      finalReceipts.find((item) => item.toolCallId === "independent-create")
        ?.isError,
    ).not.toBe(true);
    const current = await fixture.content.readCurrentTreeContentPackage(
      fixture.packageId,
    );
    expect(
      current.files.find((file) => file.path === "opening.md")?.contents,
    ).toBe(
      'Morning.\n\n![New street](@opening-image-2 "Caption title")\n\n' +
        "`![literal](@opening-image)`\n\n[Ordinary link](@opening-image)\n",
    );
    expect(
      current.files.find((file) => file.path === "control/blocks/fixture.md")
        ?.contents,
    ).toBe("Control sample ![literal](@opening-image)\n");
    expect(
      current.files.find((file) => file.path === "world/independent.yaml"),
    ).toBeDefined();
    expect(
      current.mediaAssets?.map((asset) => [asset.ref, asset.title]),
    ).toEqual([
      ["opening-image", "Old street"],
      ["opening-image-2", "New street"],
      ["opening-image-3", "A"],
      ["opening-image-4", "B"],
    ]);
  },
);
