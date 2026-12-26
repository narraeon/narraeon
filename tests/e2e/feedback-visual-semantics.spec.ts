import { expect, type Page } from "@playwright/test";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "feedback-visual-semantics" });

test("success, rejection, unconfirmed write and sync failure have independent feedback", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  let mode: "success" | "reject" | "unknown" = "success";
  let readFailure = false;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type === "preferences.save") {
      if (mode === "reject")
        return route.fulfill({
          status: 409,
          json: {
            protocol: "narraeon.runtime/v1",
            error: { code: "fixture_conflict", message: "Fixture rejected" },
          },
        });
      if (mode === "unknown")
        return route.fulfill({
          status: 503,
          json: { message: "Fixture unavailable" },
        });
    }
    if (readFailure && request.type === "workspace.read")
      return route.fulfill({
        status: 503,
        json: { message: "Fixture read unavailable" },
      });
    return route.continue();
  });
  await page.goto("/#/");
  const locale = page.getByLabel("界面语言");
  await locale.selectOption("en");
  const feedback = page.locator("div.workspace-feedback");
  const success = feedback
    .locator(".dismissible-notice")
    .filter({ hasText: "Interface language saved." });
  await expect(success).toBeVisible();
  await expect
    .soft(feedback)
    .toHaveCSS("background-color", "rgba(0, 0, 0, 0)", { timeout: 1500 });
  await expect
    .soft(success)
    .toHaveCSS("background-color", "rgb(234, 244, 236)", { timeout: 1500 });
  const language = page.getByLabel("Interface language");
  mode = "reject";
  await language.selectOption("zh-CN");
  const rejection = page
    .getByRole("alert")
    .filter({ hasText: "Fixture rejected" });
  await expect(rejection).toBeVisible();
  await expect
    .soft(rejection)
    .toHaveCSS("background-color", "rgb(251, 237, 235)", { timeout: 1500 });
  mode = "unknown";
  readFailure = true;
  await language.selectOption("zh-CN");
  const syncNotice = page.locator(".sync-notice").first();
  await expect(syncNotice).toBeVisible();
  await expect(syncNotice).toContainText("Fixture read unavailable");
  await expect
    .soft(syncNotice)
    .toHaveCSS("background-color", "rgb(250, 242, 223)", { timeout: 1500 });
  const uncertain = feedback
    .locator(".dismissible-notice")
    .filter({ hasText: "Could not confirm the outcome." });
  await expect(uncertain).toBeVisible();
  await expect
    .soft(uncertain)
    .toHaveCSS("background-color", "rgb(250, 242, 223)", { timeout: 1500 });
  readFailure = false;
  await syncNotice.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(syncNotice).toHaveCount(0);
});

test("first connection drafts do not warn about nonexistent saved destinations", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  await page.goto("/#/models");
  await page.getByLabel("配置名称", { exact: true }).fill("First text draft");
  await expect(page.getByText("尚未保存模型配置。")).toBeVisible();
  await expect(page.getByRole("button", { name: "重置新配置" })).toBeVisible();
  await expect(
    page
      .locator(".config-form [role=status]")
      .filter({ hasText: "保存或放弃" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "重置新配置" }).click();
  await page.goto("/#/models/images");
  await page.getByLabel("连接名称").fill("First image draft");
  await expect(
    page.getByRole("button", { name: "撤销表单修改" }),
  ).toBeVisible();
  await expect(
    page
      .locator(".image-settings-content [role=status]")
      .filter({ hasText: "保存或放弃" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "撤销表单修改" }).click();
});

test("model and image drafts explain disabled controls, credential checkbox and destructive button stay clear", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  await runtime(page, {
    type: "image.connections.save",
    connection: {
      name: "Local image fixture",
      provider: "sd_webui",
      baseUrl: "http://127.0.0.1:1",
      model: "",
      apiKey: "fixture",
    },
  });
  await runtime(page, {
    type: "model.save",
    connection: {
      name: "Text fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "fixture",
      modelId: "text-fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  await runtime(page, {
    type: "model.save",
    activate: true,
    connection: {
      name: "Backup fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "fixture",
      modelId: "backup-fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  await page.goto("/#/models/images");
  const key = page.getByRole("checkbox", { name: "清除已保存的凭据" });
  await expect(key).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 840 });
    const box = await key.boundingBox();
    expect.soft(box!.width).toBeLessThanOrEqual(24);
    const label = key.locator("..");
    const labelBox = await label.boundingBox();
    expect.soft(labelBox!.height).toBeLessThanOrEqual(44);
    await label.click(); // whole label, not merely the native input
    await expect(key).toBeChecked();
    await expect(
      page.getByRole("button", { name: "删除生图连接" }),
    ).toBeDisabled();
    await expect(
      page.getByText("切换、新建或删除生图连接前，请先保存或放弃当前修改。", {
        exact: true,
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "撤销表单修改" }).click();
  }
  const danger = page.getByRole("button", { name: "删除生图连接" });
  await expect(danger).toBeEnabled();
  await danger.hover();
  await expect
    .soft(danger)
    .toHaveCSS("border-top-color", "rgb(161, 62, 53)", { timeout: 1500 });
  const hover = await danger.evaluate(
    (node) => getComputedStyle(node).backgroundColor,
  );
  expect.soft(hover).not.toBe("rgb(236, 233, 223)");
  await page.keyboard.press("Tab");
  await danger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "取消", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  const confirm = dialog.getByRole("button", { name: "删除", exact: true });
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const selectedName = page.getByLabel("连接名称");
  await selectedName.fill("edited local image");
  let release: (() => void) | undefined;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type !== "image.connections.save") return route.continue();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return route.fulfill({
      status: 409,
      json: {
        protocol: "narraeon.runtime/v1",
        error: { code: "fixture_conflict", message: "Fixture image rejected" },
      },
    });
  });
  const save = page.getByRole("button", { name: "保存生图连接", exact: true });
  await save.click();
  await expect.poll(() => release !== undefined).toBe(true);
  await expect(save).toBeDisabled();
  await expect
    .soft(save)
    .toHaveCSS("background-color", "rgb(243, 241, 233)", { timeout: 1500 });
  release?.();
  await expect
    .soft(page.getByRole("alert").filter({ hasText: "Fixture image rejected" }))
    .toBeVisible({ timeout: 1500 });
  await page.getByRole("button", { name: "撤销表单修改" }).click();
  await page.goto("/#/models");
  const modelName = page.getByLabel("配置名称", { exact: true });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await modelName.fill("edited text model");
    const message = "新建、编辑、克隆或删除配置前，请先保存或放弃当前修改。";
    await expect(
      page.locator(".config-form").getByText(message, { exact: true }),
    ).toBeVisible();
    if (width === 1440) {
      const other = page
        .locator(".config-card")
        .filter({ hasText: "Text fixture" });
      await expect(
        other.getByRole("button", { name: "克隆配置" }),
      ).toBeDisabled();
      await expect(
        other.getByRole("button", { name: "切换到此配置" }),
      ).toBeEnabled();
      await other.getByRole("button", { name: "切换到此配置" }).click();
      await expect(other.getByText("当前使用", { exact: true })).toBeVisible();
      await expect(modelName).toHaveValue("edited text model");
    }
    await page.getByRole("button", { name: "放弃修改", exact: true }).click();
    if (width === 1440) {
      const modelDanger = page
        .locator(".config-card")
        .filter({ hasText: "Backup fixture" })
        .getByRole("button", { name: "删除", exact: true });
      await expect(modelDanger).toBeEnabled();
      await modelDanger.hover();
      await expect(modelDanger).toHaveCSS(
        "border-top-color",
        "rgb(161, 62, 53)",
      );
    }
  }
});

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
