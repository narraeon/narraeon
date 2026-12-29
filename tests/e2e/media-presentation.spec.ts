import { expect, type Page } from "@playwright/test";
import type { MediaAssetView } from "../../src/protocol/media.ts";
import type { ContentTreeFile, V1Request } from "../../src/protocol/v1.ts";
import { v1Protocol } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";
test.use({ runtimeScope: "media-presentation", actionTimeout: 8_000 });

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";
async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}
test("explicit images follow the actual scene and use secure one-hop portraits, with no narrow layout obstruction", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const owner = { kind: "package", id: localId } as const;
  const images: MediaAssetView[] = [];
  for (let index = 0; index < 6; index++) {
    const image = await rpc<MediaAssetView>(page, {
      type: "media.add",
      owner,
      title: "图 " + index,
      description: "PRIVATE ASSET DESCRIPTION " + index,
      ref: "picture-" + index,
      source: { kind: "upload", base64: png },
    });
    images.push(image);
  }
  await rpc(page, {
    type: "media.update",
    owner,
    id: images[0]!.id,
    focalPoint: { x: 0.2, y: 0.7 },
  });
  const doc = (ref: string, body: string) => ({
    path: "world/" + ref + ".yaml",
    contents: `$document:
  id: doc.${ref}
  ref: ${ref}
  title: PRIVATE TITLE
  summary: PRIVATE SUMMARY
  aliases: []
${body}\n`,
  });
  const config = `format: narraeon.player-views/v1
views: []
images:
  background:
    scene: { path: [场景图] }
    location: { path: [地点], image: [场景图] }
    fallback: "@picture-5"
  portraits:
    path: [在场人物]
    image: [肖像]
    label: [公开称呼]
`;
  let libraryRequests = 0;
  page.on("request", (request) => {
    if (
      request.method() !== "POST" ||
      !request.url().endsWith("/api/runtime/v1")
    )
      return;
    const data = request.postDataJSON() as {
      request?: { type?: string };
    } | null;
    if (data?.request?.type === "media.list") libraryRequests++;
  });
  for (const count of [0, 1, 4, 6]) {
    const pack = await rpc<{ files: ContentTreeFile[]; treeRevision: string }>(
      page,
      { type: "content.read", packageId: localId },
    );
    const result = await rpc<{ status: string }>(page, {
      type: "content.replace",
      packageId: localId,
      baseTreeRevision: pack.treeRevision,
      files: [
        { path: "opening.md", contents: "故事开场，不受视觉影响。" },
        doc(
          "custom-scene",
          `场景图: ${count === 4 ? "null" : "{ $ref: " + images[0]!.id + " }"}
背景: 不应读取为视觉背景
地点: { $ref: doc.place }
在场人物: [${Array.from(
            { length: count },
            (_, index) => `{ $ref: doc.person-${index} }`,
          )
            .concat('"未登记路人"')
            .join(", ")}]`,
        ),
        doc("place", "场景图: { $ref: " + images[1]!.id + " }"),
        ...Array.from({ length: count }, (_, index) =>
          doc(
            "person-" + index,
            `公开称呼: 人物${index}
肖像: { $ref: ${images[index]!.id} }
秘密: STRICTLY PRIVATE CHARACTER ${index}
`,
          ),
        ),
        {
          path: "control/frame.yaml",
          contents: `format: narraeon.world-frame/v1
bindings: { currentSituation: "@custom-scene" }
instructions: []
context:
  - slot: { kind: current_situation }
  - slot: { kind: additional_materials }
`,
        },
        { path: "control/player-views.yaml", contents: config },
      ],
    });
    expect(result.status, JSON.stringify(result)).not.toBe("needs_repair");
    const { world } = await rpc<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId: localId,
      operationId: crypto.randomUUID(),
    });
    const view = await rpc<{
      playerViews: {
        images: {
          portraits: unknown[];
          background?: { id: string; assetUrl: string };
        };
      };
    }>(page, { type: "world.read", worldId: world.worldId });
    expect(view.playerViews.images.portraits).toHaveLength(count);
    const serialized = JSON.stringify(view.playerViews.images);
    expect(serialized).not.toContain("STRICTLY PRIVATE CHARACTER");
    expect(serialized).not.toContain("PRIVATE ASSET DESCRIPTION");
    expect(serialized).not.toContain("PRIVATE TITLE");
    const initialLibraryRequests = libraryRequests;
    const expected = images[count === 4 ? 1 : 0]!.id;
    expect(view.playerViews.images.background?.id).toBe(expected);
    for (const width of [1240, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await page.goto("/#/world/" + world.worldId);
      const backdrop = page.locator(
        'img[aria-hidden="true"][src*="/media/world/"]',
      );
      await expect(backdrop).toHaveAttribute(
        "src",
        view.playerViews.images.background!.assetUrl,
      );
      expect(libraryRequests).toBe(initialLibraryRequests);
      expect(
        await backdrop.evaluate(
          (image) => getComputedStyle(image).pointerEvents,
        ),
      ).toBe("none");
      if (count !== 4)
        expect(
          await backdrop.evaluate(
            (image) => getComputedStyle(image).objectPosition,
          ),
        ).toBe("20% 70%");
      const railButton = page.getByRole("button", {
        name: "此刻",
        exact: true,
      });
      // Resizing an already-open world preserves the desktop rail as a mobile
      // overlay. Close it before interacting with the header strip.
      if (
        ((await railButton.getAttribute("aria-pressed")) === "true") !==
        width > 640
      )
        await railButton.click();
      const region = page.getByRole("region", { name: "在场人物图片" });
      if (count === 0) {
        await expect(region).toHaveCount(0);
        continue;
      }
      await expect(region).toBeVisible();
      if (count > 4 && width > 640)
        await region.getByRole("button", { name: /在场人物图片/ }).click();
      await expect(region.locator("button img")).toHaveCount(count);
      const layout = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        viewport: innerWidth,
        story: document
          .querySelector(".world-reader-scroll")!
          .getBoundingClientRect().width,
      }));
      expect(layout.scroll).toBeLessThanOrEqual(layout.viewport);
      expect(layout.story).toBeGreaterThan(200);
      await region
        .locator("button")
        .filter({ has: page.locator("img") })
        .first()
        .click();
      const dialog = page.getByRole("dialog", { name: "人物0" });
      await expect(dialog).toBeVisible();
      await expect(dialog).not.toContainText("PRIVATE ASSET DESCRIPTION");
      await dialog.getByRole("button", { name: "关闭" }).click();
      await expect(dialog).toHaveCount(0);
    }
  }
});

test("document image picker writes a valid durable reference only through the existing save action", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const image = await rpc<MediaAssetView>(page, {
    type: "media.add",
    owner: { kind: "package", id: localId },
    title: "外景",
    ref: "outdoor-image",
    source: { kind: "upload", base64: png },
  });
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto("/#/content/" + localId);
  const nav = page.getByRole("navigation", { name: "设定完善工具" });
  await nav.getByRole("button", { name: "编辑", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "内容包文件编辑" });
  const sourcePath = "world/current-situation.yaml";
  await panel
    .getByRole("button", { name: "打开 " + sourcePath, exact: true })
    .click();
  const source = panel.getByLabel("编辑 " + sourcePath, { exact: true });
  await panel.getByText("绑定图片", { exact: true }).click();
  await panel.getByLabel("图片字段（已有或新建）").fill("场景图");
  await panel
    .getByRole("button", { name: "选择或添加图片", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "选择图片" });
  await picker.getByRole("button", { name: "选用", exact: true }).click();
  await expect(source).toHaveValue(
    new RegExp("场景图:[\\s\\S]*\\$ref: " + image.id),
  );
  const pending = await rpc<{ files: ContentTreeFile[] }>(page, {
    type: "content.read",
    packageId: localId,
  });
  expect(
    pending.files.find((file) => file.path === sourcePath)?.contents,
  ).not.toContain(image.id);
  await panel.getByRole("button", { name: "整批保存", exact: true }).click();
  await expect
    .poll(async () => {
      const saved = await rpc<{ files: ContentTreeFile[]; status: string }>(
        page,
        { type: "content.read", packageId: localId },
      );
      return saved.files.find((file) => file.path === sourcePath)?.contents;
    })
    .toContain(image.id);
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  expect(world.worldId).toBeTruthy();
});

test("optional browser WebP conversion retains dimensions, and GIF uploads preserve exact bytes", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  await page.goto("/#/content/" + localId);
  await page.getByRole("button", { name: "图片库", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "图片库" });
  const input = gallery.getByLabel("从本机上传图片");
  const localUpload = async (
    name: string,
    mimeType: string,
    buffer: Buffer,
  ) => {
    await gallery
      .getByRole("button", { name: "从本机上传图片", exact: true })
      .click();
    await input.setInputFiles({ name, mimeType, buffer });
  };
  const pngData = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 160;
    const ctx = canvas.getContext("2d")!;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    let seed = 1234;
    for (let index = 0; index < pixels.data.length; index += 4) {
      for (let channel = 0; channel < 3; channel++) {
        seed = (1664525 * seed + 1013904223) >>> 0;
        pixels.data[index + channel] = seed >>> 24;
      }
      pixels.data[index + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await localUpload(
    "Original.png",
    "image/png",
    Buffer.from(pngData, "base64"),
  );
  await gallery.getByRole("checkbox", { name: /高画质 WebP/ }).check();
  await gallery
    .getByRole("button", { name: "加入图片库", exact: true })
    .click();
  await expect(
    gallery.getByRole("img", { name: "Original", exact: true }),
  ).toBeVisible();
  const owner = { kind: "package", id: localId } as const;
  const first = await rpc<{ assets: MediaAssetView[] }>(page, {
    type: "media.list",
    owner,
  });
  expect(first.assets[0]).toMatchObject({
    mediaType: "image/webp",
    width: 320,
    height: 160,
  });
  // Two frames, duplicated with independent image data, must never enter the
  // optional single-frame WebP conversion path.
  const one = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );
  const gif = Buffer.concat([
    one.subarray(0, -1),
    one.subarray(19, -1),
    Buffer.from([0x3b]),
  ]);
  await localUpload("Animation.gif", "image/gif", gif);
  await expect(
    gallery.getByRole("checkbox", { name: /高画质 WebP/ }),
  ).toHaveCount(0);
  await gallery
    .getByRole("button", { name: "加入图片库", exact: true })
    .click();
  await expect(
    gallery.getByRole("img", { name: "Animation", exact: true }),
  ).toBeVisible();
  const second = await rpc<{ assets: MediaAssetView[] }>(page, {
    type: "media.list",
    owner,
  });
  const animation = second.assets.find((image) => image.title === "Animation")!;
  expect(animation.mediaType).toBe("image/gif");
  if (animation.state !== "ready")
    throw new Error("Expected uploaded animation");
  expect(await (await page.request.get(animation.assetUrl)).body()).toEqual(
    gif,
  );

  // A mislabeled animated GIF must never run the PNG-to-WebP encoder.
  await localUpload("Mislabeled.png", "image/png", gif);
  await gallery.getByRole("checkbox", { name: /高画质 WebP/ }).check();
  await gallery
    .getByRole("button", { name: "加入图片库", exact: true })
    .click();
  await expect(
    gallery.getByRole("img", { name: "Mislabeled", exact: true }),
  ).toBeVisible();
  const afterSpoof = await rpc<{ assets: MediaAssetView[] }>(page, {
    type: "media.list",
    owner,
  });
  const spoof = afterSpoof.assets.find((image) => image.title === "Mislabeled");
  if (spoof?.state !== "ready")
    throw new Error("Expected uploaded original GIF");
  expect(spoof.mediaType).toBe("image/gif");
  expect(await (await page.request.get(spoof.assetUrl)).body()).toEqual(gif);

  await page.evaluate(() =>
    Object.defineProperty(window, "createImageBitmap", {
      value: undefined,
      configurable: true,
    }),
  );
  await localUpload(
    "WithoutConverter.png",
    "image/png",
    Buffer.from(pngData, "base64"),
  );
  await gallery.getByRole("checkbox", { name: /高画质 WebP/ }).check();
  await gallery
    .getByRole("button", { name: "加入图片库", exact: true })
    .click();
  await expect(
    gallery.getByRole("img", { name: "WithoutConverter", exact: true }),
  ).toBeVisible();
  const final = await rpc<{ assets: MediaAssetView[] }>(page, {
    type: "media.list",
    owner,
  });
  const fallback = final.assets.find(
    (image) => image.title === "WithoutConverter",
  );
  if (fallback?.state !== "ready") throw new Error("Expected original PNG");
  expect(await (await page.request.get(fallback.assetUrl)).body()).toEqual(
    Buffer.from(pngData, "base64"),
  );
});

test("image selector diagnostics agree in the author editor, draft preview and committed world", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const pack = await rpc<{ files: ContentTreeFile[]; treeRevision: string }>(
    page,
    { type: "content.read", packageId: localId },
  );
  const source = `format: narraeon.player-views/v1
views: []
images:
  background:
    scene: { path: [missing-scene-image] }
`;
  const files = [
    ...pack.files.filter(({ path }) => path !== "control/player-views.yaml"),
    { path: "control/player-views.yaml", contents: source },
  ];
  const replaced = await rpc<{ status: string }>(page, {
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: pack.treeRevision,
    files,
  });
  expect(replaced.status).not.toBe("needs_repair");
  const message = "Image selector could not be read: missing-scene-image";
  const preview = await rpc<{
    playerViews: { images: { diagnostics: string[] } };
  }>(page, {
    type: "player-view.preview",
    target: { kind: "package", id: localId },
    files,
  });
  expect(preview.playerViews.images.diagnostics).toContain(message);
  await page.goto("/#/content/" + localId);
  const nav = page.getByRole("navigation", { name: "设定完善工具" });
  await nav.getByRole("button", { name: "编辑", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "内容包文件编辑" });
  await panel
    .getByRole("button", {
      name: "打开 control/player-views.yaml",
      exact: true,
    })
    .click();
  await expect(
    panel.getByRole("alert").filter({ hasText: message }),
  ).toBeVisible();
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  const view = await rpc<{
    playerViews: { images: { diagnostics: string[] } };
  }>(page, { type: "world.read", worldId: world.worldId });
  expect(view.playerViews.images.diagnostics).toContain(message);
});

test("one planned image is selectable before bytes and fills every public projection in place", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const owner = { kind: "package", id: localId } as const;
  const planned = await rpc<MediaAssetView>(page, {
    type: "media.propose",
    owner,
    ref: "pending-scene",
    title: "未来风景",
    prompt: "绘制湖畔",
    description: "PRIVATE DESCRIPTION",
  });
  expect(planned.state).toBe("planned");
  expect(planned.assetUrl).toBeUndefined();
  const { files, treeRevision } = await rpc<{
    files: ContentTreeFile[];
    treeRevision: string;
  }>(page, { type: "content.read", packageId: localId });
  const path = "world/current-situation.yaml";
  await page.goto("/#/content/" + localId);
  await page
    .getByRole("navigation", { name: "设定完善工具" })
    .getByRole("button", { name: "编辑", exact: true })
    .click();
  const panel = page.getByRole("complementary", { name: "内容包文件编辑" });
  await panel
    .getByRole("button", { name: "打开 " + path, exact: true })
    .click();
  await panel.getByText("绑定图片", { exact: true }).click();
  await panel.getByLabel("图片字段（已有或新建）").fill("场景图");
  await panel
    .getByRole("button", { name: "选择或添加图片", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "选择图片" });
  await expect(picker.getByText("待生成", { exact: true })).toBeVisible();
  await picker.getByRole("button", { name: "选用", exact: true }).click();
  await expect(panel.getByLabel("编辑 " + path, { exact: true })).toHaveValue(
    new RegExp(planned.id),
  );
  await panel.getByRole("button", { name: "整批保存", exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await rpc<{ files: ContentTreeFile[] }>(page, {
            type: "content.read",
            packageId: localId,
          })
        ).files.find((f) => f.path === path)?.contents,
    )
    .toContain(planned.id);
  const saved = await rpc<{ files: ContentTreeFile[]; treeRevision: string }>(
    page,
    { type: "content.read", packageId: localId },
  );
  expect(saved.treeRevision).not.toBe(treeRevision);
  expect(files.find((f) => f.path === path)?.contents).not.toContain(
    planned.id,
  );
  const config = `format: narraeon.player-views/v1
views: []
images:
  background:
    scene: { path: [场景图] }
  portraits: { path: [场景图] }
`;
  await rpc(page, {
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: saved.treeRevision,
    files: saved.files.map((f) =>
      f.path === "control/player-views.yaml" ? { ...f, contents: config } : f,
    ),
  });
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  const worldId = world.worldId;
  const readImages = () =>
    rpc<{
      head: string;
      playerViews: {
        images: {
          background?: { id: string; state?: string; assetUrl?: string };
          portraits: { id: string; state?: string; assetUrl?: string }[];
        };
      };
    }>(page, { type: "world.read", worldId });
  const before = await readImages();
  expect(before.playerViews.images.background).toMatchObject({
    id: planned.id,
    state: "planned",
  });
  expect(before.playerViews.images.portraits).toEqual([
    { id: planned.id, title: "", state: "planned" },
  ]);
  expect(JSON.stringify(before.playerViews.images)).not.toContain(
    "PRIVATE DESCRIPTION",
  );
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/#/world/" + worldId);
  await expect(
    page.getByRole("button", { name: "生成背景图", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "在场人物图片" })
      .getByRole("button", { name: "生成图片", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "生成背景图", exact: true }).click();
  const gallery = page.getByRole("dialog", { name: "图片库" });
  await expect(
    gallery.getByRole("textbox", { name: "图片描述", exact: true }),
  ).toHaveValue("绘制湖畔");
  await gallery
    .getByRole("button", { name: "从本机上传图片", exact: true })
    .click();
  await gallery.getByLabel("从本机上传图片").setInputFiles({
    name: "lake.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await gallery.getByRole("button", { name: "补充图片", exact: true }).click();
  await expect(
    gallery.getByRole("img", { name: "未来风景", exact: true }),
  ).toBeVisible();
  await gallery.getByRole("button", { name: "关闭", exact: true }).click();
  const after = await readImages();
  expect(after.head).toBe(before.head);
  expect(after.playerViews.images.background?.assetUrl).toBeTruthy();
  expect(after.playerViews.images.background?.id).toBe(planned.id);
  expect(after.playerViews.images.portraits[0]?.assetUrl).toBe(
    after.playerViews.images.background?.assetUrl,
  );
  await expect(
    page.locator('img[aria-hidden="true"][src*="/media/world/"]'),
  ).toHaveAttribute("src", after.playerViews.images.background!.assetUrl!);
  await expect(
    page.getByRole("region", { name: "在场人物图片" }).locator("img"),
  ).toHaveAttribute("src", after.playerViews.images.background!.assetUrl!);
  await expect(
    page.getByRole("button", { name: "生成背景图", exact: true }),
  ).toHaveCount(0);
});

test("reading settings refresh an initially empty gallery when a new image is saved", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  await page.goto("/#/world/" + world.worldId);
  const firstRead = page.waitForResponse((response) => {
    const data = response.request().postDataJSON() as {
      request?: { type?: string };
    } | null;
    return data?.request?.type === "media.list";
  });
  await page.getByRole("button", { name: "阅读设置", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "阅读设置" });
  await expect(panel.getByRole("button", { name: "图片库" })).toBeVisible();
  await firstRead;
  await expect(panel.getByRole("combobox", { name: "游玩背景" })).toHaveCount(
    0,
  );
  const added = await rpc<MediaAssetView>(page, {
    type: "media.add",
    owner: { kind: "world", id: world.worldId },
    title: "新背景",
    source: { kind: "upload", base64: png },
  });
  const select = panel.getByRole("combobox", { name: "游玩背景" });
  await expect(select.getByRole("option", { name: "新背景" })).toBeAttached();
  await select.selectOption(added.id);
  await expect(
    page.locator('img[aria-hidden="true"][src*="/media/world/"]'),
  ).toHaveAttribute("src", added.state === "ready" ? added.assetUrl : "");
});
