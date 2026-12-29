import { expect, type Page } from "@playwright/test";
import {
  v1Protocol,
  type ContentTreeFile,
  type V1Request,
} from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "world-reading-navigation" });

async function rpc<T>(page: Page, request: V1Request) {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

async function enter(page: Page, long: boolean, image: boolean) {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await rpc<{ localId: string }>(page, {
    type: "content.create",
  });
  const pack = await rpc<{ treeRevision: string; files: ContentTreeFile[] }>(
    page,
    { type: "content.read", packageId: localId },
  );
  await rpc(page, {
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: pack.treeRevision,
    files: pack.files.map((file) =>
      file.path === "opening.md"
        ? {
            ...file,
            contents: long
              ? "沿石阶向上，海岸一点点出现在眼前。\n\n".repeat(180)
              : "你看见了一座灯塔。",
          }
        : file,
    ),
  });
  if (image)
    await rpc(page, {
      type: "content.backgrounds.add",
      packageId: localId,
      title: "海岸",
      source: {
        kind: "upload",
        base64:
          "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC",
      },
    });
  const { world } = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  await page.goto("/#/world/" + world.worldId);
  const reader = page.getByRole("region", { name: "世界游玩" });
  await expect(reader).toBeVisible();
  await expect
    .poll(() => reader.evaluate((el) => el.scrollHeight > el.clientHeight + 2))
    .toBe(long);
  return reader;
}

async function expectBar(page: Page, shown: boolean) {
  const bar = page.locator(".workspace-header");
  await expect(bar).toHaveAttribute(
    "data-reading-navigation",
    shown ? "shown" : "collapsed",
  );
  await expect
    .poll(() =>
      bar.evaluate((el) => Math.round(el.getBoundingClientRect().bottom)),
    )
    .toBe(shown ? 54 : 0);
  await expect
    .poll(() =>
      page
        .locator(".world-reader-header")
        .evaluate((el) => Math.round(el.getBoundingClientRect().top)),
    )
    .toBe(shown ? 54 : 0);
}

test("long desktop reading reclaims the nav height; wheel, focus and the creative menu preserve normal navigation", async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  for (const name of ["海岸", "灯塔"]) {
    await rpc(page, {
      type: "model.save",
      connection: {
        name,
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "fixture",
        modelId: "fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
  }
  const reader = await enter(page, true, true);
  await expectBar(page, true);
  const before = await reader.evaluate((el) => el.clientHeight);
  await expectBar(page, false);
  expect(await reader.evaluate((el) => el.clientHeight)).toBe(before + 54);
  const image = page.locator('img[src*="/backgrounds/world/"]');
  expect(
    await image.evaluate((el) => Math.round(el.getBoundingClientRect().top)),
  ).toBe(0);
  // Place the scrollbar in the middle, then use actual wheel input in both directions.
  const baseline = await reader.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 2;
    return el.scrollTop;
  });
  await reader.hover();
  await page.mouse.wheel(0, -160);
  await expectBar(page, true);
  await expect
    .poll(() => reader.evaluate((el) => el.scrollTop))
    .toBeLessThan(baseline);
  await page.mouse.wheel(0, 170);
  await expectBar(page, false);
  await page.keyboard.press(
    browserName === "webkit" && process.platform === "darwin"
      ? "Alt+Tab"
      : "Tab",
  );
  const home = page.getByRole("button", { name: "返回工作区", exact: true });
  await expect(home).toBeFocused();
  await expectBar(page, true);
  const creative = page.getByRole("button", { name: "创作工具" });
  await creative.focus();
  await page.keyboard.press("Enter");
  await reader.hover();
  await page.mouse.wheel(0, 150);
  await expectBar(page, true);
  await expect(creative).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await page.getByLabel("界面语言").focus();
  await page.mouse.wheel(0, 150);
  await expectBar(page, true);
  const switcher = page.getByRole("button", { name: "快速切换模型连接" });
  await switcher.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.mouse.wheel(0, 150);
  await expectBar(page, true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(switcher).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByRole("button", { name: "内容库", exact: true }).click();
  await expect(page).toHaveURL(/#\/library$/u);
  await expect(page.locator(".workspace-header")).not.toHaveAttribute(
    "data-reading-navigation",
    /.+/,
  );
  await expect(
    page.getByRole("button", { name: "内容库", exact: true }),
  ).toBeInViewport();
});

test("on a short desktop opening a wheel or the top arrow recalls the nav without story movement", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 850 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reader = await enter(page, false, false);
  const header = page.locator(".world-reader-header");
  async function overlayTracksHeader() {
    await expect
      .poll(() =>
        header.evaluate((element) => {
          const reported = parseFloat(
            getComputedStyle(element).getPropertyValue(
              "--world-reader-header-bottom",
            ),
          );
          return Math.abs(
            reported -
              element.getBoundingClientRect().bottom /
                (element.currentCSSZoom || 1),
          );
        }),
      )
      .toBeLessThan(1);
  }
  await expectBar(page, false);
  await overlayTracksHeader();
  expect(
    await page
      .locator(".workspace-shell")
      .evaluate((el) => getComputedStyle(el).transitionProperty),
  ).toBe("none");
  await reader.hover();
  await page.mouse.wheel(0, -100);
  await expectBar(page, true);
  await overlayTracksHeader();
  expect(await reader.evaluate((el) => el.scrollTop)).toBe(0);
  await page.mouse.wheel(0, 100);
  await expectBar(page, false);
  await overlayTracksHeader();
  await page.getByRole("button", { name: "展开工作区导航" }).click();
  await expectBar(page, true);
  await overlayTracksHeader();
});

test.describe("mobile reading gestures", () => {
  test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });
  test("finishing reading settings restarts the idle timer even on a stationary short opening", async ({
    page,
  }) => {
    await page.clock.install();
    await enter(page, false, false);
    await page.getByRole("button", { name: "阅读设置", exact: true }).tap();
    const panel = page.getByRole("complementary", { name: "阅读设置" });
    await expect(panel).toBeVisible();
    await page.clock.fastForward(3000);
    await expectBar(page, true);
    await panel.getByRole("button", { name: "关闭" }).tap();
    await expect(panel).not.toBeVisible();
    await page.clock.fastForward(4000);
    await expectBar(page, false);
  });
  test("the world tools stay in place while a reader chooses an action", async ({
    page,
  }) => {
    await page.clock.install();
    await enter(page, false, true);
    const tools = page.getByRole("button", { name: "更多世界工具" });
    await tools.tap();
    const manage = page
      .getByRole("navigation", { name: "世界阅读工具" })
      .getByRole("button", { name: "世界管理" });
    const position = await manage.boundingBox();
    await page.clock.fastForward(4000);
    await expectBar(page, true);
    expect(await manage.boundingBox()).toEqual(position);
    await manage.tap();
    await expect(page.getByRole("dialog", { name: "世界管理" })).toBeVisible();
  });
  for (const long of [false, true]) {
    test(`a real downward pull reveals navigation (${long ? "long story, no picture" : "one screen, picture"})`, async ({
      page,
      browserName,
    }) => {
      test.skip(
        browserName !== "chromium",
        "Driving native touch input requires Chromium's DevTools session.",
      );
      const reader = await enter(page, long, !long);
      await expectBar(page, false);
      const box = await reader.boundingBox();
      if (!box) throw new Error("The story is outside the viewport");
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      const session = await page.context().newCDPSession(page);
      async function swipe(dy: number) {
        await session.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y }],
        });
        for (const step of [0.25, 0.5, 0.75, 1])
          await session.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [{ x, y: y + dy * step }],
          });
        await session.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      }
      try {
        await reader.evaluate((el) => {
          el.scrollTop = 0;
        });
        await swipe(100);
        await expectBar(page, true);
        await swipe(-110);
        await expectBar(page, false);
        if (long)
          await expect
            .poll(() => reader.evaluate((el) => el.scrollTop))
            .toBeGreaterThan(0);
        else expect(await reader.evaluate((el) => el.scrollTop)).toBe(0);
      } finally {
        await session.detach();
      }
    });
  }
});
