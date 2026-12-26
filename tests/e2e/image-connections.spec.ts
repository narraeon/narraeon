import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import { v1Protocol } from "../../src/protocol/v1Version.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import { imageProviderPresets } from "../../src/protocol/imageConnections.ts";

test.use({ runtimeScope: "image-connections" });

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC";

async function runtime(page: Page, request: V1Request): Promise<unknown> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const data = (await response.json()) as { result: unknown; error?: unknown };
  expect(response.ok(), JSON.stringify(data.error)).toBe(true);
  return data.result;
}

test("saves a separate image connection and reopens the local result without another generation", async ({
  page,
}) => {
  const requests: { url?: string; key?: string; body: unknown }[] = [];
  const release = Promise.withResolvers<void>();
  const provider = createServer((request, response) => {
    request.setEncoding("utf8");
    let body = "";
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push({
        ...(request.url && { url: request.url }),
        ...(request.headers.authorization && {
          key: request.headers.authorization,
        }),
        body: JSON.parse(body) as unknown,
      });
      void release.promise.then(() => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ data: [{ b64_json: png }] }));
      });
    });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  try {
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test endpoint");
    await runtime(page, { type: "preferences.save", locale: "zh-CN" });
    const textLibrary = await runtime(page, { type: "model.read" });
    await page.goto("/#/models");
    await page.getByRole("button", { name: "生图连接", exact: true }).click();
    await expect(page).toHaveURL(/#\/models\/images$/u);
    const service = page.getByLabel("生图服务");
    await expect(service.locator("option")).toHaveCount(
      Object.keys(imageProviderPresets).length,
    );
    await service.selectOption("comfyui");
    await expect(page.getByLabel("提示词节点 ID")).toBeVisible();
    await service.selectOption("openai_images");
    await page.getByLabel("连接名称").fill("Image test");
    await page
      .getByLabel("服务地址")
      .fill("http://127.0.0.1:" + address.port + "/proxy/v1");
    await page.getByLabel("API Key", { exact: true }).fill("test-image-key");
    await page.getByRole("button", { name: "保存生图连接" }).click();
    await expect(page.getByLabel("API Key", { exact: true })).toHaveValue("");
    const imageLibrary = await runtime(page, {
      type: "image.connections.read",
    });
    expect(JSON.stringify(imageLibrary)).not.toContain("test-image-key");
    await page.getByLabel("图片描述").fill("雾中的灯塔");
    await page.getByRole("button", { name: "生成一张图" }).click();
    await expect.poll(() => requests.length).toBe(1);
    await page.reload();
    await expect(page.getByText("正在生成图片…")).toBeVisible();
    release.resolve();
    const image = page.getByRole("img", { name: "雾中的灯塔" });
    await expect(image).toBeVisible();
    await expect
      .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
      .toBe(2);
    const src = await image.getAttribute("src");
    expect(src).toMatch(/^\/api\/runtime\/v1\/images\//u);
    const asset = await page.request.get(src!);
    expect(asset.headers()["content-type"]).toContain("image/png");
    expect((await asset.body()).toString("base64")).toBe(png);
    await page.reload();
    await expect(image).toBeVisible();
    await expect(page.getByLabel("图片描述")).toHaveValue("雾中的灯塔");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "/proxy/v1/images/generations",
      key: "Bearer test-image-key",
      body: { prompt: "雾中的灯塔", model: "gpt-image-2" },
    });
    expect(requests[0]!.body).not.toHaveProperty("response_format");
    expect(await runtime(page, { type: "model.read" })).toEqual(textLibrary);
  } finally {
    release.resolve();
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
  }
});

test("an unknown billed outcome survives reload until the user explicitly generates again", async ({
  page,
}) => {
  let submissions = 0;
  const provider = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      submissions++;
      response.writeHead(submissions === 1 ? 503 : 200, {
        "content-type": "application/json",
      });
      response.end(
        JSON.stringify(submissions === 1 ? {} : { data: [{ b64_json: png }] }),
      );
    });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  try {
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test endpoint");
    await runtime(page, { type: "preferences.save", locale: "en" });
    await runtime(page, {
      type: "image.connections.save",
      connection: {
        name: "Recovery test",
        provider: "openai_images",
        model: "image-test",
        apiKey: "test-only",
        baseUrl: "http://127.0.0.1:" + address.port + "/v1",
      },
    });
    await page.goto("/#/models/images");
    await page.getByLabel("Image description").fill("A small lake");
    await page.getByRole("button", { name: "Generate one image" }).click();
    const warning = page.getByText(
      "The provider may have accepted the request. Generating again may incur another charge.",
      { exact: true },
    );
    await expect(warning).toBeVisible();
    await expect(warning.locator("..")).toHaveCSS(
      "background-color",
      "rgb(250, 242, 223)",
    );
    await expect(
      page
        .getByRole("region", { name: "Try image generation" })
        .getByRole("alert"),
    ).toHaveText(
      "The image service returned HTTP 503. The generation outcome is unknown.",
    );
    await page.reload();
    await expect(warning).toBeVisible();
    expect(submissions).toBe(1);
    await page.getByRole("button", { name: "Generate a new image" }).click();
    await expect(page.getByRole("img", { name: "A small lake" })).toBeVisible();
    await expect(page.locator(".image-result .feedback-message")).toHaveCSS(
      "background-color",
      "rgb(234, 244, 236)",
    );
    expect(submissions).toBe(2);
  } finally {
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
  }
});
