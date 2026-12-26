import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  availableRuntimePort,
  RuntimeServerPool,
} from "../support/runtimeServer.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
async function rpc<T = unknown>(
  page: Page,
  url: string,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post(url + "/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
for (const kind of ["setting", "orchestration"] as const) {
  test(`${kind} restores model availability and keeps the unsent draft after Runtime restart (#549)`, async ({
    page,
  }) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-authoring-restart-"));
    const pool = new RuntimeServerPool();
    const port = await availableRuntimePort();
    const url = `http://127.0.0.1:${port}`;
    try {
      const original = await pool.start(root, port);
      await rpc(page, url, { type: "preferences.save", locale: "zh-CN" });
      await rpc(page, url, {
        type: "model.save",
        connection: {
          name: "Fixture",
          presetId: "custom",
          provider: "chat_completions",
          baseUrl: "http://127.0.0.1:1/v1",
          apiKey: "fixture",
          modelId: "fake",
          contextWindowTokens: 64000,
          maxOutputTokens: 8192,
        },
      });
      if (kind === "setting") {
        const pack = await rpc<{ localId: string }>(page, url, {
          type: "content.create-sample",
          locale: "zh-CN",
        });
        await page.goto(`${url}/#/content/${pack.localId}`);
      } else {
        const { preset } = await rpc<{ preset: { id: string } }>(page, url, {
          type: "play.create",
          name: "Restart fixture",
        });
        await page.goto(`${url}/#/orchestrations/${preset.id}`);
        await page
          .getByRole("button", { name: "AI 编辑", exact: true })
          .click();
      }
      const composer =
        kind === "setting"
          ? page.locator("#setting-conversation-input")
          : page.getByRole("textbox", { name: "给编排助手的消息" });
      const send = page.getByRole("button", {
        name: kind === "setting" ? "发送" : "发送给编排助手",
        exact: true,
      });
      await composer.fill("Keep my unsent draft after restart.");
      await expect(send).toBeEnabled();
      let restarted = false,
        workspaceReads = 0,
        objectReads = 0,
        writes = 0,
        navigations = 0;
      page.on("framenavigated", (frame) => {
        if (restarted && frame === page.mainFrame()) navigations++;
      });
      page.on("request", (r) => {
        if (!r.url().endsWith("/api/runtime/v1")) return;
        const req = r.postDataJSON() as { request?: V1Request };
        if (restarted && req.request?.type === "workspace.read")
          workspaceReads++;
        if (restarted && req.request?.type === "object-preferences.read")
          objectReads++;
        if (
          req.request?.type === "setting-improvement.message" ||
          req.request?.type === "orchestration.message"
        )
          writes++;
      });
      await pool.stop(original);
      restarted = true;
      await pool.start(root, port);
      // The new Runtime uses a different publication instance. Wait for the
      // automatic read-only rebind, not a transient synchronizing notice.
      await expect.poll(() => workspaceReads).toBeGreaterThan(0);
      if (kind === "setting")
        await expect.poll(() => objectReads).toBeGreaterThan(0);
      await expect(send).toBeEnabled();
      await expect(composer).toHaveValue("Keep my unsent draft after restart.");
      await expect(
        page.getByText("正在同步模型配置…", { exact: true }),
      ).toHaveCount(0);
      expect(writes).toBe(0);
      expect(navigations).toBe(0);
    } finally {
      await pool.stopAll();
      await rm(root, { recursive: true, force: true });
    }
  });
}
