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
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../../src/protocol/conversationObservation.ts";
import type { RuntimeClient } from "../../src/web/runtimeClient.ts";
import type { ObserveConversation } from "../../src/web/ConversationObserver.ts";
import { App } from "../../src/web/App.tsx";
import { handleAndroidBack } from "../../src/web/androidBridge.ts";
import { CreateWorldScreen } from "../../src/web/CreateWorldScreen.tsx";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type { PlayPresetScreenPreset } from "../../src/web/PlayPresetScreen.tsx";
import { firstPartyActionChoicesPresetFiles } from "../../src/shared/first-party-action-choices.ts";
import { defaultOrderedPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import { defaultOrderedAuthorPrompts } from "../../src/shared/ordered-author-prompts.ts";

afterEach(cleanup);

function delayedPresetCopyFixture() {
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  const base: PlayPresetScreenPreset = {
    id: "preset-first",
    name: "第一份编排方案",
    revision: "rev-original",
    files: structuredClone(firstPartyActionChoicesPresetFiles),
    validation: { status: "valid" },
  };
  const other = { ...base, id: "preset-other", name: "第二份编排方案" };
  const copied = { ...base, id: "preset-copy", name: "复制的编排方案" };
  let library = { schemaVersion: 2 as const, presets: [base, other] };
  const delivered = Promise.withResolvers<void>();
  request.mockImplementation(async (input) => {
    if (input.type === "workspace.read")
      return { ...((await original(input)) as object), playPresets: library };
    if (input.type === "play.copy") {
      library = { ...library, presets: [...library.presets, copied] };
      await delivered.promise;
      return { preset: copied };
    }

    return original(input);
  });
  return {
    client,
    request,
    finishCopy: () => delivered.resolve(),
    firstId: base.id,
    otherId: other.id,
    copyId: copied.id,
  };
}

test.each(["model-draft", "reopened-presets"])(
  "离开编排方案页面后迟到的复制回执不能导航或覆盖当前选择：%s",
  async (destination) => {
    const scenario = delayedPresetCopyFixture();
    render(createElement(App, { client: scenario.client }));
    await screen.findByRole("heading", { name: "世界工作区" });
    const presets = () =>
      within(screen.getByRole("navigation", { name: "工作区导航" })).getByRole(
        "button",
        { name: "编排方案" },
      );
    fireEvent.click(screen.getByRole("button", { name: "创作工具" }));
    fireEvent.click(presets());
    expect(window.location.hash).toBe(`#/orchestrations/${scenario.firstId}`);
    fireEvent.click(screen.getByText("编排方案操作", { selector: "summary" }));
    fireEvent.click(screen.getByRole("button", { name: "复制为新编排方案" }));
    await waitFor(() =>
      expect(scenario.request).toHaveBeenCalledWith(
        expect.objectContaining({ type: "play.copy" }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "模型设置" }));
    if (destination === "model-draft") {
      fireEvent.change(screen.getByLabelText("配置名称"), {
        target: { value: "新的模型草稿" },
      });
    } else {
      fireEvent.click(screen.getByRole("button", { name: "创作工具" }));
      fireEvent.click(presets());
      fireEvent.change(screen.getByLabelText("切换编排方案"), {
        target: { value: scenario.otherId },
      });
    }
    const address = window.location.hash;
    const historyLength = window.history.length;
    await act(async () => {
      scenario.finishCopy();
      await Promise.resolve();
    });
    expect(window.location.hash).toBe(address);
    expect(window.history.length).toBe(historyLength);
    if (destination === "model-draft") {
      expect(screen.getByLabelText<HTMLInputElement>("配置名称").value).toBe(
        "新的模型草稿",
      );
      expect(
        screen.queryByRole("heading", { name: "编排方案工作台" }),
      ).toBeNull();
    } else {
      expect(
        screen.getByLabelText<HTMLSelectElement>("切换编排方案").value,
      ).toBe(scenario.otherId);
      expect(window.location.hash).toBe(`#/orchestrations/${scenario.otherId}`);
    }
  },
);

test("当前编排方案页面的选择和有效复制回调仍替换 URL", async () => {
  const scenario = delayedPresetCopyFixture();
  render(createElement(App, { client: scenario.client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  fireEvent.click(screen.getByRole("button", { name: "创作工具" }));
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "工作区导航" })).getByRole(
      "button",
      { name: "编排方案" },
    ),
  );
  const historyLength = window.history.length;
  fireEvent.change(screen.getByLabelText("切换编排方案"), {
    target: { value: scenario.otherId },
  });
  expect(window.location.hash).toBe(`#/orchestrations/${scenario.otherId}`);
  expect(window.history.length).toBe(historyLength);
  fireEvent.click(screen.getByText("编排方案操作", { selector: "summary" }));
  fireEvent.click(screen.getByRole("button", { name: "复制为新编排方案" }));
  await waitFor(() =>
    expect(scenario.request).toHaveBeenCalledWith(
      expect.objectContaining({ type: "play.copy" }),
    ),
  );
  await act(async () => {
    scenario.finishCopy();
    await Promise.resolve();
  });
  expect(screen.getByLabelText<HTMLSelectElement>("切换编排方案").value).toBe(
    scenario.copyId,
  );
  expect(window.location.hash).toBe(`#/orchestrations/${scenario.copyId}`);
  expect(window.history.length).toBe(historyLength);
  expect(screen.getByText("已复制为独立编排方案。")).toBeTruthy();
});

test("启动恢复指定内容包，读取地址不会创建新的内容包", async () => {
  window.history.replaceState(null, "", "#/content/chosen");
  const { client, request } = fixture();
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "当前创作 · AI 设定完善" });
  expect(window.location.hash).toBe("#/content/chosen");
  expect(request.mock.calls.some(([r]) => r.type === "content.create")).toBe(
    false,
  );
});

test.each([
  ["#/content", "找不到该内容包。"],
  ["#/content/deleted", "找不到该内容包。"],
  ["#/content/%E0%A4%A", "找不到该内容包。"],
  ["#/world/deleted", "找不到该世界。"],
  ["#/orchestrations/deleted", "找不到该编排方案。"],
  ["#/unknown", "找不到该页面。"],
])("无效书签 %s 返回首页并显示通知", async (hash, message) => {
  window.history.replaceState(null, "", hash);
  const { client, request } = fixture();
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  expect(screen.getByText(message)).toBeTruthy();
  expect(window.location.hash).toBe("#/");
  expect(request.mock.calls.some(([r]) => r.type === "content.create")).toBe(
    false,
  );
});

test("取消后退时恢复地址并保留模型草稿", async () => {
  const { client, request } = fixture();
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  fireEvent.click(screen.getByRole("button", { name: "模型设置" }));
  expect(window.location.hash).toBe("#/models");
  fireEvent.change(screen.getByLabelText("配置名称"), {
    target: { value: "未保存的模型名称" },
  });
  const calls = request.mock.calls.length;
  window.history.replaceState(null, "", "#/");
  fireEvent(window, new PopStateEvent("popstate"));
  const dialog = screen.getByRole("dialog", {
    name: "此页有未保存的修改。要放弃修改并离开吗？",
  });
  expect(window.location.hash).toBe("#/");
  fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
  expect(window.location.hash).toBe("#/models");
  expect(screen.getByLabelText<HTMLInputElement>("配置名称").value).toBe(
    "未保存的模型名称",
  );
  expect(request.mock.calls.length).toBe(calls);
});

test("首屏读取失败后可重读并恢复原书签", async () => {
  window.history.replaceState(null, "", "#/models");
  const { client, request } = fixture();
  request.mockRejectedValueOnce(new Error("Workspace temporarily unavailable"));
  request.mockRejectedValueOnce(new Error("Workspace still unavailable"));
  render(createElement(App, { client }));
  await screen.findByText("暂时无法同步");
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await screen.findByLabelText("配置名称");
  expect(window.location.hash).toBe("#/models");
  expect(
    request.mock.calls.filter(([r]) => r.type === "workspace.read"),
  ).toHaveLength(3);
});

test("创建响应丢失时从同一操作的创建回执进入世界", async () => {
  window.history.replaceState(null, "", "#/create");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let operationId: string | undefined;
  request.mockImplementation(async (r) => {
    if (r.type === "world.create") {
      operationId = r.operationId;
      throw new Error("Lost create response");
    }
    if (r.type === "world.creation-outcome") {
      expect(r.operationId).toBe(operationId);
      return {
        outcome: "created",
        world: {
          worldId: "recovered",
          title: "New world",
          gameplay: { mode: "interactive-fiction" },
          lastActivityAt: null,
          playerTurns: 0,
          excerpt: null,
        },
      };
    }
    return original(r);
  });
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "从当前内容包创建" }),
  );
  await waitFor(() => expect(window.location.hash).toBe("#/world/recovered"));
  expect(
    request.mock.calls.filter(([r]) => r.type === "world.create"),
  ).toHaveLength(1);
});

test("创建结果核对连续失败后只重读原操作，不按列表同名项跳转", async () => {
  window.history.replaceState(null, "", "#/create");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let outcomeReads = 0;
  let operationId = "";
  request.mockImplementation(async (r) => {
    if (r.type === "protagonist-templates.read") return { templates: [] };
    if (r.type === "world.create") {
      operationId = r.operationId;
      throw new Error("lost receipt");
    }
    if (r.type === "world.creation-outcome") {
      expect(r.operationId).toBe(operationId);
      if (++outcomeReads <= 2) throw new Error("outcome offline");
      return {
        outcome: "created",
        world: {
          worldId: "confirmed",
          title: "同名世界",
          gameplay: { mode: "interactive-fiction" },
          lastActivityAt: null,
          playerTurns: 0,
          excerpt: null,
        },
      };
    }
    if (r.type === "workspace.read")
      return {
        ...((await original(r)) as object),
        worlds: [
          {
            worldId: "same-name",
            title: "同名世界",
            gameplay: { mode: "interactive-fiction" },
            lastActivityAt: null,
            playerTurns: 0,
            excerpt: null,
          },
        ],
      };
    return original(r);
  });
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "从当前内容包创建" }),
  );
  await screen.findByText("暂时无法同步");
  expect(window.location.hash).toBe("#/create");
  expect(outcomeReads).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(window.location.hash).toBe("#/world/confirmed"));
  expect(
    request.mock.calls.filter(([r]) => r.type === "world.create"),
  ).toHaveLength(1);
  expect(outcomeReads).toBe(3);
});

test("内容包文件切片读取失败仍保持请求的页面身份，手动重读恢复文件", async () => {
  window.history.replaceState(null, "", "#/");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let reads = 0;
  request.mockImplementation(async (input) => {
    if (
      input.type === "content.read" &&
      input.packageId === "chosen" &&
      ++reads <= 2
    )
      throw new Error("package offline");
    return original(input);
  });
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "打开内容包：当前创作" }),
  );
  await screen.findByText("暂时无法同步");
  expect(reads).toBe(2);
  expect(window.location.hash).toBe("#/content/chosen");
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await screen.findByRole("heading", { name: "当前创作 · AI 设定完善" });
  await waitFor(() => expect(screen.queryByText("暂时无法同步")).toBeNull());
  expect(reads).toBe(3);
  expect(window.location.hash).toBe("#/content/chosen");
  expect(
    request.mock.calls.some(([input]) => input.type === "world.create"),
  ).toBe(false);
});

test.each([false, true])(
  "删除当前内容包丢回执后返回首页，不打开其他身份或空身份：最后一份=%s",
  async (lastPackage) => {
    window.history.replaceState(null, "", "#/content/chosen");
    const { client, request } = fixture();
    const original = request.getMockImplementation()!;
    let deleted = false;
    request.mockImplementation(async (input) => {
      if (input.type === "content.delete") {
        deleted = true;
        throw new Error("Lost deletion receipt");
      }
      if (input.type === "workspace.read") {
        const value = (await original(input)) as {
          contentPackages: { localId: string }[];
        };
        return {
          ...value,
          contentPackages: deleted
            ? value.contentPackages.filter(
                ({ localId }) => !lastPackage && localId !== "chosen",
              )
            : value.contentPackages,
        };
      }
      return original(input);
    });
    render(createElement(App, { client }));
    await screen.findByRole("heading", { name: "当前创作 · AI 设定完善" });
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "设定完善工具" }),
      ).getByRole("button", { name: "编辑" }),
    );
    const deleteButton = await screen.findByRole<HTMLButtonElement>("button", {
      name: "删除内容包",
    });
    await waitFor(() => expect(deleteButton.disabled).toBe(false));
    const before = request.mock.calls.length;
    fireEvent.click(deleteButton);
    expect(request.mock.calls).toHaveLength(before);
    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: /删除内容包“当前创作”/u }),
      ).getByRole("button", { name: "删除" }),
    );
    await screen.findByRole("heading", { name: "世界工作区" });
    expect(window.location.hash).toBe("#/");
    expect(
      request.mock.calls
        .slice(before)
        .filter(([input]) => input.type === "content.read"),
    ).toHaveLength(0);
    expect(
      request.mock.calls.filter(([input]) => input.type === "content.delete"),
    ).toHaveLength(1);
  },
);

test("创建前检查手动恢复只读取，必须再次明确创建才派发世界命令", async () => {
  window.history.replaceState(null, "", "#/create");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let reads = 0;
  request.mockImplementation(async (input) => {
    if (input.type === "protagonist-templates.read") return { templates: [] };
    if (input.type === "setting-improvement.overview" && ++reads <= 2)
      throw new Error("preflight offline");
    if (input.type === "world.create")
      return {
        world: {
          worldId: "created-once",
          title: "World",
          gameplay: { mode: "interactive-fiction" },
          lastActivityAt: null,
          playerTurns: 0,
          excerpt: null,
        },
      };
    return original(input);
  });
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "从当前内容包创建" }),
  );
  await screen.findByText("暂时无法同步");
  expect(reads).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(screen.queryByText("暂时无法同步")).toBeNull());
  expect(
    request.mock.calls.some(([input]) => input.type === "world.create"),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "从当前内容包创建" }));
  await waitFor(() =>
    expect(window.location.hash).toBe("#/world/created-once"),
  );
  expect(
    request.mock.calls.filter(([input]) => input.type === "world.create"),
  ).toHaveLength(1);
});

test("世界创建进行中时后退保持来源页面和地址", async () => {
  window.history.replaceState(null, "", "#/create");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let rejectCreation: (error: Error) => void = () => undefined;
  request.mockImplementation((r) =>
    r.type === "world.create"
      ? new Promise((_resolve, reject) => {
          rejectCreation = reject;
        })
      : original(r),
  );
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "从当前内容包创建" }),
  );
  await waitFor(() =>
    expect(request.mock.calls.some(([r]) => r.type === "world.create")).toBe(
      true,
    ),
  );
  window.history.replaceState(null, "", "#/");
  fireEvent(window, new PopStateEvent("popstate"));
  expect(window.location.hash).toBe("#/create");
  expect(
    screen.getByText("当前操作仍在进行，请等它结束后再切换页面。"),
  ).toBeTruthy();
  await act(async () => {
    rejectCreation(new Error("已结束创建测试"));
    await Promise.resolve();
  });
  await screen.findByText("已结束创建测试");
});

test("较晚的内容读取不能覆盖更新的浏览器地址", async () => {
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let finish: (value: unknown) => void = () => undefined;
  request.mockImplementation((r) =>
    r.type === "content.read"
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : original(r),
  );
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  window.history.replaceState(null, "", "#/content/chosen");
  fireEvent(window, new PopStateEvent("popstate"));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith({
      type: "content.read",
      packageId: "chosen",
    }),
  );
  window.history.replaceState(null, "", "#/models");
  fireEvent(window, new PopStateEvent("popstate"));
  await screen.findByLabelText("配置名称");
  await act(async () => {
    finish({
      localId: "chosen",
      treeRevision: "tree:chosen",
      files: [],
      issues: [],
    });
    await Promise.resolve();
  });
  expect(window.location.hash).toBe("#/models");
  expect(
    screen.queryByRole("heading", { name: "当前创作 · AI 设定完善" }),
  ).toBeNull();
});

test.each(["receipt", "lost receipt", "rejection"])(
  "页头快速切换保留当前页面和输入，并按服务端实际结果更新（%s）",
  async (outcome) => {
    window.history.replaceState(null, "", "#/preview");
    const { client, request } = fixture();
    const original = request.getMockImplementation()!;
    const initial = (await original({ type: "workspace.read" })) as {
      model: ModelConnectionLibraryView;
    };
    const first = initial.model.connections[0]!;
    let model = {
      ...initial.model,
      connections: [first, { ...first, id: "other", name: "同模型备用" }],
    };
    const select = Promise.withResolvers<void>();
    let reject = outcome === "rejection";
    request.mockImplementation(async (input) => {
      if (input.type === "workspace.read") return { ...initial, model };
      if (input.type === "model.select") {
        await select.promise;
        if (reject) throw new Error("切换失败");
        model = { ...model, activeConnectionId: input.connectionId };
        if (outcome === "lost receipt") throw new Error("回执丢失");
        return model;
      }
      return original(input);
    });
    render(createElement(App, { client }));
    const draft = await screen.findByRole("textbox", { name: "预览玩家输入" });
    fireEvent.change(draft, { target: { value: "保留这段输入" } });
    const toggle = screen.getByRole("button", { name: "快速切换模型连接" });
    const edit = screen.getByRole("button", { name: "模型设置" });
    fireEvent.click(toggle);
    const selected = screen.getByRole("menuitemradio", { checked: true });
    expect(selected.textContent).toContain(first.name);
    expect(selected.textContent).toContain(first.modelId);
    expect(document.activeElement).toBe(selected);
    fireEvent.keyDown(selected, { key: "ArrowDown" });
    const other = screen.getByRole("menuitemradio", { checked: false });
    expect(document.activeElement).toBe(other);
    fireEvent.keyDown(other, { key: "Escape" });
    expect(document.activeElement).toBe(toggle);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(toggle);
    fireEvent.pointerDown(draft);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(toggle);
    act(() => {
      expect(handleAndroidBack()).toBe(true);
    });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(toggle);
    const option = screen.getByRole("menuitemradio", { checked: false });
    fireEvent.click(option);
    fireEvent.click(option);
    expect(edit.querySelector(".workspace-model-label")?.textContent).toBe(
      first.name,
    );
    await act(async () => {
      select.resolve();
      await select.promise;
    });
    expect(
      request.mock.calls.filter(([r]) => r.type === "model.select"),
    ).toHaveLength(1);
    if (reject) {
      expect(screen.getByRole("alert").textContent).toContain("切换失败");
      expect(edit.querySelector(".workspace-model-label")?.textContent).toBe(
        first.name,
      );
      reject = false;
      fireEvent.click(screen.getByRole("menuitemradio", { checked: false }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      expect(screen.queryByRole("alert")).toBeNull();
    }
    expect(edit.querySelector(".workspace-model-label")?.textContent).toBe(
      "同模型备用",
    );
    expect(draft).toHaveProperty("value", "保留这段输入");
    expect(window.location.hash).toBe("#/preview");
    expect(screen.queryByRole("menu")).toBeNull();
  },
);

test.each(["model", "preset"])(
  "模型切换与编排方案删除提示可以各自关闭（先关闭 %s）",
  async (first) => {
    const { client, request } = fixture();
    const original = request.getMockImplementation()!;
    const initial = (await original({ type: "workspace.read" })) as {
      model: ModelConnectionLibraryView;
    };
    let model = {
      ...initial.model,
      connections: [
        ...initial.model.connections,
        { ...initial.model.connections[0]!, id: "other", name: "另一配置" },
      ],
    };
    const preset: PlayPresetScreenPreset = {
      id: "preset",
      name: "工作台",
      revision: "rev-original",
      files: structuredClone(firstPartyActionChoicesPresetFiles),
      validation: { status: "valid" },
      scriptsEnabled: false,
      structure: {
        name: "workbench",
        callChainPath: "call-chain.yaml",
        mounts: [],
        playerViewPanels: [],
        extensionRefs: [],
        narrativePrompts: [],
        followups: [],
        playPrompts: defaultOrderedPlayPrompts(),
        authorPrompts: defaultOrderedAuthorPrompts(),
      },
    };
    let presets = [
      preset,
      {
        ...preset,
        id: "default",
        name: "默认编排方案",
        builtinKey: "interactive-fiction",
      },
    ];
    const library = () => ({ schemaVersion: 2 as const, presets });
    request.mockImplementation(async (input) => {
      if (input.type === "workspace.read")
        return { ...initial, model, playPresets: library() };
      if (input.type === "model.select") {
        model = { ...model, activeConnectionId: input.connectionId };
        return model;
      }
      if (input.type === "play.delete") {
        presets = presets.filter(({ id }) => id !== input.presetId);
        return { deleted: true };
      }
      if (input.type === "play.read") return library();
      return original(input);
    });
    render(createElement(App, { client }));
    await screen.findByRole("heading", { name: "世界工作区" });
    const modelButton = screen.getByRole("button", { name: "模型设置" });
    expect(within(modelButton).getByText("本地主持")).toBeTruthy();
    fireEvent.click(modelButton);
    fireEvent.click(screen.getByRole("button", { name: "切换到此配置" }));
    const messages = {
      model: "已切换当前模型配置（出错时不会自动切换到其他模型）。",
      preset: "编排方案已删除。",
    };
    await screen.findByText(messages.model);
    expect(within(modelButton).getByText("另一配置")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "创作工具" }));
    fireEvent.click(
      within(screen.getByRole("navigation", { name: "工作区导航" })).getByRole(
        "button",
        { name: "编排方案" },
      ),
    );
    fireEvent.click(screen.getByText("编排方案操作", { selector: "summary" }));
    fireEvent.click(screen.getByRole("button", { name: "删除编排方案" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: /删除编排方案/u })).getByRole(
        "button",
        { name: "删除" },
      ),
    );
    await screen.findByText(messages.preset);
    const callsBeforeClosing = request.mock.calls.length;
    const order = first === "model" ? ["model", "preset"] : ["preset", "model"];
    for (const key of order) {
      const text = messages[key as keyof typeof messages];
      const notice = screen.getByText(text).closest('[role="status"]')!;
      fireEvent.click(
        within(notice as HTMLElement).getByRole("button", { name: "关闭提示" }),
      );
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(document.querySelector(".workspace-feedback")).toBeNull();
    expect(document.querySelector(".play-preset-feedback")).toBeNull();
    expect(request.mock.calls).toHaveLength(callsBeforeClosing);
    expect(screen.getByLabelText("切换编排方案")).toHaveProperty(
      "value",
      "default",
    );
    expect(model.activeConnectionId).toBe("other");
  },
);

function fixture(locale: AppLocale = "zh-CN") {
  const packages = [
    {
      localId: "first",
      title: "第一份内容",
      status: "usable" as const,
      gameplay: { mode: "interactive-fiction" as const },
    },
    {
      localId: "chosen",
      title: "当前创作",
      status: "usable" as const,
      gameplay: { mode: "interactive-fiction" as const },
    },
  ];
  const request = vi.fn(async (input: V1Request): Promise<unknown> => {
    await Promise.resolve();
    if (input.type === "workspace.read") {
      return {
        preferences: { locale },
        contentPackages: packages,
        worlds: [],
        storageNotices: [],
        playPresets: { schemaVersion: 2 as const, presets: [] },
        model: {
          configured: true,
          activeConnectionId: "model",
          presets: [],
          connections: [
            {
              id: "model",
              name: "本地主持",
              provider: "chat_completions",
              presetId: "custom",
              dialect: "standard",
              baseUrl: "http://localhost:1/v1",
              hasApiKey: true,
              reasoningEffort: "provider_default",
              reasoningSummary: "provider_default",
              thinkingMode: "provider_default",
              thinkingBudgetTokens: null,
              modelId: "test",
              contextWindowTokens: 128000,
              maxOutputTokens: 16000,
            },
          ],
        },
      };
    }
    if (input.type === "content.read") {
      return {
        ...packages.find((p) => p.localId === input.packageId),
        treeRevision: `tree:${input.packageId}`,
        files: [{ path: "opening.md", contents: "已保存开场" }],
        issues: [],
      };
    }
    if (input.type === "setting-improvement.overview") {
      return { latest: null, history: [] };
    }
    if (input.type === "object-preferences.read") {
      return {
        preset: {
          id: "fixture",
          source: "workspace",
          name: "Fixture",
          revision: "1",
        },
        connection: {
          id: "model",
          source: "workspace",
          name: "本地主持",
          available: true,
        },
        prompts: { play: [], author: [] },
      };
    }
    if (input.type === "content.scripts.read") {
      return { entries: [], enabled: false };
    }
    if (input.type === "world.create") {
      throw new Error("创建失败，供重试测试");
    }
    throw new Error(`Unexpected request: ${input.type}`);
  });
  const readConversation = vi.fn(
    async (target: ConversationTarget): Promise<ConversationState> => {
      await Promise.resolve();
      if (target.kind !== "setting")
        throw new Error("Unexpected observation kind");
      const detail = packages.find((p) => p.localId === target.id);
      if (detail === undefined) throw new Error("Package not found");
      return {
        kind: "setting",
        value: {
          revision: "1",
          selected: null,
          workspace: {
            stamp: { instance: "fixture-runtime", version: 1, coreRevision: 1 },
            selectedView: null,
            latestSessionId: null,
            history: [],
            treeRevision: `tree:${target.id}`,
            title: detail.title,
            gameplay: detail.gameplay,
            status: detail.status,
          },
        },
      };
    },
  );
  const observeConversation: ObserveConversation = () => () => undefined;
  const client = {
    request,
    readConversation,
    observeConversation,
  } as unknown as RuntimeClient;
  return { client, request };
}

test("顶栏不选择任意世界，快捷创建使用当前编辑的内容包，失败后可重试", async () => {
  const { client, request } = fixture();
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  expect(
    within(screen.getByRole("navigation", { name: "工作区导航" })).queryByRole(
      "button",
      { name: "游玩" },
    ),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "打开内容包：当前创作" }));
  await screen.findByRole("heading", { name: "当前创作 · AI 设定完善" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "创建世界" }).hasAttribute("disabled"),
    ).toBe(false),
  );
  const create = screen.getByRole("button", { name: "创建世界" });
  fireEvent.click(create);
  fireEvent.click(create);
  await screen.findByText("创建失败，供重试测试");
  const creates = () =>
    request.mock.calls.map(([r]) => r).filter((r) => r.type === "world.create");
  expect(creates()).toHaveLength(1);
  expect(creates()[0]).toMatchObject({
    type: "world.create",
    packageId: "chosen",
  });
  expect(creates()[0]).not.toHaveProperty("model");
  await waitFor(() => expect(create.hasAttribute("disabled")).toBe(false));
  fireEvent.click(create);
  await waitFor(() => expect(creates()).toHaveLength(2));
  expect(creates()[1]?.operationId).toBe(creates()[0]?.operationId);
});

test("文件草稿阻止全局导航与快捷创建，放弃草稿后恢复", async () => {
  const { client, request } = fixture();
  render(createElement(App, { client }));
  fireEvent.click(
    await screen.findByRole("button", { name: "打开内容包：当前创作" }),
  );
  await screen.findByRole("heading", { name: "当前创作 · AI 设定完善" });
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "创建世界" }).hasAttribute("disabled"),
    ).toBe(false),
  );
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "设定完善工具" })).getByRole(
      "button",
      { name: "编辑" },
    ),
  );
  fireEvent.change(await screen.findByLabelText("编辑 opening.md"), {
    target: { value: "尚未保存" },
  });
  expect(
    screen.getByRole("button", { name: "创建世界" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "返回工作区" }).hasAttribute("disabled"),
  ).toBe(false);
  expect(screen.getByLabelText("界面语言").hasAttribute("disabled")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "创建世界" }));
  expect(request.mock.calls.some(([r]) => r.type === "world.create")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "放弃未保存修改" }));
  expect(
    screen.getByRole("button", { name: "创建世界" }).hasAttribute("disabled"),
  ).toBe(false);
});

test("切换创建来源时迟到的开场读取不能替换当前预览", async () => {
  let resolveFirst: (value: unknown) => void = () => undefined;
  const request = vi.fn((r: V1Request) =>
    r.type === "protagonist-templates.read"
      ? Promise.resolve({ templates: [] })
      : r.type === "content.read" && r.packageId === "first"
        ? new Promise((resolve) => {
            resolveFirst = resolve;
          })
        : Promise.resolve({
            files: [{ path: "opening.md", contents: "当前开场" }],
          }),
  );
  const props = {
    client: { request } as unknown as RuntimeClient,
    packages: [
      {
        localId: "first",
        title: "第一份",
        status: "usable" as const,
        gameplay: { mode: "interactive-fiction" as const },
      },
      {
        localId: "second",
        title: "第二份",
        status: "usable" as const,
        gameplay: { mode: "interactive-fiction" as const },
      },
    ],
    selectedId: "first",
    selectedTemplateId: "",
    pending: false,
    modelConfigured: true,
    onSelect: vi.fn(),
    onTemplateSelect: vi.fn(),
    onCreate: vi.fn(),
    onEdit: vi.fn(),
    onConfigureModel: vi.fn(),
  };
  const view = render(createElement(CreateWorldScreen, props));
  view.rerender(
    createElement(CreateWorldScreen, { ...props, selectedId: "second" }),
  );
  await screen.findByText("当前开场");
  await act(async () => {
    resolveFirst({ files: [{ path: "opening.md", contents: "迟到的开场" }] });
    await Promise.resolve();
  });
  expect(screen.queryByText("迟到的开场")).toBeNull();
  expect(screen.getByText("当前开场")).toBeTruthy();
  view.rerender(
    createElement(CreateWorldScreen, {
      ...props,
      selectedId: "second",
      packages: props.packages.map((p) => ({
        ...p,
        status: "needs_repair" as const,
        gameplay: { mode: "interactive-fiction" as const },
      })),
    }),
  );
  expect(
    screen
      .getByRole("button", { name: "从当前内容包创建" })
      .hasAttribute("disabled"),
  ).toBe(true);
});

test("迟到的工作区导航读取不会卸载刚产生模型草稿的页面", async () => {
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  render(createElement(App, { client }));
  await screen.findByRole("heading", { name: "世界工作区" });
  fireEvent.click(screen.getByRole("button", { name: "模型设置" }));
  await screen.findByLabelText("配置名称");
  const navRead = Promise.withResolvers<void>();
  let waiting = false;
  request.mockImplementation(async (input) => {
    if (input.type === "workspace.read") {
      waiting = true;
      await navRead.promise;
    }
    return original(input);
  });
  window.history.replaceState(null, "", "#/content/first");
  fireEvent(window, new PopStateEvent("popstate"));
  await waitFor(() => expect(waiting).toBe(true));
  fireEvent.change(screen.getByLabelText("配置名称"), {
    target: { value: "新的未保存名称" },
  });
  await act(async () => {
    navRead.resolve();
    await Promise.resolve();
  });
  expect(screen.getByLabelText<HTMLInputElement>("配置名称").value).toBe(
    "新的未保存名称",
  );
  expect(
    screen.queryByRole("heading", { name: "第一份内容 · AI 设定完善" }),
  ).toBeNull();
  // Confirming or cancelling the delayed navigation is still the user's decision.
  const confirm = await screen.findByRole("dialog", {
    name: "此页有未保存的修改。要放弃修改并离开吗？",
  });
  fireEvent.click(within(confirm).getByRole("button", { name: "取消" }));
  expect(screen.getByLabelText<HTMLInputElement>("配置名称").value).toBe(
    "新的未保存名称",
  );
});

test.each(["zh-CN", "en"] as const)(
  "创建页重新核验所选包的运行状态，避免使用其他标签页的中间结果 (%s)",
  async (locale) => {
    const t = (zh: string, en: string) => (locale === "zh-CN" ? zh : en);
    const { client, request } = fixture(locale);
    const original = request.getMockImplementation()!;
    request.mockImplementation((input) =>
      input.type === "setting-improvement.overview"
        ? Promise.resolve({
            latest: { runStatus: "ready" },
            history: [{ runStatus: "running" }],
          })
        : original(input),
    );
    render(createElement(App, { client }));
    await screen.findByRole("heading", {
      name: t("世界工作区", "World workspace"),
    });
    fireEvent.click(
      within(
        screen.getByRole("region", { name: t("继续游玩", "Continue playing") }),
      ).getByRole("button", { name: t("新建世界", "Create world") }),
    );
    fireEvent.change(
      screen.getByLabelText(
        t("创建世界的内容包", "Content package for the new world"),
      ),
      { target: { value: "chosen" } },
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: t("从当前内容包创建", "Create from current content package"),
      }),
    );
    await screen.findByText(
      t(
        "正在编辑这份内容包，请在回复完成后创建世界。",
        "Editing this content package. Wait for the reply to finish before creating a world.",
      ),
    );
    expect(request).toHaveBeenCalledWith({
      type: "setting-improvement.overview",
      packageId: "chosen",
    });
    expect(request.mock.calls.some(([r]) => r.type === "world.create")).toBe(
      false,
    );
  },
);

test("工作区补读在模型页失败时保留语言回执并提供唯一只读恢复入口", async () => {
  window.history.replaceState(null, "", "#/models");
  const { client, request } = fixture();
  const original = request.getMockImplementation()!;
  let locale = "zh-CN";
  let failures = 0;
  request.mockImplementation(async (input) => {
    if (input.type === "preferences.save") {
      locale = input.locale!;
      failures = 2;
      return { locale };
    }
    if (input.type === "workspace.read") {
      if (failures > 0) {
        failures--;
        throw new Error("Workspace read offline");
      }
      const result = (await original(input)) as { preferences: object };
      return { ...result, preferences: { ...result.preferences, locale } };
    }
    return original(input);
  });
  render(createElement(App, { client }));
  await screen.findByLabelText("配置名称");
  fireEvent.change(screen.getByLabelText("界面语言"), {
    target: { value: "en" },
  });
  await screen.findByText("Temporarily unable to sync");
  expect(
    screen.getByLabelText<HTMLSelectElement>("Interface language").value,
  ).toBe("en");
  expect(screen.getByText("Interface language saved.")).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Reload" })).toHaveLength(1);
  expect(window.location.hash).toBe("#/models");
  fireEvent.change(screen.getByLabelText("Configuration name"), {
    target: { value: "Keep the model draft" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await waitFor(() =>
    expect(screen.queryByText("Temporarily unable to sync")).toBeNull(),
  );
  expect(
    screen.getByLabelText<HTMLInputElement>("Configuration name").value,
  ).toBe("Keep the model draft");
  expect(
    screen.getByLabelText<HTMLSelectElement>("Interface language").value,
  ).toBe("en");
  expect(
    request.mock.calls.filter(([input]) => input.type === "preferences.save"),
  ).toHaveLength(1);
  expect(
    request.mock.calls.filter(([input]) => input.type === "workspace.read"),
  ).toHaveLength(4);
});
