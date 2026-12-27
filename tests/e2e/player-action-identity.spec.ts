import { expect, type Page } from "@playwright/test";
import { createServer } from "node:http";
import type { V1PlayCallChainView, V1Request } from "../../src/protocol/v1.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "player-action-identity-566" });

async function command<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

test("身份随草稿与实际派发冻结，首次空旁观、角色选择、重开和历史修订不串台", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const calls: string[] = [];
  let fail = false;
  let replyIndex = 0;
  const provider = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      calls.push(body);
      if (fail) {
        fail = false;
        response.writeHead(400, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({ error: { message: "Fixture rejected once" } }),
        );
        return;
      }
      replyIndex++;
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: `主持回复 ${replyIndex}。` } }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  try {
    const address = provider.address();
    if (address === null || typeof address === "string")
      throw new Error("Fixture port missing");
    await command(page, { type: "preferences.save", locale: "zh-CN" });
    await command(page, {
      type: "model.save",
      connection: {
        name: "Local fixture 566",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        authMode: "none",
        modelId: "fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const { localId } = await command<{ localId: string }>(page, {
      type: "content.create-sample",
      locale: "zh-CN",
      sampleId: "baker-street-fog",
    });
    await command(page, {
      type: "object-preferences.set",
      target: { kind: "package", id: localId },
      change: {
        kind: "preset",
        id: builtinOrchestrationId("director-sandbox"),
      },
    });
    const {
      world: { worldId },
    } = await command<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: crypto.randomUUID(),
      packageId: localId,
    });
    const inspect = () =>
      command<V1PlayCallChainView>(page, {
        type: "play.chain.inspect",
        worldId,
      });
    const head = async () =>
      (await command<{ head: string }>(page, { type: "world.read", worldId }))
        .head;
    await page.goto(`/#/world/${worldId}`);
    const composer = page.locator(".world-composer-dock");
    const identity = composer.getByLabel("行动身份", { exact: true });
    const draft = composer.getByLabel("你的行动", { exact: true });
    await expect(identity).toHaveValue("observe");
    await expect(draft).toHaveValue("");
    const before = await head();
    await identity.selectOption("director_event");
    await identity.selectOption("observe");
    expect(await head()).toBe(before);
    expect(calls).toHaveLength(0);
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 950 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
      await page.screenshot({ path: info.outputPath(`observe-${width}.png`) });
    }
    await composer
      .getByRole("button", { name: "推演一拍", exact: true })
      .click();
    await expect(page.getByText("主持回复 1。", { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(
      (await inspect()).events.filter((e) => e.kind === "player"),
    ).toMatchObject([{ text: "", action: { intent: "observe" } }]);
    expect(calls[0]).toContain("[行动身份：旁观推演]");
    expect(calls[0]).toContain("推进当前局面。");

    await identity.selectOption("roleplay");
    await composer
      .getByRole("button", { name: "选择角色（可选）", exact: true })
      .click();
    const rolePicker = composer.getByRole("region", {
      name: "选择角色",
      exact: true,
    });
    await expect(
      rolePicker.getByRole("button", { name: /雷斯垂德探长.*当前情境/u }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await page.screenshot({ path: info.outputPath("role-picker-390.png") });
    await rolePicker.getByRole("button", { name: /雷斯垂德探长/u }).click();
    await draft.fill("我查看桌上的金币。");
    await composer.getByRole("button", { name: "频道", exact: true }).click();
    await composer.getByLabel("频道名称").fill("客厅 A");
    await page.reload();
    await expect(identity).toHaveValue("roleplay");
    await expect(
      composer.getByRole("button", { name: "雷斯垂德探长", exact: true }),
    ).toBeVisible();
    await expect(draft).toHaveValue("我查看桌上的金币。");
    await expect(composer.getByLabel("频道名称")).toHaveValue("客厅 A");
    await composer.getByRole("button", { name: "频道", exact: true }).click();
    await expect(composer.getByLabel("频道名称")).toHaveCount(0);
    await composer
      .getByRole("button", { name: "频道：客厅 A", exact: true })
      .click();
    await expect(composer.getByLabel("频道名称")).toHaveValue("客厅 A");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(390);
    await page.screenshot({ path: info.outputPath("role-draft-390.png") });
    await composer
      .getByRole("button", { name: "追加行动", exact: true })
      .click();
    await expect(page.getByText("主持回复 2。", { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(calls[1]).toContain("扮演 雷斯垂德探长（@lestrade） · 频道：客厅 A");
    const prior = (await inspect()).events
      .filter((e) => e.kind === "player")
      .at(-1)!;
    expect(prior).toMatchObject({
      text: "我查看桌上的金币。",
      action: {
        intent: "roleplay",
        actorRef: "@lestrade",
        actorName: "雷斯垂德探长",
        channel: "客厅 A",
      },
    });
    await expect(draft).toHaveValue("");
    await composer
      .getByRole("button", { name: "雷斯垂德探长", exact: true })
      .click();
    await rolePicker.getByRole("button", { name: /哈德森太太/u }).click();
    await draft.fill("我把茶壶放在桌上。");
    fail = true;
    await composer
      .getByRole("button", { name: "追加行动", exact: true })
      .click();
    // The crash-safe checkpoint can already be interrupted while preparing
    // the provider request. Wait for the actual rejection to settle.
    await expect
      .poll(async () => {
        const view = await inspect();
        return {
          status: view.status,
          active: view.activeInvocation !== undefined,
          failure: view.lastFailure,
        };
      })
      .toMatchObject({
        status: "interrupted",
        active: false,
        failure: expect.stringContaining("Fixture rejected once"),
      });
    expect(calls[2]).toContain("扮演 哈德森太太（@hudson）");
    await expect(draft).toHaveValue("");
    // Select another role while the failed request is still outstanding.
    await identity.selectOption("observe");
    await composer
      .getByRole("button", { name: "重试本轮", exact: true })
      .click();
    await expect(page.getByText("主持回复 3。", { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(calls[3]).toContain("扮演 哈德森太太（@hudson）");
    expect(calls[3]).not.toContain("玩家把本轮演出交给主持");

    await draft.fill("演到喝完茶为止。");
    await composer.getByLabel("更多", { exact: true }).click();
    await composer
      .getByRole("button", {
        name: "用新对话继续（保留故事进度）",
        exact: true,
      })
      .click();
    await expect(page.getByText("主持回复 4。", { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(calls[4]).toContain("扮演 雷斯垂德探长（@lestrade）");
    expect(calls[4]).toContain("扮演 哈德森太太（@hudson）");
    expect(calls[4]).toContain("演到喝完茶为止。");

    const original = page
      .locator(".call-chain-player")
      .filter({ hasText: "我查看桌上的金币。" });
    const target = await original.getAttribute("data-timeline-item");
    expect(target).not.toBeNull();
    const oldPlayer = page.locator(`[data-timeline-item="${target}"]`);
    await page.setViewportSize({ width: 1440, height: 950 });
    await oldPlayer.getByRole("button", { name: "玩家消息操作" }).click();
    await oldPlayer.getByRole("button", { name: "修改", exact: true }).click();
    const edit = oldPlayer.locator(".history-player-edit");
    await expect(edit.getByLabel("行动身份")).toHaveValue("roleplay");
    await expect(
      edit.getByRole("button", { name: "雷斯垂德探长", exact: true }),
    ).toBeVisible();
    await edit
      .getByRole("button", { name: "雷斯垂德探长", exact: true })
      .click();
    await edit.getByLabel("搜索角色或填写临时名字").fill("维金斯");
    await edit.getByRole("button", { name: /^维金斯/u }).click();
    await edit.getByLabel("修改后的行动").fill("我敲门汇报借书单。");
    await edit
      .getByRole("button", { name: "保存修改并继续", exact: true })
      .click();
    await expect(page.getByText("主持回复 5。", { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    expect(calls[5]).toContain("扮演 维金斯（@wiggins）");
    expect(calls[5]).toContain("我敲门汇报借书单。");
    expect(calls[5]).not.toContain("我把茶壶放在桌上。");
    await expect(identity).toHaveValue("observe");
    // Replaying the new generation must use the frozen revised actor. The current
    // composer selection is still observe, and must remain unrelated.
    const lastNarrator = page
      .locator(".call-chain-assistant")
      .filter({ hasText: "主持回复 5。" });
    await lastNarrator.getByRole("button", { name: "主持消息操作" }).click();
    await page.getByRole("button", { name: "从这里重推", exact: true }).click();
    const replay = page.getByRole("dialog", { name: "从这里重推" });
    await expect(
      replay.getByText("扮演：维金斯", { exact: true }),
    ).toBeVisible();
    await replay.getByRole("radio", { name: "修改原玩家行动" }).check();
    await expect(replay.getByLabel("行动身份")).toHaveValue("roleplay");
    await expect(
      replay.getByRole("button", { name: "维金斯", exact: true }),
    ).toBeVisible();
    await replay.getByRole("radio", { name: "原样重推玩家行动" }).check();
    await replay.getByRole("button", { name: "确认重推", exact: true }).click();
    await expect(page.getByText("主持回复 6。", { exact: true })).toBeVisible();
    expect(calls[6]).toContain("扮演 维金斯（@wiggins）");
    await expect(identity).toHaveValue("observe");
    // A normal empty continuation is not a new player action. Its narrative
    // still permits explicit insertion of a different actor's action.
    await identity.selectOption("roleplay");
    await composer
      .getByRole("button", { name: "继续故事", exact: true })
      .click();
    await expect(page.getByText("主持回复 7。", { exact: true })).toBeVisible();
    const continued = page
      .locator(".call-chain-assistant")
      .filter({ hasText: "主持回复 7。" });
    await continued.getByRole("button", { name: "主持消息操作" }).click();
    await page.getByRole("button", { name: "从这里重推", exact: true }).click();
    await replay.getByRole("radio", { name: "插入玩家行动" }).check();
    await expect(replay.getByLabel("行动身份")).toHaveValue("observe");
    await replay.getByLabel("行动身份").selectOption("director_event");
    await replay.getByLabel("玩家行动", { exact: true }).fill("门外下起暴雨。");
    await replay.getByRole("button", { name: "确认重推", exact: true }).click();
    await expect(page.getByText("主持回复 8。", { exact: true })).toBeVisible();
    expect(calls[8]).toContain("[行动身份：导演 / 世界事件]");
    expect(calls[8]).toContain("门外下起暴雨。");
    await expect(identity).toHaveValue("roleplay");
  } finally {
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  }
});

test("默认单主角保留原发送入口，次级行动身份可从更多展开", async ({
  page,
}, info) => {
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await command<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "zh-CN",
    sampleId: "baker-street-fog",
  });
  const {
    world: { worldId },
  } = await command<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: crypto.randomUUID(),
    packageId: localId,
  });
  await page.goto(`/#/world/${worldId}`);
  const composer = page.locator(".world-composer-dock");
  await expect(composer.getByLabel("你的行动", { exact: true })).toBeVisible();
  await expect(composer.getByLabel("行动身份", { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: info.outputPath("ordinary-390.png") });
  await composer.getByLabel("更多", { exact: true }).click();
  await composer.getByRole("button", { name: /行动身份/u }).click();
  await expect(composer.getByLabel("行动身份", { exact: true })).toHaveValue(
    "roleplay",
  );
  await composer
    .getByLabel("行动身份", { exact: true })
    .selectOption("director_event");
  await expect(composer.getByLabel("行动身份", { exact: true })).toHaveValue(
    "director_event",
  );
});
