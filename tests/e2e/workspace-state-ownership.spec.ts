import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";

test.use({ runtimeScope: "workspace-state-ownership" });
async function rpc<T = unknown>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
async function createModel(page: Page, name: string) {
  return (
    await rpc<ModelConnectionLibraryView>(page, {
      type: "model.save",
      activate: true,
      connection: {
        provider: "chat_completions",
        presetId: "custom",
        name,
        baseUrl: "http://127.0.0.1:9/v1",
        authMode: "none",
        modelId: name,
        contextWindowTokens: 128000,
        maxOutputTokens: 10000,
      },
    })
  ).activeConnectionId!;
}
async function createWorld(page: Page, oid: string) {
  const p = await rpc<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "zh-CN",
    sampleId: "baker-street-fog",
  });
  const w = await rpc<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: oid,
    packageId: p.localId,
  });
  return w.world.worldId;
}

test("initial transient preference read recovers without false missing configuration", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  await createModel(page, "Existing valid connection");
  const worldId = await createWorld(page, "global-repro-1");
  let readCalls = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type === "object-preferences.read" && ++readCalls === 1) {
      await route.fulfill({ status: 503, body: "temporarily unavailable" });
      return;
    }
    await route.continue();
  });
  await page.goto("/#/world/" + worldId);
  await expect(
    page.getByRole("button", { name: "模型设置", exact: true }),
  ).toHaveAccessibleDescription("当前连接：Existing valid connection");
  await expect.poll(() => readCalls).toBe(2);
  await expect(
    page.getByText("你可以先写下行动。配置模型连接后，再由你发送。"),
  ).toHaveCount(0);
  await page.getByLabel("你的行动").fill("A valid configured action");
  await expect(
    page.getByRole("button", { name: "从全新上下文发送行动", exact: true }),
  ).toBeEnabled();
});

test("confirmed object preference save immediately displays its receipt without a redundant read", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const a = await createModel(page, "Config A");
  const b = await createModel(page, "Config B");
  await rpc(page, { type: "model.select", connectionId: a });
  const worldId = await createWorld(page, "global-repro-2");
  let afterSave = false,
    failCount = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type === "object-preferences.set") {
      const receipt = await route.fetch();
      const { result } = (await receipt.json()) as {
        result: { connection: { id: string; source: string } };
      };
      expect(result.connection.id).toBe(b);
      afterSave = true;
      await route.fulfill({ response: receipt });
      return;
    }
    if (
      afterSave &&
      request.type === "object-preferences.read" &&
      failCount++ === 0
    ) {
      await route.fulfill({ status: 503, body: "temporary" });
      return;
    }
    await route.continue();
  });
  await page.goto("/#/world/" + worldId);
  async function openSettings() {
    await page
      .getByRole("button", { name: "世界管理", exact: true })
      .first()
      .click();
    const settings = page.getByRole("dialog").locator(".object-preferences");
    await settings
      .locator("summary")
      .filter({ hasText: "编排与模型偏好" })
      .click();
    return settings.getByLabel("模型连接", { exact: true });
  }
  const select = await openSettings();
  await expect(select).toHaveAccessibleDescription("Config A · 工作区默认");
  await select.selectOption(b);
  await expect(select).toHaveAccessibleDescription("Config B · 本页指定");
  await expect(select).toBeEnabled();
  expect(failCount).toBe(0);
  await page.reload();
  const restored = await openSettings();
  await expect(restored).toHaveAccessibleDescription("Config B · 本页指定");
});

test("error from world A does not follow navigation to world B", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  await createModel(page, "Fixture connection");
  const first = await createWorld(page, "global-repro-3a");
  const second = await createWorld(page, "global-repro-3b");
  await rpc(page, { type: "world.rename", worldId: first, name: "World A" });
  await rpc(page, { type: "world.rename", worldId: second, name: "World B" });
  await page.route("**/api/runtime/v1", async (route) => {
    const { request: req } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (req.type === "world.rename" && req.worldId === first) {
      await route.fulfill({ status: 503, body: "temporary failure" });
      return;
    }
    await route.continue();
  });
  await page.goto("/#/");
  await page.getByLabel("世界操作：World A", { exact: true }).click();
  await page
    .getByRole("button", { name: "重命名世界：World A", exact: true })
    .click();
  await page.getByLabel("世界名称", { exact: true }).fill("World A edited");
  await page.getByRole("button", { name: "保存世界名称", exact: true }).click();
  const feedback = page.locator(".workspace-feedback");
  await expect(feedback).toBeVisible();
  const old = await feedback.innerText();

  expect(old).toContain("503");
  await page
    .getByRole("button", { name: "打开世界：World B", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp("/world/" + second + "$"));
  await expect(
    page.getByRole("heading", { name: "World B", exact: true }),
  ).toBeVisible();
  await expect(feedback).toHaveCount(0);
});

test("opening content page reads the tree only through its target loader", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  const pack = await rpc<{ localId: string }>(page, { type: "content.create" });
  await rpc(page, {
    type: "content.rename",
    packageId: pack.localId,
    name: "Audit content tree",
  });
  const reads: string[] = [];
  const observations: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() !== "POST") return;
    if (
      url.pathname === "/api/runtime/v1/observation" &&
      url.searchParams.get("kind") === "setting" &&
      url.searchParams.get("id") === pack.localId
    )
      observations.push(url);
    if (url.pathname !== "/api/runtime/v1") return;
    const { request: req } = request.postDataJSON() as { request: V1Request };
    if ("packageId" in req && req.packageId === pack.localId)
      reads.push(req.type);
  });
  await page.goto("/#/library");
  await page
    .getByRole("button", {
      name: "打开内容包：Audit content tree",
      exact: true,
    })
    .click();
  await expect(page).toHaveURL(new RegExp("/content/" + pack.localId + "$"));
  await expect.poll(() => observations.length).toBeGreaterThanOrEqual(1);
  expect(reads.filter((r) => r === "setting-improvement.overview")).toEqual([]);
  // The loader can defer files until the editor is opened.
  await expect(
    page.getByRole("heading", { name: "Audit content tree · AI 设定完善" }),
  ).toBeVisible();
  expect(reads.filter((r) => r === "content.read").length).toBeLessThanOrEqual(
    1,
  );
});

test("persistent preference read failure is a recoverable read error, not missing model (#549)", async ({
  page,
}) => {
  await rpc(page, { type: "preferences.save", locale: "zh-CN" });
  await createModel(page, "Configured model");
  const worldId = await createWorld(page, "persistent-prefs");
  let fail = true;
  let reads = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (request.type === "object-preferences.read") {
      reads++;
      if (fail)
        return route.fulfill({ status: 503, body: "temporarily unavailable" });
    }
    return route.continue();
  });
  await page.goto("/#/world/" + worldId);
  await expect.poll(() => reads).toBe(2);
  await expect(
    page.locator(".sync-notice").getByText("暂时无法同步", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("你可以先写下行动。配置模型连接后，再由你发送。"),
  ).toHaveCount(0);
  await page.getByLabel("你的行动").fill("held while synchronizing");
  await expect(
    page.getByRole("button", { name: "从全新上下文发送行动", exact: true }),
  ).toBeDisabled();
  fail = false;
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "从全新上下文发送行动", exact: true }),
  ).toBeEnabled();
  await expect(
    page.locator(".sync-notice").getByText("暂时无法同步", { exact: true }),
  ).toHaveCount(0);
});
