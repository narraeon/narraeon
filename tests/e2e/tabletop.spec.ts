import { expect, type Page } from "@playwright/test";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

// The creation dialog assigns a default title shared by other fixtures.
test.use({ runtimeScope: "tabletop" });

async function runtime<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

test("独立选择推荐玩法与判定工具，切换只影响新世界", async ({ page }) => {
  test.setTimeout(120_000);
  let tabletopPackageId: string | undefined;
  let fictionPackageId: string | undefined;
  let worldId: string | undefined;
  const model = {
    provider: "chat_completions" as const,
    modelId: "tabletop-browser",
    contextWindowTokens: 64000,
    maxOutputTokens: 8192,
  };
  try {
    await runtime(page, { type: "preferences.save", locale: "zh-CN" });
    await runtime(page, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Tabletop browser fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "fixture",
        modelId: model.modelId,
        contextWindowTokens: model.contextWindowTokens,
        maxOutputTokens: model.maxOutputTokens,
      },
    });
    await page.goto("/#/library");

    await page.getByRole("button", { name: "新建内容包", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "新建内容包" });
    await dialog
      .getByRole("combobox", { name: "推荐玩法" })
      .selectOption("director-sandbox");
    const scheme = dialog.getByRole("group", { name: "判定工具" });
    await expect(
      scheme.getByRole("radio", { name: "无（叙事裁决）" }),
    ).toBeChecked();
    await scheme.getByRole("radio", { name: "d20", exact: true }).check();
    const createdResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/runtime/v1") &&
        (
          response.request().postDataJSON() as {
            request?: { type?: string };
          } | null
        )?.request?.type === "content.create",
    );
    await dialog.getByRole("button", { name: "创建", exact: true }).click();
    const created = (await (await createdResponse).json()) as {
      result: { localId: string; title: string; gameplay: unknown };
    };
    tabletopPackageId = created.result.localId;
    const title = created.result.title;
    expect(created.result.gameplay).toEqual({
      mode: "tabletop",
      scheme: "d20",
    });
    await expect(dialog).toHaveCount(0);
    expect(
      await runtime(page, {
        type: "object-preferences.read",
        target: { kind: "package", id: tabletopPackageId },
      }),
    ).toMatchObject({
      preset: {
        id: "builtin-template-director-sandbox",
        source: "recommendation",
      },
    });

    const gameplay = page.getByRole("region", { name: "判定工具" });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(gameplay.getByText("d20", { exact: true })).toBeVisible();
    const options = gameplay.locator("details");
    const summary = options.locator("summary");
    await expect(options).not.toHaveAttribute("open", "");
    await expect(gameplay.getByRole("radio")).toHaveCount(0);
    await expect
      .poll(async () => (await gameplay.boundingBox())?.height)
      .toBeLessThan(60);
    await expect(
      page.getByRole("button", { name: "预览下一条请求", exact: true }),
    ).toBeInViewport();
    await summary.press("Enter");
    await expect(options).toHaveAttribute("open", "");
    await gameplay.getByRole("radio", { name: "混乱袋", exact: true }).check();
    await expect(gameplay.locator("summary strong")).toHaveText("混乱袋");
    await expect(
      gameplay.getByRole("radio", { name: "混乱袋", exact: true }),
    ).toBeChecked();
    expect(
      (
        await runtime<{ gameplay: unknown }>(page, {
          type: "content.read",
          packageId: tabletopPackageId,
        })
      ).gameplay,
    ).toEqual({ mode: "tabletop", scheme: "bag" });
    await summary.press("Enter");
    await expect(options).not.toHaveAttribute("open", "");
    await expect(summary).toBeFocused();
    await expect
      .poll(async () => (await gameplay.boundingBox())?.height)
      .toBeLessThan(60);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "创建世界", exact: true }).click();
    await expect
      .poll(async () => {
        const workspace = await runtime<{ worlds: { title: string }[] }>(page, {
          type: "workspace.read",
        });
        return workspace.worlds.some((world) => world.title === title);
      })
      .toBe(true);
    const workspace = await runtime<{
      worlds: { worldId: string; title: string }[];
    }>(page, { type: "workspace.read" });
    worldId = workspace.worlds.find((world) => world.title === title)?.worldId;

    await page.goto("/#/content/" + tabletopPackageId);
    const switcher = page.getByRole("region", { name: "判定工具" });
    await switcher.locator("summary").click();
    await switcher
      .getByRole("radio", { name: "无（叙事裁决）", exact: true })
      .check();
    await expect(switcher.locator("summary strong")).toHaveText(
      "无（叙事裁决）",
    );
    expect(
      await runtime(page, {
        type: "content.read",
        packageId: tabletopPackageId,
      }),
    ).toMatchObject({ gameplay: { mode: "interactive-fiction" } });
    await page.goto("/");
    await expect(
      page.getByRole("button", { name: `打开内容包：${title}` }),
    ).toContainText("判定工具：无（叙事裁决）");
    await expect(
      page.getByRole("button", { name: `打开世界：${title}` }),
    ).toContainText("判定工具：混乱袋");

    await page.getByRole("button", { name: "新建内容包", exact: true }).click();
    const fictionDialog = page.getByRole("dialog", { name: "新建内容包" });
    await expect(
      fictionDialog.getByRole("radio", { name: "无（叙事裁决）" }),
    ).toBeChecked();
    const fictionResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/runtime/v1") &&
        (
          response.request().postDataJSON() as {
            request?: { type?: string };
          } | null
        )?.request?.type === "content.create",
    );
    await fictionDialog
      .getByRole("button", { name: "创建", exact: true })
      .click();
    fictionPackageId = (
      (await (await fictionResponse).json()) as { result: { localId: string } }
    ).result.localId;
    const fictionGameplay = page.getByRole("region", { name: "判定工具" });
    await expect(
      fictionGameplay.getByText("无（叙事裁决）", { exact: true }),
    ).toBeVisible();
    await expect(fictionGameplay.getByRole("radio")).toHaveCount(0);
  } finally {
    if (worldId !== undefined)
      await runtime(page, { type: "world.delete", worldId });
    for (const packageId of [tabletopPackageId, fictionPackageId])
      if (packageId !== undefined)
        await runtime(page, { type: "content.delete", packageId });
  }
});
