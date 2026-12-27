// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { emptyAggregatedModelUsage } from "../../src/protocol/modelUsage.ts";
import type {
  V1SettingImprovementHistoryItem,
  V1SettingImprovementRollbackResult,
} from "../../src/protocol/v1.ts";
import { SettingImprovementPanel } from "../../src/web/SettingImprovementPanel.tsx";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

test.each(["keep", "revert"] as const)(
  "editing a message can be cancelled or saved with %s file changes",
  async (policy) => {
    const onEditMessage = vi.fn(() => Promise.resolve());
    renderPanel(undefined, { onEditMessage });
    fireEvent.click(screen.getByRole("button", { name: "修改消息" }));
    const input = screen.getByLabelText("修改消息");
    expect((input as HTMLTextAreaElement).value).toBe("修改开场");
    fireEvent.change(input, { target: { value: "修改后的开场" } });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onEditMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "修改消息" }));
    fireEvent.change(screen.getByLabelText("修改消息"), {
      target: { value: "修改后的开场" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: policy === "keep" ? "保留文件改动并继续" : "撤回文件改动并继续",
      }),
    );
    await waitFor(() =>
      expect(onEditMessage).toHaveBeenCalledWith(
        "user-1",
        "修改后的开场",
        policy,
        expect.any(String),
      ),
    );
  },
);

test("editing retains its draft and idempotency key after a network failure", async () => {
  const onEditMessage = vi
    .fn()
    .mockRejectedValueOnce(new Error("Network error"))
    .mockResolvedValueOnce(undefined);
  renderPanel(undefined, { onEditMessage });
  fireEvent.click(screen.getByRole("button", { name: "修改消息" }));
  fireEvent.change(screen.getByLabelText("修改消息"), {
    target: { value: "未丢失的草稿" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保留文件改动并继续" }));
  await waitFor(() => expect(onEditMessage).toHaveBeenCalledTimes(1));
  expect(screen.getByLabelText<HTMLTextAreaElement>("修改消息").value).toBe(
    "未丢失的草稿",
  );
  fireEvent.click(screen.getByRole("button", { name: "保留文件改动并继续" }));
  await waitFor(() => expect(onEditMessage).toHaveBeenCalledTimes(2));
  expect(onEditMessage.mock.calls[0]?.[3]).toBe(
    onEditMessage.mock.calls[1]?.[3],
  );
});

test.each(["content-package", "world-revision"] as const)(
  "%s history selection and deletion remain locked while editing a message",
  (target) => {
    const select = vi.fn(() => Promise.resolve());
    const remove = vi.fn(() => Promise.resolve());
    renderPanel(remove, {
      target,
      onEditMessage: () => Promise.resolve(),
      onSelectSession: select,
      history: [
        {
          sessionId: "old",
          runStatus: "ready",
          createdAt: 1,
          updatedAt: 1,
          excerpt: "旧会话",
          turnCount: 1,
          exchangeCount: 1,
          toolCallCount: 0,
          changedFileCount: 0,
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "历史" }));
    fireEvent.click(screen.getByRole("button", { name: "修改消息" }));
    const selectButton = screen.getByText("旧会话").closest("button")!;
    expect(selectButton.disabled).toBe(true);
    fireEvent.click(selectButton);
    expect(select).not.toHaveBeenCalled();
    const deleteButton = screen.getByRole("button", { name: /删除对话/u });
    expect((deleteButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(deleteButton);
    expect(remove).not.toHaveBeenCalled();
  },
);

test("resubmitting an unconfirmed draft reuses its Runtime request ID", async () => {
  const onSend = vi
    .fn<(message: string, requestId: string) => Promise<boolean>>()
    .mockResolvedValue(true);
  onSend.mockRejectedValueOnce(new Error("response lost"));
  renderPanel(undefined, { onSend });
  const input = screen.getByLabelText<HTMLTextAreaElement>("继续这段对话");
  fireEvent.change(input, { target: { value: "Keep my message" } });
  const send = screen.getByRole("button", { name: "发送" });
  fireEvent.click(send);
  await waitFor(() => {
    expect(input.value).toBe("Keep my message");
    expect((send as HTMLButtonElement).disabled).toBe(false);
  });
  fireEvent.click(send);
  await waitFor(() => expect(onSend.mock.calls).toHaveLength(2));
  expect(onSend.mock.calls[1]).toEqual(onSend.mock.calls[0]);
  await waitFor(() => expect(input.value).toBe(""));
});

test("retry button resumes once and is disabled for unsaved file drafts", async () => {
  const onResume = vi.fn(() => Promise.resolve());
  renderPanel(undefined, { retryable: true, onResume });
  expect(
    screen
      .getByRole("status")
      .classList.contains("setting-conversation-paused"),
  ).toBe(true);
  expect(screen.getByText("Stream stopped").closest("details")?.open).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "重新发送" }));
  await waitFor(() => expect(onResume).toHaveBeenCalledTimes(1));
  cleanup();
  renderPanel(undefined, { retryable: true, onResume, unsaved: true });
  expect(
    screen.getByRole("button", { name: "重新发送" }).hasAttribute("disabled"),
  ).toBe(true);
});

test.each(["content-package", "world-revision"] as const)(
  "%s continues partial output without resend eligibility and blocks unsaved edits",
  async (target) => {
    const onResume = vi.fn(() => Promise.resolve());
    renderPanel(undefined, { target, continuable: true, onResume });
    expect(screen.queryByRole("button", { name: "重新发送" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "续写" }));
    await waitFor(() =>
      expect(onResume).toHaveBeenCalledWith("continue_partial"),
    );
    cleanup();
    renderPanel(undefined, {
      target,
      continuable: true,
      onResume,
      unsaved: true,
    });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "续写" }).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "续写" }));
    expect(onResume).toHaveBeenCalledTimes(1);
  },
);

test.each([
  [
    "content-package",
    "files_changed",
    "相关文件已经改变，无法从上次保存的位置恢复。",
  ],
  ["world-revision", "revision_closed", "这次世界修订已应用或放弃。"],
] as const)(
  "%s opens a new composer when its context has expired",
  (target, reason, explanation) => {
    const onSend = vi.fn(() => Promise.resolve(true));
    const onResume = vi.fn(() => Promise.resolve());
    const onFreshContext = vi.fn();
    renderPanel(undefined, {
      target,
      freshContextReason: reason,
      onFreshContext,
      onSend,
      onResume,
    });
    expect(screen.getByText(explanation)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "重新发送" })).toBeNull();
    expect(screen.queryByRole("button", { name: "续写" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "用新上下文" }));
    const input = screen.getByLabelText<HTMLTextAreaElement>("继续这段对话");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("");
    expect(onFreshContext).toHaveBeenCalledOnce();
    expect(onResume).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
  },
);

test.each(["content-package", "world-revision"] as const)(
  "%s sealed tool protocol disables model actions but preserves file rollback",
  (target) => {
    const onFreshContext = vi.fn();
    const onEditMessage = vi.fn(() => Promise.resolve());
    renderPanel(undefined, {
      target,
      freshContextReason: "authoring_tool_protocol_changed",
      retryable: true,
      currentFileContents: "New opening",
      continuable: true,
      onFreshContext,
      onEditMessage,
    });
    expect(
      screen.getByText(
        "文档工具已升级，已保存的创作工作会保留。请开启全新上下文继续。",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "修改消息" })).toBeNull();
    expect(screen.queryByRole("button", { name: "重新发送" })).toBeNull();
    expect(screen.queryByRole("button", { name: "续写" })).toBeNull();
    expect(
      screen.getByLabelText<HTMLTextAreaElement>("此对话仅供查阅").disabled,
    ).toBe(true);
    if (target === "content-package") {
      fireEvent.click(screen.getByText("本段调用详情"));
      fireEvent.click(screen.getByText("工具调用 · 1 次"));
      fireEvent.click(screen.getByText("调用 setting_write_file"));
      fireEvent.click(
        document
          .querySelector<HTMLDetailsElement>(
            ".setting-exchange-tool .setting-change-diff",
          )!
          .querySelector("summary")!,
      );
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "回滚这个文件" })
          .disabled,
      ).toBe(false);
    }
    fireEvent.click(screen.getByRole("button", { name: "用新上下文" }));
    expect(onFreshContext).toHaveBeenCalledOnce();
    expect(onEditMessage).not.toHaveBeenCalled();
  },
);

test.each(["content-package", "world-revision"] as const)(
  "%s 损坏历史不可选择并说明原因",
  (target) => {
    const onSelectSession = vi.fn(() => Promise.resolve());
    const onFreshContext = vi.fn();
    renderPanel(undefined, {
      target,
      onSelectSession,
      onFreshContext,
      history: [
        {
          sessionId: "setting-test",
          runStatus: "ready",
          createdAt: 1,
          updatedAt: 2,
          excerpt: "损坏对话",
          turnCount: 1,
          exchangeCount: 1,
          toolCallCount: 0,
          changedFileCount: 0,
          unavailableReason:
            "Google continuation is damaged; start a fresh model context.",
        },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "历史" }));
    const button = screen.getByText("损坏对话").closest("button")!;
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.querySelector(".setting-history-status")?.textContent).toBe(
      "不可继续",
    );
    expect(button.textContent).toContain(
      "此对话的模型续传已损坏，请开启全新上下文。",
    );
    expect(button.textContent).not.toContain("当前所选");
    fireEvent.click(button);
    expect(onSelectSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "用新上下文" }));
    expect(onFreshContext).toHaveBeenCalledOnce();
  },
);

test("每轮调用先折叠成窄条，再逐层展开，并可一次全部收起", () => {
  renderPanel();

  const turnTrace = screen.getByText("本段调用详情").closest("details")!;
  const exchange = screen.getByText("工具调用 · 1 次").closest("details")!;
  const reasoning = screen.getByText("模型推理").closest("details")!;
  const tool = screen.getByText("调用 setting_write_file").closest("details")!;
  const diff = document.querySelector<HTMLDetailsElement>(
    ".setting-exchange-tool .setting-change-diff",
  )!;

  expect(turnTrace.open).toBe(false);
  expect(exchange.open).toBe(false);
  expect(reasoning.open).toBe(false);
  expect(tool.open).toBe(false);
  expect(diff.open).toBe(false);

  fireEvent.click(screen.getByText("本段调用详情"));
  fireEvent.click(screen.getByText("工具调用 · 1 次"));
  fireEvent.click(screen.getByText("模型推理"));
  fireEvent.click(screen.getByText("调用 setting_write_file"));
  fireEvent.click(diff.querySelector("summary")!);
  expect(
    [turnTrace, exchange, reasoning, tool, diff].every(({ open }) => open),
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "全部收起" }));
  expect(
    [turnTrace, exchange, reasoning, tool, diff].every(({ open }) => !open),
  ).toBe(true);
});

test("左右侧栏承载历史删除、文件预览和同一份文件编辑器", async () => {
  const onDeleteSession = vi.fn(() => Promise.resolve());
  renderPanel(onDeleteSession);

  const historyRail = document.querySelector(
    'aside[aria-label="设定完善对话历史"]',
  )!;
  expect(historyRail.getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "历史" }));
  expect(historyRail.getAttribute("aria-hidden")).toBe("false");
  fireEvent.click(screen.getByRole("button", { name: "删除对话：修改开场" }));
  const confirmation = within(
    screen.getByRole("dialog", { name: /删除对话“修改开场”/ }),
  );
  fireEvent.click(confirmation.getByRole("button", { name: "删除" }));
  await waitFor(() =>
    expect(onDeleteSession).toHaveBeenCalledWith("setting-test"),
  );

  fireEvent.click(screen.getByRole("button", { name: "文件" }));
  expect(
    screen
      .getByRole("complementary", {
        name: "内容包文件预览",
      })
      .getAttribute("aria-hidden"),
  ).toBe("false");
  expect(screen.getByText("Opening preview text")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "编辑这份文件" }));
  expect(
    screen.getByRole("complementary", {
      name: "内容包文件编辑",
    }),
  ).toBeTruthy();
  expect(screen.getByRole("heading", { name: "内容包当前树" })).toBeTruthy();
  expect(screen.getByLabelText("编辑 opening.md")).toBeTruthy();
});

test("每份历史 diff 都可单独直接回滚", async () => {
  const onRollbackFile = vi.fn(
    (_sessionId: string, changeSetId: string, path: string) =>
      Promise.resolve({
        status: "rolled_back" as const,
        changeSetId,
        path,
        changes: [],
      }),
  );
  renderPanel(undefined, {
    currentFileContents: "New opening",
    onRollbackFile,
  });

  fireEvent.click(screen.getByText("本段调用详情"));
  fireEvent.click(screen.getByText("工具调用 · 1 次"));
  fireEvent.click(screen.getByText("调用 setting_write_file"));
  fireEvent.click(
    document
      .querySelector<HTMLDetailsElement>(
        ".setting-exchange-tool .setting-change-diff",
      )!
      .querySelector("summary")!,
  );
  fireEvent.click(screen.getByRole("button", { name: "回滚这个文件" }));

  await waitFor(() =>
    expect(onRollbackFile).toHaveBeenCalledWith(
      "setting-test",
      "change-set:3",
      "opening.md",
    ),
  );
});

function renderPanel(
  onDeleteSession: (sessionId: string) => Promise<void> = () =>
    Promise.resolve(),
  options: {
    currentFileContents?: string;
    target?: "content-package" | "world-revision";
    onSend?: (text: string, requestId: string) => Promise<boolean>;
    onCreateWorld?: () => void;
    history?: V1SettingImprovementHistoryItem[];
    onSelectSession?: (sessionId: string) => Promise<void>;
    retryable?: boolean;
    freshContextReason?:
      "files_changed" | "revision_closed" | "authoring_tool_protocol_changed";
    onFreshContext?: () => void;
    continuable?: boolean;
    unsaved?: boolean;
    onResume?: (recovery?: "continue_partial") => Promise<void>;
    onEditMessage?: (
      messageId: string,
      message: string,
      filePolicy: "keep" | "revert",
      requestId: string,
    ) => Promise<void>;
    onRollbackFile?: (
      sessionId: string,
      changeSetId: string,
      path: string,
    ) => Promise<V1SettingImprovementRollbackResult>;
  } = {},
): void {
  render(
    createElement(SettingImprovementPanel, {
      draftOwnerId: "fixture-owner",
      packageName: "Test package",
      ...(options.target === undefined ? {} : { target: options.target }),
      modelConfigured: true,
      hasUnsavedFileDraft: options.unsaved ?? false,
      loading: false,
      notice: "",
      contentEditor: {
        files: [
          {
            path: "opening.md",
            contents: options.currentFileContents ?? "Opening preview text",
          },
        ],
        status: "usable",
        issues: [],
        dirty: false,
        onFilesChange: () => undefined,
        onSave: () => undefined,
        onReset: () => undefined,
        onCopy: () => undefined,
        onExport: () => undefined,
        onDelete: () => undefined,
        title: "Test package",
        onRename: () => undefined,
      },
      ...(options.onCreateWorld === undefined
        ? {}
        : { onCreateWorld: options.onCreateWorld }),
      onConfigureModel: () => undefined,
      onBack: () => undefined,
      conversation: {
        view: {
          sessionId: "setting-test",
          runStatus:
            options.retryable || options.continuable ? "interrupted" : "ready",
          ...(options.freshContextReason && {
            freshContextReason: options.freshContextReason,
          }),
          canRetry: options.retryable ?? false,
          canContinuePartial: options.continuable ?? false,
          messages: [],
          turns: [
            {
              id: "turn-1",
              user: {
                id: "user-1",
                role: "user",
                text: "修改开场",
                createdAt: 1,
              },
              exchanges: [
                {
                  id: "exchange-1",
                  exchange: 1,
                  text: "",
                  reasoning: "先检查开场。",
                  toolCalls: [
                    {
                      callId: "write-opening",
                      name: "setting_write_file",
                      arguments:
                        options.freshContextReason ===
                        "authoring_tool_protocol_changed"
                          ? { path: "opening.md", contents: "New opening" }
                          : {
                              documents: [
                                { path: "opening.md", contents: "New opening" },
                              ],
                            },
                      result: {
                        markdown: "Write accepted",
                        isError: false,
                        changeSetId: "change-set:3",
                        changes: [
                          {
                            path: "opening.md",
                            kind: "modify",
                            before: "Old opening",
                            after: "New opening",
                          },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          ],
          legacyDraft: null,
          usage: emptyAggregatedModelUsage(),
          progress: {
            exchange: 1,
            toolCalls: 1,
            streaming: null,
            updatedAt: 2,
          },
          lastFailure:
            options.retryable || options.continuable ? "Stream stopped" : null,
        },
        history: options.history ?? [
          {
            sessionId: "setting-test",
            runStatus: "ready",
            createdAt: 1,
            updatedAt: 2,
            excerpt: "修改开场",
            turnCount: 1,
            exchangeCount: 1,
            toolCallCount: 1,
            changedFileCount: 1,
          },
        ],
        latestSessionId: "setting-test",
        requestFailure: null,
        now: 2,
      },
      conversationActions: {
        ...(options.onEditMessage === undefined
          ? {}
          : { onEditMessage: options.onEditMessage }),
        onSend: options.onSend ?? (() => Promise.resolve(true)),
        onCancel: () => Promise.resolve(),
        onResume: options.onResume ?? (() => Promise.resolve()),
        onFreshContext: options.onFreshContext ?? (() => undefined),
        onSelectSession: options.onSelectSession ?? (() => Promise.resolve()),
        onDeleteSession,
        onRollbackFile:
          options.onRollbackFile ??
          ((_sessionId: string, changeSetId: string, path: string) =>
            Promise.resolve({
              status: "rolled_back" as const,
              changeSetId,
              path,
              changes: [],
            })),
      },
    }),
  );
}

for (const target of ["content-package", "world-revision"] as const) {
  test(`${target}: 手机换行不发送，点击发送保留多行正文`, async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    const onSend = vi.fn(() => Promise.resolve(true));
    renderPanel(undefined, { target, onSend });
    const input = screen.getByLabelText("继续这段对话");
    fireEvent.change(input, { target: { value: "第一行" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "第一行\n第二行" } });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledExactlyOnceWith(
        "第一行\n第二行",
        expect.any(String),
      ),
    );
  });

  test(`${target}: Enter sends once, Shift+Enter and IME confirmation do not send`, async () => {
    let finish!: () => void;
    const onSend = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = () => resolve(true);
        }),
    );
    renderPanel(undefined, { target, onSend });
    const input = screen.getByLabelText("继续这段对话");
    fireEvent.change(input, { target: { value: "检查这份内容" } });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(input, { key: "Enter", repeat: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      "检查这份内容",
      expect.any(String),
    );
    finish();
    await waitFor(() =>
      expect((input as HTMLTextAreaElement).disabled).toBe(false),
    );
  });
}

test("发送尚未返回时立即禁用快捷创建，世界修订不显示创建入口", async () => {
  let finish: () => void = () => undefined;
  const onCreateWorld = vi.fn();
  renderPanel(undefined, {
    onCreateWorld,
    onSend: () =>
      new Promise((resolve) => {
        finish = () => resolve(true);
      }),
  });
  fireEvent.change(screen.getByRole("textbox", { name: "继续这段对话" }), {
    target: { value: "完善当前场景" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  const create = screen.getByRole("button", { name: "创建世界" });
  expect(create.hasAttribute("disabled")).toBe(true);
  fireEvent.click(create);
  expect(onCreateWorld).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await Promise.resolve();
  });
  expect(create.hasAttribute("disabled")).toBe(false);
  cleanup();
  renderPanel(undefined, { target: "world-revision", onCreateWorld });
  expect(screen.queryByRole("button", { name: "创建世界" })).toBeNull();
});

test("发送等待期间已打开的文件编辑器也被禁用，结算后恢复", async () => {
  let finish!: () => void;
  renderPanel(undefined, {
    target: "world-revision",
    onSend: () =>
      new Promise<boolean>((resolve) => {
        finish = () => resolve(true);
      }),
  });
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  const editor = screen.getByLabelText("编辑 opening.md");
  const fieldset = editor.closest("fieldset")!;
  expect(fieldset.disabled).toBe(false);
  fireEvent.change(screen.getByRole("textbox", { name: "继续这段对话" }), {
    target: { value: "修订主角" },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
  expect(fieldset.disabled).toBe(true);
  await act(async () => {
    finish();
    await Promise.resolve();
  });
  expect(fieldset.disabled).toBe(false);
});
