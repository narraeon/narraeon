import { expect, type Page } from "@playwright/test";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import {
  builtinPlayPrompts,
  type OrderedPlayPrompt,
} from "../../src/shared/ordered-play-prompts.ts";
import type { ContentTreeFile, V1Request } from "../../src/protocol/v1.ts";
import type { FileNativePlayPresetView } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "object-preferences" });

test("package and world pages show independent effective choices and recover deleted selections", async ({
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
    "互动式小说 · 亲自扮演 · 玩法默认",
  );
  await packagePreset.selectOption(preset.id);
  await expect(packagePreset).toHaveAccessibleDescription(
    "悬疑测试 · 本页指定",
  );
  await expect(
    packageSettings.getByText("作者提示词", { exact: true }),
  ).toBeVisible();
  await packageSettings.getByText("游玩提示词", { exact: true }).click();
  const readPackagePreferences = () =>
    command<ObjectPreferencesView>(page, {
      type: "object-preferences.read",
      target: { kind: "package", id: localId },
    });
  const beforeExpand = (await readPackagePreferences()).prompts.play;
  await expect(
    packageSettings.getByLabel("叙事人称", { exact: true }),
  ).toBeVisible();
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

  await command(page, { type: "play.delete", presetId: preset.id });
  await command(page, { type: "model.delete", connectionId: localModel });
  await page.goto(worldUrl);
  await page.reload();
  await openWorldSettings();
  await expect(worldPreset.locator("option:checked")).toBeDisabled();
  await expect(worldSettings.getByText(/指定的编排方案已删除/u)).toBeVisible();
  await expect(worldPreset.locator('option[value=""]')).toHaveText(
    "使用玩法默认",
  );
  await worldPreset.selectOption("");
  await expect(worldPreset).toHaveAccessibleDescription(
    "互动式小说 · 亲自扮演 · 本页指定",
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
  await command(page, { type: "play.create", name: "其他共享编排" });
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

  for (const [worldId, templateKey, label] of [
    [worldA, "interactive-fiction", "互动式小说 · 亲自扮演"],
    [worldB, "tabletop-host", "跑团主持 · 亲自扮演"],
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
  await expect(choice).toHaveAccessibleDescription(
    "互动式小说 · 亲自扮演 · 玩法默认",
  );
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
  await expect(choice).toHaveAccessibleDescription(
    "互动式小说 · 亲自扮演 · 本页指定",
  );
  expect(await readBinding()).toMatchObject({
    id: builtinOrchestrationId("interactive-fiction"),
    source: "local",
  });
  expect((await readBinding()).unknownTemplateKey).toBeUndefined();
});

test("方案成员与默认启停在两世界共享，原子选组、草稿发布、移除和重加均使用已应用投影", async ({
  page,
}) => {
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  await createModel(page, "成员验证模型");
  const { preset } = await command<{ preset: FileNativePlayPresetView }>(page, {
    type: "play.create",
    name: "共享主持方案",
  });
  const catalog = builtinPlayPrompts("zh-CN");
  const personIds = new Set(
    catalog.filter(({ group }) => group === "person").map(({ id }) => id),
  );
  const a = "play.person-second",
    b = "play.person-first";
  const aName = catalog.find(({ id }) => id === a)!.name,
    bName = catalog.find(({ id }) => id === b)!.name;
  const prompts = preset.structure!.playPrompts!.filter(
    (entry) => entry.kind !== "builtin" || !personIds.has(entry.builtin),
  );
  const members: OrderedPlayPrompt[] = [
    { id: a, kind: "builtin", builtin: a, enabled: true },
    { id: b, kind: "builtin", builtin: b, enabled: false },
  ];
  prompts.splice(1, 0, ...members);
  await command(page, {
    type: "play.save",
    presetId: preset.id,
    name: preset.name,
    files: preset.files,
    structure: { ...preset.structure, playPrompts: prompts },
  });
  await command(page, { type: "play.apply", presetId: preset.id });
  const { localId } = await command<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "zh-CN",
    sampleId: "baker-street-fog",
  });
  await command(page, {
    type: "object-preferences.set",
    target: { kind: "package", id: localId },
    change: { kind: "preset", id: preset.id },
  });
  const create = async (operationId: string) =>
    (
      await command<{ world: { worldId: string } }>(page, {
        type: "world.create",
        operationId,
        packageId: localId,
      })
    ).world.worldId;
  const one = await create("member-one"),
    two = await create("member-two");
  const view = (id: string) =>
    command<ObjectPreferencesView>(page, {
      type: "object-preferences.read",
      target: { kind: "world", id },
    });
  const person = async (id: string) =>
    (await view(id)).prompts.play.filter(({ group }) => group === "person");
  const open = async (id: string) => {
    await page.goto("/#/world/" + id);
    await page
      .getByRole("button", { name: "更多世界工具", exact: true })
      .click();
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const settings = page.getByRole("dialog").locator(".object-preferences");
    await settings
      .locator("summary")
      .filter({ hasText: /^编排与模型偏好$/u })
      .click();
    await settings.getByText("游玩提示词", { exact: true }).click();
    return settings;
  };
  const groupCommands: V1Request[] = [];
  page.on("request", (request) => {
    if (
      request.url().endsWith("/api/runtime/v1") &&
      request.method() === "POST"
    ) {
      const payload = request.postDataJSON() as { request: V1Request };
      if (payload.request.type === "object-preferences.set")
        groupCommands.push(payload.request);
    }
  });
  await page.setViewportSize({ width: 390, height: 844 });
  let settings = await open(one);
  const group = settings.getByLabel("叙事人称", { exact: true });
  await expect(group.locator("option")).toHaveCount(4);
  await expect(group.locator("option").first()).toHaveText(
    `跟随方案（${aName}）`,
  );
  await expect(group).toHaveValue("inherit");
  await expect(settings.getByText("作者提示词", { exact: true })).toHaveCount(
    0,
  );
  await group.selectOption("builtin:" + b);
  await expect(group).toHaveAccessibleDescription(bName);
  expect(
    (await person(one)).map(({ entry, local, enabled }) => ({
      entry,
      local,
      enabled,
    })),
  ).toEqual([
    { entry: "builtin:" + a, local: null, enabled: false },
    { entry: "builtin:" + b, local: true, enabled: true },
  ]);
  expect(
    (await person(two))
      .filter(({ enabled }) => enabled)
      .map(({ entry }) => entry),
  ).toEqual(["builtin:" + a]);
  expect(groupCommands).toHaveLength(1);
  expect(groupCommands[0]).toMatchObject({
    change: {
      kind: "prompt-group",
      presetId: preset.id,
      surface: "play",
      group: "person",
      selection: "builtin:" + b,
    },
  });
  await group.selectOption("off");
  await expect(group).toHaveAccessibleDescription("不启用");
  expect(
    (await person(one)).every(
      ({ local, enabled }) => local === false && !enabled,
    ),
  ).toBe(true);
  await group.selectOption("inherit");
  await expect(group).toHaveAccessibleDescription(aName);
  expect((await person(one)).every(({ local }) => local === null)).toBe(true);
  await group.selectOption("builtin:" + b);
  await expect(group).toHaveAccessibleDescription(bName);
  expect(groupCommands).toHaveLength(4);

  await page.goto(`/#/orchestrations/${preset.id}`);
  await page.getByRole("button", { name: "高级编排", exact: true }).click();
  await page.getByRole("button", { name: bName, exact: true }).click();
  await page.getByRole("button", { name: "删除提示词", exact: true }).click();
  await page.getByRole("button", { name: "仅保存草稿", exact: true }).click();
  await expect(
    page.getByText("草稿已保存，待应用", { exact: true }),
  ).toBeVisible();
  expect(
    (await person(one)).find(({ entry }) => entry === "builtin:" + b)?.enabled,
  ).toBe(true);
  settings = await open(one);
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveValue(
    "builtin:" + b,
  );
  await page.goto(`/#/orchestrations/${preset.id}`);
  await page.getByRole("button", { name: "应用方案修改", exact: true }).click();
  await expect(
    page.getByText("编排方案检查通过", { exact: true }),
  ).toBeVisible();
  expect(await person(one)).toMatchObject([
    { entry: "builtin:" + a, local: null, enabled: true, defaultEnabled: true },
  ]);
  settings = await open(one);
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveCount(0);
  await expect(settings.getByLabel(aName, { exact: true })).toHaveValue(
    "inherit",
  );

  await page.goto(`/#/orchestrations/${preset.id}`);
  await page.getByRole("button", { name: "高级编排", exact: true }).click();
  await page.getByText("从内置目录添加", { exact: true }).click();
  const available = page.getByRole("combobox", {
    name: "尚未加入的提示词",
    exact: true,
  });
  await available.selectOption(b);
  await page.getByRole("button", { name: "添加到方案", exact: true }).click();
  await expect(
    page.getByRole("button", { name: bName, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "保存并应用", exact: true }).click();
  await expect(
    page.getByText("编排方案检查通过", { exact: true }),
  ).toBeVisible();
  for (const id of [one, two]) {
    expect(
      (await person(id)).map(({ entry, local, enabled }) => ({
        entry,
        local,
        enabled,
      })),
    ).toEqual(
      expect.arrayContaining([
        { entry: "builtin:" + a, local: null, enabled: true },
        { entry: "builtin:" + b, local: null, enabled: false },
      ]),
    );
  }
  // Same binding and authoritative member projection drive real request compilation.
  const compiled = await command(page, {
    type: "world.play-context.read",
    worldId: one,
  });
  expect(JSON.stringify(compiled)).toContain(aName);
  expect(JSON.stringify(compiled)).not.toContain(bName);
  settings = await open(one);
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveValue(
    "inherit",
  );
  // An explicit all-off applies only to existing members. A newly added
  // default-enabled third member is effective, without restoring old choices.
  await settings.getByLabel("叙事人称", { exact: true }).selectOption("off");
  await expect(
    settings.getByLabel("叙事人称", { exact: true }),
  ).toHaveAccessibleDescription("不启用");
  await page.goto(`/#/orchestrations/${preset.id}`);
  await page.getByRole("button", { name: "高级编排", exact: true }).click();
  await page.getByText("从内置目录添加", { exact: true }).click();
  const c = "play.person-third";
  const cName = catalog.find(({ id }) => id === c)!.name;
  await page
    .getByRole("combobox", { name: "尚未加入的提示词", exact: true })
    .selectOption(c);
  await page.getByRole("button", { name: "添加到方案", exact: true }).click();
  await page
    .getByRole("checkbox", { name: "启用 " + cName, exact: true })
    .check();
  await page.getByRole("button", { name: "保存并应用", exact: true }).click();
  await expect(
    page.getByText("编排方案检查通过", { exact: true }),
  ).toBeVisible();
  settings = await open(one);
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveValue(
    "custom",
  );
  await expect(
    settings.getByLabel("叙事人称", { exact: true }),
  ).toHaveAccessibleDescription(cName);
  expect(
    (await person(one)).find(({ entry }) => entry === "builtin:" + c),
  ).toMatchObject({ local: null, enabled: true, defaultEnabled: true });
  const worldPreset = settings.getByLabel("编排方案", { exact: true });
  await worldPreset.selectOption(builtinOrchestrationId("director-sandbox"));
  await expect(worldPreset).toHaveValue(
    builtinOrchestrationId("director-sandbox"),
  );
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveCount(0);
  await worldPreset.selectOption(preset.id);
  await expect(worldPreset).toHaveValue(preset.id);
  await expect(settings.getByLabel("叙事人称", { exact: true })).toHaveValue(
    "inherit",
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "世界", exact: true }).click();
  await page.getByRole("button", { name: "修订当前世界", exact: true }).click();
  const authorSettings = page.locator(".object-preferences");
  await authorSettings
    .locator("summary")
    .filter({ hasText: /^编排与模型偏好$/u })
    .click();
  await expect(
    authorSettings.getByText("作者提示词", { exact: true }),
  ).toBeVisible();
  await expect(
    authorSettings.getByText("游玩提示词", { exact: true }),
  ).toHaveCount(0);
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
