import type { Locator, Page } from "@playwright/test";

export function worldToolsButton(page: Page): Locator {
  return page.getByRole("button", {
    name: /^(More world tools|更多世界工具)$/u,
  });
}

export async function revealWorldTools(
  page: Page,
  activate: (button: Locator) => Promise<void> = (button) => button.click(),
): Promise<void> {
  const width = page.viewportSize()?.width;
  if (width === undefined || width > 640) return;
  const more = worldToolsButton(page);
  if ((await more.getAttribute("aria-expanded")) !== "true")
    await activate(more);
}
