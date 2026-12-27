import { expect, type Page, type TestInfo } from "@playwright/test";
import { createServer } from "node:http";
import { test } from "../support/isolatedRuntimeTest.ts";
import type { V1PlayCallChainView, V1Request } from "../../src/protocol/v1.ts";
import type { FileNativePlayPresetLibrary } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import type { OrchestrationPreviewResult } from "../../src/protocol/orchestrationPreview.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import { playPromptCombinations } from "../../src/shared/play-prompt-combinations.ts";

test.use({ runtimeScope: "play-prompt-modes-561" });

async function command<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
async function capture(page: Page, info: TestInfo, name: string) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 950 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    await page.screenshot({
      path: info.outputPath(`${name}-${width}.png`),
      fullPage: true,
    });
  }
}

test("guided combination preserves the advanced draft and real compilation, builtins remain inspectable", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  const builtinId = "builtin-template-director-sandbox";
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto(`/#/orchestrations/${builtinId}`);
  const modes = page.getByRole("region", { name: "常用玩法设置" });
  const combo = modes.getByLabel("游玩组合");
  await expect(combo).toHaveValue("director-prose");
  await expect(combo).toBeDisabled();
  await capture(page, info, "builtin-standard");
  const advanced = page.getByRole("button", { name: "高级编排", exact: true });
  const standard = page.getByRole("button", { name: "普通配置", exact: true });
  await advanced.click();
  const list = page.getByRole("list", { name: "提示词顺序" });
  await expect(list).toBeVisible();
  await expect(list.getByRole("checkbox").first()).toBeDisabled();
  const body = page.getByLabel("提示词正文", { exact: true });
  await expect(body).not.toBeEditable();
  const previewSummary = page
    .locator("summary")
    .filter({ hasText: /^发送给 AI 的内容预览$/u });
  await previewSummary.click();
  await expect(
    page.getByRole("region", { name: "编排预览", exact: true }),
  ).toBeVisible();
  await capture(page, info, "builtin-advanced");
  await previewSummary.click();
  await page.getByRole("button", { name: "复制为新编排方案" }).click();
  await expect(combo).toBeEnabled();
  const presetId = await page.getByLabel("切换编排方案").inputValue();
  expect(presetId).not.toBe(builtinId);
  await expect(
    page.getByLabel("切换编排方案").locator("option:checked"),
  ).toHaveText("上帝视角 · 群像沙盒（副本）");
  await advanced.click();
  // On a narrow screen collapsed creation controls share a row; the
  // first two prompt targets remain visible without taking extra list height.
  await page.setViewportSize({ width: 390, height: 844 });
  const standardBounds = (await standard.boundingBox())!;
  const advancedBounds = (await advanced.boundingBox())!;
  expect(standardBounds.y).toBe(advancedBounds.y);
  expect(standardBounds.height).toBeGreaterThanOrEqual(36);
  expect(advancedBounds.height).toBeGreaterThanOrEqual(36);
  const oocSwitch = list.getByRole("checkbox", {
    name: "启用 严重违背人设缓冲",
    exact: true,
  });
  await expect(oocSwitch).not.toBeChecked();
  const addPrompt = page.getByRole("button", {
    name: "新增提示词",
    exact: true,
  });
  const addTail = page.getByRole("button", { name: "新增尾部行", exact: true });
  const directory = page.getByText("从内置目录添加", { exact: true });
  const firstAdd = (await addPrompt.boundingBox())!;
  const secondAdd = (await addTail.boundingBox())!;
  const catalogAdd = (await directory.boundingBox())!;
  expect(firstAdd.y).toBe(secondAdd.y);
  expect(firstAdd.y).toBe(catalogAdd.y);
  expect(catalogAdd.height).toBeGreaterThanOrEqual(36);
  expect(firstAdd.height).toBeGreaterThanOrEqual(36);
  expect(secondAdd.height).toBeGreaterThanOrEqual(36);
  await expect(list.getByRole("button").nth(1)).toBeInViewport({ ratio: 0.5 });
  await page.screenshot({ path: info.outputPath("advanced-initial-390.png") });
  await oocSwitch.check();
  await expect(oocSwitch).toBeChecked();
  await list
    .getByRole("button", { name: "人称：群像第三人称", exact: true })
    .click();
  await page
    .getByLabel("本轮尾部提示", { exact: true })
    .fill("Preserve disabled builtin override.");
  await page.getByRole("button", { name: "新增提示词", exact: true }).click();
  await page.getByLabel("提示词名称", { exact: true }).fill("保留我的提示");
  await body.fill("Fixture custom prompt 561, stay exactly.");
  await page.getByLabel("发送角色", { exact: true }).selectOption("assistant");
  await page
    .getByLabel("本轮尾部提示", { exact: true })
    .fill("Keep custom turn guide 561.");
  await page.getByRole("button", { name: "上移", exact: true }).click();
  const positions = async () =>
    list
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute("aria-label")),
      );
  await standard.click();
  await expect(combo).toHaveValue("director-prose");
  // A director scheme cannot activate roleplay-only candidates outside
  // its own membership. Expand the scheme deliberately in the workbench.
  await expect(combo.locator('option[value="roleplay-dialogue"]')).toHaveCount(
    0,
  );
  await page.setViewportSize({ width: 1440, height: 950 });
  await advanced.click();
  await directory.click();
  const candidate = page.getByRole("combobox", {
    name: "尚未加入的提示词",
    exact: true,
  });
  for (const id of [
    "play.person-second",
    "play.continue-stage",
    "play.continue-advance",
    "play.agency-default",
    "play.agency-strict",
    "play.agency-open",
  ]) {
    await candidate.selectOption(id);
    await page.getByRole("button", { name: "添加到方案", exact: true }).click();
  }
  await directory.click();
  const order = await positions();
  await standard.click();
  await expect(combo).toHaveValue("director-prose");
  await combo.selectOption("roleplay-dialogue");
  await expect(combo).toHaveValue("roleplay-dialogue");
  const duplicateHint = modes.getByText(
    "对话剧先演玩家行动时，AI 可能重复呈现玩家台词；可改为直接推进。",
    { exact: true },
  );
  await expect(duplicateHint).toHaveCount(0);
  await modes.getByText("更多玩法选项", { exact: true }).click();
  const continuation = modes.getByRole("combobox", {
    name: "承接玩家输入",
    exact: true,
  });
  const agency = modes.getByRole("combobox", {
    name: "角色控制",
    exact: true,
  });
  await expect(agency).toHaveValue("play.agency-strict");
  await expect(continuation).toHaveValue("play.continue-advance");
  for (const optional of ["play.agency-default", "play.agency-open"]) {
    await agency.selectOption(optional);
    await expect(agency).toHaveValue(optional);
    await expect(continuation).toHaveValue("play.continue-advance");
    await expect(duplicateHint).toHaveCount(0);
  }
  await agency.selectOption("play.agency-strict");
  await expect(combo).toHaveValue("roleplay-dialogue");
  await continuation.selectOption("play.continue-stage");
  await expect(duplicateHint).toBeVisible();
  await modes
    .getByRole("button", { name: "切换为 承接：直接推进", exact: true })
    .click();
  await expect(continuation).toHaveValue("play.continue-advance");
  await expect(duplicateHint).toHaveCount(0);
  await expect(combo).toHaveValue("roleplay-dialogue");
  await modes.getByText("更多玩法选项", { exact: true }).click();
  await capture(page, info, "ordinary-config");
  await advanced.click();
  expect(await positions()).toEqual(order);
  await list.getByRole("button", { name: "保留我的提示", exact: true }).click();
  await expect(body).toHaveValue("Fixture custom prompt 561, stay exactly.");
  await expect(page.getByLabel("发送角色", { exact: true })).toHaveValue(
    "assistant",
  );
  await expect(page.getByLabel("本轮尾部提示", { exact: true })).toHaveValue(
    "Keep custom turn guide 561.",
  );
  await expect(oocSwitch).toBeChecked();
  const beforeSave = await positions();
  await standard.click();
  await advanced.click();
  expect(await positions()).toEqual(beforeSave);
  await capture(page, info, "advanced-config");
  await page.getByRole("button", { name: "保存并应用", exact: true }).click();
  await expect(
    page.getByText("编排方案检查通过", { exact: true }),
  ).toBeVisible();
  const library = await command<FileNativePlayPresetLibrary>(page, {
    type: "play.read",
  });
  const current = library.presets.find(({ id }) => id === presetId)!;
  const prompts = current.structure!.playPrompts!;
  const expected = Object.values(
    playPromptCombinations["roleplay-dialogue"].groups,
  );
  expect(
    prompts
      .filter((entry) => entry.kind === "builtin" && entry.enabled)
      .map((entry) => (entry.kind === "builtin" ? entry.builtin : "")),
  ).toEqual(expect.arrayContaining(expected));
  expect(
    prompts.find(
      (entry) => entry.kind === "user" && entry.name === "保留我的提示",
    ),
  ).toMatchObject({
    messageRole: "assistant",
    body: "Fixture custom prompt 561, stay exactly.",
    turnGuide: "Keep custom turn guide 561.",
  });
  expect(
    prompts.find(
      (entry) =>
        entry.kind === "builtin" && entry.builtin === "play.person-ensemble",
    ),
  ).toMatchObject({
    enabled: false,
    turnGuide: "Preserve disabled builtin override.",
  });
  await page.reload();
  await expect(combo).toHaveValue("roleplay-dialogue");
  const actual = await command<OrchestrationPreviewResult>(page, {
    type: "play.orchestration.preview",
    presetId,
    revision: current.revision,
    surface: "play",
    gameplay: { mode: "interactive-fiction" },
    connection: "none",
  });
  expect(
    actual.selected.entries.find((entry) => entry.name === "保留我的提示"),
  ).toMatchObject({
    messageRole: "assistant",
    markdown: "Fixture custom prompt 561, stay exactly.",
    turnGuide: "Keep custom turn guide 561.",
  });
  expect(
    actual.selected.entries.find(
      (entry) => entry.builtin === "play.ooc-buffer",
    ),
  ).toMatchObject({ enabled: true });
  expect(
    actual.selected.entries
      .filter((entry) => entry.enabled && entry.builtin)
      .map((entry) => entry.builtin),
  ).toEqual(expect.arrayContaining(expected));

  const calls: string[] = [];
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      calls.push(body);
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        'data: {"choices":[{"delta":{"content":"Fixture narrative 561."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  try {
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("No fixture server");
    await command(page, {
      type: "model.save",
      connection: {
        name: "Fixture 561",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        authMode: "none",
        modelId: "fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const { localId } = await command<{ localId: string }>(page, {
      type: "content.create-sample",
      locale: "zh-CN",
    });
    await command(page, {
      type: "object-preferences.set",
      target: { kind: "package", id: localId },
      change: { kind: "preset", id: presetId },
    });
    const { world } = await command<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId: localId,
      operationId: crypto.randomUUID(),
    });
    await page.goto(`/#/world/${world.worldId}`);
    await page
      .getByLabel("你的行动", { exact: true })
      .fill("A fixture action.");
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();
    await expect(
      page.getByText("Fixture narrative 561.", { exact: true }),
    ).toBeVisible();
    expect(calls.join("\n")).toContain(
      "Fixture custom prompt 561, stay exactly.",
    );
    expect(calls.join("\n")).toContain("Keep custom turn guide 561.");
    expect(calls.join("\n")).toContain("严重违背人设缓冲");
    expect(calls.join("\n")).toContain("是否重演玩家本轮动作由承接规则决定");
    expect(calls.join("\n")).toContain(
      "直接从玩家行动引发的真实结果或回应起笔",
    );
    await page.setViewportSize({ width: 1440, height: 950 });
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const preferences = page.locator(".object-preferences");
    await preferences
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
    await preferences.getByText("游玩提示词", { exact: true }).click();
    const target = { kind: "world" as const, id: world.worldId };
    const prior = await command<ObjectPreferencesView>(page, {
      type: "object-preferences.read",
      target,
    });
    await capture(page, info, "local-switches");
    await expect(
      preferences.getByRole("combobox", { name: "叙事人称", exact: true }),
    ).toBeVisible();
    await expect(
      preferences.getByLabel("保留我的提示", { exact: true }),
    ).toBeVisible();
    expect(
      (
        await command<ObjectPreferencesView>(page, {
          type: "object-preferences.read",
          target,
        })
      ).prompts,
    ).toEqual(prior.prompts);
  } finally {
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("cloned option behavior survives save and drives the actual composer and history independently of builtin ID", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const calls: string[] = [];
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      calls.push(body);
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        'data: {"choices":[{"delta":{"content":"Fixture behavior 598."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  try {
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("No fixture server");
    await command(page, { type: "preferences.save", locale: "zh-CN" });
    await command(page, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Fixture 598",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        authMode: "none",
        modelId: "fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    await page.goto("/#/orchestrations/builtin-template-director-dialogue");
    await page.getByRole("button", { name: "复制为新编排方案" }).click();
    await expect(page.getByLabel("切换编排方案")).not.toHaveValue(
      "builtin-template-director-dialogue",
    );
    const presetId = await page.getByLabel("切换编排方案").inputValue();
    await page.getByRole("button", { name: "高级编排", exact: true }).click();
    const list = page.getByRole("list", { name: "提示词顺序" });
    const { builtinPlayPrompts } =
      await import("../../src/shared/ordered-play-prompts.ts");
    const catalog = builtinPlayPrompts("zh-CN");
    async function clone(id: string, name: string) {
      const builtin = catalog.find((item) => item.id === id)!;
      await list
        .getByRole("button", { name: builtin.name, exact: true })
        .click();
      await page
        .getByRole("button", { name: "克隆提示词", exact: true })
        .click();
      await page.getByLabel("提示词名称", { exact: true }).fill(name);
      await expect(
        list.getByRole("checkbox", {
          name: `启用 ${builtin.name}`,
          exact: true,
        }),
      ).not.toBeChecked();
    }
    await clone("play.agency-director", "我的导演权限");
    await page.getByText("交互与呈现", { exact: true }).click();
    await expect(page.getByLabel("默认行动身份")).toHaveValue("observe");
    await expect(page.getByLabel("常驻行动身份栏")).toBeChecked();
    await page.getByLabel("常驻行动身份栏").uncheck();
    await clone("play.agency-director", "跑团专用角色控制");
    await expect(
      list.getByRole("checkbox", {
        name: "启用 跑团专用角色控制",
        exact: true,
      }),
    ).not.toBeChecked();
    await page.getByLabel("仅跑团世界生效").check();
    await clone("play.continue-director", "我的承接规则");
    const continuation = page.getByText("交互与呈现", { exact: true });
    if (!(await page.getByLabel("玩家输入呈现").isVisible()))
      await continuation.click();
    await page.getByLabel("玩家输入呈现").selectOption("direct");
    await clone("play.format-dialogue", "我的正文格式");
    if (!(await page.getByLabel("正文解析格式").isVisible()))
      await page.getByText("交互与呈现", { exact: true }).click();
    await expect(page.getByLabel("正文解析格式")).toHaveValue("dialogue-v1");
    await page.getByRole("button", { name: "普通配置", exact: true }).click();
    const modes = page.getByRole("region", { name: "常用玩法设置" });
    await modes.getByText("更多玩法选项", { exact: true }).click();
    await expect(
      modes
        .getByRole("combobox", { name: "角色控制" })
        .locator("option:checked"),
    ).toHaveText("我的导演权限");
    await expect(
      modes
        .getByRole("combobox", { name: "承接玩家输入" })
        .locator("option:checked"),
    ).toHaveText("我的承接规则");
    await expect(
      modes
        .getByRole("combobox", { name: "呈现形式" })
        .locator("option:checked"),
    ).toHaveText("我的正文格式");
    await page.getByRole("button", { name: "保存并应用", exact: true }).click();
    await expect(
      page.getByText("编排方案检查通过", { exact: true }),
    ).toBeVisible();
    const currentPreset = async () =>
      (
        await command<FileNativePlayPresetLibrary>(page, { type: "play.read" })
      ).presets.find(({ id }) => id === presetId)!;
    await expect
      .poll(async () =>
        (await currentPreset()).structure!.playPrompts!.filter(
          (entry) => entry.kind === "user" && entry.enabled,
        ),
      )
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "我的导演权限",
            group: "agency",
            defaultIntent: "observe",
            showIdentitySelector: false,
          }),
          expect.objectContaining({
            name: "我的承接规则",
            group: "continue",
            playerPresentation: "direct",
          }),
          expect.objectContaining({
            name: "我的正文格式",
            group: "format",
            textFormat: "dialogue-v1",
          }),
        ]),
      );
    const saved = await currentPreset();
    const preview = await command<OrchestrationPreviewResult>(page, {
      type: "play.orchestration.preview",
      presetId,
      revision: saved.revision,
      surface: "play",
      gameplay: { mode: "interactive-fiction" },
      connection: "none",
    });
    expect(preview.selected.playBehavior).toMatchObject({
      defaultIntent: "observe",
      showIdentitySelector: false,
      playerPresentation: "direct",
      textFormat: "dialogue-v1",
    });
    expect(
      preview.selected.entries.find((entry) => entry.name === "我的导演权限"),
    ).toMatchObject({
      group: "agency",
      behavior: { defaultIntent: "observe", showIdentitySelector: false },
    });
    const { localId } = await command<{ localId: string }>(page, {
      type: "content.create-sample",
      locale: "zh-CN",
      sampleId: "baker-street-fog",
    });
    await command(page, {
      type: "object-preferences.set",
      target: { kind: "package", id: localId },
      change: { kind: "preset", id: presetId },
    });
    const { world } = await command<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId: localId,
      operationId: crypto.randomUUID(),
    });
    const target = { kind: "world" as const, id: world.worldId };
    const preferences = await command<ObjectPreferencesView>(page, {
      type: "object-preferences.read",
      target,
    });
    expect(preferences.playBehavior).toMatchObject({
      defaultIntent: "observe",
      showIdentitySelector: false,
      playerPresentation: "direct",
      textFormat: "dialogue-v1",
    });
    await page.goto(`/#/world/${world.worldId}`);
    const composer = page.locator(".world-composer-dock");
    const identity = composer.getByLabel("行动身份", { exact: true });
    await expect(
      composer.getByRole("button", { name: "推演一拍", exact: true }),
    ).toBeEnabled();
    await expect(identity).toHaveCount(0);
    await composer.getByLabel("更多", { exact: true }).click();
    await composer
      .getByRole("button", { name: "行动身份", exact: false })
      .click();
    await expect(identity).toHaveValue("observe");
    await composer
      .getByRole("button", { name: "推演一拍", exact: true })
      .click();
    await expect(
      page.getByText("Fixture behavior 598.", { exact: true }),
    ).toBeVisible();
    expect(calls.join("\n")).toContain("[行动身份：旁观推演]");
    const inspect = () =>
      command<V1PlayCallChainView>(page, {
        type: "play.chain.inspect",
        worldId: world.worldId,
      });
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(
      (await inspect()).events.filter((event) => event.kind === "player"),
    ).toMatchObject([
      { action: { intent: "observe" }, textFormat: "dialogue-v1" },
    ]);
    await identity.selectOption("roleplay");
    await composer.getByLabel("你的行动", { exact: true }).fill("我打开门。");
    await composer
      .getByRole("button", { name: "追加行动", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await inspect()).events.filter((event) => event.kind === "player")
            .length,
      )
      .toBe(2);
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(
      (await inspect()).events.filter((event) => event.kind === "player"),
    ).toMatchObject([
      { action: { intent: "observe" }, textFormat: "dialogue-v1" },
      {
        action: { intent: "roleplay", presentation: "direct" },
        textFormat: "dialogue-v1",
      },
    ]);
    const previousPlayers = (await inspect()).events.filter(
      (event) => event.kind === "player",
    );
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const preferencePanel = page.locator(".object-preferences");
    await preferencePanel
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
    await preferencePanel.getByText("游玩提示词", { exact: true }).click();
    const agencyGroup = preferencePanel.getByRole("combobox", {
      name: "角色控制",
      exact: true,
    });
    const scopedOption = agencyGroup.getByRole("option", {
      name: "跑团专用角色控制 · 不适用于当前玩法",
      exact: true,
    });
    await expect(scopedOption).toHaveCount(1);
    await expect(scopedOption).not.toBeDisabled();
    await agencyGroup.selectOption({
      label: "跑团专用角色控制 · 不适用于当前玩法",
    });
    await expect
      .poll(
        async () =>
          (
            await command<ObjectPreferencesView>(page, {
              type: "object-preferences.read",
              target,
            })
          ).playBehavior?.defaultIntent,
      )
      .toBe("roleplay");
    await expect(agencyGroup.locator("option:checked")).toHaveText(
      "跑团专用角色控制 · 不适用于当前玩法",
    );
    await agencyGroup.selectOption("inherit");
    await expect
      .poll(
        async () =>
          (
            await command<ObjectPreferencesView>(page, {
              type: "object-preferences.read",
              target,
            })
          ).playBehavior?.defaultIntent,
      )
      .toBe("observe");
    const continuationGroup = preferencePanel.getByRole("combobox", {
      name: "承接玩家输入",
      exact: true,
    });
    await expect(
      continuationGroup.locator("option[value^='entry:']", {
        hasText: "我的承接规则",
      }),
    ).toHaveCount(1);
    await continuationGroup.selectOption("builtin:play.continue-director");
    await expect
      .poll(
        async () =>
          (
            await command<ObjectPreferencesView>(page, {
              type: "object-preferences.read",
              target,
            })
          ).playBehavior?.playerPresentation,
      )
      .toBe("staged");
    const formatGroup = preferencePanel.getByRole("combobox", {
      name: "呈现形式",
      exact: true,
    });
    await expect(
      formatGroup.locator("option[value^='entry:']", {
        hasText: "我的正文格式",
      }),
    ).toHaveCount(1);
    await formatGroup.selectOption("off");
    await expect
      .poll(
        async () =>
          (
            await command<ObjectPreferencesView>(page, {
              type: "object-preferences.read",
              target,
            })
          ).playBehavior?.textFormat,
      )
      .toBe("markdown");
    await page.reload();
    await expect(identity).toHaveValue("roleplay");
    await composer.getByLabel("你的行动", { exact: true }).fill("我关门。");
    await composer.getByRole("button", { name: "频道", exact: true }).click();
    await composer.getByLabel("频道名称").fill("客厅");
    await composer
      .getByRole("button", { name: "追加行动", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (await inspect()).events.filter((event) => event.kind === "player")
            .length,
      )
      .toBe(3);
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    const players = (await inspect()).events.filter(
      (event) => event.kind === "player",
    );
    expect(players.slice(0, 2)).toEqual(previousPlayers);
    expect(players[2]).toMatchObject({
      action: { intent: "roleplay", presentation: "staged" },
    });
    expect(players[2]).not.toHaveProperty("textFormat");
  } finally {
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
