import { setTimeout as delay } from "node:timers/promises";

import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({
  locale: "zh-CN",
  runtimeScope: "app-style-loading",
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test.afterEach(async ({ page }) => {
  // Workspace requests can still be passing through the proxy once styles load.
  await page.unrouteAll({ behavior: "wait" });
});

// The browser uses an HTTP domain like a phone behind a reverse proxy. Forward
// requests to the isolated Runtime, with its local upstream Host and Origin.
async function proxy(
  page: Page,
  runtimeUrl: string,
  failures: number,
  cssDelay = 0,
  outageMs = 0,
) {
  let cssRequests = 0;
  let outageUntil: number | undefined;
  await page.route("http://narraeon.test/**", async (route) => {
    const incoming = new URL(route.request().url());
    if (incoming.pathname.endsWith(".css")) {
      cssRequests++;
      outageUntil ??= Date.now() + outageMs;
      await delay(cssDelay);
      if (cssRequests <= failures || Date.now() < outageUntil) {
        await route.fulfill({ status: 503, body: "Temporary proxy failure" });
        return;
      }
    }
    const headers = {
      ...route.request().headers(),
      host: new URL(runtimeUrl).host,
    };
    if ("origin" in headers) headers.origin = runtimeUrl;
    const response = await route.fetch({
      url: `${runtimeUrl}${incoming.pathname}${incoming.search}`,
      headers,
    });
    await route.fulfill({ response });
  });
  return () => cssRequests;
}

async function styled(page: Page) {
  await expect(page.locator("#root")).not.toBeEmpty();
  await expect(
    page.getByRole("alert").filter({ hasText: "页面样式加载失败" }),
  ).toHaveCount(0);
  await expect(page.locator("html")).toHaveCSS("font-size", "14px");
  await expect(page.locator("html")).toHaveCSS(
    "background-color",
    "rgb(255, 254, 250)",
  );
}

for (const failures of [0, 1]) {
  test(`手机 HTTP 页面 CSS 失败 ${failures} 次后获得完整样式`, async ({
    page,
    runtimeUrl,
  }) => {
    const requests = await proxy(page, runtimeUrl, failures);
    await page.goto("http://narraeon.test/#/orchestrations");
    await styled(page);
    expect(requests()).toBe(failures + 1);
    expect(page.url()).toBe("http://narraeon.test/#/orchestrations");
    expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  });
}

test("CSS 持续失败时阻止无样式应用，按钮可恢复且不刷新地址或草稿", async ({
  page,
  runtimeUrl,
}) => {
  const requests = await proxy(page, runtimeUrl, 3);
  let navigations = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      navigations++;
  });
  await page.goto("http://narraeon.test/#/orchestrations");
  await page.evaluate(() =>
    sessionStorage.setItem("story-draft", "保留这份草稿"),
  );
  const retry = page.getByRole("button", { name: "重新加载样式" });
  await expect(retry).toBeVisible();
  expect(requests()).toBe(2);
  await expect(page.locator("#root > *")).toHaveCount(1);
  await retry.click();
  await expect(retry).toBeEnabled();
  expect(requests()).toBe(3);
  await retry.click();
  await styled(page);
  expect(requests()).toBe(4);
  expect(navigations).toBe(1);
  expect(page.url()).toBe("http://narraeon.test/#/orchestrations");
  expect(await page.evaluate(() => sessionStorage.getItem("story-draft"))).toBe(
    "保留这份草稿",
  );
});

test("慢但成功的 CSS 不触发额外请求", async ({ page, runtimeUrl }) => {
  const requests = await proxy(page, runtimeUrl, 0, 600);
  await page.goto("http://narraeon.test/#/orchestrations");
  await styled(page);
  expect(requests()).toBe(1);
});

test("短暂代理故障结束后，延后的自动重试恢复 CSS", async ({
  page,
  runtimeUrl,
}) => {
  const requests = await proxy(page, runtimeUrl, 0, 0, 190);
  await page.goto("http://narraeon.test/#/orchestrations");
  await styled(page);
  expect(requests()).toBe(2);
});

test.describe("English browser", () => {
  test.use({ locale: "en-US" });
  test("style failure offers a readable retry before workspace locale loads", async ({
    page,
    runtimeUrl,
  }) => {
    await proxy(page, runtimeUrl, 2);
    await page.goto("http://narraeon.test/#/orchestrations");
    await expect(page.getByRole("alert")).toContainText(
      "Check your connection",
    );
    await page.getByRole("button", { name: "Retry loading styles" }).click();
    await styled(page);
  });
});
