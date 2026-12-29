import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import type { MediaLibraryView } from "../../src/protocol/media.ts";
import type { ContentTreeFile } from "../../src/protocol/v1.ts";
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
          choices: [
            {
              delta: {
                content: JSON.stringify({
                  prompt: suggestion,
                  title: "灯塔",
                  description: "暮色港湾",
                }),
              },
              finish_reason: "stop",
            },
          ],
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
      activate: true,
      connection: textConnection,
    });
    const packageWriter = library.activeConnectionId!;
    await rpc(page, {
      type: "model.save",
      activate: true,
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
    // Keep the inn's authored opening for the prompt and start with an empty gallery.
    for (const { id } of await rpc<BackgroundImageView[]>(page, {
      type: "content.backgrounds.list",
      packageId: pack.localId,
    }))
      await rpc(page, {
        type: "content.backgrounds.remove",
        packageId: pack.localId,
        id,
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
      name: "图片库",
      exact: true,
    });
    await openGallery.click();
    const gallery = page.getByRole("dialog", { name: "图片库" });
    await gallery
      .getByRole("button", { name: "从本机上传图片", exact: true })
      .click();
    await gallery.getByLabel("从本机上传图片").setInputFiles({
      name: "近岸.png",
      mimeType: "image/png",
      buffer: Buffer.from(uploaded, "base64"),
    });
    await gallery.getByLabel("图片名称").fill("近岸");
    await gallery
      .getByRole("button", { name: "加入图片库", exact: true })
      .click();
    await expect(
      gallery.getByRole("img", { name: "近岸", exact: true }),
    ).toBeVisible();
    await gallery
      .getByRole("button", { name: "视觉画风", exact: true })
      .click();
    await gallery.getByLabel("视觉画风说明").fill("雾夜水彩");
    await gallery.getByRole("button", { name: "保存", exact: true }).click();
    await gallery
      .getByRole("button", { name: "生成图片", exact: true })
      .click();
    await gallery.getByRole("button", { name: "用文字模型拟写描述" }).click();
    const prompt = gallery.getByRole("textbox", {
      name: "图片描述",
      exact: true,
    });
    await expect(prompt).toHaveValue(suggestion);
    await expect(gallery.getByLabel("图片名称", { exact: true })).toHaveValue(
      "灯塔",
    );
    await expect(gallery.getByLabel("画面说明（可选）")).toHaveValue(
      "暮色港湾",
    );
    expect(drafts).toHaveLength(1);
    expect(JSON.parse(drafts[0]!) as { model: string }).toMatchObject({
      model: "package-writer",
    });
    expect(drafts[0]).toContain("雾夜水彩");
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
    drawing.resolve();
    await expect(
      gallery.getByRole("img", { name: "灯塔", exact: true }),
    ).toBeVisible();
    await expect(
      gallery.getByRole("img", { name: "近岸", exact: true }),
    ).toBeVisible();
    expect(draws).toHaveLength(1);
    expect(JSON.parse(draws[0]!) as { prompt: string }).toMatchObject({
      prompt: edited + "\n\n视觉画风说明: 雾夜水彩",
    });
    await page.reload();
    await openGallery.click();
    await expect(
      gallery.getByRole("img", { name: "灯塔", exact: true }),
    ).toBeVisible();
    await gallery.getByRole("button", { name: "关闭", exact: true }).click();
    const saved = await rpc<MediaLibraryView>(page, {
      type: "media.list",
      owner: { kind: "package", id: pack.localId },
    });
    const fallbackRef = saved.assets.find(
      (asset) => !asset.retired && asset.title === "近岸",
    )!.ref;
    const tree = await rpc<{ files: ContentTreeFile[]; treeRevision: string }>(
      page,
      { type: "content.read", packageId: pack.localId },
    );
    await rpc(page, {
      type: "content.replace",
      packageId: pack.localId,
      baseTreeRevision: tree.treeRevision,
      files: tree.files.map((file) =>
        file.path === "control/player-views.yaml"
          ? {
              ...file,
              contents:
                file.contents.trimEnd() +
                '\nimages:\n  background:\n    fallback: "@' +
                fallbackRef +
                '"\n',
            }
          : file,
      ),
    });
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
    const worldGallery = await rpc<MediaLibraryView>(page, {
      type: "media.list",
      owner: { kind: "world", id: first },
    });
    const images = worldGallery.assets.filter((asset) => !asset.retired);
    expect(images.map((i) => i.title).sort()).toEqual(["灯塔", "近岸"].sort());
    const defaultImage = images.find((asset) => asset.title === "近岸")!;
    const chosen = images.find((asset) => asset.title === "灯塔")!;
    if (defaultImage.state !== "ready" || chosen.state !== "ready")
      throw new Error("Expected completed gallery images");
    await rpc(page, {
      type: "media.update",
      owner: { kind: "package", id: imported.localId },
      id: defaultImage.id,
      retired: true,
    });
    const visible = page.locator(
      'img[aria-hidden="true"][src*="/media/world/"]',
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
    await page.route("**/api/runtime/v1", async (route) => {
      const body = route.request().postDataJSON() as {
        request?: { type?: string };
      } | null;
      if (body?.request?.type === "media.list") await route.abort();
      else await route.continue();
    });
    await page.reload();
    await reading.click();
    await expect(
      page.getByText("背景列表未能载入。", { exact: true }),
    ).toBeVisible();
    await expect(visible).toHaveCount(0);
    await expect(choice).toHaveValue(chosen.id);
    await page.unroute("**/api/runtime/v1");
    await page
      .getByRole("button", { name: "重新加载背景", exact: true })
      .click();
    await expect(visible).toHaveAttribute("src", chosen.assetUrl);
    await page
      .getByRole("button", { name: "查看背景原图", exact: true })
      .click();
    const lightbox = page.getByRole("dialog", { name: "灯塔" });
    await expect(lightbox).toBeVisible();
    await expect(lightbox).not.toContainText("暮色港湾");
    await lightbox.getByRole("button", { name: "关闭" }).click();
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
    await expect(choice).toHaveValue("__automatic__");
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

test("the image and the paper behind the words can be faded independently in each world", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const pack = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const createWorld = async () =>
    (
      await rpc<{ world: { worldId: string } }>(page, {
        type: "world.create",
        packageId: pack.localId,
        operationId: crypto.randomUUID(),
      })
    ).world.worldId;
  const empty = await createWorld();
  const settings = page.getByRole("button", { name: "阅读设置", exact: true });
  const images = page.getByRole("combobox", { name: "游玩背景" });
  const image = page.getByRole("slider", { name: "背景图浓度" });
  const paper = page.getByRole("slider", { name: "阅读底色浓度" });
  await page.goto("/#/world/" + empty);
  await settings.click();
  await expect(images).toHaveCount(0);
  await expect(image).toHaveCount(0);
  await expect(paper).toHaveCount(0);

  for (const [title, base64] of [
    ["A", uploaded],
    ["B", generated],
  ] as const)
    await rpc(page, {
      type: "content.backgrounds.add",
      packageId: pack.localId,
      title,
      source: { kind: "upload", base64 },
    });
  const first = await createWorld();
  const other = await createWorld();
  async function enter(worldId: string) {
    await page.goto("/#/world/" + worldId);
    const artwork = page.locator(
      'img[src*="/backgrounds/world/' + worldId + '/"]',
    );
    await artwork.evaluate((element: HTMLImageElement) => element.decode());
    await settings.click();
  }
  await enter(first);
  await expect(image).toBeVisible();
  const defaultImage = await image.inputValue();
  const defaultPaper = await paper.inputValue();
  for (const value of [defaultImage, defaultPaper]) {
    expect(Number(value)).toBeGreaterThan(0);
    expect(Number(value)).toBeLessThan(100);
  }

  // Sample one patch of the actual picture and another inside the reading column.
  const column = (await page.locator(".world-story-column").boundingBox())!;
  const reader = (await page
    .getByRole("region", { name: "世界游玩" })
    .boundingBox())!;
  const patch = (x: number) =>
    page.screenshot({
      clip: {
        x: Math.round(x),
        y: Math.round(column.y + 30),
        width: 8,
        height: 8,
      },
      animations: "disabled",
    });
  const outside = reader.x + 12;
  const inside = column.x + column.width / 3;
  await paper.press("Home");
  await image.press("Home");
  const storyText = page
    .getByRole("article", { name: "故事时间线" })
    .locator("p")
    .first();
  expect(
    await storyText.evaluate((element) => {
      for (
        let parent: Element | null = element;
        parent;
        parent = parent.parentElement
      )
        if (Number(getComputedStyle(parent).opacity) < 1) return false;
      return true;
    }),
  ).toBe(true);
  const faded = await patch(outside);

  // Keep the mouse down until the new pixels are visible.
  const track = (await image.boundingBox())!;
  await page.mouse.move(track.x + 1, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2, {
    steps: 6,
  });
  await expect
    .poll(async () => Number(await image.inputValue()))
    .toBeGreaterThan(0);
  expect(await patch(outside)).not.toEqual(faded);
  await page.mouse.up();
  await image.press("End");
  await expect(image).toHaveValue("100");
  const original = await patch(outside);
  const behindWords = await patch(inside);
  await paper.press("End");
  await expect(paper).toHaveValue("100");
  expect(await patch(inside)).not.toEqual(behindWords);
  expect(await patch(outside)).toEqual(original);

  await paper.press("ArrowLeft");
  await expect(paper).toHaveValue("99");
  await images.selectOption({ label: "B" });
  await images.selectOption({ label: "无背景" });
  await expect(image).toHaveCount(0);
  await expect(paper).toHaveCount(0);
  await images.selectOption({ label: "B" });
  await expect(image).toHaveValue("100");
  await expect(paper).toHaveValue("99");
  await page.reload();
  await settings.click();
  await expect(images.locator("option:checked")).toHaveText("B");
  await expect(image).toHaveValue("100");
  await expect(paper).toHaveValue("99");
  await enter(other);
  await expect(image).toHaveValue(defaultImage);
  await expect(paper).toHaveValue(defaultPaper);
  await enter(first);
  await page.getByRole("button", { name: "恢复默认", exact: true }).click();
  await expect(images.locator("option:checked")).toHaveText("自动跟随");
  await page.reload();
  await settings.click();
  await expect(image).toHaveValue(defaultImage);
  await expect(paper).toHaveValue(defaultPaper);
  await settings.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await settings.click();
  await expect(image).toBeInViewport();
  await expect(paper).toBeInViewport();
  const panel = page.getByRole("complementary", { name: "阅读设置" });
  const firstParagraph = (await storyText.boundingBox())!;
  expect((await panel.boundingBox())!.y).toBeGreaterThan(
    firstParagraph.y + firstParagraph.height,
  );
  await rpc(page, { type: "preferences.save", locale: "en" });
  await page.reload();
  await page
    .getByRole("button", { name: "Reading settings", exact: true })
    .click();
  await expect(
    page.getByRole("slider", { name: "Image opacity", exact: true }),
  ).toHaveValue(defaultImage);
  await expect(
    page.getByRole("slider", { name: "Reading backdrop opacity", exact: true }),
  ).toHaveValue(defaultPaper);
});

test("the chosen scenery continues behind the world header and around the action input", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  // Include the setup notice a player sees before connecting a model.
  const { activeConnectionId, connections } =
    await rpc<ModelConnectionLibraryView>(page, { type: "model.read" });
  for (const { id } of connections) {
    if (id !== activeConnectionId)
      await rpc(page, { type: "model.delete", connectionId: id });
  }
  if (activeConnectionId)
    await rpc(page, { type: "model.delete", connectionId: activeConnectionId });
  const pack = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  for (const [title, base64] of [
    ["A", uploaded],
    ["B", generated],
  ] as const) {
    await rpc(page, {
      type: "content.backgrounds.add",
      packageId: pack.localId,
      title,
      source: { kind: "upload", base64 },
    });
  }
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: pack.localId,
    operationId: crypto.randomUUID(),
  });
  await page.goto("/#/world/" + world.worldId);
  const settings = page.getByRole("button", { name: "阅读设置", exact: true });
  const picker = page.getByRole("combobox", { name: "游玩背景" });
  const close = page
    .getByRole("complementary", { name: "阅读设置" })
    .getByRole("button", { name: "关闭", exact: true });
  const image = page.locator('img[src*="/backgrounds/world/"]');
  const opacity = page.getByRole("slider", { name: "背景图浓度" });
  for (const viewport of [
    { width: 1240, height: 820 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await settings.click();
    await picker.selectOption({ label: "A" });
    await opacity.press("End");
    await close.click();
    await image.evaluate((element: HTMLImageElement) => element.decode());
    const dock = (await page.locator(".world-composer-dock").boundingBox())!;
    const setupNotice = (await page
      .locator(".model-required-callout")
      .boundingBox())!;
    const middle = Math.floor(dock.y + dock.height / 2);
    const points = [
      { x: 2, y: middle },
      { x: viewport.width - 5, y: middle },
      { x: Math.floor(viewport.width / 2), y: viewport.height - 3 },
      { x: Math.floor(setupNotice.x + 10), y: Math.floor(setupNotice.y + 3) },
    ];
    const sample = async () => {
      const header = (await page
        .locator(".world-reader-header")
        .boundingBox())!;
      const headerEdge = { x: 2, y: Math.floor(header.y + header.height / 2) };
      return Promise.all(
        [...points, headerEdge].map((point) =>
          page.screenshot({ clip: { ...point, width: 3, height: 3 } }),
        ),
      );
    };
    const first = await sample();
    await settings.click();
    await picker.selectOption({ label: "B" });
    await close.click();
    await image.evaluate((element: HTMLImageElement) => element.decode());
    const second = await sample();
    await settings.click();
    await opacity.press("Home");
    await close.click();
    const hidden = await sample();
    for (const [index, label] of [
      "left",
      "right",
      "bottom",
      "model setup notice",
      "header",
    ].entries()) {
      const location = `${viewport.width}px ${label}`;
      expect(second[index], location).not.toEqual(first[index]);
      expect(hidden[index], location).not.toEqual(second[index]);
    }
  }
});
