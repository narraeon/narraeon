import { expect, type Page } from "@playwright/test";
import { v1Protocol, type V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "reading-surface-opacity" });

// Solid images make the visible fraction of the scene measurable at every control.
const pictures = [
  [
    "Night",
    20,
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQMQoAAAD0AJccVl7SAAAAAElFTkSuQmCC",
  ],
  [
    "Dawn",
    226,
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4dGEZAATwAlnxeUgVAAAAAElFTkSuQmCC",
  ],
] as const;
const surfaces = [
  ".workspace-brand",
  ".world-floating-title",
  ".world-story-column p",
  ".world-composer-row textarea",
];

async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: v1Protocol, request },
  });
  const body = (await response.json()) as { result: T; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

async function backdropSamples(page: Page) {
  const points = await page.evaluate(
    (selectors) =>
      selectors.map((selector) => {
        const rect = document.querySelector(selector)!.getBoundingClientRect();
        return {
          x: Math.floor(rect.x + rect.width / 2),
          y: Math.floor(rect.y + rect.height / 2),
        };
      }),
    surfaces,
  );
  // Hide just the ink for this exposure. Keep the real controls and their backdrops.
  const shot = await page.screenshot({
    scale: "css",
    style:
      surfaces.join(", ") +
      ", .world-composer-row textarea::placeholder { color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }",
  });
  return page.evaluate(
    async ({ points, png }) => {
      const bytes = Uint8Array.from(atob(png), (character) =>
        character.charCodeAt(0),
      );
      const image = await createImageBitmap(
        new Blob([bytes], { type: "image/png" }),
      );
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      image.close();
      return points.map(
        ({ x, y }) => context.getImageData(x, y, 1, 1).data[0]!,
      );
    },
    { points, png: shot.toString("base64") },
  );
}

test("one reading backdrop covers the main menu, world title, story and action field", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await rpc(page, { type: "preferences.save", locale: "en" });
  const pack = await rpc<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "en",
  });
  for (const [title, , base64] of pictures) {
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
  const settings = page.getByRole("button", {
    name: "Reading settings",
    exact: true,
  });
  const panel = page.getByRole("complementary", { name: "Reading settings" });
  const backdrop = panel.getByRole("slider", {
    name: "Reading backdrop opacity",
  });
  const picture = page.locator('img[src*="/backgrounds/world/"]');
  const nav = page.locator(".workspace-header");
  await expect(picture).toHaveCount(1);
  for (const percentage of [0, 50, 100]) {
    const measurements: number[][] = [];
    for (const [title, red] of pictures) {
      await settings.click();
      await panel.getByRole("combobox").selectOption({ label: title });
      await panel.getByRole("slider", { name: "Image opacity" }).press("End");
      if ((await backdrop.inputValue()) !== String(percentage)) {
        await backdrop.press(percentage === 100 ? "End" : "Home");
        if (percentage === 50)
          for (let i = 0; i < 50; i++) await page.keyboard.press("ArrowRight");
      }
      await expect(backdrop).toHaveValue(String(percentage));
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await picture.evaluate((element: HTMLImageElement) => element.decode());
      if ((await nav.getAttribute("inert")) !== null) {
        await page.locator(".workspace-navigation-reveal").click();
      }
      await nav.hover({ position: { x: 2, y: 20 } });
      const samples = await backdropSamples(page);
      if (percentage === 0) {
        for (const [index, channel] of samples.entries())
          expect(Math.abs(channel - red), surfaces[index]).toBeLessThanOrEqual(
            2,
          );
      }
      measurements.push(samples);
    }
    for (const [index, selector] of surfaces.entries()) {
      const difference = measurements[1]![index]! - measurements[0]![index]!;
      const fraction = difference / (pictures[1][1] - pictures[0][1]);
      expect(
        Math.abs(fraction - (1 - percentage / 100)),
        selector + " at " + percentage + "%",
      ).toBeLessThan(0.1);
    }
  }
  const withNavigation = (await picture.boundingBox())!;
  await page
    .locator(".world-reader-scroll")
    .click({ position: { x: 25, y: 160 } });
  await page.mouse.wheel(0, 80);
  await expect(nav).toHaveAttribute("inert", "");
  const withoutNavigation = (await picture.boundingBox())!;
  expect(withNavigation.y).toBeCloseTo(0);
  expect(withoutNavigation).toEqual(withNavigation);
});
