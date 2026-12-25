import { expect, type Locator, type Page } from "@playwright/test";
import {
  v1Protocol,
  type ContentTreeFile,
  type V1Request,
} from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "reading-scene-ink" });
type Rgb = [number, number, number];
const navy: Rgb = [20, 50, 80];
const pale: Rgb = [240, 232, 212];

async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const result = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const body = (await result.json()) as { result: T; error?: unknown };
  expect(result.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

async function enterWorld(page: Page, longOpening = false) {
  await rpc(page, { type: "preferences.save", locale: "en" });
  const pack = await rpc<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "en",
  });
  if (longOpening) {
    const tree = await rpc<{ treeRevision: string; files: ContentTreeFile[] }>(
      page,
      {
        type: "content.read",
        packageId: pack.localId,
      },
    );
    await rpc(page, {
      type: "content.replace",
      packageId: pack.localId,
      baseTreeRevision: tree.treeRevision,
      files: tree.files.map((file) =>
        file.path === "opening.md"
          ? { ...file, contents: (file.contents + "\n\n").repeat(4) }
          : file,
      ),
    });
  }
  for (const [title, colors] of [
    ["Night", [navy]],
    ["Day", [pale]],
    ["Two horizons", [pale, navy]],
  ] as const) {
    const base64 = await page.evaluate((stripes) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      const context = canvas.getContext("2d")!;
      stripes.forEach((rgb, index) => {
        context.fillStyle = "rgb(" + rgb.join(",") + ")";
        const height = canvas.height / stripes.length;
        context.fillRect(0, index * height, canvas.width, height);
      });
      return canvas.toDataURL().split(",")[1]!;
    }, colors);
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
}

async function scene(
  page: Page,
  title: string,
  paper: 0 | 50 | 100 = 0,
  image: 0 | 100 = 100,
) {
  await page
    .getByRole("button", { name: "Reading settings", exact: true })
    .click();
  const panel = page.getByRole("complementary", { name: "Reading settings" });
  await panel
    .getByRole("combobox", { name: "Story background", exact: true })
    .selectOption({ label: title });
  await panel
    .getByRole("slider", { name: "Image opacity" })
    .press(image === 100 ? "End" : "Home");
  const backdrop = panel.getByRole("slider", {
    name: "Reading backdrop opacity",
  });
  await backdrop.press(paper === 100 ? "End" : "Home");
  if (paper === 50)
    for (let i = 0; i < 50; i++) await backdrop.press("ArrowRight");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await page
    .locator('img[src*="/backgrounds/world/"]')
    .evaluate((el: HTMLImageElement) => el.decode());
  const nav = page.locator(".workspace-header");
  if ((await nav.getAttribute("inert")) !== null)
    await page.locator(".workspace-navigation-reveal").click();
  await nav.hover({ position: { x: 2, y: 20 } });
}

function luminance([r, g, b]: Rgb): number {
  const linear = (value: number) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
}

async function legible(element: Locator, background: Rgb, pseudo?: string) {
  const { rgb, shadow } = await element.evaluate((el, pseudo) => {
    const style = getComputedStyle(el, pseudo);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.fillStyle = style.color;
    ctx.fillRect(0, 0, 1, 1);
    const bytes = ctx.getImageData(0, 0, 1, 1).data;
    return {
      rgb: [bytes[0], bytes[1], bytes[2]] as Rgb,
      shadow: style.textShadow,
    };
  }, pseudo);
  const first = luminance(rgb),
    other = luminance(background);
  const ratio =
    (Math.max(first, other) + 0.05) / (Math.min(first, other) + 0.05);
  expect
    .soft(
      ratio,
      element.toString() + (pseudo ?? "") + " on " + background.join(","),
    )
    .toBeGreaterThanOrEqual(4.5);
  expect.soft(shadow, element.toString()).toBe("none");
}

async function paintedLetters(page: Page, paragraph: Locator, night: boolean) {
  const png = (await paragraph.screenshot({ scale: "css" })).toString("base64");
  const solid = await page.evaluate(
    async ({ png, night }) => {
      const bytes = Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0));
      const image = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      image.close();
      // At least a few full strokes, even in the small English serif type.
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (night ? pixels[i]! > 225 : pixels[i]! < 70) count++;
      return count;
    },
    { png, night },
  );
  expect(solid).toBeGreaterThan(25);
}

test("the letters stay legible on a fully exposed night or day scene", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await enterWorld(page);
  for (const [title, background] of [
    ["Night", navy],
    ["Day", pale],
  ] as const) {
    await scene(page, title);
    for (const selector of [
      ".workspace-brand",
      ".world-floating-title",
      ".world-floating-chrome button",
      ".world-story-column article p",
      ".world-story-column article header strong",
      ".world-composer-row textarea",
      ".model-required-callout p",
      ".model-required-callout button",
    ])
      await legible(page.locator(selector).first(), background);
    await legible(
      page.locator(".world-composer-row textarea"),
      background,
      "::placeholder",
    );
    await paintedLetters(
      page,
      page.locator(".world-story-column article p").first(),
      title === "Night",
    );
  }
  const role = page
    .locator(".world-story-column article header strong")
    .first();
  const title = page.locator(".world-floating-title");
  await scene(page, "Night", 50);
  await legible(role, [138, 152, 165]);
  await legible(title, [137, 152, 165]);
  await scene(page, "Night", 100);
  await scene(page, "Night", 0, 0);
  await legible(page.locator(".workspace-brand"), [255, 254, 250]);
  await legible(title, [255, 254, 250]);
  const paragraph = page.locator(".world-story-column article p").first();
  const firstWords = await paragraph.evaluate((el) => {
    const range = document.createRange();
    range.setStart(el.firstChild!, 0);
    range.setEnd(el.firstChild!, 12);
    const rect = range.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      y: rect.y + rect.height / 2,
      text: range.toString(),
    };
  });
  await page.mouse.move(firstWords.left, firstWords.y);
  await page.mouse.down();
  await page.mouse.move(firstWords.right, firstWords.y, { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(
    firstWords.text,
  );
});

test("a light sky and dark foreground keep separate ink when resized, scrolled or covered with paper", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await enterWorld(page, true);
  const story = page.locator(".world-story-column article p");
  const input = page.locator(".world-composer-row textarea");
  const settings = page.getByRole("button", {
    name: "Reading settings",
    exact: true,
  });
  for (const width of [1180, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await scene(page, "Two horizons");
    const scroll = page.locator(".world-reader-scroll");
    await scroll.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await legible(page.locator(".workspace-brand"), pale);
    await legible(page.locator(".world-floating-title"), pale);
    await legible(input, navy);
    let upper = 0;
    let darkParagraph: Locator | undefined;
    for (const paragraph of await story.all()) {
      const rect = (await paragraph.boundingBox())!;
      if (rect.y > 100 && rect.y + rect.height < 400) {
        await legible(paragraph, pale);
        upper++;
      } else if (rect.y > 400 && rect.y + rect.height < 675) {
        await legible(paragraph, navy);
        darkParagraph = paragraph;
      }
    }
    expect(upper).toBeGreaterThan(0);
    expect(darkParagraph).toBeDefined();
    // The same selectable paragraph moves from the dark ground into the sky.
    const target = darkParagraph!;
    const before = (await target.boundingBox())!;
    await scroll.evaluate((el, delta) => {
      el.scrollTop += delta;
    }, before.y - 150);
    await expect
      .poll(
        async () => {
          const box = await target.boundingBox();
          return box !== null && box.y > 100 && box.y + box.height < 400;
        },
        { message: "The whole paragraph reaches the light half of the scene" },
      )
      .toBe(true);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await legible(target, pale);
  }
  await scene(page, "Night");
  await legible(input, navy);
  await legible(page.locator(".world-floating-title"), navy);
  // The disabled send button and the open reading controls use their own paper.
  await legible(page.locator(".world-composer-send"), [243, 241, 233]);
  await settings.click();
  const panel = page.getByRole("complementary", { name: "Reading settings" });
  await legible(
    panel.getByText("Reading backdrop opacity", { exact: true }),
    [255, 254, 250],
  );
  await panel
    .getByRole("slider", { name: "Reading backdrop opacity" })
    .press("End");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await legible(input, [255, 254, 250]);
  await page.reload();
  await page
    .locator('img[src*="/backgrounds/world/"]')
    .evaluate((el: HTMLImageElement) => el.decode());
  await legible(input, [255, 254, 250]);
  await page.goto("/#/library");
  await expect(input).toHaveCount(0);
  await legible(page.locator(".workspace-brand"), [37, 43, 45]);
});
