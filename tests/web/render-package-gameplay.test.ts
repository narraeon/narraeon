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
import { afterEach, describe, expect, test, vi } from "vitest";

import type { Gameplay } from "../../src/protocol/gameplay.ts";
import type { ConversationState } from "../../src/protocol/conversationObservation.ts";
import type {
  V1Request,
  V1SettingImprovementView,
} from "../../src/protocol/v1.ts";
import { emptyAggregatedModelUsage } from "../../src/protocol/modelUsage.ts";
import { PackageScriptPermissionControl } from "../../src/web/PackageScriptPermissionControl.tsx";
import { App } from "../../src/web/App.tsx";
import { PackageGameplaySection } from "../../src/web/PackageGameplaySection.tsx";
import type { RuntimeClient } from "../../src/web/runtimeClient.ts";
import { setWebLocale } from "../../src/web/i18n.ts";

afterEach(() => {
  cleanup();
  setWebLocale("zh-CN");
});

function openGameplayOptions(section: HTMLElement): void {
  const details = section.querySelector("details")!;
  expect(details.open).toBe(false);
  fireEvent.click(details.querySelector("summary")!);
  expect(details.open).toBe(true);
}

test("迟到的权限读取不能覆盖已确认的撤销", async () => {
  const read = Promise.withResolvers<{ enabled: boolean }>();
  const client = {
    request: vi.fn((input: V1Request) =>
      input.type === "content.scripts.read"
        ? read.promise
        : Promise.resolve({ enabled: false }),
    ),
  };
  render(
    createElement(PackageScriptPermissionControl, {
      client,
      kind: "content",
      id: "package",
    }),
  );
  await waitFor(() =>
    expect(client.request).toHaveBeenCalledWith({
      type: "content.scripts.read",
      packageId: "package",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "撤销全部包脚本授权" }));
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "撤销全部包脚本授权",
      }).disabled,
    ).toBe(false),
  );
  await act(async () => {
    read.resolve({ enabled: true });
    await read.promise;
  });
  expect(screen.getByRole<HTMLInputElement>("checkbox").checked).toBe(false);
  expect(client.request.mock.calls.map(([r]) => r.type)).toEqual([
    "content.scripts.read",
    "content.scripts.set",
  ]);
});

test("内容包页面可修改历史消息并选择撤回文件改动", async () => {
  const gameplay: Gameplay = { mode: "interactive-fiction" };
  const user = {
    id: "user-1",
    role: "user" as const,
    text: "原消息",
    createdAt: 1,
  };
  const view = {
    sessionId: "session-1",
    packageId: "package-tabletop",
    runStatus: "ready" as const,
    messages: [user],
    turns: [{ id: "turn-1", user, exchanges: [] }],
    legacyDraft: null,
    usage: emptyAggregatedModelUsage(),
    progress: { exchange: 0, toolCalls: 0, streaming: null, updatedAt: 1 },
    lastFailure: null,
  };
  const request = vi.fn(async (input: V1Request): Promise<unknown> => {
    await Promise.resolve();
    if (input.type === "workspace.read")
      return {
        preferences: { locale: "zh-CN" },
        contentPackages: [packageSummary(gameplay)],
        playPresets: { schemaVersion: 2 as const, presets: [] },
        worlds: [],
        storageNotices: [],
        model: {
          configured: true,
          activeConnectionId: "model",
          connections: [],
          presets: [],
        },
      };
    if (input.type === "setting-improvement.overview")
      return { latest: view, history: [] };
    if (input.type === "object-preferences.read")
      return {
        preset: {
          source: "workspace",
          id: "default",
          name: "默认",
          revision: "rev-1",
        },
        connection: {
          source: "workspace",
          id: "model",
          name: "模型",
          available: true,
        },
        prompts: { play: [], author: [] },
      };
    if (input.type === "content.read") return packageDetail(gameplay);
    if (input.type === "content.scripts.read")
      return { entries: [], enabled: false };
    if (input.type === "setting-improvement.message.edit") return view;
    throw new Error(`unexpected request: ${input.type}`);
  });
  render(
    createElement(App, {
      client: {
        request,
        readConversation: packageObservation(() => gameplay, view),
      } as unknown as RuntimeClient,
    }),
  );
  await screen.findByRole("heading", { name: "世界工作区" });
  fireEvent.click(screen.getByRole("button", { name: "打开内容包：跑团包" }));
  fireEvent.click(await screen.findByRole("button", { name: "修改消息" }));
  fireEvent.change(screen.getByLabelText("修改消息"), {
    target: { value: "修改稿" },
  });
  fireEvent.click(screen.getByRole("button", { name: "撤回文件改动并继续" }));
  await waitFor(() =>
    expect(
      request.mock.calls.some(
        ([input]) =>
          input.type === "setting-improvement.message.edit" &&
          input.sessionId === "session-1" &&
          input.messageId === "user-1" &&
          input.message === "修改稿" &&
          input.filePolicy === "revert" &&
          input.requestId.length > 0,
      ),
    ).toBe(true),
  );
});

describe("内容包 Gameplay 区块", () => {
  test("无机械判定工具的内容包也可独立切换判定工具", () => {
    const onChangeScheme = vi.fn(() => Promise.resolve());
    render(
      createElement(PackageGameplaySection, {
        gameplay: { mode: "interactive-fiction" },
        disabled: false,
        onChangeScheme,
      }),
    );
    const section = screen.getByRole("region", { name: "判定工具" });
    expect(
      within(section).getByText("无（叙事裁决）", { selector: "strong" }),
    ).toBeTruthy();
    openGameplayOptions(section);
    expect(
      within(section).getByRole("radio", { name: "无（叙事裁决）" }),
    ).toMatchObject({ checked: true });
    fireEvent.click(within(section).getByRole("radio", { name: "d20" }));
    expect(onChangeScheme).toHaveBeenCalledWith("d20");
  });

  test("跑团显示当前方案，改选会提交新方案，点选当前方案不提交", () => {
    const onChangeScheme = vi.fn(() => Promise.resolve());
    render(
      createElement(PackageGameplaySection, {
        gameplay: { mode: "tabletop", scheme: "d100" },
        disabled: false,
        onChangeScheme,
      }),
    );

    const section = screen.getByRole("region", { name: "判定工具" });
    expect(
      within(section).getByText("d100", { selector: "strong" }),
    ).toBeTruthy();
    openGameplayOptions(section);
    expect(within(section).getByText(/已有世界和历史不受影响/u)).toBeTruthy();
    const d100 = within(section).getByRole("radio", { name: "d100" });
    expect((d100 as HTMLInputElement).checked).toBe(true);
    fireEvent.click(d100);
    expect(onChangeScheme).not.toHaveBeenCalled();

    fireEvent.click(
      within(section).getByRole("radio", { name: "无（叙事裁决）" }),
    );
    expect(onChangeScheme).toHaveBeenCalledWith(null);
  });

  test("锁定时方案控件整体禁用，提交期间也不能重复改选", async () => {
    let finish: () => void = () => undefined;
    const onChangeScheme = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const { rerender } = render(
      createElement(PackageGameplaySection, {
        gameplay: { mode: "tabletop", scheme: "d100" },
        disabled: true,
        onChangeScheme,
      }),
    );
    const section = screen.getByRole("region", { name: "判定工具" });
    openGameplayOptions(section);
    expect(
      within(section).getByRole("radio", { name: "d20" }).closest("fieldset")
        ?.disabled,
    ).toBe(true);
    fireEvent.click(within(section).getByRole("radio", { name: "d20" }));
    expect(onChangeScheme).not.toHaveBeenCalled();

    rerender(
      createElement(PackageGameplaySection, {
        gameplay: { mode: "tabletop", scheme: "d100" },
        disabled: false,
        onChangeScheme,
      }),
    );
    fireEvent.click(within(section).getByRole("radio", { name: "d20" }));
    expect(
      within(section).getByRole("radio", { name: "d20" }).closest("fieldset")
        ?.disabled,
    ).toBe(true);
    fireEvent.click(within(section).getByRole("radio", { name: "混乱袋" }));
    expect(onChangeScheme).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() =>
      expect(
        within(section).getByRole("radio", { name: "d20" }).closest("fieldset")
          ?.disabled,
      ).toBe(false),
    );
  });

  test("在内容包页改判定工具后刷新玩法标签，失败则在通知区显示错误", async () => {
    let gameplay: Gameplay = { mode: "tabletop", scheme: "d100" };
    let schemeFailure: string | null = null;
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      await Promise.resolve();
      if (input.type === "workspace.read")
        return {
          preferences: { locale: "zh-CN" },
          contentPackages: [packageSummary(gameplay)],
          playPresets: { schemaVersion: 2 as const, presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      if (input.type === "content.read") return packageDetail(gameplay);
      if (input.type === "setting-improvement.overview")
        return { latest: null, history: [] };
      if (input.type === "content.scripts.read")
        return { entries: [], enabled: false };
      if (input.type === "content.gameplay.set") {
        if (schemeFailure !== null) throw new Error(schemeFailure);
        gameplay =
          input.scheme === null
            ? { mode: "interactive-fiction" }
            : { mode: "tabletop", scheme: input.scheme };
        return packageDetail(gameplay);
      }
      throw new Error(`unexpected request: ${input.type}`);
    });
    const client = {
      request,
      readConversation: packageObservation(() => gameplay),
    } as unknown as RuntimeClient;
    render(createElement(App, { client }));

    await screen.findByRole("heading", { name: "世界工作区" });
    fireEvent.click(screen.getByRole("button", { name: "打开内容包：跑团包" }));
    await screen.findByRole("heading", { name: "跑团包 · AI 设定完善" });
    const section = await screen.findByRole("region", { name: "判定工具" });
    await waitFor(() =>
      expect(
        within(section).getByText("d100", { selector: "strong" }),
      ).toBeTruthy(),
    );

    openGameplayOptions(section);
    fireEvent.click(within(section).getByRole("radio", { name: "混乱袋" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: "content.gameplay.set",
        packageId: "package-tabletop",
        scheme: "bag",
      }),
    );
    await waitFor(() =>
      expect(
        within(section).getByText("混乱袋", { selector: "strong" }),
      ).toBeTruthy(),
    );
    expect(
      screen.getByText("判定工具已保存；已有世界保持原工具。"),
    ).toBeTruthy();

    schemeFailure = "玩法模式固定，不能切换";
    fireEvent.click(within(section).getByRole("radio", { name: "d20" }));
    await waitFor(() =>
      expect(screen.getByText("玩法模式固定，不能切换")).toBeTruthy(),
    );
    expect(
      within(section).getByText("混乱袋", { selector: "strong" }),
    ).toBeTruthy();
  });

  test("无判定工具的内容包在未操作设置前不会请求修改", async () => {
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      await Promise.resolve();
      if (input.type === "workspace.read")
        return {
          preferences: { locale: "zh-CN" },
          contentPackages: [packageSummary({ mode: "interactive-fiction" })],
          playPresets: { schemaVersion: 2 as const, presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      if (input.type === "content.read")
        return packageDetail({ mode: "interactive-fiction" });
      if (input.type === "setting-improvement.overview")
        return { latest: null, history: [] };
      if (input.type === "content.scripts.read")
        return { entries: [], enabled: false };
      throw new Error(`unexpected request: ${input.type}`);
    });
    const client = {
      request,
      readConversation: packageObservation(() => ({
        mode: "interactive-fiction",
      })),
    } as unknown as RuntimeClient;
    render(createElement(App, { client }));

    await screen.findByRole("heading", { name: "世界工作区" });
    fireEvent.click(screen.getByRole("button", { name: "打开内容包：跑团包" }));
    await screen.findByRole("heading", { name: "跑团包 · AI 设定完善" });
    const section = await screen.findByRole("region", { name: "判定工具" });
    expect(
      within(section).getByText("无（叙事裁决）", { selector: "strong" }),
    ).toBeTruthy();
    openGameplayOptions(section);
    expect(
      within(section).getByRole("radio", { name: "无（叙事裁决）" }),
    ).toMatchObject({ checked: true });
    expect(
      request.mock.calls.some(
        ([input]) => input.type === "content.gameplay.set",
      ),
    ).toBe(false);
  });
});

function packageObservation(
  getGameplay: () => Gameplay,
  view: V1SettingImprovementView | null = null,
) {
  let version = 0;
  let prior = "";
  return async (): Promise<ConversationState> => {
    await Promise.resolve();
    const gameplay = getGameplay();
    const treeRevision = JSON.stringify(gameplay);
    if (treeRevision !== prior) {
      prior = treeRevision;
      version++;
    }
    return {
      kind: "setting",
      value: {
        revision: String(version),
        selected:
          view === null
            ? null
            : {
                sessionId: view.sessionId,
                runStatus: view.runStatus,
                progress: view.progress,
              },
        workspace: {
          stamp: { instance: "fixture", version, coreRevision: version },
          selectedView: view,
          latestSessionId: view?.sessionId ?? null,
          history: [],
          title: "跑团包",
          gameplay,
          status: "usable",
          treeRevision,
          configured: view !== null,
        },
      },
    };
  };
}

function packageSummary(gameplay: Gameplay) {
  return {
    localId: "package-tabletop",
    title: "跑团包",
    status: "usable" as const,
    gameplay,
  };
}

function packageDetail(gameplay: Gameplay) {
  const files = [
    { path: "opening.md", contents: "开场" },
    ...(gameplay.mode === "tabletop"
      ? [
          {
            path: "control/gameplay.json",
            contents: `${JSON.stringify(
              {
                format: "narraeon.gameplay/v1",
                mode: "tabletop",
                scheme: gameplay.scheme,
              },
              null,
              2,
            )}\n`,
          },
        ]
      : []),
  ];
  return {
    ...packageSummary(gameplay),
    files,
    issues: [],
    treeRevision: JSON.stringify(gameplay),
  };
}

describe("判定工具保存期间的文件草稿", () => {
  test("保存期间编辑入口关闭，已打开的编辑器也不能开始草稿，结束后恢复", async () => {
    let gameplay: Gameplay = { mode: "tabletop", scheme: "d100" };
    let finishSave: () => void = () => undefined;
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      await Promise.resolve();
      if (input.type === "workspace.read")
        return {
          preferences: { locale: "zh-CN" },
          contentPackages: [packageSummary(gameplay)],
          playPresets: { schemaVersion: 2 as const, presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      if (input.type === "content.read") return packageDetail(gameplay);
      if (input.type === "setting-improvement.overview")
        return { latest: null, history: [] };
      if (input.type === "content.scripts.read")
        return { entries: [], enabled: false };
      if (input.type === "content.gameplay.set")
        return new Promise((resolve) => {
          finishSave = () => {
            gameplay =
              input.scheme === null
                ? { mode: "interactive-fiction" }
                : { mode: "tabletop", scheme: input.scheme };
            resolve(packageDetail(gameplay));
          };
        });
      throw new Error(`unexpected request: ${input.type}`);
    });
    const client = {
      request,
      readConversation: packageObservation(() => gameplay),
    } as unknown as RuntimeClient;
    render(createElement(App, { client }));

    await screen.findByRole("heading", { name: "世界工作区" });
    fireEvent.click(screen.getByRole("button", { name: "打开内容包：跑团包" }));
    await screen.findByRole("heading", { name: "跑团包 · AI 设定完善" });
    const section = await screen.findByRole("region", { name: "判定工具" });
    const tools = screen.getByRole("navigation", { name: "设定完善工具" });
    const editTool = within(tools).getByRole("button", { name: "编辑" });
    await waitFor(() => expect(editTool.matches(":disabled")).toBe(false));
    fireEvent.click(editTool);
    const editor = await screen.findByLabelText("编辑 opening.md");
    expect(editor.closest("fieldset")?.matches(":disabled")).toBe(false);

    openGameplayOptions(section);
    fireEvent.click(within(section).getByRole("radio", { name: "混乱袋" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: "content.gameplay.set",
        packageId: "package-tabletop",
        scheme: "bag",
      }),
    );
    expect(
      within(tools).getByRole("button", { name: "编辑" }).matches(":disabled"),
    ).toBe(true);
    expect(editor.closest("fieldset")?.matches(":disabled")).toBe(true);
    fireEvent.change(editor, { target: { value: "草稿不应开始" } });
    expect(screen.queryByText("有未保存修改")).toBeNull();
    expect(screen.queryByText("草稿尚未保存")).toBeNull();

    finishSave();
    await waitFor(() =>
      expect(
        within(section).getByText("混乱袋", { selector: "strong" }),
      ).toBeTruthy(),
    );
    expect(
      within(tools).getByRole("button", { name: "编辑" }).matches(":disabled"),
    ).toBe(false);
    expect(screen.queryByText("有未保存修改")).toBeNull();
    expect(
      screen.getByText("判定工具已保存；已有世界保持原工具。"),
    ).toBeTruthy();
  });
});
