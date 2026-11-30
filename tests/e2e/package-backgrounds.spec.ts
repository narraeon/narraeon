import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import type { BackgroundImageView } from "../../src/protocol/backgrounds.ts";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import { v1Protocol, type V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "package-backgrounds" });

const uploaded =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";
const generated =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC";

async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

test("a player chooses between authored backgrounds in an independently imported world", async ({
  page,
}) => {
  const drafts: string[] = [];
  const draws: string[] = [];
  const drawing = Promise.withResolvers<void>();
  const suggestion = "暮色里潮湿的石板路，两旁的灯映在水面，中央平静。";
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => {
      body += part;
    });
    request.on("end", () => {
      if (request.url === "/v1/chat/completions") {
        drafts.push(body);
        const chunk = {
          choices: [{ delta: { content: suggestion }, finish_reason: "stop" }],
        };
        response
          .writeHead(200, { "content-type": "text/event-stream" })
          .end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
      } else if (request.url === "/v1/images/generations") {
        draws.push(body);
        void drawing.promise.then(() => {
          response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ data: [{ b64_json: generated }] }));
        });
      } else response.writeHead(404).end();
    });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  try {
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("Image provider did not start");
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    await rpc(page, { type: "preferences.save", locale: "zh-CN" });
    const textConnection = {
      name: "Package writer",
      provider: "chat_completions",
      presetId: "custom",
      baseUrl,
      modelId: "package-writer",
      apiKey: "local-text-test",
      contextWindowTokens: 64_000,
      maxOutputTokens: 4_096,
    } as const;
    const library = await rpc<ModelConnectionLibraryView>(page, {
      type: "model.save",
      connection: textConnection,
    });
    const packageWriter = library.activeConnectionId!;
    await rpc(page, {
      type: "model.save",
      connection: {
        ...textConnection,
        name: "Workspace writer",
        modelId: "workspace-writer",
      },
    });
    const pack = await rpc<{ localId: string }>(page, {
      type: "content.create-sample",
      locale: "zh-CN",
    });
    await rpc(page, {
      type: "object-preferences.set",
      target: { kind: "package", id: pack.localId },
      change: { kind: "connection", id: packageWriter },
    });
    await rpc(page, {
      type: "image.connections.save",
      connection: {
        name: "Background test",
        provider: "openai_images",
        baseUrl,
        model: "image-test",
        apiKey: "local-image-test",
      },
    });
    await page.goto("/#/content/" + pack.localId);
    const openGallery = page.getByRole("button", {
      name: "游玩背景",
      exact: true,
    });
    await openGallery.click();
    const gallery = page.getByRole("dialog", { name: "游玩背景" });
    await gallery.getByLabel("从本机上传图片").setInputFiles({
      name: "近岸.png",
      mimeType: "image/png",
      buffer: Buffer.from(uploaded, "base64"),
    });
    await gallery.getByLabel("背景名称").fill("近岸");
    await gallery
      .getByRole("button", { name: "加入内容包", exact: true })
      .click();
    await expect(
      gallery.getByRole("img", { name: "近岸", exact: true }),
    ).toBeVisible();
    await gallery.getByRole("button", { name: "用文字模型拟写描述" }).click();
    const prompt = gallery.getByRole("textbox", {
      name: "图片描述",
      exact: true,
    });
    await expect(prompt).toHaveValue(suggestion);
    expect(drafts).toHaveLength(1);
    expect(JSON.parse(drafts[0]!) as { model: string }).toMatchObject({
      model: "package-writer",
    });
    expect(drafts[0]).toContain("灯下的空瓷碟");
    expect(drafts[0]).toContain("先擦擦雨吧");
    expect(drafts[0]).not.toContain(uploaded);
    expect(draws).toHaveLength(0);
    const edited = suggestion + " 远处有一座灯塔。";
    await prompt.fill(edited);
    await gallery
      .getByRole("button", { name: "生成一张图", exact: true })
      .click();
    await expect.poll(() => draws.length).toBe(1);
    await page.reload();
    await openGallery.click();
    await expect(prompt).toHaveValue(edited);
    drawing.resolve();
    const name = gallery.getByLabel("背景名称", { exact: true });
    await name.fill("灯塔");
    await gallery
      .getByRole("button", { name: "加入内容包", exact: true })
      .click();
    await expect(
      gallery.getByRole("img", { name: "灯塔", exact: true }),
    ).toBeVisible();
    await expect(
      gallery.getByRole("img", { name: "近岸", exact: true }),
    ).toBeVisible();
    expect(draws).toHaveLength(1);
    expect(JSON.parse(draws[0]!) as { prompt: string }).toMatchObject({
      prompt: edited,
    });
    await page.reload();
    await openGallery.click();
    await expect(
      gallery.getByRole("img", { name: "灯塔", exact: true }),
    ).toBeVisible();
    const exported = await rpc<{ base64: string }>(page, {
      type: "content.export",
      packageId: pack.localId,
    });
    const imported = await rpc<{ localId: string }>(page, {
      type: "content.import",
      archiveBase64: exported.base64,
      title: "导入的旅店",
    });
    const newWorld = () =>
      rpc<{ world: { worldId: string } }>(page, {
        type: "world.create",
        packageId: imported.localId,
        operationId: crypto.randomUUID(),
      });
    const first = (await newWorld()).world.worldId;
    const second = (await newWorld()).world.worldId;
    const images = await rpc<BackgroundImageView[]>(page, {
      type: "world.backgrounds.list",
      worldId: first,
    });
    expect(images.map((i) => i.title).sort()).toEqual(["灯塔", "近岸"].sort());
    const { id: removeId } = images[0]!;
    await rpc(page, {
      type: "content.backgrounds.remove",
      packageId: imported.localId,
      id: removeId,
    });
    const defaultImage = images[0]!;
    const chosen = images[1]!;
    const visible = page.locator(
      'img[aria-hidden="true"][src*="/backgrounds/world/"]',
    );
    const reading = page.getByRole("button", { name: "阅读设置", exact: true });
    const choice = page.getByLabel("游玩背景", { exact: true });
    await page.goto("/#/world/" + first);
    await expect(visible).toHaveAttribute("src", defaultImage.assetUrl);
    await reading.click();
    await choice.selectOption({ label: chosen.title });
    await expect(visible).toHaveAttribute("src", chosen.assetUrl);
    await visible.evaluate((image: HTMLImageElement) => image.decode());
    await page.reload();
    await expect(visible).toHaveAttribute("src", chosen.assetUrl);
    const asset = await page.request.get(chosen.assetUrl);
    expect((await asset.body()).toString("base64")).toBe(
      chosen.title === "灯塔" ? generated : uploaded,
    );
    await page.goto("/#/world/" + second);
    await expect(visible).toHaveAttribute(
      "src",
      defaultImage.assetUrl.replace(first, second),
    );
    await reading.click();
    await expect(choice).toHaveValue(defaultImage.id);
    await choice.selectOption({ label: "无背景" });
    await expect(visible).toHaveCount(0);
    await page.reload();
    await reading.click();
    await expect(choice).toHaveValue("");
    await expect(visible).toHaveCount(0);
    await page.goto("/#/world/" + first);
    await expect(visible).toHaveAttribute("src", chosen.assetUrl);
    expect(draws).toHaveLength(1);
    expect(drafts).toHaveLength(1);
  } finally {
    drawing.resolve();
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
  }
});
