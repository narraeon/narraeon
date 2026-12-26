import { expect, type Page } from "@playwright/test";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";
import { openAdvancedPromptEditor } from "../support/openAdvancedPromptEditor.ts";

test.use({ runtimeScope: "lazy-artifact-preview" });

test("closed artifact preview reads nothing, opens the latest draft, and ignores earlier reads", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  const { preset } = await runtime<{ preset: { id: string } }>(page, {
    type: "play.create",
    name: "Lazy artifact fixture",
  });
  const reads: Extract<V1Request, { type: "play.workbench.read" }>[] = [];
  let fault = false;
  let delayResponse = false;
  let releaseRead: (() => void) | undefined;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type !== "play.workbench.read" || !request.draft)
      return route.continue();
    reads.push(request);
    if (fault)
      return route.fulfill({
        status: 503,
        json: { message: "Preview fixture unavailable" },
      });
    if (delayResponse) {
      const response = await route.fetch();
      await new Promise<void>((resolve) => {
        releaseRead = resolve;
      });
      return route.fulfill({ response });
    }
    return route.continue();
  });
  await page.goto(`/#/orchestrations/${preset.id}`);
  await openAdvancedPromptEditor(page);
  await page.getByRole("button", { name: "新增后置请求", exact: true }).click();
  await page.getByRole("button", { name: "界面产物", exact: true }).click();
  const name = page.getByLabel("产物名称", { exact: true });
  await page
    .getByRole("button", { name: "新建 HTML 模板", exact: true })
    .click();
  const html = page.getByLabel("HTML", { exact: true });
  await html.fill("<h2>Initial preview</h2><!-- narraeon:content -->");
  const preview = page.locator(".preset-draft-preview").filter({
    has: page.getByText("游玩效果预览 · 就地展开", { exact: true }),
  });
  const summary = preview.locator(":scope > summary");
  await expect(preview).not.toHaveAttribute("open", "");
  for (const text of ["closed one", "closed two", "closed three"]) {
    await name.fill(text);
    // Deliberately exceed the documented debounce.
    await page.waitForTimeout(500);
  }
  expect(reads).toHaveLength(0);
  await summary.click();
  await expect.poll(() => reads.length).toBe(1);
  await expect(preview.getByLabel("示例输入", { exact: true })).toBeVisible();
  expect(JSON.stringify(reads[0]?.draft)).toContain("closed three");
  const previewFrame = preview.frameLocator("iframe");
  await expect(
    previewFrame.getByRole("heading", { name: "Initial preview" }),
  ).toBeVisible();
  await preview
    .getByLabel("本页输入草稿（尚未发送）")
    .fill("unsent local draft");
  await name.fill("new one");
  await name.fill("new two");
  await expect.poll(() => reads.length).toBe(2);
  expect(JSON.stringify(reads[1]?.draft)).toContain("new two");
  await expect(preview.getByLabel("示例输入", { exact: true })).toBeVisible();
  // A response to a previous disclosure cannot restore the old draft.
  delayResponse = true;
  await name.fill("old response");
  await html.fill("<h2>Stale preview</h2><!-- narraeon:content -->");
  await expect.poll(() => releaseRead !== undefined).toBe(true);
  await summary.click();
  await expect(preview.locator("iframe")).toHaveCount(0);
  await name.fill("current draft");
  await html.fill("<h2>Latest preview</h2><!-- narraeon:content -->");
  await page.waitForTimeout(500);
  expect(reads).toHaveLength(3);
  delayResponse = false;
  await summary.click();
  await expect.poll(() => reads.length).toBe(4);
  await expect(preview.getByLabel("示例输入", { exact: true })).toBeVisible();
  expect(JSON.stringify(reads[3]?.draft)).toContain("current draft");
  await expect(
    previewFrame.getByRole("heading", { name: "Latest preview" }),
  ).toBeVisible();
  const oldResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      (response.request().postDataJSON() as { request: V1Request }).request
        .type === "play.workbench.read" &&
      response.request().postData()?.includes("Stale preview") === true,
  );
  releaseRead?.();
  await (await oldResponse).finished();
  await expect(
    previewFrame.getByRole("heading", { name: "Latest preview" }),
  ).toBeVisible();
  await expect(preview.getByLabel("本页输入草稿（尚未发送）")).toHaveValue(
    "unsent local draft",
  );
  fault = true;
  await name.fill("retry draft");
  await expect(
    preview.getByText("暂时无法同步", { exact: true }),
  ).toBeVisible();
  const afterFailure = reads.length;
  fault = false;
  await preview.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(preview.getByText("暂时无法同步", { exact: true })).toHaveCount(
    0,
  );
  expect(reads).toHaveLength(afterFailure + 1);
  expect(JSON.stringify(reads.at(-1)?.draft)).toContain("retry draft");
  // Switching to another output doesn't mount or read its closed preview.
  const atSwitch = reads.length;
  await summary.click();
  await page.getByRole("button", { name: "＋ 新增产物", exact: true }).click();
  await name.fill("another output");
  await page.waitForTimeout(500);
  expect(reads).toHaveLength(atSwitch);
  await summary.click();
  await expect.poll(() => reads.length).toBe(atSwitch + 1);
  await expect(preview.getByLabel("示例输入", { exact: true })).toBeVisible();
  expect(JSON.stringify(reads.at(-1)?.draft)).toContain("another output");
});

async function runtime<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
