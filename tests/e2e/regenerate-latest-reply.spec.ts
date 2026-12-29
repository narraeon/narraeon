import { worldArchiveFixture } from "../support/worldArchiveFixture.ts";
import {
  expect as baseExpect,
  test,
  type Locator,
  type Page,
} from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { V1Request } from "../../src/protocol/v1.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import {
  availableRuntimePort,
  RuntimeServerPool,
} from "../support/runtimeServer.ts";

const expect = baseExpect.configure({ timeout: 15_000 });

test("重新生成最新回复追加一次时间线修订，保留原文和旧端点，不重复提交玩家消息", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const root = await mkdtemp(join(tmpdir(), "narraeon-regenerate-"));
  const servers = new RuntimeServerPool();
  const providerRequests: string[] = [];
  const replies = [
    "第一段回复",
    "原来的第二段回复",
    "重新生成的第二段回复",
    "空输入续写回复",
    "只重写后的续写正文",
    "续写之后的剧情",
    "插入玩家行动后的剧情",
  ];
  let finishRegeneration: (() => void) | undefined;
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      providerRequests.push(body);
      const text = replies[providerRequests.length - 1];
      if (text === undefined) {
        response.writeHead(500);
        response.end("Unexpected model request");
        return;
      }
      if (providerRequests.length === 3)
        finishRegeneration = () => sendNarrative(response, text);
      else sendNarrative(response, text);
    });
  });
  try {
    await new Promise<void>((resolve) =>
      provider.listen(0, "127.0.0.1", resolve),
    );
    const address = provider.address();
    if (address === null || typeof address === "string")
      throw new Error("No Provider port");
    const port = await availableRuntimePort();
    await servers.start(root, port);
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator(".workspace-locale-picker select").selectOption("zh-CN");
    await runtime(page, {
      type: "model.save",
      connection: {
        name: "Regeneration fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture-secret",
        modelId: "regeneration-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
      },
    });
    const package_ = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    await runtime(page, {
      type: "content.rename",
      packageId: package_.localId,
      name: "重新生成测试世界",
    });
    await runtime(page, {
      type: "content.replace",
      packageId: package_.localId,
      baseTreeRevision: (
        await runtime<{ treeRevision: string }>(page, {
          type: "content.read",
          packageId: package_.localId,
        })
      ).treeRevision,
      files: contentFiles(),
    });
    const created = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: "regenerate-world",
      packageId: package_.localId,
      model: {
        provider: "chat_completions",
        modelId: "regeneration-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
      },
    });
    const worldId = created.world.worldId;
    const store = new FileNativeWorldStore(join(root, "data"));
    await page.reload();
    await page
      .getByRole("button", { name: "打开世界：重新生成测试世界", exact: true })
      .click();
    await expect(
      page.getByRole("group", { name: "重新生成", exact: true }),
    ).toHaveCount(0);
    await page.getByLabel("你的行动").fill("第一次行动");
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();
    await expect(page.getByText("第一段回复", { exact: true })).toBeVisible();
    const originalText = "第二次行动\n保留同一输入";
    const composer = page.locator(".world-composer-dock");
    const ordinaryNote = composer.getByLabel("本轮临时要求内容", {
      exact: true,
    });
    const fillOrdinaryNote = async (text: string) => {
      if (!(await ordinaryNote.isVisible())) {
        await composer.getByLabel("更多", { exact: true }).click();
        await composer
          .getByRole("button", { name: "本轮临时要求", exact: true })
          .click();
      }
      await ordinaryNote.fill(text);
    };
    await expect(composer.getByLabel("你的行动")).toBeEnabled();
    await fillOrdinaryNote("第二次行动自己的要求");
    await page.getByLabel("你的行动").fill(originalText);
    await page.getByRole("button", { name: "追加行动", exact: true }).click();
    const latestReply = page
      .locator(".call-chain-assistant.is-completed")
      .last();
    await expect(
      latestReply.getByText("原来的第二段回复", { exact: true }),
    ).toBeVisible();
    const actions = latestReply.getByRole("button", {
      name: "主持消息操作",
      exact: true,
    });
    const latestPlayer = page.locator(".call-chain-player").last();
    const playerActions = latestPlayer.getByRole("button", {
      name: "玩家消息操作",
      exact: true,
    });
    const desktop = page.viewportSize()!;

    const assertDesktopActions = async () => {
      await page.mouse.move(1, 1);
      await page.getByLabel("你的行动").focus();
      await expect(playerActions).toHaveCSS("opacity", "0");
      await expect(actions).toHaveCSS("opacity", "0");
      await latestPlayer.getByText(originalText, { exact: true }).hover();
      await expect(playerActions).toHaveCSS("opacity", "1");
      await latestReply.getByText("原来的第二段回复", { exact: true }).hover();
      await expect(actions).toHaveCSS("opacity", "1");
      await expect(playerActions).toHaveCSS("opacity", "0");
      await page.mouse.move(1, 1);
      await playerActions.focus();
      await expect(playerActions).toHaveCSS("opacity", "1");
      await page.keyboard.press("Tab");
      await expect(actions).toBeFocused();
      await expect(actions).toHaveCSS("opacity", "1");
    };
    const enterReadingMode = async (showTechnicalInfo: boolean) => {
      await page.getByRole("button", { name: "阅读设置", exact: true }).click();
      await page
        .getByRole("checkbox", { name: "显示技术信息" })
        .setChecked(showTechnicalInfo);
      await page
        .getByLabel("阅读设置")
        .getByRole("button", { name: "关闭", exact: true })
        .click();
    };
    await assertDesktopActions();
    await enterReadingMode(true);
    await assertDesktopActions();
    await enterReadingMode(false);

    await expect(actions).toBeVisible();
    await expect(actions).toBeEnabled();
    const before = await store.readAuthorityHistory(worldId);
    expect(before.commits).toHaveLength(4);
    const firstReply = page
      .locator(".call-chain-assistant")
      .filter({ hasText: "第一段回复" });
    await firstReply
      .getByRole("button", { name: "主持消息操作", exact: true })
      .click();
    await expect(
      firstReply.getByRole("button", { name: "从这里重推", exact: true }),
    ).toBeVisible();
    await expect(
      firstReply.getByRole("button", { name: "只重写这段正文", exact: true }),
    ).toHaveCount(0);
    await expect(
      firstReply.getByRole("button", { name: "创建分叉", exact: true }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 375, height: 760 });
    await page.mouse.move(1, 1);
    await page.getByLabel("你的行动").focus();
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(playerActions).toHaveCSS("opacity", "1");
    const originalProse = page.getByText("原来的第二段回复", { exact: true });
    const prosePosition = () =>
      originalProse.evaluate((element) => ({
        top: element.getBoundingClientRect().top,
        scroll: element.closest(".world-reader-scroll")!.scrollTop,
      }));
    await expect(latestReply.locator("header")).toHaveCount(0);
    await actions.scrollIntoViewIfNeeded();
    await actions.focus();
    const beforeOpen = await prosePosition();
    await actions.press("Enter");
    const menu = page.getByRole("group", { name: "重新生成", exact: true });
    const rewrite = menu.getByRole("button", { name: "只重写这段正文" });
    const redo = menu.getByRole("button", { name: "从这里重推" });
    await expect(rewrite).toHaveAccessibleDescription(
      "保留本轮已生效的结果和状态变化。",
    );
    await expect(redo).toHaveAccessibleDescription(
      "撤回这次推演及之后的剧情和世界变化。",
    );
    const popup = latestReply.getByRole("group", {
      name: "主持消息操作",
      exact: true,
    });
    expect(await prosePosition()).toEqual(beforeOpen);
    await expectPopupInsideViewport(popup, page);
    await rewrite.click({ trial: true });
    await redo.click({ trial: true });
    await page.keyboard.press("Tab");
    await expect(
      latestReply.getByRole("button", { name: "复制原文" }),
    ).toBeFocused();
    const illustrate = latestReply.getByRole("button", { name: "为此段配图" });
    await expect(illustrate).toBeEnabled();
    await page.keyboard.press("Tab");
    await expect(illustrate).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      latestReply.getByRole("button", { name: "创建分叉" }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(rewrite).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(redo).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(actions).toBeFocused();
    expect(await prosePosition()).toEqual(beforeOpen);
    await actions.click();
    await page.getByLabel("你的行动").click();
    await expect(menu).toBeHidden();
    const touch = await browser.newContext({
      viewport: { width: 1024, height: 760 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const mobile = await touch.newPage();
      await mobile.goto(page.url());
      const mobileReply = mobile
        .locator(".call-chain-assistant.is-completed")
        .last();
      const mobileActions = mobileReply.getByRole("button", {
        name: "主持消息操作",
        exact: true,
      });
      const mobileProse = mobileReply.getByText("原来的第二段回复", {
        exact: true,
      });
      expect(
        await mobile.evaluate(
          () =>
            matchMedia("(min-width: 721px) and (any-pointer: coarse)").matches,
        ),
      ).toBe(true);
      await expect(mobileActions).toHaveCSS("opacity", "1");
      await expect(
        mobile.locator(".call-chain-player").last().getByRole("button", {
          name: "玩家消息操作",
          exact: true,
        }),
      ).toHaveCSS("opacity", "1");
      await mobile.setViewportSize({ width: 390, height: 450 });
      await mobileActions.scrollIntoViewIfNeeded();
      const mobileBefore = await mobileProse.boundingBox();
      await mobileActions.tap();
      const mobilePopup = mobileReply.getByRole("group", {
        name: "主持消息操作",
        exact: true,
      });
      await expect(
        mobilePopup.getByRole("button", { name: "从这里重推" }),
      ).toBeVisible();
      await expectPopupInsideViewport(mobilePopup, mobile);
      expect(await mobileProse.boundingBox()).toEqual(mobileBefore);
      await mobileActions.tap();
      await expect(mobilePopup).toBeHidden();
      expect(await mobileProse.boundingBox()).toEqual(mobileBefore);
    } finally {
      await touch.close();
    }
    expect(providerRequests).toHaveLength(2);
    let dialogs = 0;
    page.on("dialog", async (dialog) => {
      dialogs += 1;
      await dialog.dismiss();
    });
    await page.getByLabel("你的行动").fill("仍未发送的行动草稿");
    await fillOrdinaryNote("仅供下一次普通行动");
    await actions.click();
    await redo.click();
    const replayDialog = page.getByRole("dialog", { name: "从这里重推" });
    await expect(replayDialog.getByText(/结果可能不同/u)).toBeVisible();
    await expect(
      replayDialog.getByText("沿用原来的本轮临时要求：第二次行动自己的要求", {
        exact: true,
      }),
    ).toBeVisible();
    await replayDialog.getByRole("button", { name: "确认重推" }).click();
    await expect(page.getByText("正在重推…", { exact: true })).toBeVisible();
    await expect.poll(() => finishRegeneration !== undefined).toBe(true);
    await expect(page.locator(".world-composer-send")).toBeDisabled();
    finishRegeneration!();
    finishRegeneration = undefined;
    await expect(
      page.getByText("已重推；原剧情及后续进展已离开当前时间线。", {
        exact: true,
      }),
    ).toBeVisible();
    const timeline = page.getByLabel("故事时间线");
    await expect(timeline).toContainText("第一段回复");
    await expect(timeline).toContainText("重新生成的第二段回复");
    await expect(timeline).not.toContainText("原来的第二段回复");
    await expect(page.locator(".call-chain-player")).toHaveCount(2);
    await expect(page.getByLabel("你的行动")).toHaveValue("仍未发送的行动草稿");
    await expect(ordinaryNote).toHaveValue("仅供下一次普通行动");
    await page.setViewportSize(desktop);
    expect(dialogs).toBe(0);
    expect(providerRequests).toHaveLength(3);
    expect(providerRequests[2]).toContain("第一段回复");
    expect(providerRequests[2]).not.toContain("原来的第二段回复");
    expect(providerRequests[2]).toContain("第二次行动自己的要求");
    expect(providerRequests[2]).not.toContain("仅供下一次普通行动");
    const sent = JSON.parse(providerRequests[2]!) as {
      messages: { role: string; content: unknown }[];
    };
    expect(
      sent.messages.filter(
        ({ role, content }) =>
          role === "user" &&
          content === `<本轮玩家输入>\n${originalText}\n</本轮玩家输入>`,
      ),
    ).toHaveLength(1);

    const after = await store.readAuthorityHistory(worldId);
    // 修订会丢弃被替换消息之后的提交，新增的两轮是列表末尾。
    const added = after.commits.slice(-2);
    // 修订先回退到被替换消息的父端点，再以普通游玩提交追加修改稿（轮号不重用）。
    expect(added.map(({ mode }) => mode)).toEqual(["play", "play"]);
    expect(added[0]!.historyAppend).toEqual([
      expect.objectContaining({ role: "player", exactText: originalText }),
    ]);
    expect(added[1]!.historyAppend).toEqual([
      expect.objectContaining({
        role: "narrator",
        exactText: "重新生成的第二段回复",
      }),
    ]);
    expect(added[0]!.parentHead).toBe(before.commits[1]!.head);
    const recovered = await store.recoverEndpoint(worldId, after.head);
    expect(
      recovered.history
        .filter(({ role }) => role === "player")
        .map(({ exactText }) => exactText),
    ).toEqual(["第一次行动", originalText]);
    // 被替换的旧端点已被丢弃，不再可达。
    await expect(store.recoverEndpoint(worldId, before.head)).rejects.toThrow();
    const workspace = await runtime<{ worlds: { worldId: string }[] }>(page, {
      type: "workspace.read",
    });
    expect(workspace.worlds.map(({ worldId: id }) => id)).toEqual([worldId]);

    await page.reload();
    await expect(page).toHaveURL(/#\/world\//u);
    await expect(timeline).toContainText("重新生成的第二段回复");
    await expect(timeline).not.toContainText("原来的第二段回复");
    await expect(actions).toBeVisible();
    await page.getByLabel("你的行动").fill("");
    await page.getByRole("button", { name: "继续故事", exact: true }).click();
    const continuation = page
      .locator(".call-chain-assistant.is-completed")
      .filter({
        has: page.getByText("空输入续写回复", { exact: true }),
      });
    await continuation
      .getByRole("button", {
        name: "主持消息操作",
        exact: true,
      })
      .click();
    await expect(rewrite).toBeVisible();
    await expect(redo).toBeVisible();
    await rewrite.click();
    await expect(timeline).toContainText("只重写后的续写正文");
    await expect(timeline).not.toContainText("空输入续写回复");
    await expect(page.locator(".call-chain-player")).toHaveCount(2);
    expect(providerRequests).toHaveLength(5);
    await page.getByRole("button", { name: "继续故事", exact: true }).click();
    await expect(timeline).toContainText("续写之后的剧情");
    await expect(composer.getByLabel("你的行动")).toBeEnabled();
    await composer.getByLabel("你的行动").fill("普通行动草稿不属于插入");
    await fillOrdinaryNote("普通后续要求不属于插入");
    const historical = page
      .locator(".call-chain-assistant.is-completed")
      .filter({
        hasText: "只重写后的续写正文",
      });
    await historical.getByRole("button", { name: "主持消息操作" }).click();
    await historical.getByRole("button", { name: "从这里重推" }).click();
    await replayDialog.getByRole("radio", { name: "插入玩家行动" }).check();
    await replayDialog
      .getByLabel("玩家行动", { exact: true })
      .fill("我停下来问路。");
    await replayDialog.getByLabel("本轮临时要求").fill("只回答路况");
    // Close SSE before dropping the successful replay receipt; a single
    // authoritative recovery read must confirm it without replay or dispatch.
    let blockedEvents = 0;
    let confirmedReadbacks = 0;
    let outageReadbacks = 0;
    let replayCompleted = false;
    await page.route("**/api/runtime/v1/events?**", async (route) => {
      blockedEvents++;
      await route.fulfill({
        status: 403,
        body: "Observation blocked in fixture",
      });
    });
    await page.route("**/api/runtime/v1/observation?**", async (route) => {
      const afterReplay = replayCompleted;
      const receipt = await route.fetch();
      await route.fulfill({ response: receipt });
      if (afterReplay) confirmedReadbacks++;
      else outageReadbacks++;
    });
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect.poll(() => blockedEvents).toBe(1);
    await expect.poll(() => outageReadbacks).toBeGreaterThan(0);
    let replaySends = 0;
    await page.route("**/api/runtime/v1", async (route) => {
      const { request } = route.request().postDataJSON() as {
        request: V1Request;
      };
      if (request.type === "play.chain.replay-generation") {
        replaySends++;
        const receipt = await route.fetch();
        expect(receipt.ok()).toBe(true);
        replayCompleted = true;
        await route.abort("failed");
      } else {
        await route.continue();
      }
    });
    await replayDialog.getByRole("button", { name: "确认重推" }).click();
    await expect(timeline).toContainText("插入玩家行动后的剧情");
    await expect(
      page.getByText("已重推；原剧情及后续进展已离开当前时间线。", {
        exact: true,
      }),
    ).toBeVisible();
    expect(replaySends).toBe(1);
    expect(confirmedReadbacks).toBe(1);
    await expect(timeline).toContainText("重新生成的第二段回复");
    await expect(timeline).not.toContainText("只重写后的续写正文");
    await expect(timeline).not.toContainText("续写之后的剧情");
    await expect(page.locator(".call-chain-player")).toHaveCount(3);
    expect(providerRequests).toHaveLength(7);
    expect(providerRequests[6]).toContain("我停下来问路。");
    expect(providerRequests[6]).toContain("只回答路况");
    expect(providerRequests[6]).not.toContain("普通后续要求不属于插入");
    expect(providerRequests[6]).not.toContain("普通行动草稿不属于插入");
    await expect(ordinaryNote).toHaveValue("普通后续要求不属于插入");
    await expect(composer.getByLabel("你的行动")).toHaveValue(
      "普通行动草稿不属于插入",
    );
    expect(providerRequests[6]).not.toContain("只重写后的续写正文");
    expect(providerRequests[6]).not.toContain("续写之后的剧情");
  } finally {
    finishRegeneration?.();
    await servers.stopAll();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

test("#547 导入后的重推可在 512px 两侧取消或确认，并显示小于百分之一占用", async ({
  page,
}) => {
  test.setTimeout(120000);
  const source = await worldArchiveFixture();
  const root = await mkdtemp(join(tmpdir(), "narraeon-import-regenerate-"));
  const servers = new RuntimeServerPool();
  const requests: string[] = [];
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push(body);
      sendNarrative(response, "导入世界重新生成的回复");
    });
  });
  try {
    await new Promise<void>((resolve) =>
      provider.listen(0, "127.0.0.1", resolve),
    );
    const address = provider.address();
    if (address === null || typeof address === "string")
      throw new Error("No provider port");
    const port = await availableRuntimePort();
    await servers.start(root, port);
    await page.goto(`http://127.0.0.1:${port}`);
    await page.locator(".workspace-locale-picker select").selectOption("zh-CN");
    await runtime(page, {
      type: "model.save",
      connection: {
        name: "Import regeneration",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture-secret",
        modelId: "local-model",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    await source.archives.exportWorld({
      worldId: source.worldId,
      operationId: "regenerate-import",
    });
    await page
      .getByLabel("世界备份 ZIP 文件")
      .setInputFiles(
        join(
          source.root,
          "world-archives/exports/regenerate-import/archive.zip",
        ),
      );
    await expect(
      page.getByText("世界备份已导入，新世界已加入列表。", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "打开世界：雨夜旅店", exact: true })
      .click();
    await expect(page.getByText("上下文 —", { exact: true })).toBeVisible();
    const actions = page
      .locator(".call-chain-assistant.is-completed")
      .last()
      .getByRole("button", {
        name: /^(主持消息操作|Narrator message actions)$/u,
      });
    await expect(actions).toBeEnabled();
    const redo = page.getByRole("button", {
      name: /^(从这里重推|Replay from here)$/u,
    });
    const fallback = page.getByRole("button", {
      name: /^(确认重推|Confirm replay)$/u,
    });
    const cancel = page.getByRole("button", {
      name: /^(取消|Cancel)$/u,
    });
    const explanation = page.getByText(
      /^(保留这次推演开始前的故事和世界状态。|Keep the story and world state from before this generation\.)/u,
    );
    const playStatus = page.getByRole("button", {
      name: /^(游玩状态|Play status)/u,
    });
    const originalReply = page.getByText("Alex抬起头，向你点头致意。", {
      exact: true,
    });
    for (const height of [512, 513, 440]) {
      await page.setViewportSize({ width: 700, height });
      if (height <= 512)
        await expect(playStatus).toHaveAttribute("aria-expanded", "false");
      await actions.click();
      await expect(redo).toBeEnabled();
      await redo.click();
      await expect(explanation).toBeInViewport({ ratio: 1 });
      await expect(fallback).toBeInViewport({ ratio: 1 });
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(fallback).toBeFocused();
      if (height === 440) {
        expect(
          await page.evaluate(() =>
            (
              window as { narraeonAndroidBack?: () => boolean }
            ).narraeonAndroidBack?.(),
          ),
        ).toBe(true);
      } else if (height === 513) {
        await page.keyboard.press("Escape");
      } else {
        await cancel.click();
      }
      await expect(fallback).toHaveCount(0);
      await expect(actions).toBeFocused();
      await expect(originalReply).toBeVisible();
      expect(requests).toHaveLength(0);
    }
    const localePicker = page.locator(".workspace-locale-picker select");
    await localePicker.selectOption("en");
    await expect(actions).toHaveAccessibleName("Narrator message actions");
    await page.setViewportSize({ width: 375, height: 440 });
    await expect(playStatus).toHaveAttribute("aria-expanded", "false");
    await actions.click();
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(explanation).toBeInViewport({ ratio: 1 });
    await expect(fallback).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeFocused();
    await cancel.click();
    await expect(actions).toBeFocused();
    expect(requests).toHaveLength(0);

    await page.setViewportSize({ width: 700, height: 440 });
    await localePicker.selectOption("zh-CN");
    await expect(actions).toHaveAccessibleName("主持消息操作");
    await actions.click();
    await expect(redo).toBeEnabled();
    await redo.click();
    expect(requests).toHaveLength(0);
    await expect(cancel).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(fallback).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByText(/原对话无法继续，已开启新对话。.*已重推/u),
    ).toBeVisible();
    await expect(
      page.getByText("导入世界重新生成的回复", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Alex抬起头，向你点头致意。", { exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".call-chain-player")).toHaveCount(1);
    await expect(page.getByText("上下文 <1%", { exact: true })).toBeVisible();
    await expect(actions).toBeFocused();
    expect(requests).toHaveLength(1);
    const sent = JSON.parse(requests[0]!) as {
      messages: { role: string; content: unknown }[];
    };
    expect(
      sent.messages.filter(
        ({ role, content }) =>
          role === "user" &&
          content === "<本轮玩家输入>\n我推开旅店的大门。\n</本轮玩家输入>",
      ),
    ).toHaveLength(1);
    expect(requests[0]).not.toContain("Alex抬起头，向你点头致意。");
  } finally {
    await servers.stopAll();
    await new Promise<void>((resolve, reject) =>
      provider.close((error) =>
        error === undefined ? resolve() : reject(error),
      ),
    );
    await rm(root, { recursive: true, force: true });
    await rm(source.root, { recursive: true, force: true });
  }
});

function sendNarrative(response: ServerResponse, text: string): void {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(
    [
      `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 20 } })}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),
  );
}

async function expectPopupInsideViewport(popup: Locator, page: Page) {
  const bounds = await popup.boundingBox();
  const viewport = page.viewportSize();
  expect(bounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport!.width);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport!.height);
}

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  return page.evaluate(
    async ({ request: nextRequest }) => {
      const response = await fetch("/api/runtime/v1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          protocol: "narraeon.runtime/v1",
          request: nextRequest,
        }),
      });
      const body = (await response.json()) as { result?: T; error?: unknown };
      if (!response.ok) throw new Error(JSON.stringify(body.error));
      return body.result as T;
    },
    { request },
  );
}

function contentFiles() {
  return [
    { path: "opening.md", contents: "Alex 等你开口。\n" },
    {
      path: "world/current-situation.yaml",
      contents:
        "$document:\n  id: situation.current\n  ref: current-situation\n  title: Current Situation\n  summary: Current scene\n  aliases: []\nSituation: Alex is waiting.\n",
    },
    {
      path: "control/frame.yaml",
      contents:
        "format: narraeon.world-frame/v1\nbindings:\n  currentSituation: situation.current\ninstructions:\n  - markdown: blocks/world.md\ncontext:\n  - slot: { kind: current_situation }\n  - slot: { kind: history, recent: 4 }\n  - slot: { kind: additional_materials }\n",
    },
    {
      path: "control/blocks/world.md",
      contents: "# World rules\n\nDo not act for the player.\n",
    },
    {
      path: "control/player-views.yaml",
      contents: "format: narraeon.player-views/v1\nviews: []\n",
    },
  ];
}
