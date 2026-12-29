import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import type {
  V1Request,
  V1StoryExport,
  ContentTreeFile,
  V1WorldRevisionOverview,
} from "../../src/protocol/v1.ts";
import type { MediaAssetView } from "../../src/protocol/media.ts";
import type { StoryImageView } from "../../src/protocol/storyImages.ts";

test.use({ runtimeScope: "story-visuals-609", actionTimeout: 10_000 });
const fence = String.fromCharCode(96).repeat(3);
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGNY52Bw63AzAAqyAz8aG6I4AAAAAElFTkSuQmCC";
const first = [
  "雨水落下。",
  "",
  "![石桥](@img-known)",
  "",
  fence + "richtext",
  "<style>.notice {color: rgb(14, 80, 110); background: linear-gradient(#fff,#ddd); display: grid; grid-template-columns: 1fr 1fr; gap: 6px;} </style>",
  '<article class="notice"><h3>旧告示</h3><p>这里没有图片。</p><p>这是长段内容。</p></article>',
  fence,
  "",
  "他又向前走了一步。",
  "",
  fence + "richtext",
  '<style>@import url("/unapproved-remote.css"); .notice {color: rgb(100, 34, 44);background-image: image-set("/unapproved-css.png" 1x);position:fixed;inset:0;} .bad {border-image: url("/unapproved-border.png") 1;} </style>',
  '<section class="notice" style="position:fixed; inset:0; width:9999px"><p>第二张卡片</p><img src="@img-known" alt="富文本中的桥" srcset="/unapproved-srcset.png 1x" onerror="window.visualAttack=true"><img src="/unapproved-img.png" alt="不可用图片"><script>window.visualAttack=true</script><iframe src="/unapproved-frame"></iframe><a href="/unapproved-link">文字链接</a></section>',
  fence,
  "",
  fence + "image-proposal",
  "aspect: 3:2",
  "雨后桥梁与石阶",
  fence,
  "",
  "走进街巷。",
  "",
  fence + "html",
  "<p>普通代码</p>",
  fence,
].join("\n");
const second = [
  "[阿甲]：新的场面私语",
  "",
  fence + "richtext",
  "<section><h3>无图信件</h3><p>明天见。</p></section>",
  fence,
  "",
  "[阿乙]：我知道了。",
].join("\n");
async function rpc<T>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}
test("visual paragraphs render independently in prose and dialogue, and only an explicit click buys an illustration", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const release = Promise.withResolvers<void>();
  const wire: string[] = [];
  const imageRequests: string[] = [];
  let replies = 0;
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => (body += part));
    request.on("end", () => {
      if (request.url?.includes("/images/generations")) {
        imageRequests.push(body);
        void release.promise.then(() => {
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify({ data: [{ b64_json: png }] }));
        });
        return;
      }
      wire.push(body);
      const content = replies++ === 0 ? first : second;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content } }] }) +
          "\n\ndata: [DONE]\n\n",
      );
    });
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const address = provider.address();
  if (!address || typeof address === "string")
    throw new Error("No provider port");
  const baseUrl = "http://127.0.0.1:" + address.port + "/v1";
  try {
    await rpc(page, { type: "preferences.save", locale: "zh-CN" });
    await rpc(page, {
      type: "model.save",
      connection: {
        name: "Text fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl,
        authMode: "none",
        modelId: "visuals-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    await rpc(page, {
      type: "image.connections.save",
      connection: {
        name: "Image fixture",
        provider: "openai_images",
        baseUrl,
        model: "mock-image",
        apiKey: "test-only",
      },
    });
    const { localId: packageId } = await rpc<{ localId: string }>(page, {
      type: "content.create",
    });
    const pack = await rpc<{ files: ContentTreeFile[]; treeRevision: string }>(
      page,
      { type: "content.read", packageId },
    );
    await rpc(page, {
      type: "content.replace",
      packageId,
      baseTreeRevision: pack.treeRevision,
      files: pack.files.map((file) =>
        file.path === "world/current-situation.yaml"
          ? {
              ...file,
              contents: file.contents + "\n背景: 旧场景公开背景古城金色月亮\n",
            }
          : file,
      ),
    });
    const {
      world: { worldId },
    } = await rpc<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId,
      operationId: crypto.randomUUID(),
    });
    const target = { kind: "world" as const, id: worldId };
    const asset = await rpc<MediaAssetView>(page, {
      type: "media.add",
      owner: target,
      title: "桥",
      description: "石桥",
      ref: "img-known",
      source: { kind: "upload", base64: png },
    });
    await rpc(page, {
      type: "object-preferences.set",
      target,
      change: { kind: "preset", id: "builtin-template-interactive-fiction" },
    });
    const start = (playerText: string) =>
      rpc(page, {
        type: "play.chain.start",
        worldId,
        chainId: crypto.randomUUID(),
        exchangeId: crypto.randomUUID(),
        playerText,
      });
    await start("看桥。");
    const requests: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("unapproved-")) requests.push(request.url());
    });
    await page.goto("/#/world/" + worldId);
    const row = page.locator(".call-chain-assistant").last();
    const rich = row.locator("[data-story-richtext]");
    await expect(rich).toHaveCount(2);
    await expect(rich.first().getByText("这里没有图片。")).toBeVisible();
    await expect(rich.first().locator(".notice")).toHaveCSS(
      "color",
      "rgb(14, 80, 110)",
    );
    await expect(rich.last().locator(".notice")).toHaveCSS(
      "color",
      "rgb(100, 34, 44)",
    );
    await expect(rich.last().locator(".notice")).not.toHaveCSS(
      "position",
      "fixed",
    );
    const inline = row.locator("[data-story-inline-image]").first();
    await expect(inline.locator("img")).toHaveAttribute("src", asset.assetUrl);
    const richImage = rich.last().getByRole("button", { name: "富文本中的桥" });
    await expect(richImage).toBeVisible();
    await expect
      .poll(() =>
        richImage.evaluate((node: HTMLImageElement) => node.naturalWidth),
      )
      .toBe(2);
    expect(await rich.last().locator("img").count()).toBe(1);
    await expect(rich.last().getByText("不可用图片")).toBeVisible();
    await richImage.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "关闭" })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const proposal = row.locator("[data-story-image-proposal]");
    await expect(proposal.locator("summary")).toHaveText("配图建议");
    await expect(proposal.locator("textarea")).toHaveCount(0);
    expect(imageRequests).toHaveLength(0);
    expect(requests).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 });
    await rich.last().scrollIntoViewIfNeeded();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await page.screenshot({ path: info.outputPath("mobile-richtext.png") });
    await proposal.locator("summary").click();
    await expect(proposal.getByLabel("图片描述")).toHaveValue(/雨后桥梁/u);
    await proposal
      .getByRole("button", { name: "确认生图（可能计费）" })
      .click();
    await expect.poll(() => imageRequests.length).toBe(1);
    const before = (
      await rpc<{ head: string }>(page, { type: "world.read", worldId })
    ).head;
    const exportBefore = (
      await rpc<V1StoryExport>(page, {
        type: "world.story.export",
        worldId,
        format: "text",
      })
    ).content;
    await page.reload();
    await expect(
      page.locator("[data-story-image-proposal] summary"),
    ).toContainText("正在生成图片");
    release.resolve();
    await expect
      .poll(async () => {
        const result = await rpc<StoryImageView[]>(page, {
          type: "story-image.list",
          worldId,
        });
        return result.some((entry) => "assetId" in entry);
      })
      .toBe(true);
    await expect(row.locator("[data-story-inline-image]")).toHaveCount(2);
    expect(imageRequests).toHaveLength(1);
    expect(
      (await rpc<{ head: string }>(page, { type: "world.read", worldId })).head,
    ).toBe(before);
    expect(
      (
        await rpc<V1StoryExport>(page, {
          type: "world.story.export",
          worldId,
          format: "text",
        })
      ).content,
    ).toBe(exportBefore);
    expect(exportBefore).toContain(first);
    expect(wire[0]).toContain("正文中的独立视觉段落");
    await rpc(page, {
      type: "object-preferences.set",
      target,
      change: { kind: "preset", id: "builtin-template-dialogue-roleplay" },
    });
    const opened = await rpc<V1WorldRevisionOverview>(page, {
      type: "world.revision.open",
      worldId,
    });
    const epoch = opened.epoch!;
    const revised = await rpc<V1WorldRevisionOverview>(page, {
      type: "world.revision.files.replace",
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
      files: epoch.files.map((file) =>
        file.path.endsWith("/current-situation.yaml")
          ? {
              ...file,
              contents: file.contents.replace(
                "旧场景公开背景古城金色月亮",
                "后来的公开背景码头白雪",
              ),
            }
          : file,
      ),
    });
    await rpc(page, {
      type: "world.revision.apply",
      worldId,
      epochId: epoch.epochId,
      expectedRevision: revised.epoch!.revision,
    });
    await start("走到新处。");
    expect(wire[1]).toContain("后来的公开背景码头白雪");
    const latest = page.locator(".call-chain-assistant").last();
    await expect(latest.locator('[data-dialogue-kind="speech"]')).toHaveCount(
      2,
    );
    await expect(
      latest.locator("[data-story-richtext]").getByText("无图信件"),
    ).toBeVisible();
    const old = page.locator(".call-chain-assistant").first();
    await old.getByRole("button", { name: "主持消息操作" }).click();
    await old.getByRole("button", { name: "为此段配图" }).click();
    const form = old.locator("[data-story-image-proposal] textarea");
    await expect(form).toHaveValue(/雨水落下/u);
    expect(await form.inputValue()).not.toContain("新的场面私语");
    await old
      .locator("[data-story-image-proposal]")
      .getByRole("button", { name: "用文字模型拟写描述" })
      .click();
    await expect.poll(() => wire.length).toBe(3);
    expect(wire[2]).toContain("旧场景公开背景古城金色月亮");
    expect(wire[2]).toContain("雨水落下");
    expect(wire[2]).not.toContain("后来的公开背景码头白雪");
    expect(wire[2]).not.toContain("新的场面私语");
    expect(requests).toEqual([]);
    expect(await page.evaluate(() => "visualAttack" in window)).toBe(false);
    expect(imageRequests).toHaveLength(1);
    // Raw dialogue is still the original, never rebuilt from display sections.
    await page.getByRole("button", { name: "阅读设置", exact: true }).click();
    const reading = page.getByRole("complementary", { name: "阅读设置" });
    await reading.getByLabel("对话呈现", { exact: true }).selectOption("raw");
    await reading.getByRole("button", { name: "关闭", exact: true }).click();
    expect(await latest.locator("[data-dialogue-skin=raw]").textContent()).toBe(
      second,
    );

    // A new independent world copied from this package has no media assets.
    const {
      world: { worldId: emptyId },
    } = await rpc<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId,
      operationId: crypto.randomUUID(),
    });
    await rpc(page, {
      type: "play.chain.start",
      worldId: emptyId,
      chainId: crypto.randomUUID(),
      exchangeId: crypto.randomUUID(),
      playerText: "看看新地方。",
    });
    await page.goto("/#/world/" + emptyId);
    await expect(
      page
        .locator(".call-chain-assistant")
        .last()
        .locator("[data-story-richtext]")
        .getByText("无图信件"),
    ).toBeVisible();
    expect(
      (
        await rpc<{ assets: MediaAssetView[] }>(page, {
          type: "media.list",
          owner: { kind: "world", id: emptyId },
        })
      ).assets,
    ).toEqual([]);
    expect(imageRequests).toHaveLength(1);
  } finally {
    release.resolve();
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
  }
});
