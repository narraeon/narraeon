import { createServer } from "node:http";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import { createZip } from "../support/createZip.ts";
import type { MediaLibraryView } from "../../src/protocol/media.ts";
import type {
  ContentTreeFile,
  V1PlayTimelinePage,
  V1Request,
  V1StoryExport,
} from "../../src/protocol/v1.ts";

test.use({ runtimeScope: "dialogue-rendering-565", actionTimeout: 10000 });

const originalProse = "旧日天气：阴。**灯亮着。**";
const initial =
  [
    "[频道：群聊 A]",
    "[09:30] [Dr. Lin]: (leans in) Are you ready?",
    "天气：阴，港口沉默。",
    "[阿·B]：（点头）",
    "[Event: Gates open.]",
  ].join("\n") + "\n[阿·B]：我准备";
const tail = "好了。";
const rawReply = initial + tail;
const actorName = "Dr. Lin";
const playerText = "试图夺钥匙，失败就别追。";
const avatar =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";

async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

async function capture(
  page: Page,
  info: TestInfo,
  name: string,
): Promise<void> {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 950 });
    const row = page.locator(".call-chain-assistant").last();
    await row.scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    expect(
      await row
        .locator("[data-dialogue-skin]")
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`${name}-${width}.png`) });
  }
}

test("dialogue skin is a reversible view of the frozen story, including streamed and saved rounds", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const settle = Promise.withResolvers<void>();
  const calls: string[] = [];
  await using provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => {
      body += part;
    });
    request.on("end", () => {
      calls.push(body);
      const frame = (text: string) =>
        `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
      const finish = (text: string) =>
        response.end(frame(text) + "data: [DONE]\n\n");
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (calls.length === 1) finish(originalProse);
      else {
        response.write(frame(initial));
        void settle.promise.then(() => finish(tail));
      }
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("No provider port");
  try {
    await rpc(page, { type: "preferences.save", locale: "zh-CN" });
    await rpc(page, {
      type: "model.save",
      connection: {
        name: "Dialogue rendering fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        authMode: "none",
        modelId: "dialogue-rendering-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const { localId: templateId } = await rpc<{ localId: string }>(page, {
      type: "content.create",
    });
    const { files } = await rpc<{ files: ContentTreeFile[] }>(page, {
      type: "content.read",
      packageId: templateId,
    });
    // Exercise the supported legacy ZIP import, not text-tree mutation of a
    // binary asset. Import migrates the old named avatar to the media library.
    const imported = await page.request.post(
      "/api/runtime/v1/content-archives?title=Dialogue%20avatar%20fixture",
      {
        headers: { "content-type": "application/zip" },
        data: createZip([
          ...files.map(({ path, contents, encoding }) => ({
            path,
            contents:
              encoding === "base64"
                ? Buffer.from(contents, "base64")
                : contents,
          })),
          {
            path: "control/assets/avatars/Dr. Lin.png",
            contents: Buffer.from(avatar, "base64"),
          },
        ]),
      },
    );
    expect(imported.ok(), await imported.text()).toBe(true);
    const { localId: packageId } = (await imported.json()) as {
      localId: string;
    };
    const {
      world: { worldId },
    } = await rpc<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId,
      operationId: crypto.randomUUID(),
    });
    const target = { kind: "world" as const, id: worldId };
    const media = await rpc<MediaLibraryView>(page, {
      type: "media.list",
      owner: target,
    });
    const avatars = media.assets.filter(
      ({ legacyAvatarName }) => legacyAvatarName === actorName,
    );
    expect(avatars).toHaveLength(1);
    const avatarUrl = avatars[0]!.assetUrl;
    const choosePreset = (id: string) =>
      rpc(page, {
        type: "object-preferences.set",
        target,
        change: { kind: "preset", id },
      });
    await choosePreset("builtin-template-interactive-fiction");
    const start = (
      playerText: string,
      action?: Extract<V1Request, { type: "play.chain.start" }>["action"],
    ) =>
      rpc(page, {
        type: "play.chain.start",
        worldId,
        chainId: crypto.randomUUID(),
        exchangeId: crypto.randomUUID(),
        playerText,
        ...(action === undefined ? {} : { action }),
      });
    await start("看看港口。");
    await choosePreset("builtin-template-dialogue-roleplay");
    await page.goto(`/#/world/${worldId}`);
    const old = page.locator(".call-chain-assistant").first();
    await expect(old).toContainText("旧日天气：阴。");
    await expect(old.getByText("灯亮着。", { exact: true })).toBeVisible();
    // External RPC caller submits one valid action, then the live browser
    // receives the same authoritative events that a mobile reconnect reads.
    const sent = start(playerText, {
      intent: "roleplay",
      actorName,
      channel: "群聊 A",
    });
    const latest = page.locator(".call-chain-assistant").last();
    await expect(latest).toHaveClass(/is-streaming/u);
    await expect(latest.locator('[data-dialogue-kind="speech"]')).toHaveCount(
      1,
    );
    await expect(latest.locator('[data-dialogue-kind="raw"]')).toHaveText(
      "[阿·B]：我准备",
    );
    const firstLine = latest.locator('[data-dialogue-kind="speech"]').first();
    await firstLine.evaluate((node) =>
      node.setAttribute("data-stream-stability-test", "1"),
    );
    const player = page.locator(".call-chain-player").last();
    await expect(player).toHaveAttribute("data-player-arrangement", "direct");
    await expect(player.getByText(playerText, { exact: true })).toBeVisible();
    await expect(
      player.getByText("玩家 · Dr. Lin", { exact: true }),
    ).toBeVisible();
    settle.resolve();
    await sent;
    await expect(latest).toHaveClass(/is-completed/u);
    await expect(latest.locator('[data-dialogue-kind="speech"]')).toHaveCount(
      2,
    );
    await expect(firstLine).toHaveAttribute("data-stream-stability-test", "1");
    await expect(latest.locator('[data-dialogue-kind="narration"]')).toHaveText(
      "天气：阴，港口沉默。",
    );
    await expect(
      latest.locator('[data-dialogue-kind="channel"]'),
    ).toContainText("群聊 A");
    await expect(latest.locator('[data-dialogue-kind="event"]')).toContainText(
      "Gates open.",
    );
    await capture(page, info, "stage");
    const snapshot = async () => {
      const timeline = await rpc<V1PlayTimelinePage>(page, {
        type: "play.timeline.page",
        worldId,
        limit: 50,
      });
      return timeline.items;
    };
    const exportText = async () =>
      (
        await rpc<V1StoryExport>(page, {
          type: "world.story.export",
          worldId,
          format: "text",
        })
      ).content;
    const before = await snapshot();
    const beforeExport = await exportText();
    expect(beforeExport).toContain(rawReply);
    expect(before).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "event",
          event: expect.objectContaining({
            kind: "assistant",
            text: rawReply,
            textFormat: "dialogue-v1",
          }),
        }),
      ]),
    );
    const changeSkin = async (skin: string) => {
      await page.getByRole("button", { name: "阅读设置", exact: true }).click();
      const reading = page.getByRole("complementary", { name: "阅读设置" });
      await reading.getByLabel("对话呈现", { exact: true }).selectOption(skin);
      await reading.getByRole("button", { name: "关闭", exact: true }).click();
    };
    await changeSkin("bubbles");
    await expect(
      latest.locator('[data-dialogue-skin="bubbles"]'),
    ).toBeVisible();
    const avatarImage = latest.locator(`img[src="${avatarUrl}"]`);
    await expect(avatarImage).toHaveCount(1);
    await expect
      .poll(() =>
        avatarImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBeGreaterThan(0);
    await expect(
      latest
        .locator('[data-dialogue-kind="speech"]')
        .last()
        .getByText("阿", { exact: true }),
    ).toBeVisible();
    await expect(old.locator("[data-dialogue-skin]")).toHaveCount(0);
    await capture(page, info, "bubbles");
    await changeSkin("raw");
    await expect(latest.locator('[data-dialogue-skin="raw"]')).toBeVisible();
    expect(
      await latest.locator('[data-dialogue-skin="raw"]').textContent(),
    ).toBe(rawReply);
    await capture(page, info, "raw");
    await changeSkin("bubbles");
    await page.reload();
    await expect(
      latest.locator('[data-dialogue-skin="bubbles"]'),
    ).toBeVisible();
    await expect(latest.locator('[data-dialogue-kind="speech"]')).toHaveCount(
      2,
    );
    expect(await snapshot()).toEqual(before);
    expect(await exportText()).toBe(beforeExport);
    await choosePreset("builtin-template-director-sandbox");
    await page.reload();
    await expect(latest.locator('[data-dialogue-kind="speech"]')).toHaveCount(
      2,
    );
    await expect(player).toHaveAttribute("data-player-arrangement", "direct");
    expect(await exportText()).toBe(beforeExport);
    expect(calls).toHaveLength(2);
  } finally {
    settle.resolve();
  }
});
