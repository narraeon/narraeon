import { expect, type Page } from "@playwright/test";
import type {
  CopyModelConnectionResult,
  ModelConnectionLibraryView,
} from "../../src/protocol/modelConnections.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import type { EditableContentPackageDetail } from "../../src/runtime/content/CurrentTreeContentLibrary.ts";
import type { FileNativePlayPresetLibrary } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "workspace-language" });

test.beforeEach(async ({ page }) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
});

test("language changes keep the content-package draft and selected file", async ({
  page,
}) => {
  const { localId } = await runtime<{ localId: string }>(page, {
    type: "content.create",
  });
  const filePath = "world/current-situation.yaml";
  await page.goto(`/#/content/${localId}`);
  await page
    .getByRole("navigation", { name: "设定完善工具" })
    .getByRole("button", { name: "编辑", exact: true })
    .click();
  await page
    .getByRole("button", { name: `打开 ${filePath}`, exact: true })
    .click();
  const editor = page.getByRole("textbox", {
    name: /^(编辑|Edit) world\/current-situation\.yaml$/u,
  });
  const draft = `${await editor.inputValue()}\n# The lantern still burns.\n`;
  await editor.fill(draft);
  await editor.press("ArrowLeft");
  const caret = await editor.evaluate(
    (element: HTMLTextAreaElement) => element.selectionStart,
  );

  await switchLanguage(page, "en");
  await expect(
    page.getByRole("button", { name: `Open ${filePath}`, exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toHaveValue(draft);
  await expect(editor).toHaveJSProperty("selectionStart", caret);
  await expect(
    page.getByText("Draft not saved", { exact: true }),
  ).toBeVisible();
  const original = await runtime<EditableContentPackageDetail>(page, {
    type: "content.read",
    packageId: localId,
  });
  expect(
    original.files.find(({ path }) => path === filePath)?.contents,
  ).not.toBe(draft);

  await switchLanguage(page, "zh-CN");
  await expect(editor).toHaveValue(draft);
  await expect(editor).toHaveJSProperty("selectionStart", caret);
  await expect(page).toHaveURL(new RegExp(`#/content/${localId}$`, "u"));
  await page.getByRole("button", { name: "整批保存", exact: true }).click();
  await expect(page.getByText("当前树已保存", { exact: true })).toBeVisible();
  const saved = await runtime<EditableContentPackageDetail>(page, {
    type: "content.read",
    packageId: localId,
  });
  expect(saved.files.find(({ path }) => path === filePath)?.contents).toBe(
    draft,
  );
});

test("a localized orchestration refresh keeps the open prompt and saves its edits", async ({
  page,
}) => {
  const before = await runtime<FileNativePlayPresetLibrary>(page, {
    type: "play.read",
  });
  const seed = before.presets.find(
    ({ id }) => id === "builtin-template-interactive-fiction",
  )!;
  const { preset } = await runtime<{
    preset: FileNativePlayPresetLibrary["presets"][number];
  }>(page, {
    type: "play.copy",
    presetId: seed.id,
  });
  const alternative = await runtime<{ preset: { id: string } }>(page, {
    type: "play.create",
    name: "Separate orchestration",
  });
  await page.goto(`/#/orchestrations/${preset.id}`);
  await page.getByRole("button", { name: "高级编排", exact: true }).click();
  await page
    .locator("summary")
    .filter({ hasText: /^编排方案操作$/u })
    .click();
  const name = page.getByRole("textbox", {
    name: /^(编排方案名称|Orchestration name)$/u,
  });
  await name.fill("Edited orchestration");
  await page.getByRole("button", { name: "新增提示词", exact: true }).click();
  const prompt = page.getByRole("textbox", {
    name: /^(提示词正文|Prompt text)$/u,
  });
  await prompt.fill("Preserve the lantern's light.");

  await switchLanguage(page, "en");
  await expect(
    page.getByText("Interface language saved.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Switch orchestration")).toHaveValue(preset.id);
  await expect(
    page.getByRole("button", { name: "新提示词", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(prompt).toHaveValue("Preserve the lantern's light.");
  await page
    .locator("summary")
    .filter({ hasText: /^Orchestration actions$/u })
    .click();
  await expect(name).toHaveValue("Edited orchestration");
  await expect(page).toHaveURL(
    new RegExp(`#/orchestrations/${preset.id}$`, "u"),
  );

  const refreshed = await runtime<FileNativePlayPresetLibrary>(page, {
    type: "play.read",
  });
  expect(refreshed).not.toHaveProperty("currentPresetId");
  expect(
    refreshed.presets.find(({ id }) => id === alternative.preset.id)?.name,
  ).toBe("Separate orchestration");
  const refreshedPreset = refreshed.presets.find(({ id }) => id === preset.id);
  const localizedSeed = refreshed.presets.find(({ id }) => id === seed.id);
  expect(localizedSeed?.revision).not.toBe(seed.revision);
  expect(localizedSeed?.name).toBe("Interactive fiction · Direct play");
  expect(refreshedPreset?.revision).toBe(preset.revision);
  expect(refreshedPreset?.name).toBe(preset.name);
  expect(refreshedPreset?.draft).toBeUndefined();

  const localizedSave = observePresetSave(page, preset.id);
  await page
    .getByRole("button", { name: "Save draft only", exact: true })
    .click();
  expect((await localizedSave).expectedRevision).toBe(
    refreshedPreset?.revision,
  );
  await expect(
    page.getByText("Orchestration saved.", { exact: true }),
  ).toBeVisible();
  const saved = await runtime<FileNativePlayPresetLibrary>(page, {
    type: "play.read",
  });
  const savedPreset = saved.presets.find(({ id }) => id === preset.id);
  expect(savedPreset?.name).toBe("Edited orchestration");
  expect(Object.values(savedPreset?.draft?.files ?? {}).join("\n")).toContain(
    "Preserve the lantern's light.",
  );
  expect(savedPreset?.draft?.structure?.name).toBe(preset.structure?.name);

  await prompt.fill("My next unsaved edit.");
  const peer = await page.context().newPage();
  try {
    const durable = savedPreset!.draft!;
    const peerSave = await runtime<{
      preset: FileNativePlayPresetLibrary["presets"][number];
    }>(peer, {
      type: "play.save",
      presetId: preset.id,
      name: "Another author's name",
      files: {
        ...durable.files,
        "prompts/peer.md": "The other author's saved edit.",
      },
      expectedRevision: durable.revision,
    });
    expect(peerSave.preset.draft?.revision).not.toBe(durable.revision);

    await switchLanguage(page, "zh-CN");
    await expect(prompt).toHaveValue("My next unsaved edit.");
    const staleSave = observePresetSave(page, preset.id);
    await page.getByRole("button", { name: "仅保存草稿", exact: true }).click();
    expect((await staleSave).expectedRevision).toBe(durable.revision);
    await expect(
      page.getByText("编排草稿已更新。请核对最新草稿后再试。", { exact: true }),
    ).toBeVisible();
    await expect(prompt).toHaveValue("My next unsaved edit.");
    const library = await runtime<FileNativePlayPresetLibrary>(page, {
      type: "play.read",
    });
    expect(library.presets.find(({ id }) => id === preset.id)).toMatchObject({
      name: "Another author's name",
      draft: { revision: peerSave.preset.draft?.revision },
    });
  } finally {
    await peer.close();
  }
});

test("language changes keep the selected follow-up output, renderer, and preview draft", async ({
  page,
}) => {
  const created = await runtime<{ preset: { id: string } }>(page, {
    type: "play.create",
    name: "Follow-up locale fixture",
  });
  await page.goto(`/#/orchestrations/${created.preset.id}`);
  await page.getByRole("button", { name: "高级编排", exact: true }).click();
  await page.getByRole("button", { name: "新增后置请求", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "后置请求名称" })).toHaveValue(
    "新后置请求",
  );
  await page.getByRole("button", { name: "界面产物", exact: true }).click();
  await page
    .getByRole("combobox", { name: "产物显示位置", exact: true })
    .selectOption("sidebar");
  await page
    .getByRole("button", { name: "新建 HTML 模板", exact: true })
    .click();
  const renderer = page.getByRole("textbox", { name: "HTML", exact: true });
  const html = "<h2>Follow-up example</h2><!-- narraeon:content -->";
  await renderer.fill(html);
  await page.getByText("游玩效果预览 · 就地展开", { exact: true }).click();
  const input = page.getByRole("textbox", {
    name: /^(本页输入草稿（尚未发送）|Local input draft \(not sent\))$/u,
  });
  await input.fill("Keep this sample draft.");

  await switchLanguage(page, "en");
  await expect(
    page.getByRole("button", { name: "Outputs", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("heading", { name: "Interface outputs", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Output position", exact: true }),
  ).toHaveValue("sidebar");
  await expect(
    page.getByRole("combobox", { name: "Renderer", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Play preview · expand here", { exact: true }),
  ).toBeVisible();
  await expect(renderer).toHaveValue(html);
  await expect(input).toHaveValue("Keep this sample draft.");

  await switchLanguage(page, "zh-CN");
  await expect(
    page.getByRole("combobox", { name: "产物显示位置", exact: true }),
  ).toHaveValue("sidebar");
  await expect(renderer).toHaveValue(html);
  await expect(input).toHaveValue("Keep this sample draft.");
});

test("a keyboard language change keeps picker focus and a selected model draft", async ({
  page,
}) => {
  const library = await runtime<ModelConnectionLibraryView>(page, {
    type: "model.save",
    activate: true,
    connection: {
      name: "Active fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "fixture-key",
      modelId: "active-model",
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
    },
  });
  const { copiedConnectionId: connectionId } =
    await runtime<CopyModelConnectionResult>(page, {
      type: "model.copy",
      connectionId: library.activeConnectionId!,
      name: "Choose this connection",
    });
  const refreshing = Promise.withResolvers<void>();
  const releaseRefresh = Promise.withResolvers<void>();
  const savingModel = Promise.withResolvers<void>();
  const releaseModelSave = Promise.withResolvers<void>();
  let localeWrites = 0;
  let workspaceReads = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type === "preferences.save") localeWrites++;
    if (request.type === "workspace.read" && localeWrites === 1) {
      workspaceReads++;
      refreshing.resolve();
      await releaseRefresh.promise;
    }
    if (request.type === "model.save") {
      savingModel.resolve();
      await releaseModelSave.promise;
    }
    await route.continue();
  });

  await page.goto("/#/models");
  const card = page
    .getByRole("article")
    .filter({ hasText: "Choose this connection" });
  await card.getByRole("button", { name: "编辑", exact: true }).click();
  const name = page.getByRole("textbox", {
    name: /^(配置名称|Configuration name)$/u,
  });
  const modelId = page.getByRole("textbox", { name: /^(模型 ID|Model ID)$/u });
  await name.fill("Edited connection name");
  await modelId.fill("edited-model");
  await page.getByText("高级协议选项", { exact: true }).click();

  const picker = languagePicker(page);
  await picker.focus();
  await page.keyboard.press("e");
  try {
    await expect(picker).toHaveValue("en");
    await refreshing.promise;
    await expect(picker).toBeDisabled();
    await expect(picker).toBeFocused();
    await picker.evaluate((select: HTMLSelectElement) => {
      select.value = "zh-CN";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect(picker).toHaveValue("en");
    await expect(picker).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(picker).not.toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(picker).toBeFocused();
  } finally {
    releaseRefresh.resolve();
  }
  await expect(picker).toBeEnabled();
  await expect(picker).toBeFocused();
  await expect(name).toHaveValue("Edited connection name");
  await expect(modelId).toHaveValue("edited-model");
  await expect(
    card.getByRole("button", { name: "Editing", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Advanced protocol options", { exact: true }).locator(".."),
  ).toHaveAttribute("open", "");
  expect(localeWrites).toBe(1);
  expect(workspaceReads).toBe(1);
  await switchLanguage(page, "zh-CN");
  await expect(picker).toHaveValue("zh-CN");
  await expect(picker).toBeFocused();
  await expect(name).toHaveValue("Edited connection name");
  await expect(modelId).toHaveValue("edited-model");
  await expect(page).toHaveURL(/#\/models$/u);

  await page.getByRole("button", { name: "保存修改", exact: true }).click();
  try {
    await savingModel.promise;
    await expect(picker).toBeDisabled();
  } finally {
    releaseModelSave.resolve();
  }
  await expect(picker).toBeEnabled();
  const saved = await runtime<ModelConnectionLibraryView>(page, {
    type: "model.read",
  });
  expect(saved.activeConnectionId).toBe(library.activeConnectionId);
  expect(saved.connections.find(({ id }) => id === connectionId)).toMatchObject(
    {
      name: "Edited connection name",
      modelId: "edited-model",
    },
  );
  expect(localeWrites).toBe(2);
});

function languagePicker(page: Page) {
  return page.getByRole("combobox", {
    name: /^(界面语言|Interface language)$/u,
  });
}

async function observePresetSave(
  page: Page,
  presetId: string,
): Promise<Extract<V1Request, { type: "play.save" }>> {
  const request = await page.waitForRequest((outgoing) => {
    if (
      !outgoing.url().endsWith("/api/runtime/v1") ||
      outgoing.method() !== "POST"
    )
      return false;
    const { request } = outgoing.postDataJSON() as { request: V1Request };
    return request.type === "play.save" && request.presetId === presetId;
  });
  return (
    request.postDataJSON() as {
      request: Extract<V1Request, { type: "play.save" }>;
    }
  ).request;
}

async function switchLanguage(page: Page, locale: "en" | "zh-CN") {
  const picker = languagePicker(page);
  await expect(picker).toBeEnabled();
  await picker.selectOption(locale);
  await expect(page.locator("html")).toHaveAttribute("lang", locale);
  await expect(picker).toBeEnabled();
}

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}
