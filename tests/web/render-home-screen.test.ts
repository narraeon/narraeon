// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { createElement, type ComponentProps } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { sampleStoryDescription } from "../../src/shared/sample-packages/catalog.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../../src/protocol/conversationObservation.ts";
import { App } from "../../src/web/App.tsx";
import { HomeScreen } from "../../src/web/HomeScreen.tsx";
import { setWebLocale } from "../../src/web/i18n.ts";
import { relativeActivityTime } from "../../src/web/worldActivityPresentation.ts";
import type { RuntimeClient } from "../../src/web/runtimeClient.ts";

afterEach(cleanup);

function emptyHomeProps() {
  return {
    currentPresetName: null,
    worldLibrary: {
      worlds: [],
      onCreateWorld: vi.fn(),
      onOpenWorld: vi.fn(),
      onRenameWorld: vi.fn(),
      onDeleteWorld: vi.fn(),
    },
    contentLibrary: {
      contentPackages: [],
      onCreatePackage: vi.fn(),
      onCreateSamplePackage: vi.fn(),
      onOpenPackage: vi.fn(),
      onRenamePackage: vi.fn(),
      onDeletePackage: vi.fn(),
    },
    imports: {
      importArchive: null,
      importPending: false,
      onImportArchiveChange: vi.fn(),
      onImportPackage: vi.fn(),
    },
    model: { modelConfigured: false, onConfigureModel: vi.fn() },
  } satisfies ComponentProps<typeof HomeScreen>;
}

describe("世界工作区主页", () => {
  test("直接展示世界与内容包，保留明确的进入与管理操作", () => {
    const onOpenWorld = vi.fn();
    const onOpenPackage = vi.fn();
    const onImportPackage = vi.fn();
    const onCreateSamplePackage = vi.fn();
    const importArchive = new File(["zip fixture"], "雾港来信.zip", {
      type: "application/zip",
    });

    render(
      createElement(HomeScreen, {
        currentPresetName: "克制叙事",
        worldLibrary: {
          worlds: [
            {
              worldId: "world-1",
              title: "雾港第一夜",
              gameplay: { mode: "interactive-fiction" },
              lastActivityAt: Date.now(),
              excerpt: "船长把灯挂在舱门前。",
              playerTurns: 6,
            },
          ],
          onCreateWorld: vi.fn(),
          onOpenWorld,
          onRenameWorld: vi.fn(),
          onDeleteWorld: vi.fn(),
        },
        contentLibrary: {
          contentPackages: [
            {
              localId: "package-ready",
              title: "雾港来信",
              status: "usable" as const,
              gameplay: { mode: "interactive-fiction" },
            },
            {
              localId: "package-repair",
              title: "旧塔草稿",
              status: "needs_repair" as const,
              gameplay: { mode: "interactive-fiction" },
            },
          ],
          onCreatePackage: vi.fn(),
          onCreateSamplePackage,
          onOpenPackage,
          onRenamePackage: vi.fn(),
          onDeletePackage: vi.fn(),
        },
        imports: {
          importArchive,
          importPending: false,
          onImportArchiveChange: vi.fn(),
          onImportPackage,
        },
        model: {
          modelConfigured: true,
          onConfigureModel: vi.fn(),
        },
      }),
    );

    expect(document.querySelector(".home-model-prompt")).toBeNull();
    expect(screen.queryByRole("button", { name: "配置模型连接" })).toBeNull();
    expect(screen.getByRole("heading", { name: "继续游玩" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "创作工作台" })).toBeNull();
    expect(screen.getByRole("button", { name: "新建世界" })).toBeTruthy();
    expect(screen.getByText(/1 份待修复/u)).toBeTruthy();
    expect(screen.getByText(/可用内容包 · 1/u)).toBeTruthy();
    expect(screen.getByText("刚刚")).toBeTruthy();
    expect(screen.getByText("6 回合")).toBeTruthy();
    expect(screen.getByText("船长把灯挂在舱门前。")).toBeTruthy();
    expect(
      document.querySelector("time")?.getAttribute("datetime"),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "打开世界：雾港第一夜" }),
    );
    expect(onOpenWorld).toHaveBeenCalledWith("world-1");

    fireEvent.click(
      screen.getByRole("button", { name: "打开内容包：旧塔草稿" }),
    );
    expect(onOpenPackage).toHaveBeenCalledWith("package-repair");

    expect(screen.getByText(/雾港来信\.zip/u)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "导入 ZIP" }));
    expect(onImportPackage).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "挑一个故事开玩" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "从内置故事新建" }));
    expect(onCreateSamplePackage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "消失的母带" }));
    expect(onCreateSamplePackage).toHaveBeenCalledExactlyOnceWith(
      "missing-reel",
    );
  });

  test("空工作区按顺序展示四个可直接开始的故事，并可浏览完整故事目录", () => {
    const props = emptyHomeProps();
    render(createElement(HomeScreen, props));

    expect(
      screen.getByRole("heading", { level: 1, name: "世界工作区" }),
    ).toBeTruthy();
    expect(
      screen.getByText("挑一个内置故事先读开场，或从自己的点子与素材开始。"),
    ).toBeTruthy();
    expect(screen.getByLabelText("工作区状态").tagName).toBe("FOOTER");
    expect(document.querySelector(".home-library-grid")).toBeNull();

    const featured = within(
      screen.getByRole("region", { name: "从一个故事开始" }),
    );
    const browse = featured.getByRole("button", {
      name: "浏览全部 12 个内置故事",
    });
    expect(browse.getAttribute("aria-haspopup")).toBe("dialog");
    const cards = featured
      .getAllByRole("button")
      .filter((button) => button !== browse);
    const ids = [
      "rainy-inn",
      "fogbell-harbor",
      "tide-vault",
      "canal-escort",
    ] as const;
    expect(cards).toHaveLength(ids.length);
    for (const [index, id] of ids.entries()) {
      const story = sampleStoryDescription(id, "zh-CN");
      const card = featured.getByRole("button", { name: story.title });
      expect(card).toBe(cards[index]);
      expect(within(card).getByText(story.genre)).toBeTruthy();
      expect(within(card).getByText(story.premise)).toBeTruthy();
      expect(within(card).getByText("开始这个故事")).toBeTruthy();
      fireEvent.click(card);
      expect(
        props.contentLibrary.onCreateSamplePackage,
      ).toHaveBeenNthCalledWith(index + 1, id);
    }
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(browse);
    const dialog = screen.getByRole("dialog", { name: "选择一个故事" });
    expect(
      within(within(dialog).getByRole("list")).getAllByRole("button"),
    ).toHaveLength(12);
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(props.contentLibrary.onCreateSamplePackage).toHaveBeenCalledTimes(4);
    fireEvent.click(browse);
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "消失的母带",
      }),
    );
    expect(props.contentLibrary.onCreateSamplePackage).toHaveBeenLastCalledWith(
      "missing-reel",
    );
  });

  test("空工作区按模型配置显示提示，素材区保留各项创建与导入入口", () => {
    const base = emptyHomeProps();
    const props = {
      ...base,
      imports: {
        ...base.imports,
        sillyTavernContentImport: createElement("button", null, "导入角色卡"),
        worldBackupImport: createElement("button", null, "导入世界备份"),
      },
    };
    const { rerender } = render(createElement(HomeScreen, props));
    const hint =
      "还没配置模型也能先挑故事、读开场；准备开玩时可连接 ChatGPT 套餐、API Key 或本机模型。";
    const banner = document.querySelector(
      ".home-page-heading + .home-model-prompt",
    );
    expect(banner?.textContent).toContain(hint);
    const configure = screen.getByRole("button", { name: "配置模型连接" });
    expect(banner?.contains(configure)).toBe(true);
    fireEvent.click(configure);
    expect(props.model.onConfigureModel).toHaveBeenCalledOnce();
    const material = within(
      screen.getByRole("region", { name: "或者，从自己的素材开始" }),
    );
    const blank = material.getByRole("button", { name: "新建空白内容包" });
    expect(blank.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(blank);
    expect(
      props.contentLibrary.onCreatePackage,
    ).toHaveBeenCalledExactlyOnceWith(blank);
    const tavern = material.getByRole("button", { name: "导入角色卡" });
    const backup = material.getByRole("button", { name: "导入世界备份" });

    const zipSummary = material.getByText("导入内容包 ZIP");
    fireEvent.click(zipSummary);
    expect(
      material
        .getByRole("button", { name: "导入 ZIP" })
        .hasAttribute("disabled"),
    ).toBe(true);
    const archive = new File(["zip fixture"], "新世界.zip", {
      type: "application/zip",
    });
    fireEvent.change(material.getByLabelText("内容包 ZIP 文件"), {
      target: { files: [archive] },
    });
    expect(props.imports.onImportArchiveChange).toHaveBeenCalledWith(archive);

    rerender(
      createElement(HomeScreen, {
        ...props,
        model: { ...props.model, modelConfigured: true },
      }),
    );
    expect(screen.queryByText(hint)).toBeNull();
    expect(screen.queryByRole("button", { name: "配置模型连接" })).toBeNull();

    // A lost import receipt can refresh the library before the player retries.
    rerender(
      createElement(HomeScreen, {
        ...props,
        imports: { ...props.imports, importArchive: archive },
        contentLibrary: {
          ...props.contentLibrary,
          contentPackages: [
            {
              localId: "first-package",
              title: "新世界",
              status: "usable",
              gameplay: { mode: "interactive-fiction" },
            },
          ],
        },
      }),
    );
    expect(screen.getByRole("button", { name: "导入角色卡" })).toBe(tavern);
    expect(screen.getByRole("button", { name: "导入世界备份" })).toBe(backup);
    expect(screen.getByText("导入内容包 ZIP")).toBe(zipSummary);
    expect(zipSummary.closest("details")?.open).toBe(true);
    expect(screen.getByText(/新世界\.zip/u)).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "导入 ZIP" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  test("精选故事显示失败与准备状态，处理中暂停其他操作", async () => {
    const props = emptyHomeProps();
    props.contentLibrary.onCreateSamplePackage
      .mockRejectedValueOnce(new Error("读取故事失败"))
      .mockRejectedValueOnce(null);
    const { rerender } = render(createElement(HomeScreen, props));
    const featured = within(
      screen.getByRole("region", { name: "从一个故事开始" }),
    );
    const card = featured.getByRole("button", { name: "雾钟港七日" });
    fireEvent.click(card);
    expect((await featured.findByRole("alert")).textContent).toBe(
      "读取故事失败",
    );
    fireEvent.click(card);
    expect((await featured.findByRole("alert")).textContent).toBe(
      "内容包创建失败",
    );
    fireEvent.click(card);
    expect(featured.queryByRole("alert")).toBeNull();

    rerender(
      createElement(HomeScreen, {
        ...props,
        contentLibrary: { ...props.contentLibrary, samplePending: true },
      }),
    );
    expect(featured.getByRole("status").textContent).toBe("正在准备故事…");
    for (const button of [
      ...featured.getAllByRole("button"),
      screen.getByRole("button", { name: "配置模型连接" }),
      screen.getByRole("button", { name: "新建空白内容包" }),
    ]) {
      expect(button.hasAttribute("disabled")).toBe(true);
    }
    fireEvent.click(card);
    expect(props.contentLibrary.onCreateSamplePackage).toHaveBeenCalledTimes(3);
  });

  test.each(["world", "package", "library"])(
    "%s 保留原有内容库布局",
    (view) => {
      const props = emptyHomeProps();
      const libraryOnly = view === "library";
      render(
        createElement(HomeScreen, {
          ...props,
          libraryOnly,
          worldLibrary: {
            ...props.worldLibrary,
            worlds:
              view === "world"
                ? [
                    {
                      worldId: "world-1",
                      title: "第一个世界",
                      gameplay: { mode: "interactive-fiction" },
                      lastActivityAt: null,
                      excerpt: null,
                      playerTurns: 0,
                    },
                  ]
                : [],
          },
          contentLibrary: {
            ...props.contentLibrary,
            contentPackages:
              view === "package"
                ? [
                    {
                      localId: "package-1",
                      title: "第一份内容",
                      status: "needs_repair",
                      gameplay: { mode: "interactive-fiction" },
                    },
                  ]
                : [],
          },
        }),
      );
      const grid = document.querySelector(".home-library-grid");
      expect(grid).toBeTruthy();
      const banner = document.querySelector(
        ".home-page-heading + .home-model-prompt",
      );
      expect(banner?.nextElementSibling).toBe(grid);
      expect(banner?.textContent).toContain(
        "尚未配置模型连接。你可以继续浏览和编辑，连接 ChatGPT 套餐、API Key 或本机模型后即可开始 AI 游玩。",
      );
      const configure = screen.getByRole("button", { name: "配置模型连接" });
      expect(banner?.contains(configure)).toBe(true);
      fireEvent.click(configure);
      expect(props.model.onConfigureModel).toHaveBeenCalledOnce();
      expect(grid?.hasAttribute("data-library-only")).toBe(libraryOnly);
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: libraryOnly ? "内容库" : "世界工作区",
        }),
      ).toBeTruthy();
      expect(screen.getByRole("region", { name: "内容包" })).toBeTruthy();
      expect(Boolean(screen.queryByRole("region", { name: "继续游玩" }))).toBe(
        !libraryOnly,
      );
      expect(
        Boolean(
          screen.queryByText("选择一个世界继续故事，或从内容包开始创作。"),
        ),
      ).toBe(!libraryOnly);
      expect(screen.getByRole("button", { name: "新建内容包" })).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "浏览全部 12 个内置故事" }),
      ).toBeNull();
      expect(
        screen.queryByRole("region", { name: "或者，从自己的素材开始" }),
      ).toBeNull();
    },
  );

  test("英文空工作区使用英文文案与故事目录", () => {
    setWebLocale("en");
    const props = emptyHomeProps();
    const { rerender } = render(createElement(HomeScreen, props));
    const main = screen.getByRole("main");
    expect(main.textContent).not.toMatch(/\p{Script=Han}/u);
    expect(
      screen.getByText(
        "Pick a built-in story to read its opening, or start from your own idea or files.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "You can pick a story and read its opening before connecting a model. When you’re ready to play, connect a ChatGPT plan, an API key, or a local model.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Browse all 12 built-in stories" }),
    ).toBeTruthy();
    expect(screen.getAllByText("Start this story")).toHaveLength(4);
    expect(
      screen.getByRole("heading", { name: "Or start from your own material" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create blank content package" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Seven Days at Fogbell Harbor" }),
    ).toBeTruthy();

    rerender(createElement(HomeScreen, { ...props, libraryOnly: true }));
    expect(
      screen.getByText(
        "No model connection configured yet. You can keep browsing and editing; connect a ChatGPT plan, an API key, or a local model to start AI play.",
      ),
    ).toBeTruthy();
    expect(main.textContent).not.toMatch(/\p{Script=Han}/u);
  });

  test("在世界卡片上修改名称而不打开或删除世界", () => {
    const onRenameWorld = vi.fn();
    const onOpenWorld = vi.fn();
    const onDeleteWorld = vi.fn();
    render(
      createElement(HomeScreen, {
        currentPresetName: "克制叙事",
        worldLibrary: {
          worlds: [
            {
              worldId: "world-1",
              title: "雾港第一夜",
              gameplay: { mode: "interactive-fiction" },
              lastActivityAt: null,
              excerpt: null,
              playerTurns: 0,
            },
          ],
          onCreateWorld: vi.fn(),
          onOpenWorld,
          onRenameWorld,
          onDeleteWorld,
        },
        contentLibrary: {
          contentPackages: [],
          onCreatePackage: vi.fn(),
          onCreateSamplePackage: vi.fn(),
          onOpenPackage: vi.fn(),
          onRenamePackage: vi.fn(),
          onDeletePackage: vi.fn(),
        },
        imports: {
          importArchive: null,
          importPending: false,
          onImportArchiveChange: vi.fn(),
          onImportPackage: vi.fn(),
        },
        model: {
          modelConfigured: true,
          onConfigureModel: vi.fn(),
        },
      }),
    );

    fireEvent.click(
      screen.getByRole("button", { name: "世界操作：雾港第一夜" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "重命名世界：雾港第一夜" }),
    );
    fireEvent.change(screen.getByLabelText("世界名称"), {
      target: { value: "  雾港第二夜  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存世界名称" }));

    expect(onRenameWorld).toHaveBeenCalledWith(
      {
        worldId: "world-1",
        title: "雾港第一夜",
        gameplay: { mode: "interactive-fiction" },
        lastActivityAt: null,
        excerpt: null,
        playerTurns: 0,
      },
      "雾港第二夜",
    );
    expect(onOpenWorld).not.toHaveBeenCalled();
    expect(onDeleteWorld).not.toHaveBeenCalled();
  });

  test("相对活动时间使用界面语言，未来时间显示刚刚", () => {
    const now = 1_790_000_000_000;
    setWebLocale("zh-CN");
    expect(relativeActivityTime(now - 3 * 60 * 60 * 1000, now)).toBe("3小时前");
    expect(relativeActivityTime(now + 1000, now)).toBe("刚刚");
    setWebLocale("en");
    expect(relativeActivityTime(now - 3 * 60 * 60 * 1000, now)).toBe(
      "3 hours ago",
    );
    expect(relativeActivityTime(now - 60 * 1000, now)).toBe("1 minute ago");
    expect(relativeActivityTime(now, now)).toBe("Just now");
    setWebLocale("zh-CN");
  });

  test("主页采用 Runtime 改名回执更新世界卡片", async () => {
    let worldTitle = "雾港第一夜";
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      const resolvedInput = await Promise.resolve(input);
      if (resolvedInput.type === "world.rename") {
        worldTitle = resolvedInput.name;
        return {
          worldId: resolvedInput.worldId,
          title: resolvedInput.name,
          parentEndpoint: "genesis",
          gameplay: { mode: "interactive-fiction" },
          lastActivityAt: null,
          excerpt: null,
          playerTurns: 0,
        };
      }
      if (resolvedInput.type === "workspace.read")
        return {
          preferences: { locale: "zh-CN" },
          contentPackages: [],
          playPresets: { currentPresetId: "", presets: [] },
          worlds: [
            {
              worldId: "world-1",
              title: worldTitle,
              gameplay: { mode: "interactive-fiction" },
            },
          ],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      if (resolvedInput.type === "world.read")
        return {
          worldId: resolvedInput.worldId,
          head: "genesis",
          state: [],
          control: [],
          history: [],
          runtime: { type: "file_native_genesis" },
          playerViews: { views: [], diagnostics: [] },
          artifacts: [],
          extensions: [],
          committedMessages: [],
          playCallChain: null,
        };
      if (resolvedInput.type === "artifacts.debug") return [];
      throw new Error(`unexpected request: ${resolvedInput.type}`);
    });
    const readConversation = vi.fn(
      (target: ConversationTarget): Promise<ConversationState> => {
        if (target.kind !== "play")
          return Promise.reject(new Error("unexpected observation target"));
        return Promise.resolve({
          kind: "play",
          value: null,
          workspace: {
            stamp: { instance: "rename-fixture", version: 1, coreRevision: 1 },
            core: {
              worldId: target.id,
              head: "genesis",
              playerViews: { views: [], diagnostics: [] },
              extensionControls: { revision: 0, items: [] },
              suppressedPlayerViewIds: [],
              worldRevision: null,
              archiveNeedsFreshContext: false,
              playTimeline: {
                worldId: target.id,
                generation: "genesis",
                activeChainId: null,
                activeStatus: null,
                activeCanRetry: false,
                activeLastFailure: null,
                items: [],
                nextCursor: null,
              },
              usage: null,
              actions: {
                start: false,
                append: false,
                continueStory: false,
                retry: false,
                continuePartial: false,
                acceptPartial: false,
                abandonReplay: false,
                cancel: false,
              },
              model: {
                configured: false,
                protocolMismatch: false,
                usingChatGptPlan: false,
              },
            },
          },
        });
      },
    );
    const client = { request, readConversation } as unknown as RuntimeClient;
    render(createElement(App, { client }));

    await screen.findByRole("button", { name: "打开世界：雾港第一夜" });
    fireEvent.click(
      screen.getByRole("button", { name: "世界操作：雾港第一夜" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "重命名世界：雾港第一夜" }),
    );
    fireEvent.change(screen.getByLabelText("世界名称"), {
      target: { value: "雾港第二夜" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存世界名称" }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        type: "world.rename",
        worldId: "world-1",
        name: "雾港第二夜",
      }),
    );
    await screen.findByRole("button", { name: "打开世界：雾港第二夜" });

    fireEvent.click(
      screen.getByRole("button", { name: "打开世界：雾港第二夜" }),
    );
    await screen.findByRole("heading", { name: "雾港第二夜" });
    fireEvent.click(screen.getByRole("button", { name: "世界管理" }));
    fireEvent.change(screen.getByLabelText("世界显示名称"), {
      target: { value: "雾港第三夜" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存名称" }));
    await screen.findByRole("heading", { name: "雾港第三夜" });
  });

  test("主页按条目身份改名和删除内容包，取消删除不写入 Runtime", async () => {
    let packages = [
      {
        localId: "package-first",
        title: "第一份",
        status: "usable",
        gameplay: { mode: "interactive-fiction" },
      },
      {
        localId: "package-target",
        title: "待改名",
        status: "needs_repair",
        gameplay: { mode: "interactive-fiction" },
      },
    ];
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      await Promise.resolve();
      if (input.type === "content.rename") {
        packages = packages.map((item) =>
          item.localId === input.packageId
            ? { ...item, title: input.name }
            : item,
        );
        return packages.find((item) => item.localId === input.packageId);
      }
      if (input.type === "content.delete") {
        packages = packages.filter((item) => item.localId !== input.packageId);
        return {};
      }
      if (input.type === "workspace.read")
        return {
          preferences: { locale: "zh-CN" },
          contentPackages: packages,
          playPresets: { currentPresetId: "", presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      throw new Error(`unexpected request: ${input.type}`);
    });
    render(
      createElement(App, { client: { request } as unknown as RuntimeClient }),
    );
    await screen.findByRole("button", { name: "打开内容包：待改名" });
    fireEvent.click(screen.getByRole("button", { name: "内容包操作：待改名" }));
    fireEvent.click(
      screen.getByRole("button", { name: "重命名内容包：待改名" }),
    );
    const save = screen.getByRole("button", { name: "保存内容包标题" });
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("内容包标题"), {
      target: { value: "  新标题  " },
    });
    fireEvent.click(save);
    await screen.findByRole("button", { name: "打开内容包：新标题" });
    expect(request).toHaveBeenCalledWith({
      type: "content.rename",
      packageId: "package-target",
      name: "新标题",
    });
    fireEvent.click(screen.getByRole("button", { name: "内容包操作：新标题" }));
    const opener = screen.getByRole("button", { name: "删除内容包：新标题" });
    const confirmation = () =>
      within(screen.getByRole("dialog", { name: /删除内容包“新标题”/ }));
    fireEvent.click(opener);
    fireEvent.click(confirmation().getByRole("button", { name: "取消" }));
    expect(request).not.toHaveBeenCalledWith({
      type: "content.delete",
      packageId: "package-target",
    });
    fireEvent.click(opener);
    fireEvent.click(confirmation().getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "打开内容包：新标题" }),
      ).toBeNull(),
    );
    expect(request).toHaveBeenCalledWith({
      type: "content.delete",
      packageId: "package-target",
    });
    expect(
      screen.getByRole("button", { name: "打开内容包：第一份" }),
    ).toBeTruthy();
    expect(
      request.mock.calls.some(([input]) => input.type === "content.read"),
    ).toBe(false);
  });

  test("应用保存界面语言并在重新加载后继续使用", async () => {
    let locale: "en" | "zh-CN" = "en";
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      const resolvedInput = await Promise.resolve(input);
      if (resolvedInput.type === "preferences.save") {
        locale = resolvedInput.locale ?? locale;
        return { locale };
      }
      if (resolvedInput.type === "workspace.read")
        return {
          preferences: { locale },
          contentPackages: [],
          playPresets: { currentPresetId: "", presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      throw new Error(`unexpected request: ${resolvedInput.type}`);
    });
    const client = { request } as unknown as RuntimeClient;
    const first = render(createElement(App, { client }));

    await screen.findByRole("heading", { name: "World workspace" });
    fireEvent.change(screen.getByLabelText("Interface language"), {
      target: { value: "zh-CN" },
    });
    await screen.findByRole("heading", { name: "世界工作区" });
    expect(request).toHaveBeenCalledWith({
      type: "preferences.save",
      locale: "zh-CN",
    });

    first.unmount();
    render(createElement(App, { client }));
    await screen.findByRole("heading", { name: "世界工作区" });
    expect(screen.getByLabelText<HTMLSelectElement>("界面语言").value).toBe(
      "zh-CN",
    );
  });
  test("待升级的世界显示中转版本，并隐藏回合数", () => {
    render(
      createElement(HomeScreen, {
        currentPresetName: "克制叙事",
        worldLibrary: {
          worlds: [
            {
              worldId: "world-old",
              title: "旧世界",
              gameplay: { mode: "interactive-fiction" },
              lastActivityAt: null,
              excerpt: null,
              playerTurns: 0,
              pendingUpgrade: true,
            },
          ],
          onCreateWorld: vi.fn(),
          onOpenWorld: vi.fn(),
          onRenameWorld: vi.fn(),
          onDeleteWorld: vi.fn(),
        },
        contentLibrary: {
          contentPackages: [],
          onCreatePackage: vi.fn(),
          onCreateSamplePackage: vi.fn(),
          onOpenPackage: vi.fn(),
          onRenamePackage: vi.fn(),
          onDeletePackage: vi.fn(),
        },
        imports: {
          importArchive: null,
          importPending: false,
          onImportArchiveChange: vi.fn(),
          onImportPackage: vi.fn(),
        },
        model: {
          modelConfigured: true,
          onConfigureModel: vi.fn(),
        },
      }),
    );

    expect(screen.getByText("请先用 v1.0.0 升级")).toBeTruthy();
    expect(screen.queryByText("0 回合")).toBeNull();
    expect(screen.queryByText("活动时间未记录")).toBeNull();
  });
});
