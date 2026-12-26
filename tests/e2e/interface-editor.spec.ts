import { openWorkspaceCreationTool } from "../support/workspaceNavigation.ts";
import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { FileNativePlayPresetLibrary } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import type { V1Request } from "../../src/protocol/v1.ts";

test("纯界面编辑、草稿预览和游玩显示不增加模型调用，字段提交后更新", async ({
  page,
}) => {
  test.setTimeout(90_000);
  let requests = 0;
  const provider = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      requests += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta: requests === 1 ? { tool_calls: [{ index: 0, id: "update-field", type: "function", function: { name: "world_patch", arguments: JSON.stringify({ target: "@current-situation", edits: [{ op: "set", path: ["Situation"], value: "Updated saved field 42" }] }) } }] } : { content: "Alex greets you." } }] })}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing provider address");
  try {
    await page.goto("/");
    await page.locator(".workspace-locale-picker select").selectOption("zh-CN");
    await runtime(page, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Interface fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture",
        modelId: "interface-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const content = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    await runtime(page, {
      type: "content.replace",
      packageId: content.localId,
      baseTreeRevision: (
        await runtime<{ treeRevision: string }>(page, {
          type: "content.read",
          packageId: content.localId,
        })
      ).treeRevision,
      files: contentFiles(),
    });
    await runtime(page, {
      type: "content.rename",
      packageId: content.localId,
      name: `界面验证世界42-${Date.now()}`,
    });
    const created = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: `interface-world-${Date.now()}`,
      packageId: content.localId,
      model: {
        provider: "chat_completions",
        modelId: "interface-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const worldId = created.world.worldId;
    const workspace = await runtime<{
      worlds: { worldId: string; title: string }[];
    }>(page, { type: "workspace.read" });
    const worldTitle = workspace.worlds.find(
      (world) => world.worldId === worldId,
    )!.title;
    await page.reload();
    await openWorkspaceCreationTool(page);
    await page.getByText("编排方案管理", { exact: true }).click();
    await page.getByLabel("新编排方案名称").fill("状态栏编辑测试");
    await page
      .getByRole("button", { name: "新建空白编排方案", exact: true })
      .click();
    await page.getByRole("button", { name: "高级编排", exact: true }).click();
    const statusStyle = page.getByRole("checkbox", { name: "启用 状态栏样式" });
    await expect(statusStyle).not.toBeChecked();
    await statusStyle.check();
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(page.getByText("编排方案已保存。")).toBeVisible();
    await page.getByRole("button", { name: /状态栏样式/u }).click();
    await page.getByLabel("预览世界").selectOption(worldId);
    await page.getByRole("button", { name: "预览界面", exact: true }).click();
    await expect(
      page
        .locator(".interface-extension-preview")
        .frameLocator('iframe[title="builtin:status-panel"]')
        .getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();
    await statusStyle.uncheck();
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(page.getByText("编排方案已保存。")).toBeVisible();
    const styleLibrary = await runtime<FileNativePlayPresetLibrary>(page, {
      type: "play.read",
    });
    const stylePreset = styleLibrary.presets.find(
      (preset) => preset.name === "状态栏编辑测试",
    )!;
    expect(
      (stylePreset.draft ?? stylePreset).structure?.statusPanelEnabled,
    ).toBe(false);
    expect(requests).toBe(0);

    await page.getByRole("button", { name: /状态栏样式/u }).click();
    await page.getByRole("button", { name: "克隆状态栏", exact: true }).click();
    // Integration with #38: interface editing must retain both prompt lists.
    const authorText = `AUTHOR_INTERFACE_ROUNDTRIP_${Date.now()}`;
    await page.getByRole("tab", { name: /设定完善/u }).click();
    await page.getByRole("button", { name: "新增提示词", exact: true }).click();
    await page
      .getByLabel("提示词名称", { exact: true })
      .fill("界面组合作者提示");
    await page.getByLabel("提示词正文", { exact: true }).fill(authorText);
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    const authorLibrary = await runtime<FileNativePlayPresetLibrary>(page, {
      type: "play.read",
    });
    const authorPreset = authorLibrary.presets.find((preset) =>
      (preset.draft ?? preset).structure?.authorPrompts?.some(
        (entry) => entry.kind === "user" && entry.body === authorText,
      ),
    )!;
    expect(authorPreset).toBeDefined();
    await page.getByRole("tab", { name: /游玩/u }).click();
    await page.getByRole("button", { name: "高级编排", exact: true }).click();
    await page
      .locator(".preset-directory-group")
      .last()
      .getByRole("button", { name: "当前状态", exact: true })
      .click();
    await expect(page.getByText(/先在“调用链”新增后置请求/u)).toHaveCount(0);
    await page.getByLabel("玩家视图面板 1 标题").fill("未保存状态栏42");
    await page
      .getByLabel("玩家视图面板 1 显示位置")
      .selectOption("composer_below");
    await page.getByText("player-view-status.css", { exact: true }).click();
    await page
      .getByLabel("player-view-status.css", { exact: true })
      .fill("body { color: rgb(120, 0, 120); }");
    await page.getByLabel("预览世界").selectOption(worldId);
    await page.getByRole("button", { name: "预览界面", exact: true }).click();
    const preview = page
      .locator(".interface-extension-preview")
      .frameLocator('iframe[title^="panel_"]');
    await expect(
      preview.getByRole("heading", { name: "未保存状态栏42" }),
    ).toBeVisible();
    await expect(
      preview.getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();

    await page
      .locator('.interface-extension-preview iframe[title^="panel_"]')
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: test.info().outputPath("A-interface.png"),
      fullPage: true,
    });
    await expect(preview.locator("body")).toHaveCSS(
      "color",
      "rgb(120, 0, 120)",
    );
    await expect(preview.locator("style")).toHaveCount(1);
    expect(requests).toBe(0);
    await page.getByLabel("玩家视图面板 1 标题").fill("已保存状态栏42");
    await expect(
      page.locator(".interface-extension-preview iframe"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    const interfaceLibrary = await runtime<FileNativePlayPresetLibrary>(page, {
      type: "play.read",
    });
    const interfacePreset = interfaceLibrary.presets.find(
      (preset) => preset.id === authorPreset.id,
    )!;
    expect(
      (interfacePreset.draft ?? interfacePreset).structure?.authorPrompts,
    ).toEqual((authorPreset.draft ?? authorPreset).structure?.authorPrompts);
    expect(
      (interfacePreset.draft ?? interfacePreset).structure?.playPrompts,
    ).toEqual((authorPreset.draft ?? authorPreset).structure?.playPrompts);
    await page.getByRole("button", { name: "预览界面", exact: true }).click();
    await expect(
      preview.getByRole("heading", { name: "已保存状态栏42" }),
    ).toBeVisible();
    await page.getByText("编排方案操作", { exact: true }).click();
    await page
      .getByRole("button", { name: "停用 JavaScript", exact: true })
      .click();
    await expect(
      page.locator(".interface-extension-preview iframe"),
    ).toHaveCount(0);
    await page
      .getByRole("button", {
        name: "启用 JavaScript（本地可信代码）",
        exact: true,
      })
      .click();
    await expect(
      page.locator(".interface-extension-preview iframe"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "新增纯界面", exact: true }).click();
    await page.getByLabel("玩家视图面板 1 标题").fill("内置面板42");
    await page.getByLabel("玩家视图面板 1 视图").fill("other");
    const added = page.locator(".play-preset-player-panel-card");
    await added.getByLabel("排列方式").selectOption("grid");
    await page.getByRole("button", { name: "预览界面", exact: true }).click();
    await expect(
      page
        .locator(".interface-extension-preview")
        .getByRole("heading", { name: "内置面板42", exact: true }),
    ).toBeVisible();
    await expect(
      page
        .locator('[data-player-view-layout="grid"]')
        .getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();
    await added.getByRole("button", { name: "删除面板", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "保存修改", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "应用方案修改", exact: true })
      .click();
    await expect(
      page.getByText("已应用此编排方案；游玩修改将在下一次正常发送时生效。", {
        exact: true,
      }),
    ).toBeVisible();
    const appliedLibrary = await runtime<FileNativePlayPresetLibrary>(page, {
      type: "play.read",
    });
    expect(appliedLibrary.currentPresetId).toBe(
      interfaceLibrary.currentPresetId,
    );
    expect(
      appliedLibrary.presets.find(({ id }) => id === interfacePreset.id)?.draft,
    ).toBeUndefined();
    await runtime(page, {
      type: "object-preferences.set",
      target: { kind: "world", id: worldId },
      change: { kind: "preset", id: interfacePreset.id },
    });
    await page.goto("/");
    await page
      .getByRole("button", { name: `打开世界：${worldTitle}`, exact: true })
      .click();
    const composerBelow = page.locator(
      '.world-composer-dock [data-extension-mount="composer_below"]',
    );
    const panelToggle = composerBelow.locator(
      ".artifact-extension-group-toggle",
    );
    await expect(panelToggle).toHaveAttribute("aria-expanded", "false");
    await panelToggle.click();
    const belowPanel = (await composerBelow.boundingBox())!;
    const actionBox = (await page.getByLabel("你的行动").boundingBox())!;
    expect(belowPanel.y).toBeGreaterThanOrEqual(actionBox.y + actionBox.height);
    const panel = composerBelow.frameLocator('iframe[title^="panel_"]');
    await expect(
      panel.getByRole("heading", { name: "已保存状态栏42" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "此刻", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "状态默认卡片", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "其他默认卡片", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "此刻", exact: true }).click();
    expect(requests).toBe(0);
    await page.getByLabel("你的行动").fill("Say hello.");
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();
    await expect(
      page.getByText("Alex greets you.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "继续故事", exact: true }),
    ).toBeEnabled();
    // Only the main model tool response and final narration were dispatched.
    expect(requests).toBe(2);
    await expect(
      panel.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/#\/world\//u);
    await expect(panelToggle).toHaveAttribute("aria-expanded", "false");
    await panelToggle.click();
    await expect(
      panel.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    expect(requests).toBe(2);
  } finally {
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  return page.evaluate(
    async ({ request: nextRequest }) => {
      const response = await fetch("/api/runtime/v1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          protocol: "narraeon.runtime/v1",
          request: nextRequest,
        }),
      });
      const body = (await response.json()) as { result?: T; error?: unknown };
      if (!response.ok) throw new Error(JSON.stringify(body.error));
      return body.result as T;
    },
    { request },
  );
}

function contentFiles() {
  return [
    {
      path: "opening.md",
      contents:
        "The dormitory door closes behind you, and Alex waits for you to speak.\n",
    },
    {
      path: "world/current-situation.yaml",
      contents:
        "$document:\n  id: situation.current\n  ref: current-situation\n  title: Current Situation\n  summary: The current situation in the dormitory.\n  aliases: []\nSituation: Alex is folding a jersey.\n",
    },
    {
      path: "control/frame.yaml",
      contents:
        "format: narraeon.world-frame/v1\nbindings:\n  currentSituation: situation.current\ninstructions:\n  - markdown: blocks/world.md\ncontext:\n  - slot: { kind: current_situation }\n  - slot: { kind: history, recent: 4 }\n  - slot: { kind: additional_materials }\n",
    },
    {
      path: "control/blocks/world.md",
      contents:
        "# World rules\n\nKeep facts consistent and do not act for the player.\n",
    },
    {
      path: "control/player-views.yaml",
      contents:
        'format: narraeon.player-views/v1\nviews:\n  - id: status\n    title: 状态默认卡片\n    items:\n      - id: situation\n        label: 当前字段\n        select: { document: "@current-situation", locator: { yaml: [Situation] } }\n  - id: other\n    title: 其他默认卡片\n    items:\n      - id: other-item\n        label: 其他字段\n        select: { document: "@current-situation", locator: { yaml: [Situation] } }\n',
    },
  ];
}
