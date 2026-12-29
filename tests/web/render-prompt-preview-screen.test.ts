import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
// @vitest-environment jsdom

import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { V1Request } from "../../src/protocol/v1.ts";
import { RuntimeRequestError } from "../../src/web/RuntimeResponse.ts";
import {
  PromptPreviewScreen,
  type PromptPreviewData,
} from "../../src/web/PromptPreviewScreen.tsx";

afterEach(cleanup);

test("Runtime 的预览校验原因保留到当前输入修复", async () => {
  let invalid = true;
  const client = {
    request: <T>(request: V1Request) =>
      request.type === "object-preferences.read"
        ? Promise.resolve(objectPreferencesFixture() as T)
        : invalid
          ? Promise.reject(
              new RuntimeRequestError(
                "玩法引用的文件不存在：blocks/missing.md",
                {
                  protocolCode: "preset_invalid",
                },
              ),
            )
          : Promise.resolve(previewFixture() as T),
  };
  render(
    createElement(PromptPreviewScreen, {
      client,
      packages: [
        {
          localId: "package-dormitory",
          title: "宿舍内容",
          status: "usable",
          gameplay: { mode: "interactive-fiction" },
        },
      ],
      initialPackageId: "package-dormitory",
      playPresets: presetLibrary(),
      model: modelLibrary(),
      onPackageSelect: vi.fn(),
    }),
  );
  await compilePreview();
  await screen.findByText("玩法引用的文件不存在：blocks/missing.md");
  invalid = false;
  fireEvent.change(screen.getByLabelText("预览玩家输入"), {
    target: { value: "修复后的预览输入" },
  });
  expect(
    screen.queryByText("玩法引用的文件不存在：blocks/missing.md"),
  ).toBeNull();
  await compilePreview();
  await screen.findByRole("heading", { name: "编译通过" });
});

test.each(["success", "failure"])(
  "切换玩法后丢弃旧预览的迟到 %s，返回旧玩法也不复活旧结果",
  async (outcome) => {
    const deferred = Promise.withResolvers<PromptPreviewData>();
    const readPreview = vi.fn(() => deferred.promise);
    const client = {
      request: <T>(request: V1Request) => {
        if (request.type === "object-preferences.read")
          return Promise.resolve(objectPreferencesFixture() as T);
        return readPreview() as Promise<T>;
      },
    };
    const library = presetLibrary();
    library.presets.push({
      ...library.presets[0]!,
      id: "second",
      name: "另一份玩法",
    });
    const component = (presetId: string) =>
      createElement(PromptPreviewScreen, {
        client,
        packages: [
          {
            localId: "package-dormitory",
            title: "宿舍内容",
            status: "usable",
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-dormitory",
        playPresets: library,
        model: modelLibrary(),
        onPackageSelect: vi.fn(),
        playPresetTarget: { presetId, revision: "rev-1" },
      });
    const view = render(component("preset-current"));
    await compilePreview();
    await waitFor(() => expect(readPreview).toHaveBeenCalledOnce());
    view.rerender(component("second"));
    view.rerender(component("preset-current"));
    await act(async () => {
      if (outcome === "success") deferred.resolve(previewFixture());
      else deferred.reject(new Error("old network failure"));
      await Promise.resolve();
    });
    expect(screen.queryByRole("heading", { name: "编译通过" })).toBeNull();
    expect(screen.queryByText("暂时无法同步")).toBeNull();
  },
);

test("预览读取失败保留上次结果，恢复一次后提供只读重新读取", async () => {
  let offline = false;
  let reads = 0;
  const client = {
    request: async <T>(request: V1Request) => {
      if (request.type === "object-preferences.read")
        return objectPreferencesFixture() as T;
      await Promise.resolve();
      reads++;
      if (offline) throw new Error("offline");
      return previewFixture() as T;
    },
  };
  render(
    createElement(PromptPreviewScreen, {
      client,
      packages: [
        {
          localId: "package-dormitory",
          title: "宿舍内容",
          status: "usable",
          gameplay: { mode: "interactive-fiction" },
        },
      ],
      initialPackageId: "package-dormitory",
      playPresets: presetLibrary(),
      model: modelLibrary(),
      onPackageSelect: vi.fn(),
    }),
  );
  await compilePreview();
  await screen.findByRole("heading", { name: "编译通过" });
  offline = true;
  fireEvent.click(screen.getByRole("button", { name: "重新生成真实预览" }));
  await screen.findByText("暂时无法同步");
  expect(screen.getByRole("heading", { name: "编译通过" })).toBeTruthy();
  expect(reads).toBe(3);
  offline = false;
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await waitFor(() => expect(screen.queryByText("暂时无法同步")).toBeNull());
  expect(reads).toBe(4);
});

describe("提示词预览界面", () => {
  test("先明确预览输入，再按逻辑消息、材料、Provider 和诊断整理真实结果", async () => {
    const requests: V1Request[] = [];
    render(
      createElement(PromptPreviewScreen, {
        client: {
          request<T = unknown>(request: V1Request): Promise<T> {
            if (request.type === "object-preferences.read")
              return Promise.resolve(objectPreferencesFixture() as T);
            requests.push(request);
            return Promise.resolve(previewFixture() as T);
          },
        },
        packages: [
          {
            localId: "package-dormitory",
            title: "宿舍内容",
            status: "usable" as const,
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-dormitory",
        playPresets: presetLibrary(),
        model: modelLibrary(),
        onPackageSelect: vi.fn(),
      }),
    );

    expect(screen.getByRole("heading", { name: "提示词预览" })).toBeTruthy();
    expect(screen.getByText("0 次模型调用")).toBeTruthy();
    expect(screen.getByText("内容包首轮 · 全新上下文")).toBeTruthy();
    expect(screen.getByLabelText<HTMLSelectElement>("预览内容包").value).toBe(
      "package-dormitory",
    );
    expect(screen.getByText("不作为模型历史注入")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("预览玩家输入"), {
      target: { value: "I ask Alex whether we are training tonight." },
    });
    await compilePreview();

    await screen.findByRole("heading", { name: "编译通过" });
    expect(requests).toEqual([
      {
        type: "prompt.preview",
        packageId: "package-dormitory",
        playerInput: "I ask Alex whether we are training tonight.",
      },
    ]);
    expect(
      screen.getByText("真实编译已完成；没有调用模型，也没有改变内容或世界。"),
    ).toBeTruthy();

    const logicalOrder = screen.getByRole("list", { name: "逻辑消息顺序" });
    expect(within(logicalOrder).getByText("Runtime 系统")).toBeTruthy();
    expect(within(logicalOrder).queryByText("玩家原文")).toBeNull();
    expect(screen.getByText("最终 Markdown 正文")).toBeTruthy();
    expect(
      document.querySelector(".prompt-message-body pre")?.textContent,
    ).toBe("# Runtime contract\n\nPropose candidates only through tools.");

    const initialAppend = screen
      .getByRole("heading", { name: "首条玩家追加" })
      .closest("section");
    expect(initialAppend).not.toBeNull();
    expect(
      within(initialAppend!).getByText(
        "I ask Alex whether we are training tonight.",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /材料与工具/u }));
    expect(
      screen.getByRole("heading", { name: "材料覆盖与调用链工具" }),
    ).toBeTruthy();
    expect(screen.getByText("当前情境")).toBeTruthy();
    expect(screen.getByText("展开直接引用")).toBeTruthy();
    expect(screen.getByText("可选未证明完整")).toBeTruthy();
    expect(screen.getByText("state_list", { exact: true })).toBeTruthy();
    expect(screen.getByText("history_list", { exact: true })).toBeTruthy();
    expect(screen.getByText("world_patch")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Provider 映射/u }));
    expect(
      screen.getByRole("heading", {
        name: "Provider 映射 · Chat Completions",
      }),
    ).toBeTruthy();
    expect(screen.getByText("system", { exact: true })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /预算与诊断/u }));
    expect(screen.getByRole("heading", { name: "预算与诊断" })).toBeTruthy();
    expect(screen.getByText("内部字段泄漏扫描通过")).toBeTruthy();
    expect(screen.getByText("sha256:stable-prefix")).toBeTruthy();
  });

  test("Responses 映射直接展示顶层 instructions、真实角色和原生 input 项", async () => {
    const fixture = previewFixture();
    fixture.compilation.provider.protocol = "openai_responses";
    fixture.wireRequest = {
      provider: "openai_responses",
      method: "POST",
      endpointPath: "/v1/responses",
      headerNames: [],
      body: {
        instructions: "Only this turn.",
        input: [
          { role: "developer", content: "Settlement rules." },
          {
            type: "function_call_output",
            call_id: "read",
            output: "World facts.",
          },
          { role: "user", content: "I wait." },
        ],
      },
    };
    render(
      createElement(PromptPreviewScreen, {
        client: {
          request<T = unknown>(request: V1Request): Promise<T> {
            if (request.type === "object-preferences.read")
              return Promise.resolve(objectPreferencesFixture() as T);
            return Promise.resolve(fixture as T);
          },
        },
        packages: [
          {
            localId: "package-dormitory",
            title: "宿舍内容",
            status: "usable",
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-dormitory",
        playPresets: presetLibrary(),
        model: modelLibrary(),
        onPackageSelect: vi.fn(),
      }),
    );
    await compilePreview();
    await screen.findByRole("heading", { name: "编译通过" });
    fireEvent.click(screen.getByRole("button", { name: /Provider 映射/u }));
    expect(screen.getByRole("heading", { name: "instructions" })).toBeTruthy();
    expect(screen.getByText("Only this turn.")).toBeTruthy();
    const input = screen
      .getByRole("heading", { name: "input" })
      .closest(".provider-message-list")!;
    const items = within(input as HTMLElement).getAllByRole("listitem");
    expect(
      items.map((item) => item.querySelector("strong")?.textContent),
    ).toEqual(["developer", "function_call_output", "user"]);
    expect(items[0]!.textContent).toContain("Settlement rules.");
    expect(items[1]!.textContent).toContain("World facts.");
    expect(screen.queryByText("system", { exact: true })).toBeNull();
  });
  test("本轮提示作为玩家输入后的尾部单独展示并标注每行来源", async () => {
    const fixture = previewFixture();
    const text =
      "[Runtime 本轮提示]\n以下是本轮写正文时最容易丢的要求，不要回应本提示，直接写正文。\n- 以第二人称“你”称呼玩家角色。\n- 宿舍里 Alex 不会先开口。";
    fixture.compilation.turnGuide = {
      text,
      lines: [
        {
          source: "preset:builtin/play.person-second",
          text: "以第二人称“你”称呼玩家角色。",
        },
        {
          source: "world:control/frame.yaml#instructions[0]",
          text: "宿舍里 Alex 不会先开口。",
        },
      ],
    };
    fixture.initialAppend!.afterPlayer = {
      logical: { kind: "runtime_notice", notice: "turn_guide", text },
      provider: { role: "user", content: text },
    };
    render(
      createElement(PromptPreviewScreen, {
        client: {
          request<T = unknown>(request: V1Request): Promise<T> {
            if (request.type === "object-preferences.read")
              return Promise.resolve(objectPreferencesFixture() as T);
            return Promise.resolve(fixture as T);
          },
        },
        packages: [
          {
            localId: "package-dormitory",
            title: "宿舍内容",
            status: "usable" as const,
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-dormitory",
        playPresets: presetLibrary(),
        model: modelLibrary(),
        onPackageSelect: vi.fn(),
      }),
    );
    fireEvent.change(screen.getByLabelText("预览玩家输入"), {
      target: { value: "我向 Alex 点头。" },
    });
    await compilePreview();
    await screen.findByRole("heading", { name: "编译通过" });

    const panel = screen
      .getByRole("heading", { name: "本轮提示" })
      .closest("section");
    expect(panel).not.toBeNull();
    const lines = within(panel!).getByRole("list", {
      name: "本轮提示各行来源",
    });
    expect(
      within(lines)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "以第二人称“你”称呼玩家角色。preset:builtin/play.person-second",
      "宿舍里 Alex 不会先开口。world:control/frame.yaml#instructions[0]",
    ]);
    expect(within(panel!).getByText("查看编译的完整本轮提示")).toBeTruthy();
    // The suffix is shown after the player input, not among the prefix messages.
    const initialAppend = screen
      .getByRole("heading", { name: "首条玩家追加" })
      .closest("section");
    expect(
      within(initialAppend!).getByText("玩家输入后的本轮提示"),
    ).toBeTruthy();
    expect(
      within(initialAppend!).getByText(
        "I ask Alex whether we are training tonight.",
      ),
    ).toBeTruthy();
    const logicalOrder = screen.getByRole("list", { name: "逻辑消息顺序" });
    expect(within(logicalOrder).queryByText("本轮提示")).toBeNull();
    // Lines within the soft limits raise no diagnostic.
    expect(screen.queryByText("本轮提示超出软上限")).toBeNull();
  });

  test("需要修复的内容不能编译，输入变化会让过期请求失效", async () => {
    let resolvePreview: ((preview: PromptPreviewData) => void) | undefined;
    const request = vi.fn();
    const client = {
      request<T = unknown>(command: V1Request): Promise<T> {
        if (command.type === "object-preferences.read")
          return Promise.resolve(objectPreferencesFixture() as T);
        request(command);
        return new Promise<PromptPreviewData>((resolve) => {
          resolvePreview = resolve;
        }) as Promise<T>;
      },
    };
    const onPackageSelect = vi.fn();
    render(
      createElement(PromptPreviewScreen, {
        client,
        packages: [
          {
            localId: "package-broken",
            title: "待修内容",
            status: "needs_repair" as const,
            gameplay: { mode: "interactive-fiction" },
          },
          {
            localId: "package-ready",
            title: "可用内容",
            status: "usable" as const,
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-broken",
        playPresets: presetLibrary(),
        model: modelLibrary(),
        onPackageSelect,
      }),
    );

    expect(screen.getByText(/这份内容包仍需修复/u)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "生成真实预览" })
        .hasAttribute("disabled"),
    ).toBe(true);

    fireEvent.change(screen.getByLabelText("预览内容包"), {
      target: { value: "package-ready" },
    });
    expect(onPackageSelect).toHaveBeenCalledWith("package-ready");
    await compilePreview();
    expect(
      screen.getByRole("button", { name: "正在编译真实预览…" }),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("预览玩家输入"), {
      target: { value: "改用另一条玩家输入。" },
    });
    expect(screen.getByRole("button", { name: "生成真实预览" })).toBeTruthy();
    resolvePreview?.(previewFixture());
    await Promise.resolve();
    expect(screen.queryByRole("heading", { name: "编译通过" })).toBeNull();
  });
});

async function compilePreview() {
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: "生成真实预览",
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

function objectPreferencesFixture(): ObjectPreferencesView {
  return {
    preset: {
      source: "fallback",
      id: "preset-current",
      name: "克制玩法",
      revision: "rev-1",
    },
    connection: {
      source: "workspace",
      id: "model-current",
      name: "默认模型",
      available: true,
    },
    prompts: { play: [], author: [] },
  };
}

function presetLibrary() {
  return {
    schemaVersion: 2 as const,
    presets: [
      {
        id: "preset-current",
        name: "克制玩法",
        revision: "rev-1",
        files: {},
        validation: { status: "valid" as const },
        enabled: true,
        scriptsEnabled: true,
      },
    ],
  };
}

function modelLibrary() {
  return {
    configured: true,
    activeConnectionId: "model-current",
    connections: [
      {
        id: "model-current",
        name: "默认模型",
        presetId: "custom" as const,
        provider: "chat_completions" as const,
        dialect: "standard" as const,
        baseUrl: "https://example.test/v1",
        modelId: "trace-model",
        reasoningEffort: "provider_default" as const,
        reasoningSummary: "provider_default" as const,
        thinkingMode: "provider_default" as const,
        thinkingBudgetTokens: null,
        supportsAllowedTools: true,
        assistantPrefillMode: "disabled" as const,
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_000,
        hasApiKey: true as const,
      },
    ],
    presets: [],
  };
}

function previewFixture(): PromptPreviewData {
  const messages = [
    {
      role: "runtime_system" as const,
      markdown: "# Runtime contract\n\nPropose candidates only through tools.",
      blocks: [
        {
          source: "runtime:play-contract",
          markdown:
            "# Runtime contract\n\nPropose candidates only through tools.",
        },
      ],
    },
    {
      role: "author_instruction" as const,
      markdown: "# Host style\n\nBe specific and restrained.",
      blocks: [
        {
          source: "host:blocks/style.md",
          markdown: "# Host style\n\nBe specific and restrained.",
        },
      ],
    },
    {
      role: "world_context" as const,
      markdown: "# Current situation\n\nAlex is folding a jersey.",
      blocks: [
        {
          source: "slot:current_situation:situation.current",
          markdown: "# Current situation\n\nAlex is folding a jersey.",
        },
      ],
    },
  ];
  return {
    diagnosticBinding: {
      endpoint: "content:package-dormitory",
      commit: "current",
      hostPresetId: "host-current",
      controlFingerprint: "content-preview",
      modelId: "trace-model",
    },
    compilation: {
      logicalMessages: messages,
      provider: {
        protocol: "chat_completions",
        messages: [
          {
            role: "system",
            content: `${messages[0]!.markdown}\n\n${messages[1]!.markdown}`,
          },
          {
            role: "user",
            content: [{ type: "text", text: messages[2]!.markdown }],
          },
        ],
      },
      // Protocol projection fixture, not the executable Runtime registry. The
      // web test exercises rendering; Runtime tests verify complete schemas.
      tools: [
        {
          name: "state_list",
          description: "List state handles known to Runtime.",
          inputSchema: { type: "object" },
        },
        {
          name: "history_list",
          description: "List committed history handles known to Runtime.",
          inputSchema: { type: "object" },
        },
        {
          name: "context_read",
          description: "Read Runtime document handles in input order.",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["documents"],
            properties: {
              documents: {
                type: "array",
                minItems: 1,
                maxItems: 32,
                items: { type: "string", minLength: 1 },
              },
            },
          },
        },
        {
          name: "world_patch",
          description: "Apply ordered groups of edits to world state.",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["documents"],
            properties: {
              documents: {
                type: "array",
                minItems: 1,
                maxItems: 32,
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["target", "edits"],
                  properties: {
                    target: { type: "string", minLength: 1 },
                    edits: { type: "array", minItems: 1, maxItems: 32 },
                  },
                },
              },
            },
          },
        },
      ],
      coverage: [
        {
          slot: "current_situation",
          source: "@current-situation",
          status: "resolved",
          complete: true,
          continuation: "context_read",
        },
        {
          slot: "expanded_reference",
          source: "@alex",
          status: "resolved",
          complete: true,
          continuation: "context_read",
        },
        {
          slot: "additional_materials",
          source: "@history-message-genesis",
          status: "optional_missing",
          complete: false,
          continuation: "context_read",
        },
      ],
      budget: {
        estimator: "conservative_utf8_bytes",
        messageTokens: 4_000,
        toolTokens: 2_000,
        outputReserveTokens: 8_000,
        forcedTailReserveTokens: 8_000,
        safetyMarginTokens: 2_560,
        requiredTokens: 24_560,
        contextWindowTokens: 128_000,
        status: "fits",
      },
      cache: {
        stablePrefixFingerprint: "sha256:stable-prefix",
        breakpoints: [],
        strategy: "provider_managed",
        estimatedCacheableBytes: 5_000,
        firstDynamicByte: 5_000,
      },
    },
    initialAppend: {
      logical: {
        kind: "player",
        text: "I ask Alex whether we are training tonight.",
      },
      provider: {
        role: "user",
        content: "I ask Alex whether we are training tonight.",
      },
    },
    leakage: {
      status: "clean",
      checkedFields: ["hostPresetId", "operationId", "recordId"],
    },
  };
}

test("同角色的每条有序消息都可以独立打开", async () => {
  const preview = previewFixture();
  preview.compilation.logicalMessages.push({
    role: "author_instruction",
    markdown: "SECOND_AUTHOR_BODY",
    blocks: [{ source: "preset:second", markdown: "SECOND_AUTHOR_BODY" }],
  });
  render(
    createElement(PromptPreviewScreen, {
      client: {
        request<T = unknown>(request: V1Request): Promise<T> {
          if (request.type === "object-preferences.read")
            return Promise.resolve(objectPreferencesFixture() as T);
          return Promise.resolve(preview as T);
        },
      },
      packages: [
        {
          localId: "package-dormitory",
          title: "宿舍内容",
          status: "usable",
          gameplay: { mode: "interactive-fiction" },
        },
      ],
      initialPackageId: "package-dormitory",
      playPresets: presetLibrary(),
      model: modelLibrary(),
      onPackageSelect: vi.fn(),
    }),
  );
  await compilePreview();
  await screen.findByRole("heading", { name: "编译通过" });
  const buttons = within(
    screen.getByRole("list", { name: "逻辑消息顺序" }),
  ).getAllByRole("button");
  fireEvent.click(buttons.at(-1)!);
  expect(document.querySelector(".prompt-message-body pre")?.textContent).toBe(
    "SECOND_AUTHOR_BODY",
  );
});

test.each([
  { source: "recommendation", label: "内容包推荐" },
  { source: "fallback", label: "默认玩法" },
  { source: "fallback", label: "默认玩法", unknownTemplateKey: "future-host" },
] as const)(
  "preview describes its actual $source binding and unknown template fallback",
  async (fixture) => {
    const selection = objectPreferencesFixture();
    selection.preset = {
      ...selection.preset,
      source: fixture.source,
      ...("unknownTemplateKey" in fixture
        ? { unknownTemplateKey: fixture.unknownTemplateKey }
        : {}),
    };
    render(
      createElement(PromptPreviewScreen, {
        client: {
          request: <T>(request: V1Request) =>
            Promise.resolve(
              (request.type === "object-preferences.read"
                ? selection
                : previewFixture()) as T,
            ),
        },
        packages: [
          {
            localId: "package-dormitory",
            title: "宿舍内容",
            status: "usable",
            gameplay: { mode: "interactive-fiction" },
          },
        ],
        initialPackageId: "package-dormitory",
        playPresets: presetLibrary(),
        model: modelLibrary(),
        onPackageSelect: vi.fn(),
      }),
    );
    const bindings = screen.getByText("当前配置与编译边界", {
      selector: "summary",
    });
    fireEvent.click(bindings);
    const card = screen.getByRole("region", { name: "本次固定绑定" });
    await within(card).findByText(fixture.label, { exact: true });
    if ("unknownTemplateKey" in fixture)
      expect(
        within(card).getByText(`未知模板 ${fixture.unknownTemplateKey}`),
      ).toBeTruthy();
  },
);
