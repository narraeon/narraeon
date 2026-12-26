import { expect, test, vi } from "vitest";
import type {
  ConversationState,
  ConversationTarget,
} from "../../src/protocol/conversationObservation.ts";
import type {
  V1Request,
  V1SettingImprovementView,
  V1WorldRevisionEpochView,
  V1WorldRevisionSealedEpochView,
  ContentTreeFile,
} from "../../src/protocol/v1.ts";
import { emptyAggregatedModelUsage } from "../../src/protocol/modelUsage.ts";
import type { ObserveConversation } from "../../src/web/ConversationObserver.ts";
import { AuthoringWorkspace } from "../../src/web/AuthoringWorkspace.ts";
import {
  contentPackageTarget,
  confirmsAuthoringRequest,
  worldRevisionTarget,
} from "../../src/web/AuthoringTarget.ts";
import { RuntimeRequestError } from "../../src/web/runtimeClient.ts";
import { setWebLocale } from "../../src/web/i18n.ts";

test("world revision target keeps its native identity without package fields", async () => {
  const view = {
    sessionId: "revision-session",
    worldId: "world",
    epochId: "epoch",
    runStatus: "ready" as const,
    messages: [],
    turns: [],
    usage: emptyAggregatedModelUsage(),
    progress: { exchange: 0, toolCalls: 0, streaming: null, updatedAt: 1 },
    lastFailure: null,
  };
  const target = worldRevisionTarget(
    {
      request: () => Promise.resolve(view),
      readConversation: async () => {
        await Promise.resolve();
        return {
          kind: "revision",
          value: {
            revision: "revision",
            selected: {
              sessionId: view.sessionId,
              runStatus: view.runStatus,
              progress: view.progress,
            },
            workspace: {
              selectedView: view,
              latestSessionId: view.sessionId,
              history: [],
              worldHead: "head",
              treeRevision: "head:head",
              epoch: null,
              sealedEpochs: [],
            },
          },
        };
      },
    },
    "world",
  );
  const result = (await target.readCore("revision-session")).value.workspace
    ?.selectedView;
  expect(result).toEqual(view);
  expect(result).not.toHaveProperty("packageId");
  expect(result).not.toHaveProperty("legacyDraft");
});

function preview(
  requestId: string,
): NonNullable<V1SettingImprovementView["requestPreviews"]>[number] {
  return { requestId };
}

function fixture(kind: "setting" | "revision") {
  let files: ContentTreeFile[] = [
    { path: "control/frame.yaml", contents: "saved" },
  ];
  const view = (sessionId: string): V1SettingImprovementView => ({
    sessionId,
    packageId: "target",
    ...(kind === "revision" ? { worldId: "target", epochId: "epoch" } : {}),
    legacyDraft: null,
    runStatus: "ready",
    messages: [],
    turns: [],
    usage: emptyAggregatedModelUsage(),
    progress: { exchange: 0, toolCalls: 0, streaming: null, updatedAt: 1 },
    lastFailure: null,
  });
  let latest = view("recent");
  let coreRevision = 0;
  let version = 0;
  let currentEpochId = "epoch";
  let sealedEpochs: V1WorldRevisionSealedEpochView[] = [];
  const epoch = (): V1WorldRevisionEpochView => {
    const sealed = sealedEpochs.find(
      ({ epochId }) => epochId === currentEpochId,
    );
    return {
      epochId: currentEpochId,
      worldId: "target",
      lifecycle: sealed?.lifecycle ?? "active",
      locked: sealed === undefined,
      baseHead: "commit:1",
      revision: files[0]!.contents,
      files,
      diff: [],
      diagnostics: [],
      changes: [],
      createdAt: 1,
      updatedAt: sealed?.finishedAt ?? 1,
      finishedAt: sealed?.finishedAt ?? null,
      appliedHead: sealed?.appliedHead ?? null,
    };
  };
  const overview = () => ({
    latest,
    history: ["recent", "old"].map((sessionId) => ({
      sessionId,
      createdAt: 1,
      updatedAt: 1,
      runStatus: "ready" as const,
      messageCount: 0,
      turnCount: 0,
      exchangeCount: 0,
      toolCallCount: 0,
      changedFileCount: 0,
      excerpt: sessionId,
    })),
    ...(kind === "revision"
      ? {
          epoch: epoch(),
          sealedEpochs,
        }
      : {}),
  });
  const subscribers = new Set<{
    target: ConversationTarget;
    receive: Parameters<ObserveConversation>[1];
    connection: Parameters<ObserveConversation>[2];
  }>();
  const request = vi.fn(async (input: V1Request): Promise<unknown> => {
    await Promise.resolve();
    if (input.type === "content.read")
      return {
        localId: "target",
        title: "target",
        status: "usable",
        issues: [],
        files,
        treeRevision: `rev:${files[0]!.contents}`,
      };
    if (input.type === "world.surface.read") return files;
    if (input.type.endsWith("overview")) return overview();
    if ("sessionId" in input && input.type.endsWith("session.read"))
      return view(input.sessionId);
    throw new Error(`Unexpected request ${input.type}`);
  });
  const stamp = () => ({ instance: "fixture", version, coreRevision });
  function observation(
    target: ConversationTarget,
    snapshot = overview(),
    revision = stamp(),
    fileRevision = files[0]!.contents,
    selected = snapshot.latest,
  ): ConversationState {
    const selectedView = {
      ...selected,
      progress: { ...selected.progress, streaming: null },
    };
    const status = {
      revision: String(revision.coreRevision),
      selected: {
        sessionId: selected.sessionId,
        runStatus: selected.runStatus,
        progress: selected.progress,
      },
    };
    const workspace = {
      stamp: revision,
      selectedView,
      latestSessionId: snapshot.latest.sessionId,
      history: snapshot.history,
    };
    if (kind === "setting")
      return {
        kind: "setting",
        value: {
          ...status,
          workspace: {
            ...workspace,
            treeRevision: `rev:${fileRevision}`,
            title: "target",
            gameplay: { mode: "interactive-fiction" },
            status: "usable",
          },
        },
      };
    const active = snapshot.epoch;
    return {
      kind: "revision",
      value: {
        ...status,
        workspace: {
          ...workspace,
          selectedView: {
            ...selectedView,
            worldId: "target",
            epochId: "epoch",
          },
          history: workspace.history.map((item) => ({
            ...item,
            epochId: "epoch",
          })),
          epoch: active ?? null,
          sealedEpochs: snapshot.sealedEpochs ?? [],
          worldHead: "commit:1",
          treeRevision: active?.locked
            ? `epoch:${active.epochId}:${active.revision}`
            : "head:commit:1",
        },
      },
    };
  }
  const client = {
    request,
    readConversation: async (target: ConversationTarget) => {
      const revision = stamp();
      const fileRevision = files[0]!.contents;
      const snapshot = (await request(
        kind === "setting"
          ? { type: "setting-improvement.overview", packageId: "target" }
          : { type: "world.revision.overview", worldId: "target" },
      )) as ReturnType<typeof overview>;
      const selected =
        "sessionId" in target &&
        target.sessionId !== undefined &&
        target.sessionId !== snapshot.latest.sessionId
          ? ((await request(
              kind === "setting"
                ? {
                    type: "setting-improvement.session.read",
                    packageId: "target",
                    sessionId: target.sessionId,
                  }
                : {
                    type: "world.revision.session.read",
                    worldId: "target",
                    sessionId: target.sessionId,
                  },
            )) as V1SettingImprovementView)
          : snapshot.latest;
      return observation(target, snapshot, revision, fileRevision, selected);
    },
    observeConversation: ((target, receive, connection) => {
      const item = { target, receive, connection };
      subscribers.add(item);
      return () => {
        subscribers.delete(item);
      };
    }) satisfies ObserveConversation,
  };
  const workspace = new AuthoringWorkspace(
    kind === "setting"
      ? contentPackageTarget(client, "target")
      : worldRevisionTarget(client, "target"),
    client.observeConversation,
  );
  return {
    workspace,
    request,
    subscribers,
    view,
    overview,
    setCurrentEpochId: (id: string) => {
      currentEpochId = id;
      coreRevision++;
      version++;
    },
    setSealedEpochs: (value: V1WorldRevisionSealedEpochView[]) => {
      sealedEpochs = value;
      coreRevision++;
      version++;
    },
    setFiles: (value: string) => {
      if (files[0]!.contents !== value) coreRevision++;
      version++;
      files = [{ path: "control/frame.yaml", contents: value }];
    },
    setLatest: (value: V1SettingImprovementView) => {
      const { progress: _oldProgress, ...old } = latest;
      const { progress: _newProgress, ...next } = value;
      void _oldProgress;
      void _newProgress;
      if (JSON.stringify(old) !== JSON.stringify(next)) coreRevision++;
      version++;
      latest = value;
    },
    publish: async (durableChanged = true, _revision = "next") => {
      void _revision;
      if (durableChanged) {
        coreRevision++;
        version++;
      }
      for (const item of [...subscribers]) {
        const target = item.target;
        const selected =
          "sessionId" in target &&
          target.sessionId !== undefined &&
          target.sessionId !== latest.sessionId
            ? view(target.sessionId)
            : latest;
        await item.receive(
          observation(
            target,
            overview(),
            stamp(),
            files[0]!.contents,
            selected,
          ),
          durableChanged,
        );
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    },
  };
}

test.each(["setting", "revision"] as const)(
  "%s publishes clock updates only while a request is running",
  async (kind) => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const f = fixture(kind);
    const { workspace } = f;
    const listener = vi.fn();
    const unsubscribe = workspace.subscribe(listener);
    const advance = async () => {
      listener.mockClear();
      await vi.advanceTimersByTimeAsync(3_000);
    };
    const publish = async (view: V1SettingImprovementView) => {
      f.setLatest(view);
      const publication = f.publish(false);
      await vi.advanceTimersByTimeAsync(0);
      await publication;
    };
    try {
      await workspace.open();
      await advance();
      expect(listener).not.toHaveBeenCalled();

      workspace.editFiles([
        { path: "control/frame.yaml", contents: "local draft" },
      ]);
      expect(listener).toHaveBeenCalled();
      expect(workspace.getSnapshot().dirty).toBe(true);

      const ready = f.view("recent");
      const running = {
        ...ready,
        runStatus: "running" as const,
        progress: {
          ...ready.progress,
          exchange: 1,
          updatedAt: Date.now(),
          streaming: {
            reasoningChars: 0,
            textChars: 9,
            toolChars: 0,
            tail: "live text",
            visibleText: "live text",
            receivedAt: Date.now(),
          },
        },
      };
      listener.mockClear();
      await publish(running);
      expect(listener).toHaveBeenCalled();
      expect(workspace.getSnapshot()).toMatchObject({
        files: [{ contents: "local draft" }],
        dirty: true,
        view: { progress: running.progress },
        now: Date.now(),
      });
      await advance();
      expect(listener).toHaveBeenCalledTimes(3);
      expect(workspace.getSnapshot().now).toBe(Date.now());

      await publish(ready);
      await advance();
      expect(listener).not.toHaveBeenCalled();

      await publish(running);
      const original = f.request.getMockImplementation()!;
      const cancelled = { ...ready, runStatus: "interrupted" as const };
      f.request.mockImplementation(async (input) => {
        if (input.type.endsWith(".cancel")) {
          f.setLatest(cancelled);
          return cancelled;
        }
        return original(input);
      });
      await workspace.cancel();
      expect(workspace.getSnapshot().view?.runStatus).toBe("interrupted");
      await advance();
      expect(listener).not.toHaveBeenCalled();

      await publish(running);
      workspace.close();
      expect(f.subscribers.size).toBe(0);
      await advance();
      expect(listener).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      workspace.close();
      unsubscribe();
      vi.useRealTimers();
    }
  },
);

test.each(["setting", "revision"] as const)(
  "%s hydration preserves the editing baseline and reset uses the latest files",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "my unsaved text" },
    ]);
    f.setFiles("AI saved text");
    await f.publish();
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      files: [{ contents: "my unsaved text" }],
      baseline: [{ contents: "saved" }],
      serverFiles: [{ contents: "AI saved text" }],
    });
    f.workspace.resetFiles();
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: false,
      files: [{ contents: "AI saved text" }],
      baseline: [{ contents: "AI saved text" }],
    });
    f.workspace.close();
  },
);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test.each(["setting", "revision"] as const)(
  "%s a held read preserves newer observed progress without requesting another snapshot",
  async (kind) => {
    const f = fixture(kind);
    const running = { ...f.view("recent"), runStatus: "running" as const };
    f.setLatest(running);
    await f.workspace.open();
    const older = f.overview();
    const held = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockClear();
    f.request.mockImplementation((input) =>
      input.type.endsWith("overview") ? held.promise : original(input),
    );
    const reading = f.workspace.refresh();
    await Promise.resolve();
    const live = {
      ...running,
      progress: {
        exchange: 1,
        toolCalls: 0,
        updatedAt: 10,
        streaming: {
          reasoningChars: 0,
          textChars: 20,
          toolChars: 0,
          tail: "The live authoring text",
          visibleText: "The live authoring text",
          receivedAt: 10,
        },
      },
    };
    f.setLatest(live);
    await f.publish(false);
    expect(f.workspace.getSnapshot().view?.progress).toEqual(live.progress);
    held.resolve(older);
    await reading;
    expect(f.workspace.getSnapshot().view?.progress).toEqual(live.progress);
    expect(
      f.request.mock.calls.filter(([input]) => input.type.endsWith("overview")),
    ).toHaveLength(1);
    expect(f.request).toHaveBeenCalledTimes(1);
    const final = {
      ...f.view("recent"),
      progress: { exchange: 1, toolCalls: 0, streaming: null, updatedAt: 20 },
    };
    f.setLatest(final);
    f.request.mockImplementation(original);
    await f.workspace.refresh();
    expect(f.workspace.getSnapshot().view).toEqual(final);
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s a later cancellation receipt supersedes held reads and observed progress",
  async (kind) => {
    const f = fixture(kind);
    const running = { ...f.view("recent"), runStatus: "running" as const };
    f.setLatest(running);
    await f.workspace.open();
    const older = f.overview();
    const held = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    const cancelled = {
      ...f.view("recent"),
      runStatus: "interrupted" as const,
      progress: { exchange: 1, toolCalls: 0, streaming: null, updatedAt: 20 },
    };
    let reads = 0;
    f.request.mockClear();
    f.request.mockImplementation(async (input) => {
      if (input.type.endsWith("overview") && reads++ === 0) return held.promise;
      if (input.type.endsWith(".cancel")) {
        f.setLatest(cancelled);
        return cancelled;
      }
      return original(input);
    });
    const reading = f.workspace.refresh();
    await Promise.resolve();
    f.setLatest({
      ...running,
      progress: { ...running.progress, updatedAt: 10 },
    });
    await f.publish(false);
    const cancelling = f.workspace.cancel();
    held.resolve(older);
    await Promise.all([reading, cancelling]);
    expect(f.workspace.getSnapshot().view).toEqual(cancelled);
    expect(
      f.request.mock.calls.filter(([input]) => input.type.endsWith(".cancel")),
    ).toHaveLength(1);
    expect(reads).toBe(2);
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s live progress from a previous selection cannot enter the next session",
  async (kind) => {
    const f = fixture(kind);
    const running = { ...f.view("recent"), runStatus: "running" as const };
    f.setLatest(running);
    await f.workspace.open();
    const older = f.overview();
    const held = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    let reads = 0;
    f.request.mockImplementation((input) =>
      input.type.endsWith("overview") && reads++ === 0
        ? held.promise
        : original(input),
    );
    const reading = f.workspace.refresh();
    await Promise.resolve();
    f.setLatest({
      ...running,
      progress: { ...running.progress, updatedAt: 10 },
    });
    await f.publish(false);
    await f.workspace.selectSession("old");
    held.resolve(older);
    await reading;
    expect(f.workspace.getSnapshot().view).toEqual(f.view("old"));
    expect(reads).toBe(2);
    f.workspace.close();
  },
);

test("an acknowledged edit stays accepted when refreshing package files fails", async () => {
  const f = fixture("setting");
  await f.workspace.open();
  const original = f.request.getMockImplementation()!;
  let acknowledged = false;
  f.request.mockImplementation(async (input) => {
    if (input.type === "setting-improvement.message.edit") {
      acknowledged = true;
      return f.view("recent");
    }
    if (acknowledged && input.type === "setting-improvement.overview")
      throw new Error("refresh failed");
    return original(input);
  });
  await expect(
    f.workspace.editMessage("message", "Revised", "keep", "edit-1"),
  ).resolves.toBeUndefined();
  expect(f.workspace.getSnapshot().syncFailed).toBe(true);
  expect(f.workspace.getSnapshot().view?.sessionId).toBe("recent");
  f.workspace.close();
});

test.each(["setting", "revision"] as const)(
  "%s a confirmed send survives a projection failure and the warning clears on hydration",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const original = f.request.getMockImplementation()!;
    let failRead = true;
    f.request.mockImplementation((input) => {
      if (input.type.endsWith(".message"))
        return Promise.resolve(f.view("recent"));
      if (failRead && input.type.endsWith(".overview"))
        return Promise.reject(new Error("files offline"));
      return original(input);
    });
    try {
      await expect(f.workspace.send("Open the door")).resolves.toBe(true);
      expect(f.workspace.getSnapshot().requestFailure).toBeNull();
      expect(f.workspace.getSnapshot().syncFailed).toBe(true);
      failRead = false;
      await f.publish();
      expect(f.workspace.getSnapshot().syncFailed).toBe(false);
      expect(
        f.request.mock.calls.filter(([input]) =>
          input.type.endsWith(".message"),
        ),
      ).toHaveLength(1);
    } finally {
      f.workspace.close();
    }
  },
);

test.each(["setting", "revision"] as const)(
  "%s checks the exact authoring receipt after losing a reply",
  async (kind) => {
    const f = fixture(kind);
    const original = f.request.getMockImplementation()!;
    let stored = f.view("recent");
    let accepted = false;
    await f.workspace.open();
    f.request.mockImplementation(async (input) => {
      if ("requestId" in input && input.type.endsWith(".message")) {
        stored = {
          ...stored,
          requestPreviews: [
            preview(accepted ? input.requestId : "other-request"),
          ],
        };
        f.setLatest(stored);
        throw new RuntimeRequestError("offline");
      }
      if (input.type.endsWith(".session.read")) return stored;
      return original(input);
    });
    try {
      await expect(f.workspace.send("Identical text")).rejects.toThrow(
        "offline",
      );
      expect(f.workspace.getSnapshot().requestFailure).toBe("offline");
      const first = f.request.mock.calls.find(([input]) =>
        input.type.endsWith(".message"),
      )![0];
      if (!("requestId" in first)) throw new Error("missing request id");
      f.setLatest({ ...stored, requestPreviews: [preview(first.requestId)] });
      await f.publish();
      expect(f.workspace.getSnapshot().requestFailure).toBeNull();
      accepted = true;
      await expect(f.workspace.send("Identical text")).resolves.toBe(true);
      expect(f.workspace.getSnapshot()).toMatchObject({
        requestFailure: null,
        view: stored,
      });
      expect(
        f.request.mock.calls.filter(([r]) => r.type.endsWith(".message")),
      ).toHaveLength(2);
    } finally {
      f.workspace.close();
    }
  },
);

test("a late edit response cannot overwrite another selected session", async () => {
  const f = fixture("setting");
  await f.workspace.open();
  const original = f.request.getMockImplementation()!;
  const waiting = deferred<V1SettingImprovementView>();
  f.request.mockImplementation((input) =>
    input.type === "setting-improvement.message.edit"
      ? waiting.promise
      : original(input),
  );
  const editing = f.workspace.editMessage(
    "message",
    "Revised",
    "keep",
    "edit-1",
  );
  await f.workspace.selectSession("old");
  waiting.resolve(f.view("recent"));
  await editing;
  expect(f.workspace.getSnapshot().view?.sessionId).toBe("old");
  f.workspace.close();
});

test.each(["same", "new files", "new history"] as const)(
  "the first setting observation only hydrates newer durable state (%s)",
  async (first) => {
    const f = fixture("setting");
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (input) =>
      input.type === "setting-improvement.overview"
        ? { ...f.overview(), conversationRevision: "history-1" }
        : original(input),
    );
    await f.workspace.open();
    f.request.mockClear();
    try {
      const latest = f.view("recent");
      f.setLatest({
        ...latest,
        runStatus: "running",
        progress: { ...latest.progress, updatedAt: 2 },
      });
      if (first === "new files") f.setFiles("changed before observation");
      const fileRevision =
        first === "new files" ? "changed before observation" : "saved";
      const historyRevision =
        first === "new history" ? "history-2" : "history-1";
      await f.publish(true, `${historyRevision}:rev:${fileRevision}`);
      const contentReads = () =>
        f.request.mock.calls.filter(([input]) => input.type === "content.read")
          .length;
      expect(contentReads()).toBe(first === "new files" ? 1 : 0);
      expect(f.workspace.getSnapshot().files[0]?.contents).toBe(fileRevision);
      expect(f.workspace.getSnapshot().view?.runStatus).toBe("running");

      f.setFiles("changed again");
      await f.publish(true, `${historyRevision}:rev:changed again`);
      expect(contentReads()).toBe(first === "new files" ? 2 : 1);
      expect(f.workspace.getSnapshot().files[0]?.contents).toBe(
        "changed again",
      );
    } finally {
      f.workspace.close();
    }
  },
);

test("content package core resolves independently before reading the identified file tree", async () => {
  const gate = deferred<ConversationState>();
  const calls: string[] = [];
  const target = contentPackageTarget(
    {
      readConversation: () => {
        calls.push("core");
        return gate.promise;
      },
      request: async (input) => {
        await Promise.resolve();
        calls.push(input.type);
        return { files: [], treeRevision: "after-recovery" };
      },
    },
    "target",
  );
  const reading = target.readCore();
  expect(calls).toEqual(["core"]);
  gate.resolve({
    kind: "setting",
    value: {
      revision: "revision",
      selected: null,
      workspace: {
        selectedView: null,
        latestSessionId: null,
        history: [],
        treeRevision: "after-recovery",
        title: "target",
        gameplay: { mode: "interactive-fiction" },
        status: "usable",
      },
    },
  });
  const core = await reading;
  expect(calls).toEqual(["core"]);
  await target.readFiles(core);
  expect(calls).toEqual(["core", "content.read"]);
});

test.each([
  ["zh-CN", "conflict", "文件和对话未改变，修改稿已保留"],
  [
    "en",
    "conflict",
    "Files and conversation are unchanged, and your draft is preserved",
  ],
  ["zh-CN", "invalid_tree", "撤回会使内容包无效"],
  ["en", "invalid_tree", "Reverting would make the content package invalid"],
] as const)(
  "%s explains %s edit rejection and retains the path",
  async (locale, reason, expected) => {
    setWebLocale(locale);
    try {
      const target = contentPackageTarget(
        {
          request: () =>
            Promise.reject(
              new RuntimeRequestError("failed", {
                protocolCode: "invalid_request",
                details: {
                  kind: "setting_message_edit",
                  reason,
                  paths: ["world/notes/item.yaml"],
                },
              }),
            ),
        },
        "target",
      );
      await expect(
        target.editMessage!("session", "message", "draft", "revert", "request"),
      ).rejects.toThrow(expected);
      await expect(
        target.editMessage!("session", "message", "draft", "revert", "request"),
      ).rejects.toThrow("world/notes/item.yaml");
    } finally {
      setWebLocale("zh-CN");
    }
  },
);

test.each(["setting", "revision"] as const)(
  "%s fresh is claimed by observation and late send cannot override history selection",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    f.workspace.startFresh();
    await f.publish();
    expect(f.workspace.getSnapshot().view).toBeNull();
    const send = deferred<V1SettingImprovementView>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith(".message") ? send.promise : original(input),
    );
    const sending = f.workspace.send("start fresh");
    expect([...f.subscribers][0]!.target).toEqual({ kind, id: "target" });
    await f.publish();
    expect(f.workspace.getSnapshot().view).toBeNull();
    f.setLatest(f.view("unrelated"));
    await f.publish();
    expect(f.workspace.getSnapshot().view).toBeNull();
    const sent = f.request.mock.calls.findLast(([input]) =>
      input.type.endsWith(".message"),
    )![0];
    if (!("requestId" in sent)) throw new Error("missing request ID");
    f.setLatest({
      ...f.view("created"),
      requestPreviews: [preview(sent.requestId)],
    });
    await f.publish();
    expect(f.workspace.getSnapshot().view?.sessionId).toBe("created");
    expect([...f.subscribers][0]!.target).toEqual({
      kind,
      id: "target",
      sessionId: "created",
    });
    await f.workspace.selectSession("old");
    send.resolve(f.view("created"));
    await sending;
    expect(f.workspace.getSnapshot().view?.sessionId).toBe("old");
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s stale cancel/delete failures and cleanup cannot affect a newer selection",
  async (kind) => {
    const f = fixture(kind);
    f.setLatest({ ...f.view("recent"), runStatus: "running" });
    await f.workspace.open();
    const cancel = deferred<V1SettingImprovementView>();
    const deletion = deferred<unknown>();
    const selection = deferred<V1SettingImprovementView>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith(".cancel")
        ? cancel.promise
        : input.type.endsWith("session.delete")
          ? deletion.promise
          : input.type.endsWith("session.read")
            ? selection.promise
            : original(input),
    );
    const cancelling = f.workspace.cancel();
    const deleting = f.workspace.deleteSession("recent");
    const selecting = f.workspace.selectSession("old");
    cancel.resolve(f.view("recent"));
    deletion.reject(new Error("late failure"));
    await Promise.all([cancelling, deleting]);
    expect(f.workspace.getSnapshot()).toMatchObject({
      loading: true,
      view: null,
      requestFailure: null,
    });
    selection.resolve(f.view("old"));
    await selecting;
    expect(f.workspace.getSnapshot()).toMatchObject({
      loading: false,
      view: { sessionId: "old" },
      requestFailure: null,
    });
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s closing invalidates a pending read and its failure",
  async (kind) => {
    const f = fixture(kind);
    const read = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith("overview") ? read.promise : original(input),
    );
    const opening = f.workspace.open();
    await Promise.resolve();
    f.workspace.close();
    const closed = f.workspace.getSnapshot();
    read.reject(new Error("closed read"));
    await opening;
    expect(f.workspace.getSnapshot()).toBe(closed);
    expect(f.subscribers.size).toBe(0);
  },
);

test.each(["setting", "revision"] as const)(
  "%s save acknowledges submitted files while preserving edits made during the save",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "submitted" },
    ]);
    const save = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type === "content.replace" ||
      input.type === "world.revision.files.replace"
        ? save.promise
        : original(input),
    );
    const saving = f.workspace.saveFiles();
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "typed during save" },
    ]);
    f.setFiles("submitted");
    save.resolve(
      kind === "setting"
        ? await original({ type: "content.read", packageId: "target" })
        : f.overview(),
    );
    await saving;
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      loading: false,
      files: [{ contents: "typed during save" }],
      baseline: [{ contents: "submitted" }],
    });
    f.workspace.resetFiles();
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: false,
      files: [{ contents: "submitted" }],
    });
    f.workspace.close();
  },
);

test("world save refuses a changed epoch baseline until the user resets the draft", async () => {
  const f = fixture("revision");
  await f.workspace.open();
  f.workspace.editFiles([{ path: "control/frame.yaml", contents: "unsaved" }]);
  f.setFiles("changed worktree");
  await f.publish();
  await f.workspace.saveFiles();
  expect(f.workspace.getSnapshot().requestFailure).toContain("请重置草稿");
  expect(f.workspace.getSnapshot().files[0]!.contents).toBe("unsaved");
  expect(
    f.request.mock.calls.some(
      ([input]) => input.type === "world.revision.files.replace",
    ),
  ).toBe(false);
  f.workspace.close();
});

test.each(["setting", "revision"] as const)(
  "%s rollback refresh preserves file edits entered while awaiting Runtime",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const rollback = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith(".rollback") ? rollback.promise : original(input),
    );
    const rollingBack = f.workspace.rollbackFile(
      "recent",
      "change",
      "control/frame.yaml",
    );
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "keep my draft" },
    ]);
    f.setFiles("before image");
    rollback.resolve({
      status: "rolled_back",
      changeSetId: "change",
      path: "control/frame.yaml",
      changes: [],
    });
    await rollingBack;
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      files: [{ contents: "keep my draft" }],
      serverFiles: [{ contents: "before image" }],
    });
    f.workspace.close();
  },
);

test("world browsing creates no epoch; the first edit claims one without losing the draft", async () => {
  const f = fixture("revision");
  const opening = deferred<unknown>();
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (input) => {
    if (input.type === "world.revision.overview")
      return { ...f.overview(), epoch: null };
    if (input.type === "world.surface.read")
      return input.surface === "revision"
        ? [{ path: "control/frame.yaml", contents: "saved" }]
        : [];
    if (input.type === "world.revision.open") return opening.promise;
    return original(input);
  });
  await f.workspace.open();
  expect(
    f.request.mock.calls.some(
      ([input]) => input.type === "world.revision.open",
    ),
  ).toBe(false);
  f.workspace.editFiles([
    { path: "control/frame.yaml", contents: "first edit" },
  ]);
  f.workspace.editFiles([
    { path: "control/frame.yaml", contents: "second edit" },
  ]);
  expect(
    f.request.mock.calls.filter(
      ([input]) => input.type === "world.revision.open",
    ),
  ).toHaveLength(1);
  opening.resolve(f.overview());
  await vi.waitFor(() => expect(f.workspace.getSnapshot().loading).toBe(false));
  expect(f.workspace.getSnapshot()).toMatchObject({
    dirty: true,
    files: [{ contents: "second edit" }],
    target: { revision: { epoch: { locked: true } } },
  });
  f.workspace.close();
});

test.each(["apply", "discard"] as const)(
  "world %s completion is ignored after closing and reopening",
  async (action) => {
    const f = fixture("revision");
    await f.workspace.open();
    const command = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type === `world.revision.${action}`
        ? command.promise
        : original(input),
    );
    const finishing = f.workspace.finish(action);
    f.workspace.close();
    await f.workspace.open();
    const reopened = f.workspace.getSnapshot();
    command.resolve(f.overview());
    expect(await finishing).toBeNull();
    expect(f.workspace.getSnapshot()).toBe(reopened);
    f.workspace.close();
  },
);

test("保存基线过期时保留草稿并提示冲突，加载最新版本后换成当前树", async () => {
  const f = fixture("setting");
  await f.workspace.open();
  f.workspace.editFiles([
    { path: "control/frame.yaml", contents: "author draft" },
  ]);
  // Another source publishes after the draft was opened from "saved".
  f.setFiles("AI published");
  const original = f.request.getMockImplementation()!;
  f.request.mockImplementation(async (input) => {
    if (input.type === "content.replace") {
      throw new RuntimeRequestError("The content package changed", {
        protocolCode: "content_conflict",
        details: {
          current: await original({
            type: "content.read",
            packageId: "target",
          }),
        },
      });
    }
    return original(input);
  });

  await f.workspace.saveFiles();

  expect(f.request).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "content.replace",
      baseTreeRevision: "rev:saved",
    }),
  );
  expect(f.workspace.getSnapshot()).toMatchObject({
    conflict: true,
    dirty: true,
    files: [{ contents: "author draft" }],
    serverFiles: [{ contents: "AI published" }],
  });

  f.workspace.loadLatest();
  expect(f.workspace.getSnapshot()).toMatchObject({
    conflict: false,
    dirty: false,
    files: [{ contents: "AI published" }],
    baseline: [{ contents: "AI published" }],
  });
  f.workspace.close();
});

test.each(["setting", "revision"] as const)(
  "%s a hydration read started before saving cannot restore the old saved tree",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const hydration = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    const old = f.overview();
    let awaitingHydration = true;
    f.request.mockImplementation(async (input) => {
      if (input.type.endsWith("overview") && awaitingHydration) {
        awaitingHydration = false;
        return hydration.promise;
      }
      if (
        input.type === "content.replace" ||
        input.type === "world.revision.files.replace"
      ) {
        f.setFiles("saved by user");
        return kind === "setting"
          ? original({ type: "content.read", packageId: "target" })
          : f.overview();
      }
      return original(input);
    });
    const hydrating = f.workspace.refresh();
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "saved by user" },
    ]);
    await f.workspace.saveFiles();
    hydration.resolve(old);
    await hydrating;
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: false,
      files: [{ contents: "saved by user" }],
      serverFiles: [{ contents: "saved by user" }],
    });
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s late hydration and transport failure cannot overwrite a fresh selection",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const subscriber = [...f.subscribers][0]!;
    const read = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith("overview") ? read.promise : original(input),
    );
    const hydrating = f.workspace.refresh();
    f.workspace.startFresh();
    read.resolve(f.overview());
    await hydrating;
    subscriber.connection?.("failed");
    expect(f.workspace.getSnapshot()).toMatchObject({
      view: null,
      loading: false,
      syncFailed: false,
    });
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s fresh selected history survives deleting another conversation",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    await f.workspace.selectSession("old");
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith("session.delete")
        ? Promise.resolve(f.overview())
        : original(input),
    );
    await f.workspace.deleteSession("recent");
    expect(f.workspace.getSnapshot().view?.sessionId).toBe("old");
    f.workspace.startFresh();
    await f.workspace.deleteSession("old");
    await f.publish();
    expect(f.workspace.getSnapshot().view).toBeNull();
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s late preview failure is ignored after selection changes",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const preview = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith(".preview") ? preview.promise : original(input),
    );
    const pending = f.workspace.preview();
    f.workspace.startFresh();
    preview.reject(new Error("old preview"));
    expect(await pending).toBeNull();
    f.workspace.close();
  },
);

test.each(["apply", "discard"] as const)(
  "world %s uses the confirmed epoch while a secondary file read is pending",
  async (action) => {
    const f = fixture("revision");
    await f.workspace.open();
    const held = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) => {
      if (input.type === "world.revision.overview") return held.promise;
      if (input.type === `world.revision.${action}`) return Promise.resolve({});
      return original(input);
    });
    f.setFiles("saved newer revision");
    await f.publish();
    expect(f.workspace.getSnapshot().loading).toBe(true);
    expect(await f.workspace.finish(action)).toEqual({ changed: false });
    expect(f.request).toHaveBeenCalledWith({
      type: `world.revision.${action}`,
      worldId: "target",
      epochId: "epoch",
      expectedRevision: "saved newer revision",
    });
    f.workspace.close();
    held.resolve(f.overview());
  },
);

test.each([
  ["apply", "epoch", "applied", true],
  ["apply", "another-epoch", "applied", false],
  ["apply", "epoch", "discarded", false],
  ["discard", "epoch", "discarded", true],
  ["discard", "another-epoch", "discarded", false],
  ["discard", "epoch", "applied", false],
] as const)(
  "world %s recovery of seal %s / %s confirms exactly the requested outcome (%s)",
  async (action, epochId, lifecycle, confirmed) => {
    const f = fixture("revision");
    await f.workspace.open();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation(async (input) => {
      if (input.type === `world.revision.${action}`) {
        f.setSealedEpochs([
          {
            epochId,
            lifecycle,
            worldId: "target",
            baseHead: "commit:1",
            diff: [],
            changes: [],
            createdAt: 1,
            finishedAt: 2,
            appliedHead: lifecycle === "applied" ? "commit:1" : null,
          },
        ]);
        throw new RuntimeRequestError("Lost finish response", {
          kind: "connection",
        });
      }
      return original(input);
    });
    expect(await f.workspace.finish(action)).toEqual(
      confirmed ? { changed: false } : null,
    );
    expect(f.workspace.getSnapshot()).toMatchObject({
      applying: false,
      requestFailure: confirmed ? null : "Lost finish response",
    });
    expect(
      f.request.mock.calls.filter(
        ([input]) => input.type === `world.revision.${action}`,
      ),
    ).toHaveLength(1);
    f.workspace.close();
  },
);

test.each(["apply", "discard"] as const)(
  "world %s excludes editing and conversation switching until the command settles",
  async (action) => {
    const f = fixture("revision");
    await f.workspace.open();
    const command = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type === `world.revision.${action}`
        ? command.promise
        : original(input),
    );
    const finishing = f.workspace.finish(action);
    f.workspace.startFresh();
    await f.workspace.selectSession("old");
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "typed while finishing" },
    ]);
    expect(f.workspace.getSnapshot()).toMatchObject({
      applying: true,
      dirty: false,
      view: { sessionId: "recent" },
      files: [{ contents: "saved" }],
    });
    command.resolve(f.overview());
    expect(await finishing).toEqual({ changed: false });
    expect(f.workspace.getSnapshot().applying).toBe(false);
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s saving preserves an edit back to the old baseline, including through hydration",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const saved = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type === "content.replace" ||
      input.type === "world.revision.files.replace"
        ? saved.promise
        : original(input),
    );
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "submitted" },
    ]);
    const saving = f.workspace.saveFiles();
    f.workspace.editFiles([{ path: "control/frame.yaml", contents: "saved" }]);
    f.setFiles("submitted");
    await f.publish();
    saved.resolve(
      kind === "setting"
        ? await original({ type: "content.read", packageId: "target" })
        : f.overview(),
    );
    await saving;
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      files: [{ contents: "saved" }],
      baseline: [{ contents: "submitted" }],
      serverFiles: [{ contents: "submitted" }],
    });
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s repeated save while awaiting a receipt keeps later edits unsaved",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const first = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    const response = () =>
      kind === "setting"
        ? original({ type: "content.read", packageId: "target" })
        : Promise.resolve(f.overview());
    f.request.mockImplementation((input) => {
      if (
        input.type === "content.replace" ||
        input.type === "world.revision.files.replace"
      ) {
        const contents = input.files[0]!.contents;
        f.setFiles(contents);
        return contents === "first submission" ? first.promise : response();
      }
      return original(input);
    });
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "first submission" },
    ]);
    const saving = f.workspace.saveFiles();
    const firstReceipt = await response();
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "later draft" },
    ]);
    const again = f.workspace.saveFiles();
    await Promise.resolve();
    first.resolve(firstReceipt);
    await Promise.all([saving, again]);
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      files: [{ contents: "later draft" }],
      baseline: [{ contents: "first submission" }],
    });
    await f.workspace.saveFiles();
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: false,
      files: [{ contents: "later draft" }],
      baseline: [{ contents: "later draft" }],
    });
    f.workspace.close();
  },
);

test("保存中的玩法变更期间不能开始文件草稿，结束后重新读取保存的树", async () => {
  const { workspace, setFiles } = fixture("setting");
  await workspace.open();
  let release: () => void = () => undefined;
  const change = workspace.holdDraftsWhile(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    setFiles("written by the scheme change");
  });

  expect(workspace.getSnapshot().draftsLocked).toBe(true);
  workspace.editFiles([{ path: "control/frame.yaml", contents: "draft" }]);
  expect(workspace.getSnapshot().dirty).toBe(false);
  expect(workspace.getSnapshot().files[0]?.contents).toBe("saved");

  release();
  await change;
  expect(workspace.getSnapshot().draftsLocked).toBe(false);
  expect(workspace.getSnapshot().files[0]?.contents).toBe(
    "written by the scheme change",
  );
  workspace.editFiles([{ path: "control/frame.yaml", contents: "draft" }]);
  expect(workspace.getSnapshot().dirty).toBe(true);
  workspace.close();
});

test("an accepted command remains confirmed after another window replaces its failed diagnostics", () => {
  const view = {
    sessionId: "session",
    runStatus: "running" as const,
    messages: [],
    turns: [],
    usage: emptyAggregatedModelUsage(),
    progress: { exchange: 1, toolCalls: 0, streaming: null, updatedAt: 1 },
    lastFailure: null,
    confirmedRequestIds: ["original", "new-retry"],
    requestPreviews: [{ requestId: "new-retry", legacyBootstrap: false }],
  };
  expect(confirmsAuthoringRequest(view, "original")).toBe(true);
  expect(confirmsAuthoringRequest(view, "new-retry")).toBe(true);
  expect(confirmsAuthoringRequest(view, "not-accepted")).toBe(false);
});

test.each(["setting", "revision"] as const)(
  "%s losing a successful save receipt confirms saved content and preserves an edit back to the old baseline",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    const lost = deferred<unknown>();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type === "content.replace" ||
      input.type === "world.revision.files.replace"
        ? lost.promise
        : original(input),
    );
    f.workspace.editFiles([
      { path: "control/frame.yaml", contents: "submitted" },
    ]);
    const saving = f.workspace.saveFiles();
    f.workspace.editFiles([{ path: "control/frame.yaml", contents: "saved" }]);
    f.setFiles("submitted");
    lost.reject(new RuntimeRequestError("offline", { kind: "connection" }));
    await saving;
    expect(f.workspace.getSnapshot()).toMatchObject({
      dirty: true,
      files: [{ contents: "saved" }],
      baseline: [{ contents: "submitted" }],
      requestFailure: null,
    });
    expect(
      f.request.mock.calls.filter(
        ([input]) =>
          input.type === "content.replace" ||
          input.type === "world.revision.files.replace",
      ),
    ).toHaveLength(1);
    f.workspace.close();
  },
);

test.each(["setting", "revision"] as const)(
  "%s lost fresh request does not attach the previous conversation; only matching new receipt binds",
  async (kind) => {
    const f = fixture(kind);
    await f.workspace.open();
    f.workspace.startFresh();
    const original = f.request.getMockImplementation()!;
    f.request.mockImplementation((input) =>
      input.type.endsWith(".message")
        ? Promise.reject(
            new RuntimeRequestError("lost reply", { kind: "connection" }),
          )
        : original(input),
    );
    await expect(
      f.workspace.send("new conversation", "fresh-request"),
    ).rejects.toThrow("lost reply");
    expect(f.workspace.getSnapshot().view).toBeNull();
    await f.publish();
    expect(f.workspace.getSnapshot().view).toBeNull();
    f.setLatest({
      ...f.view("created"),
      requestPreviews: [preview("fresh-request")],
    });
    await f.publish();
    expect(f.workspace.getSnapshot()).toMatchObject({
      view: { sessionId: "created" },
      requestFailure: null,
    });
    expect(
      f.request.mock.calls.filter(([input]) => input.type.endsWith(".message")),
    ).toHaveLength(1);
    f.workspace.close();
  },
);

test.each(["apply", "discard"] as const)(
  "world %s with a lost response and failed recovery preserves both errors",
  async (action) => {
    const f = fixture("revision");
    await f.workspace.open();
    const original = f.request.getMockImplementation()!;
    let failed = false;
    f.request.mockImplementation(async (input) => {
      if (input.type === `world.revision.${action}`) {
        failed = true;
        throw new RuntimeRequestError("Lost finish response", {
          kind: "connection",
        });
      }
      if (failed && input.type === "world.revision.overview") {
        throw new RuntimeRequestError("Recovery read failed", {
          kind: "connection",
        });
      }
      return original(input);
    });
    expect(await f.workspace.finish(action)).toBeNull();
    expect(f.workspace.getSnapshot()).toMatchObject({
      applying: false,
      requestFailure: "Lost finish response",
      syncFailed: true,
    });
    expect(await f.workspace.finish(action)).toBeNull();
    expect(
      f.request.mock.calls.filter(
        ([input]) => input.type === `world.revision.${action}`,
      ),
    ).toHaveLength(1);
    f.workspace.close();
  },
);

test.each([
  ["apply", "same revision", true],
  ["apply", "another revision", false],
  ["apply", "another current epoch", false],
  ["discard", "same revision", true],
  ["discard", "another revision", false],
  ["discard", "another current epoch", false],
] as const)(
  "world %s recovers a Runtime error only for the exact sealed worktree (%s)",
  async (action, state, confirmed) => {
    const f = fixture("revision");
    await f.workspace.open();
    const original = f.request.getMockImplementation()!;
    const lifecycle = action === "apply" ? "applied" : "discarded";
    const revision =
      state === "another revision" ? "different revision" : "saved";
    const epochId = state === "another current epoch" ? "next-epoch" : "epoch";
    f.request.mockImplementation(async (input) => {
      if (input.type === `world.revision.${action}`) {
        if (revision !== "saved") f.setFiles(revision);
        f.setSealedEpochs([
          {
            epochId: "epoch",
            lifecycle,
            worldId: "target",
            baseHead: "commit:1",
            diff: [],
            changes: [],
            createdAt: 1,
            finishedAt: 2,
            appliedHead: lifecycle === "applied" ? "commit:1" : null,
          },
        ]);
        if (epochId !== "epoch") f.setCurrentEpochId(epochId);
        throw new RuntimeRequestError("Runtime refusal", {
          kind: "runtime",
          protocolCode: "invalid_request",
        });
      }
      return original(input);
    });
    expect(await f.workspace.finish(action)).toEqual(
      confirmed ? { changed: false } : null,
    );
    expect(f.workspace.getSnapshot()).toMatchObject({
      applying: false,
      syncFailed: false,
      requestFailure: confirmed ? null : "Runtime refusal",
      target: { revision: { epoch: { epochId, revision } } },
    });
    expect(
      f.request.mock.calls.filter(
        ([input]) => input.type === `world.revision.${action}`,
      ),
    ).toEqual([
      [
        {
          type: `world.revision.${action}`,
          worldId: "target",
          epochId: "epoch",
          expectedRevision: "saved",
        },
      ],
    ]);
    f.workspace.close();
  },
);
