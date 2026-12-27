import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import type { FileNativePlayPresetView } from "../../src/runtime/play/FileNativePlayPresetStore.ts";

test.use({ runtimeScope: "object-preference-settlement" });

async function request<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

async function createPreset(page: Page, name: string) {
  return (
    await request<{ preset: FileNativePlayPresetView }>(page, {
      type: "play.create",
      name,
    })
  ).preset.id;
}

async function readPreference(page: Page, id: string) {
  return request<ObjectPreferencesView>(page, {
    type: "object-preferences.read",
    target: { kind: "package", id },
  });
}

async function openPreference(page: Page) {
  const settings = page
    .getByRole("region", { name: "设定完善对话" })
    .locator(".object-preferences");
  await settings
    .locator("summary")
    .filter({ hasText: "玩法与模型偏好" })
    .click();
  const select = settings.getByLabel("玩法", { exact: true });
  await expect(select).toBeEnabled();
  return { settings, select };
}

for (const outcome of ["confirmed", "lost receipt", "not delivered"] as const) {
  test(`preference settlement survives the same content package read target changing: ${outcome}`, async ({
    page,
  }) => {
    await request(page, { type: "preferences.save", locale: "zh-CN" });
    const presetId = await createPreset(page, `Settlement ${outcome}`);
    await request(page, {
      type: "model.save",
      activate: true,
      connection: {
        provider: "chat_completions",
        presetId: "custom",
        name: "Local fixture",
        baseUrl: "http://127.0.0.1:9/v1",
        authMode: "none",
        modelId: "fixture",
        contextWindowTokens: 128000,
        maxOutputTokens: 10000,
      },
    });
    const contentGate = gate();
    const saveGate = gate();
    let packageId = "";
    let detailReads = 0;
    let saves = 0;
    const reads: string[] = [];
    await page.route("**/api/runtime/v1", async (route) => {
      const { request: command } = route.request().postDataJSON() as {
        request: V1Request;
      };
      if (command.type === "content.read") {
        packageId = command.packageId;
        detailReads++;
        await contentGate.promise;
        await route.continue();
      } else if (command.type === "object-preferences.read") {
        const response = await route.fetch();
        const result = (
          (await response.json()) as { result: ObjectPreferencesView }
        ).result;
        reads.push(result.preset.source);
        await route.fulfill({ response });
      } else if (command.type === "object-preferences.set") {
        saves++;
        await saveGate.promise;
        if (outcome === "not delivered") return route.abort("failed");
        const receipt = await route.fetch();
        const result = (
          (await receipt.json()) as { result: ObjectPreferencesView }
        ).result;
        expect(receipt.ok()).toBe(true);
        expect(result.preset.id).toBe(presetId);
        if (outcome === "lost receipt") return route.abort("failed");
        await route.fulfill({ response: receipt });
      } else await route.continue();
    });
    try {
      await page.goto("/#/library");
      await page
        .getByRole("button", { name: "新建内容包", exact: true })
        .click();
      await page
        .getByRole("dialog", { name: "新建内容包" })
        .getByRole("button", { name: "创建", exact: true })
        .click();
      const { settings, select } = await openPreference(page);
      await expect.poll(() => detailReads).toBeGreaterThan(0);
      await expect(select).toHaveValue("");
      await select.selectOption(presetId);
      await expect.poll(() => saves).toBe(1);
      const before = reads.length;
      contentGate.release();
      // Let the new ReadTarget read the old selection before the user's one
      // write reaches Runtime. Creation explicitly chose the recommended
      // playstyle; no fabricated preference response is used.
      await expect.poll(() => reads.length).toBeGreaterThan(before);
      expect(reads.at(-1)).toBe("recommendation");
      await expect(select).toBeDisabled();
      // The authoring composer must not become eligible based on the new
      // target's pre-write configuration, even though its content has loaded.
      await page
        .locator("summary")
        .filter({ hasText: "内容包推荐玩法" })
        .click();
      await expect(page.getByLabel("推荐内置模板")).toBeEnabled();
      await page
        .getByLabel("用全新上下文给 AI 发消息")
        .fill("Draft stays local");
      await expect(
        page.getByText("正在同步模型配置…", { exact: true }),
      ).toBeVisible();
      const send = page.getByRole("button", { name: "发送", exact: true });
      await expect(send).toBeDisabled();
      saveGate.release();
      const expected = outcome === "not delivered" ? "" : presetId;
      await expect(select).toHaveValue(expected);
      await expect(select).toBeEnabled();
      await expect(send).toBeEnabled();
      await expect(page.getByLabel("用全新上下文给 AI 发消息")).toHaveValue(
        "Draft stays local",
      );
      if (outcome !== "confirmed")
        await expect(settings.getByRole("alert")).toContainText(
          "尚无法确认这次操作的结果",
        );
      else await expect(settings.getByRole("alert")).toHaveCount(0);
      expect(saves).toBe(1);
      // Exactly one post-settlement read, independent of the retired target.
      expect(reads.length).toBe(before + 2);
      const persisted = await readPreference(page, packageId);
      expect(persisted.preset.source).toBe(
        expected === "" ? "recommendation" : "local",
      );
      if (expected !== "") expect(persisted.preset.id).toBe(expected);
    } finally {
      contentGate.release();
      saveGate.release();
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

test("settling an old package preference does not read or overwrite the newly opened package", async ({
  page,
}) => {
  await request(page, { type: "preferences.save", locale: "zh-CN" });
  const presetId = await createPreset(page, "Old package choice");
  const makePackage = async (name: string) => {
    const { localId } = await request<{ localId: string }>(page, {
      type: "content.create",
    });
    await request(page, { type: "content.rename", packageId: localId, name });
    return localId;
  };
  const first = await makePackage("Old package");
  const second = await makePackage("New package");
  const saveGate = gate();
  let saves = 0;
  let finished = false;
  let secondReads = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request: command } = route.request().postDataJSON() as {
      request: V1Request;
    };
    if (command.type === "object-preferences.set") {
      expect(command.target.id).toBe(first);
      saves++;
      await saveGate.promise;
      const receipt = await route.fetch();
      expect(receipt.ok()).toBe(true);
      await route.fulfill({ response: receipt });
      finished = true;
    } else {
      if (
        command.type === "object-preferences.read" &&
        command.target.id === second
      )
        secondReads++;
      await route.continue();
    }
  });
  try {
    await page.goto(`/#/content/${first}`);
    const old = await openPreference(page);
    await old.select.selectOption(presetId);
    await expect.poll(() => saves).toBe(1);
    await page.getByRole("button", { name: "内容库", exact: true }).click();
    await page
      .getByRole("button", { name: "打开内容包：New package", exact: true })
      .click();
    const current = await openPreference(page);
    // Detail has arrived, so the new package has no pending initial source swap.
    await page.locator("summary").filter({ hasText: "内容包推荐玩法" }).click();
    await expect(page.getByLabel("推荐内置模板")).toBeEnabled();
    await expect(current.select).toBeEnabled();
    await expect(current.select).toHaveValue("");
    const readsBefore = secondReads;
    saveGate.release();
    await expect.poll(() => finished).toBe(true);
    // Observe the page long enough to catch any unintended recovery request.
    await expect
      .poll(() => readPreference(page, first).then((view) => view.preset.id))
      .toBe(presetId);
    await page.waitForTimeout(250);
    expect(secondReads).toBe(readsBefore);
    expect(saves).toBe(1);
    await expect(current.select).toHaveValue("");
    expect((await readPreference(page, second)).preset.source).toBe("fallback");
  } finally {
    saveGate.release();
    await page.unrouteAll({ behavior: "wait" });
  }
});
