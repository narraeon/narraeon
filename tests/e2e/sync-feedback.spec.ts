import { expect, type Page } from "@playwright/test";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "sync-feedback" });

for (const surface of ["world composer", "model settings"] as const) {
  test(`${surface} explains failed reads, shows pending retry, and preserves drafts`, async ({
    page,
    runtimeUrl,
  }) => {
    await runtime(page, runtimeUrl, {
      type: "preferences.save",
      locale: "zh-CN",
    });
    let hash = "#/models";
    let failedType = "workspace.read";
    let faultEnabled = surface === "world composer";
    let draftLabel = "配置名称";
    if (surface === "world composer") {
      const pack = await runtime<{ localId: string }>(page, runtimeUrl, {
        type: "content.create-sample",
        locale: "zh-CN",
      });
      const { world } = await runtime<{ world: { worldId: string } }>(
        page,
        runtimeUrl,
        {
          type: "world.create",
          packageId: pack.localId,
          operationId: crypto.randomUUID(),
        },
      );
      hash = `#/world/${world.worldId}`;
      failedType = "world.play-decorations.read";
      draftLabel = "你的行动";
    }
    let mode: "fail" | "pending" | "healthy" = "fail";
    let release: (() => void) | undefined;
    let writes = 0;
    let reads = 0;
    await page.route("**/api/runtime/v1", async (route) => {
      const request = (route.request().postDataJSON() as { request: V1Request })
        .request;
      if (request.type === "preferences.save") {
        writes++;
        faultEnabled = true;
        return route.fulfill({
          status: 409,
          json: {
            protocol: "narraeon.runtime/v1",
            error: {
              code: "preference_conflict",
              message: "偏好冲突，请重试。",
            },
          },
        });
      }
      if (request.type !== failedType || !faultEnabled) {
        if (!request.type.endsWith(".read") && !request.type.endsWith(".page"))
          writes++;
        return route.continue();
      }
      reads++;
      if (mode === "pending")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      if (mode !== "healthy")
        return route.fulfill({
          status: 503,
          json: { message: "Narraeon 服务暂时不可用，请稍后重试。" },
        });
      return route.continue();
    });
    await page.goto(`/${hash}`);
    if (surface === "model settings") {
      await page.getByLabel(draftLabel, { exact: true }).fill("保留这份草稿");
      await page.getByLabel("界面语言").selectOption("en");
    }
    const notice = page
      .locator(".sync-notice")
      .filter({ hasText: "暂时无法同步" })
      .first();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("Narraeon 服务暂时不可用，请稍后重试。");
    const draft = page.getByLabel(draftLabel, { exact: true });
    await draft.fill("保留这份草稿");
    mode = "pending";
    await notice.getByRole("button", { name: "重新加载", exact: true }).click();
    await expect(
      notice.getByRole("button", { name: "正在重新加载…" }),
    ).toBeDisabled();
    await expect.poll(() => release !== undefined).toBe(true);
    release?.();
    await expect(notice).toContainText("本次重新加载仍未成功");
    const beforeRetry = reads;
    mode = "healthy";
    await notice.getByRole("button", { name: "重新加载", exact: true }).click();
    await expect(notice).toHaveCount(0);
    await expect(draft).toHaveValue("保留这份草稿");
    expect(reads).toBe(beforeRetry + 1);
    expect(writes).toBe(surface === "world composer" ? 0 : 1);
  });
}

async function runtime<T>(
  page: Page,
  url: string,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post(`${url}/api/runtime/v1`, {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
