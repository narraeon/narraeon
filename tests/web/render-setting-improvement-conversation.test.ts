import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { emptyAggregatedModelUsage } from "../../src/protocol/modelUsage.ts";
import type { V1SettingImprovementHistoryItem } from "../../src/protocol/v1.ts";
import {
  SettingImprovementPanel,
  type SettingImprovementView,
} from "../../src/web/SettingImprovementPanel.tsx";

test("首屏说明直接写当前树，并提供显式全新上下文而没有 Apply 或放弃", () => {
  const html = renderWith({ value: null, latestSessionId: null, history: [] });

  expect(html).toContain("直接说你现在想做什么");
  expect(html).toContain("全新上下文");
  expect(html).toContain("成功的 AI 改动直接写入内容包");
  expect(html).toContain(">发送<");
  expect(html).not.toContain("应用当前草稿");
  expect(html).not.toContain("放弃对话");
  expect(html).not.toContain("生成候选");
});

test("对话按模型交换展示 Provider 推理、工具收据和已生效红绿 diff", () => {
  const html = render(
    view({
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
              reasoning: "先检查开场白与当前情境。",
              toolCalls: [
                {
                  callId: "write-opening",
                  name: "setting_write_file",
                  arguments: {
                    documents: [
                      { path: "opening.md", contents: "New opening" },
                    ],
                  },
                  result: {
                    markdown: "# Current-tree write accepted",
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
            {
              id: "exchange-2",
              exchange: 2,
              text: "修改已经生效。",
              toolCalls: [],
            },
          ],
        },
      ],
    }),
  );

  expect(html).toContain("模型推理");
  expect(html).toContain("先检查开场白与当前情境");
  expect(html).toContain("setting_write_file");
  expect(html).toContain("已修改内容包 · 1 个文件");
  expect(html).toContain("当时已生效差异");
  expect(html).toContain("回滚这个文件");
  expect(html).toContain("unified-diff-remove");
  expect(html).toContain("unified-diff-add");
  expect(html).toContain("Old opening");
  expect(html).toContain("New opening");
  expect(html).toContain('role="columnheader">原文件行号');
  expect(html).toContain('aria-label="原文件第 1 行"');
  expect(html).toContain('aria-label="新文件第 1 行"');
});

test("任意历史对话都显示可继续，选择旧记录不会进入只读模式", () => {
  const historical = view({ sessionId: "setting-old" });
  const html = renderWith({
    value: historical,
    latestSessionId: "setting-latest",
    history: [
      historyItem({
        sessionId: "setting-latest",
        excerpt: "最近的对话",
      }),
      historyItem({ sessionId: "setting-old", excerpt: "雨夜码头" }),
    ],
  });

  expect(html).toContain("设定完善对话历史");
  expect(html).toContain("雨夜码头");
  expect(html).toContain("正在继续历史对话");
  expect(html).toContain("继续这段对话");
  expect(html).toContain(">发送<");
  expect(html).not.toContain("历史对话为只读回顾");
});

test("迁移前未应用隔离草稿只作为历史差异明确标注", () => {
  const html = render(
    view({
      legacyDraft: {
        outcome: "unapplied_dropped",
        changes: [
          {
            path: "opening.md",
            kind: "modify",
            before: "Live",
            after: "Old candidate",
          },
        ],
      },
    }),
  );
  expect(html).toContain("迁移前的隔离草稿记录（仅回顾）");
  expect(html).toContain("没有自动应用");
});

test("旧 Apply 收据无法确认时不把历史差异冒认为已生效", () => {
  const html = render(
    view({
      legacyDraft: {
        outcome: "apply_outcome_unknown",
        changes: [
          {
            path: "opening.md",
            kind: "modify",
            before: "Base",
            after: "Old Apply target",
          },
        ],
      },
    }),
  );

  expect(html).toContain("结果无法确认");
  expect(html).toContain("迁移前草稿差异（结果未知）");
  expect(html).not.toContain("迁移前已应用的差异");
});

test("达到调用上限而暂停的对话显示本地化说明和继续按钮，不显示失败", () => {
  const html = render(view({ runStatus: "paused" }));

  expect(html).toContain("已暂停：模型调用次数达到单条消息上限");
  expect(html).toMatch(/<button[^>]*>继续<\/button>/u);
  expect(html).not.toContain("上一次操作未完成");
});

test("最新书名建议显示当前标题和可编辑建议，建世界仍需玩家点击", () => {
  const value = view({ suggestedTitle: "无人报站的夜班车" });
  const html = renderWith({
    value,
    latestSessionId: value.sessionId,
    history: [],
    offerTitle: true,
  });

  expect(html).toContain("当前书名：Test");
  expect(html).toContain('value="无人报站的夜班车"');
  expect(html).toContain("采用建议书名");
  expect(html).toContain("保留当前书名");
  expect(html).toContain("内容包已准备好。先选择书名，再创建世界。");
  expect(html).toMatch(
    /<button type="button" class="setting-create-world is-ready" aria-describedby="setting-create-title-note">创建世界<\/button>/u,
  );

  const withDraft = renderWith({
    value,
    latestSessionId: value.sessionId,
    history: [],
    offerTitle: true,
    hasUnsavedFileDraft: true,
  });
  expect(withDraft).toMatch(/<button[^>]* disabled=""[^>]*>创建世界/u);
  expect(withDraft).toContain('disabled="">采用建议书名');
  expect(withDraft).not.toContain("内容包已准备好");
});

test("历史建议没有采用入口，旧会话成功写过可用内容也能显示建世界提示", () => {
  const value = view({ suggestedTitle: "无人报站的夜班车" });
  const historical = renderWith({
    value,
    latestSessionId: "setting-newer",
    history: [],
    offerTitle: true,
  });
  expect(historical).not.toContain("采用建议书名");

  const legacy = view();
  legacy.turns[0]!.exchanges[0]!.toolCalls = [
    {
      callId: "write-opening",
      name: "setting_write_file",
      arguments: { path: "opening.md" },
      result: {
        markdown: "Saved",
        isError: false,
        changeSetId: null,
        changes: [
          { path: "opening.md", kind: "modify", before: "Old", after: "New" },
        ],
      },
    },
  ];
  const old = renderWith({
    value: legacy,
    latestSessionId: legacy.sessionId,
    history: [],
    offerTitle: true,
  });
  expect(old).not.toContain("采用建议书名");
  expect(old).toContain("内容包已准备好。点击「创建世界」开始游玩。");
});

test.each([
  ["content-package", "ready"],
  ["content-package", "paused"],
  ["world-revision", "ready"],
  ["world-revision", "paused"],
] as const)(
  "%s retains a sealed %s authoring trace while requiring fresh context",
  (target, runStatus) => {
    const value = view({
      runStatus,
      freshContextReason: "authoring_tool_protocol_changed",
      // Sealing takes precedence over stale recovery flags.
      canRetry: true,
      canContinuePartial: true,
    });
    value.turns[0]!.exchanges[0]!.toolCalls = [
      {
        callId: "old-write",
        name:
          target === "world-revision"
            ? "world_revision_write_file"
            : "setting_write_file",
        arguments: { path: "control/frame.yaml", contents: "Saved frame" },
        result: {
          markdown: "Legacy tool write accepted",
          isError: false,
          changeSetId: "change-set:3",
          changes: [
            {
              path: "control/frame.yaml",
              kind: "modify",
              before: "Old frame",
              after: "Saved frame",
            },
          ],
        },
      },
    ];
    const html = renderWith({
      value,
      latestSessionId: value.sessionId,
      history: [],
      target,
    });
    expect(html).toContain(
      "文档工具已升级，已保存的创作工作会保留。请开启全新上下文继续。",
    );
    expect(html).toContain("此对话仅供查阅");
    expect(html).toMatch(
      /<textarea[^>]*id="setting-conversation-input"[^>]*disabled=""/u,
    );
    expect(html).toContain("用新上下文");
    expect(html).toContain("Legacy tool write accepted");
    expect(html).toContain("Saved frame");
    expect(html).not.toContain("已暂停：模型调用次数达到单条消息上限");
    expect(html).not.toContain(">重新发送<");
    expect(html).not.toContain(">续写<");
  },
);

function render(value: SettingImprovementView): string {
  return renderWith({ value, latestSessionId: value.sessionId, history: [] });
}

function renderWith({
  value,
  latestSessionId,
  history,
  target = "content-package",
  offerTitle = false,
  hasUnsavedFileDraft = false,
}: {
  value: SettingImprovementView | null;
  latestSessionId: string | null;
  history: V1SettingImprovementHistoryItem[];
  target?: "content-package" | "world-revision";
  offerTitle?: boolean;
  hasUnsavedFileDraft?: boolean;
}): string {
  return renderToStaticMarkup(
    createElement(SettingImprovementPanel, {
      draftOwnerId: "fixture-owner",
      target,
      packageName: "Test",
      modelConfigured: true,
      hasUnsavedFileDraft,
      loading: false,
      notice: "",
      contentEditor: {
        files: [{ path: "opening.md", contents: "Opening" }],
        status: "usable",
        issues: [],
        dirty: false,
        onFilesChange: () => undefined,
        onSave: () => undefined,
        onReset: () => undefined,
        onCopy: () => undefined,
        onExport: () => undefined,
        onDelete: () => undefined,
        title: "Test",
        onRename: () => undefined,
      },
      onConfigureModel: () => undefined,
      onBack: () => undefined,
      ...(offerTitle
        ? {
            onCreateWorld: () => undefined,
            titleSuggestion: {
              packageId: "package-1",
              onSave: () => Promise.resolve(true),
            },
          }
        : {}),
      conversation: {
        view: value,
        history,
        latestSessionId,
        requestFailure: null,
        now: Date.now(),
      },
      conversationActions: {
        onSend: () => Promise.resolve(true),
        onCancel: () => Promise.resolve(),
        onResume: () => Promise.resolve(),
        onFreshContext: () => undefined,
        onSelectSession: () => Promise.resolve(),
        onDeleteSession: () => Promise.resolve(),
        onRollbackFile: (
          _sessionId: string,
          changeSetId: string,
          path: string,
        ) =>
          Promise.resolve({
            status: "rolled_back" as const,
            changeSetId,
            path,
            changes: [],
          }),
      },
    }),
  );
}

function view(
  overrides: Partial<SettingImprovementView> = {},
): SettingImprovementView {
  return {
    sessionId: "setting-test",
    runStatus: "ready",
    messages: [
      { id: "user-1", role: "user", text: "先讨论", createdAt: 1 },
      { id: "assistant-1", role: "assistant", text: "可以。", createdAt: 2 },
    ],
    turns: [
      {
        id: "turn-1",
        user: {
          id: "user-1",
          role: "user",
          text: "先讨论",
          createdAt: 1,
        },
        exchanges: [
          { id: "exchange-1", exchange: 1, text: "可以。", toolCalls: [] },
        ],
      },
    ],
    legacyDraft: null,
    usage: emptyAggregatedModelUsage(),
    progress: {
      exchange: 1,
      toolCalls: 0,
      streaming: null,
      updatedAt: 2,
    },
    lastFailure: null,
    ...overrides,
  };
}

function historyItem(
  overrides: Partial<V1SettingImprovementHistoryItem> = {},
): V1SettingImprovementHistoryItem {
  return {
    sessionId: "setting-history",
    runStatus: "ready",
    createdAt: 1,
    updatedAt: 2,
    excerpt: "历史对话",
    turnCount: 1,
    exchangeCount: 2,
    toolCallCount: 1,
    changedFileCount: 1,
    ...overrides,
  };
}

test.each(["content-package", "world-revision"] as const)(
  "%s automatic retry uses one current status and keeps attempts inside closed call details",
  (target) => {
    const current = view({ runStatus: "running" });
    const exchange = current.turns[0]!.exchanges[0]!;
    exchange.status = "streaming";
    exchange.text = "";
    exchange.retries = [
      {
        retry: 1,
        reason: "rate_limit",
        waitMs: 1000,
        retryAt: 1000,
        status: "dispatching",
      },
      {
        retry: 2,
        reason: "rate_limit",
        waitMs: 2000,
        retryAt: 3000,
        status: "waiting",
      },
    ];
    const html = renderWith({
      value: current,
      latestSessionId: current.sessionId,
      history: [],
      target,
    });
    expect(html.match(/class="setting-conversation-running"/gu)).toHaveLength(
      1,
    );
    expect(html).toContain("正在等待自动重试…");
    expect(html).toContain("自动重试 2/5");
    expect(html).not.toContain("setting-conversation-failure");
    expect(html).toContain('<details class="model-call-details">');
    current.runStatus = "ready";
    exchange.status = "completed";
    exchange.text = "Recovered";
    const completed = renderWith({
      value: current,
      latestSessionId: current.sessionId,
      history: [],
      target,
    });
    expect(completed).not.toContain('class="setting-conversation-running"');
    expect(completed).not.toContain("setting-conversation-failure");
    expect(completed).not.toContain("自动重试");
    expect(completed).toContain("Recovered");
  },
);

test("repeated manual retry keeps only the latest default card", () => {
  const current = view();
  current.turns[0]!.exchanges = [
    {
      id: "first",
      exchange: 1,
      status: "interrupted",
      text: "",
      failure: "failure one",
      toolCalls: [],
    },
    {
      id: "second",
      exchange: 1,
      retryOf: "first",
      status: "interrupted",
      text: "",
      failure: "failure two",
      toolCalls: [],
    },
    {
      id: "third",
      exchange: 1,
      retryOf: "second",
      status: "streaming",
      text: "",
      toolCalls: [],
    },
  ];
  const html = render(current);
  expect(html.match(/class="model-call"/gu)).toHaveLength(1);
  expect(html).not.toContain("第 1 次调用");
  expect(html).not.toContain("历史尝试");
});
