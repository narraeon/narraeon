import type { Page } from "@playwright/test";

export async function openAdvancedPromptEditor(page: Page): Promise<void> {
  const advanced = page.getByRole("button", {
    name: /^(高级编排|Advanced arrangement)$/u,
  });
  await advanced.waitFor();
  if ((await advanced.getAttribute("aria-pressed")) !== "true")
    await advanced.click();
}
