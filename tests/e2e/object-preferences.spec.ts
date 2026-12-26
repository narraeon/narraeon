import { expect, type Page } from "@playwright/test";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import type { ContentTreeFile, V1Request } from "../../src/protocol/v1.ts";
import type { FileNativePlayPresetView } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "object-preferences" });

test("package and world pages show independent effective choices and recover disabled or deleted selections", async ({
  page,
}) => {
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  const { preset } = await command<{ preset: FileNativePlayPresetView }>(page, {
    type: "play.create",
    name: "悬疑测试",
  });
  await command(page, {
    type: "play.save",
    presetId: preset.id,
    name: preset.name,
    files: preset.files,
    structure: {
      ...preset.structure,
      playPrompts: [
        ...preset.structure!.playPrompts!,
        {
          id: "inner-voice",
          kind: "user",
          name: "内心独白测试",
          body: "Fixture monologue",
          enabled: true,
        },
      ],
    },
  });
  await command(page, { type: "play.apply", presetId: preset.id });
  await command(page, { type: "play.select", presetId: preset.id });
  const alternative = await command<{ preset: FileNativePlayPresetView }>(
    page,
    { type: "play.create", name: "日常测试" },
  );
  const model = await createModel(page, "默认模型测试");
  const localModel = await createModel(page, "局部模型测试");
  await command(page, { type: "model.select", connectionId: model });
  const { localId } = await command<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "zh-CN",
    sampleId: "baker-street-fog",
  });
  const packageUrl = "/#/content/" + localId;
  await page.goto(packageUrl);
  const packageSettings = page
    .getByRole("region", { name: "设定完善对话" })
    .locator(".object-preferences");
  await packageSettings
    .locator("summary")
    .filter({ hasText: "编排与模型偏好" })
    .click();
  const packagePreset = packageSettings.getByLabel("编排方案", { exact: true });
  await expect(packagePreset).toHaveValue("");
  await expect(packagePreset.locator("option:checked")).toHaveText(
    "跟随内容包推荐",
  );
  await expect(packagePreset).toHaveAccessibleDescription(
    "互动式小说 · 玩法默认",
  );
  await packagePreset.selectOption(preset.id);
  await expect(packagePreset).toHaveAccessibleDescription(
    "悬疑测试 · 本页指定",
  );
  await packageSettings.getByText("游玩提示词", { exact: true }).click();
  const readPackagePreferences = () =>
    command<ObjectPreferencesView>(page, {
      type: "object-preferences.read",
      target: { kind: "package", id: localId },
    });
  const beforeExpand = (await readPackagePreferences()).prompts.play;
  const otherPrompts = packageSettings
    .locator("summary")
    .filter({ hasText: /其他提示词（\d+项，其中[1-9]\d*项已启用）/u });
  await expect(otherPrompts).toBeVisible();
  await otherPrompts.click();
  await expect(
    packageSettings.getByText("折叠仅影响显示，不改变实际生效的提示词。", {
      exact: true,
    }),
  ).toBeVisible();
  expect((await readPackagePreferences()).prompts.play).toEqual(beforeExpand);
  await otherPrompts.click();
  await expect(
    packageSettings.getByText("折叠仅影响显示，不改变实际生效的提示词。", {
      exact: true,
    }),
  ).toBeHidden();
  expect((await readPackagePreferences()).prompts.play).toEqual(beforeExpand);
  const packagePrompt = packageSettings.getByLabel("内心独白测试", {
    exact: true,
  });
  const authorPreview = page.getByRole("button", { name: "预览下一条请求" });
  const previewPrompt = page
    .locator(".authoring-prompt-preview article pre")
    .filter({ hasText: "Fixture monologue" });
  await authorPreview.click();
  await expect(previewPrompt).toBeVisible();
  await packagePrompt.selectOption("off");
  await expect(packagePrompt).toHaveAccessibleDescription("已停用");
  const candidate = page.getByText("下一次发送候选（未发送）");
  await expect(candidate).toHaveCount(0);
  await packagePrompt.selectOption("inherit");
  await expect(packagePrompt).toHaveAccessibleDescription("已启用");
  await expect(candidate).toHaveCount(0);
  await packagePrompt.selectOption("off");
  await expect(packagePrompt).toHaveAccessibleDescription("已停用");
  await authorPreview.click();
  await expect(page.getByText("下一次发送候选（未发送）")).toBeVisible();
  await expect(previewPrompt).toHaveCount(0);
  const world = await command<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: "local-options",
    packageId: localId,
  });
  const worldUrl = "/#/world/" + world.world.worldId;
  await page.goto(worldUrl);

  const worldSettings = page.getByRole("dialog").locator(".object-preferences");
  async function openWorldSettings() {
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    await worldSettings
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
  }
  await openWorldSettings();
  const worldPreset = worldSettings.getByLabel("编排方案", { exact: true });
  const worldModel = worldSettings.getByLabel("模型连接", { exact: true });
  await expect(worldPreset).toHaveValue(preset.id);
  await expect(worldModel).toHaveAccessibleDescription(
    "默认模型测试 · 工作区默认",
  );
  await worldModel.selectOption(localModel);
  await expect(worldModel).toHaveAccessibleDescription(
    "局部模型测试 · 本页指定",
  );
  await worldSettings.getByText("游玩提示词", { exact: true }).click();
  const worldPrompt = worldSettings.getByLabel("内心独白测试", { exact: true });
  await expect(worldPrompt).toHaveValue("off");
  await worldPrompt.selectOption("on");
  await expect(worldPrompt).toHaveAccessibleDescription("已启用");
  await page.goto(packageUrl);
  await page.reload();
  await packageSettings
    .locator("summary")
    .filter({ hasText: "编排与模型偏好" })
    .click();
  await expect(
    packageSettings.getByLabel("模型连接", { exact: true }),
  ).toHaveValue("");
  await packageSettings.getByText("游玩提示词", { exact: true }).click();
  await expect(packagePrompt).toHaveValue("off");

  await command(page, { type: "play.select", presetId: alternative.preset.id });
  await command(page, {
    type: "play.enable",
    presetId: preset.id,
    enabled: false,
  });
  await command(page, { type: "model.delete", connectionId: localModel });
  await page.goto(worldUrl);
  await page.reload();
  await openWorldSettings();
  await expect(worldPreset.locator("option:checked")).toBeDisabled();
  await expect(worldSettings.getByText(/指定的编排方案已停用/u)).toBeVisible();
  await expect(worldPreset.locator('option[value=""]')).toHaveText(
    "使用玩法默认",
  );
  await worldPreset.selectOption("");
  await expect(worldPreset).toHaveAccessibleDescription(
    "互动式小说 · 本页指定",
  );
  await expect(worldSettings.getByText(/指定的模型连接已删除/u)).toBeVisible();
  await expect(worldModel.locator("option:checked")).toBeDisabled();
  await worldModel.selectOption("");
  await expect(worldModel).toHaveAccessibleDescription(
    "默认模型测试 · 工作区默认",
  );
});

test("author recommendations create two independent worlds without a model and later changes do not move them", async ({
  page,
}) => {
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  const { connections } = await command<ModelConnectionLibraryView>(page, {
    type: "model.read",
  });
  for (const connection of connections)
    await command(page, { type: "model.delete", connectionId: connection.id });
  const fixture = await command<{ preset: FileNativePlayPresetView }>(page, {
    type: "play.create",
    name: "其他工作区编排",
  });
  await command(page, { type: "play.select", presetId: fixture.preset.id });
  const createPackage = async (name: string) => {
    const { localId } = await command<{ localId: string }>(page, {
      type: "content.create",
    });
    await command(page, { type: "content.rename", packageId: localId, name });
    return localId;
  };
  const a = await createPackage("群像测试 A");
  const b = await createPackage("群像测试 B");
  const recommend = async (packageId: string, templateKey: string) => {
    const title = packageId === a ? "群像测试 A" : "群像测试 B";
    const heading = page.getByRole("heading", {
      name: `${title} · AI 设定完善`,
      exact: true,
    });
    const summary = page
      .locator("summary")
      .filter({ hasText: /^内容包推荐编排$/u });
    const details = summary.locator("..");
    const picker = details.getByRole("combobox", {
      name: "推荐内置模板",
      exact: true,
    });
    const open = async () => {
      // Hash navigation may briefly render the previous package.
      await expect(heading).toBeVisible();
      await expect(summary).toBeVisible();
      if ((await details.getAttribute("open")) === null) await summary.click();
      await expect(details).toHaveAttribute("open", "");
      await expect(picker).toBeEnabled();
    };
    await page.goto("/#/content/" + packageId);
    await open();
    await picker.selectOption(templateKey);
    await expect
      .poll(
        async () =>
          (
            await command<ObjectPreferencesView>(page, {
              type: "object-preferences.read",
              target: { kind: "package", id: packageId },
            })
          ).preset,
      )
      .toMatchObject({
        id: builtinOrchestrationId(templateKey),
        source: "recommendation",
      });
    await expect(details).toHaveAttribute("open", "");
    await expect(picker).toHaveValue(templateKey);
    await page.reload();
    await open();
    await expect(picker).toHaveValue(templateKey);
  };
  await recommend(a, "interactive-fiction");
  await recommend(b, "tabletop-host");
  const create = async (packageId: string) => {
    await page.goto("/");
    await page
      .locator(".home-world-library")
      .getByRole("button", { name: "新建世界", exact: true })
      .click();
    await page
      .getByLabel("创建世界的内容包", { exact: true })
      .selectOption(packageId);
    await expect(page.getByLabel("主角模板", { exact: true })).toHaveValue("");
    await page
      .getByRole("button", { name: "从当前内容包创建", exact: true })
      .click();
    await expect(
      page.getByRole("article", { name: "故事时间线" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/#\/world\/[^/]+$/u);
    return new URL(page.url()).hash.split("/").at(-1)!;
  };
  const worldA = await create(a);
  const worldB = await create(b);
  expect(
    (await command<ModelConnectionLibraryView>(page, { type: "model.read" }))
      .configured,
  ).toBe(false);
  await recommend(a, "tabletop-host");
  await command(page, {
    type: "play.select",
    presetId: builtinOrchestrationId("tabletop-host"),
  });
  for (const [worldId, templateKey, label] of [
    [worldA, "interactive-fiction", "互动式小说"],
    [worldB, "tabletop-host", "跑团主持"],
  ] as const) {
    await page.goto("/#/world/" + worldId);
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const settings = page.getByRole("dialog").locator(".object-preferences");
    await settings
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
    const choice = settings.getByLabel("编排方案", { exact: true });
    await expect(choice).toHaveValue(builtinOrchestrationId(templateKey));
    await expect(choice).toHaveAccessibleDescription(label + " · 本页指定");
  }
});

test("unknown portable template survives imported world backup, displays the actual fallback, and can be reset", async ({
  page,
}) => {
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId: packageId } = await command<{ localId: string }>(page, {
    type: "content.create",
  });
  await command(page, {
    type: "content.rename",
    packageId,
    name: "未知模板归档测试",
  });
  const { files, treeRevision } = await command<{
    files: ContentTreeFile[];
    treeRevision: string;
  }>(page, { type: "content.read", packageId });
  await command(page, {
    type: "content.replace",
    packageId,
    baseTreeRevision: treeRevision,
    files: [
      ...files,
      {
        path: "control/orchestration.yaml",
        contents: "recommended: future-ensemble\n",
      },
    ],
  });
  const { world } = await command<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: "unknown-template-create",
    packageId,
  });
  const archived = await command<{ archiveId: string; fileName: string }>(
    page,
    {
      type: "world.archive.export",
      worldId: world.worldId,
      operationId: "unknown-template-export",
    },
  );
  const download = await page.request.get(
    `/api/runtime/v1/world-archives/${archived.archiveId}`,
  );
  expect(download.ok()).toBe(true);
  const readWorlds = () =>
    command<{ worlds: { worldId: string }[] }>(page, {
      type: "workspace.read",
    });
  const priorIds = new Set(
    (await readWorlds()).worlds.map(({ worldId }) => worldId),
  );
  await page.goto("/");
  await page.getByLabel("世界备份 ZIP 文件").setInputFiles({
    name: archived.fileName,
    mimeType: "application/zip",
    buffer: await download.body(),
  });
  await expect(
    page.getByText("世界备份已导入，新世界已加入列表。", { exact: true }),
  ).toBeVisible();
  const imported = (await readWorlds()).worlds.find(
    ({ worldId }) => !priorIds.has(worldId),
  );
  expect(imported).toBeDefined();
  const worldId = imported!.worldId;
  const openSettings = async () => {
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const settings = page.getByRole("dialog").locator(".object-preferences");
    await settings
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
    return settings.getByLabel("编排方案", { exact: true });
  };
  const readBinding = async () =>
    (
      await command<ObjectPreferencesView>(page, {
        type: "object-preferences.read",
        target: { kind: "world", id: worldId },
      })
    ).preset;
  const expected = {
    id: builtinOrchestrationId("interactive-fiction"),
    source: "fallback",
    unknownTemplateKey: "future-ensemble",
  };
  await page.goto("/#/world/" + worldId);
  let choice = await openSettings();
  await expect(choice.locator("option:checked")).toHaveText(
    "未知模板 future-ensemble",
  );
  await expect(choice.locator("option:checked")).toBeDisabled();
  await expect(choice).toHaveAccessibleDescription("互动式小说 · 玩法默认");
  expect(await readBinding()).toMatchObject(expected);
  await page.reload();
  choice = await openSettings();
  await expect(choice.locator("option:checked")).toHaveText(
    "未知模板 future-ensemble",
  );
  expect(await readBinding()).toMatchObject(expected);
  await expect(choice.locator('option[value=""]')).toHaveText("使用玩法默认");
  await choice.selectOption("");
  await expect(choice).toHaveValue(
    builtinOrchestrationId("interactive-fiction"),
  );
  await expect(choice).toHaveAccessibleDescription("互动式小说 · 本页指定");
  expect(await readBinding()).toMatchObject({
    id: builtinOrchestrationId("interactive-fiction"),
    source: "local",
  });
  expect((await readBinding()).unknownTemplateKey).toBeUndefined();
});

async function createModel(page: Page, name: string) {
  const result = await command<
    ModelConnectionLibraryView & { savedConnectionId: string }
  >(page, {
    type: "model.save",
    connection: {
      provider: "chat_completions",
      presetId: "custom",
      name,
      baseUrl: "http://127.0.0.1:8888/v1",
      authMode: "none",
      modelId: name,
      contextWindowTokens: 128_000,
      maxOutputTokens: 10_000,
    },
  });
  return result.savedConnectionId;
}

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
