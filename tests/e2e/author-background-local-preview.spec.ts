import { expect } from "@playwright/test";
import { v1Protocol } from "../../src/protocol/v1Version.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "author-background-local-preview" });

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC";

test("a local upload paints under the app's content policy and leaves the file draft openable on mobile", async ({
  page,
}) => {
  await page.request.post("/api/runtime/v1", {
    data: {
      protocol: v1Protocol,
      request: { type: "preferences.save", locale: "zh-CN" },
    },
  });
  const created = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request: { type: "content.create" } },
  });
  expect(created.ok()).toBe(true);
  const { result } = (await created.json()) as { result: { localId: string } };
  // This check needs an empty gallery. Image decoding runs in the actual page with its shipped CSP.
  await page.route("**/api/runtime/v1", async (route) => {
    const body = route.request().postDataJSON() as {
      request: { type: string };
    };
    if (body.request.type === "content.backgrounds.list")
      await route.fulfill({ json: { protocol: v1Protocol, result: [] } });
    else await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/#/content/" + result.localId);
  const tools = page.getByRole("navigation", { name: "设定完善工具" });
  const edit = tools.getByRole("button", { name: "编辑", exact: true });
  await edit.click();
  const rail = page.getByRole("complementary", { name: "内容包文件编辑" });
  const source = rail.getByLabel("编辑 opening.md", { exact: true });
  await source.fill("没有保存的开场白");
  await rail.getByRole("button", { name: "收起文件面板" }).click();
  await tools.getByRole("button", { name: "游玩背景" }).click();
  const dialog = page.getByRole("dialog", { name: "游玩背景" });
  await dialog.getByLabel("从本机上传图片").setInputFiles({
    name: "渡口.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  const image = dialog.getByRole("img", { name: "渡口.png" });
  await expect
    .poll(() =>
      image.evaluate((node) => {
        if (!(
          node instanceof HTMLCanvasElement ||
          (node instanceof HTMLImageElement && node.naturalWidth > 0)
        ))
          return 0;
        const sample = document.createElement("canvas");
        sample.width = sample.height = 1;
        const context = sample.getContext("2d");
        if (!context) return 0;
        context.drawImage(node, 0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data[3];
      }),
    )
    .toBe(255);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "关闭" }).click();
  await edit.click();
  await expect(source).toHaveValue("没有保存的开场白");
});
