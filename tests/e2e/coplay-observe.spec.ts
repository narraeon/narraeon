import { expect, type Locator, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { parse, stringify } from "yaml";
import type { V1PlayCallChainView, V1Request } from "../../src/protocol/v1.ts";
import {
  applicationPresetFilesForLocale,
  orchestrationManifest,
} from "../../src/shared/application-preset-files.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { builtinPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

// Test the real composer, Runtime projections, provider wire and persisted
// history; synthetic prose proves the protocol, not the model's autonomy.
test.use({ runtimeScope: "coplay-observe-596" });
test.setTimeout(90_000);

type Reply =
  | { text: string }
  | { reject: true }
  | { tool: string; args: Record<string, unknown> };
interface WireRequest {
  messages: { role: string; content?: unknown }[];
  tools?: { function: { name: string } }[];
}
let provider: Server;
let baseUrl: string;
const requests: WireRequest[] = [];
const replies: Reply[] = [];

test.beforeAll(async () => {
  provider = createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (raw += chunk));
    request.on("end", () => {
      requests.push(JSON.parse(raw) as WireRequest);
      const reply = replies.shift();
      if (reply === undefined || "reject" in reply) {
        response.writeHead(400, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: { message: "Co-play fixture rejected this step" },
          }),
        );
        return;
      }
      const delta =
        "text" in reply
          ? { content: reply.text }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: `call-${requests.length}`,
                  type: "function",
                  function: {
                    name: reply.tool,
                    arguments: JSON.stringify(reply.args),
                  },
                },
              ],
            };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool" in reply ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing fixture port");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});

test.afterAll(async () => {
  if (provider === undefined) return;
  await new Promise<void>((resolve, reject) =>
    provider.close((error) => (error ? reject(error) : resolve())),
  );
});
test.beforeEach(async ({ page }) => {
  requests.length = 0;
  replies.length = 0;
  await command(page, { type: "preferences.save", locale: "zh-CN" });
  await command(page, {
    type: "model.save",
    activate: true,
    connection: {
      name: "Local co-play fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl,
      authMode: "none",
      modelId: "fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
});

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

async function openWorld(
  page: Page,
  sampleId: "baker-street-fog" | "treasure-island",
  presetId: string,
) {
  const { localId } = await command<{ localId: string }>(page, {
    type: "content.create-sample",
    locale: "zh-CN",
    sampleId,
  });
  await command(page, {
    type: "object-preferences.set",
    target: { kind: "package", id: localId },
    change: { kind: "preset", id: presetId },
  });
  const { world } = await command<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: crypto.randomUUID(),
  });
  await page.goto(`/#/world/${world.worldId}`);
  // Hash navigation can resolve before the new world replaces the old composer.
  await expect(
    page.getByRole("heading", {
      level: 1,
      name: sampleId === "baker-street-fog" ? /贝克街/u : /金银岛/u,
    }),
  ).toBeVisible();
  const inspector = () =>
    command<V1PlayCallChainView>(page, {
      type: "play.chain.inspect",
      worldId: world.worldId,
    });
  const playerEvents = async () =>
    (await inspector()).events.filter((event) => event.kind === "player");
  return {
    worldId: world.worldId,
    inspector,
    playerEvents,
    composer: page.locator(".world-composer-dock"),
  };
}

async function settle(
  page: Page,
  inspector: () => Promise<V1PlayCallChainView>,
  text: string,
) {
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  await expect.poll(async () => (await inspector()).status).toBe("ready");
}

async function revealIdentity(composer: Locator) {
  const identity = composer.getByLabel("行动身份", { exact: true });
  if (!(await identity.isVisible())) {
    await composer.getByLabel("更多", { exact: true }).click();
    await composer.getByRole("button", { name: /行动身份/u }).click();
  }
  await expect(identity).toBeVisible();
  return identity;
}

async function submitStop(composer: Locator) {
  const stop = composer.getByRole("button", {
    name: "按止点推演",
    exact: true,
  });
  // The contract allows either a light primary-adjacent entry or a send menu.
  if (!(await stop.isVisible()))
    await composer.getByLabel("更多", { exact: true }).click();
  await expect(stop).toBeEnabled();
  await stop.click();
}

async function expectPlayRequest(
  page: Page,
  control: Locator,
  type: "play.chain.start" | "play.chain.append",
  text: string,
  intent?: "observe" | "roleplay",
) {
  const requestPromise = page.waitForRequest((request) => {
    if (
      request.method() !== "POST" ||
      !request.url().endsWith("/api/runtime/v1")
    )
      return false;
    const envelope = request.postDataJSON() as { request: V1Request };
    return envelope.request.type === type;
  });
  await control.click();
  const request = (
    (await requestPromise).postDataJSON() as {
      request: Extract<V1Request, { type: typeof type }>;
    }
  ).request;
  expect(request.playerText).toBe(text);
  expect(request.action?.intent).toBe(intent);
}

function wireInput(index: number): string {
  const input = requests[index]?.messages.findLast(
    ({ role, content }) =>
      role === "user" &&
      typeof content === "string" &&
      content.includes("</本轮玩家输入>"),
  )?.content;
  expect(typeof input).toBe("string");
  return String(input);
}

test("托管默认扮演：首轮空推演、一次性止点（回执丢失）与普通发送，失败重试不新增行动", async ({
  page,
}) => {
  const presetId = builtinOrchestrationId("interactive-fiction");
  const { worldId, composer, inspector, playerEvents } = await openWorld(
    page,
    "baker-street-fog",
    presetId,
  );
  // Existing worlds may opt in with a local agency choice, without a template
  // switch or accidental loss of another local option.
  await command(page, {
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: {
      kind: "prompt",
      presetId,
      surface: "play",
      entry: "builtin:play.stop-scene",
      enabled: true,
    },
  });
  await command(page, {
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: {
      kind: "prompt",
      presetId,
      surface: "play",
      entry: "builtin:play.agency-open",
      enabled: true,
    },
  });
  await page.reload();
  const draft = composer.getByLabel("你的行动", { exact: true });
  const observe = composer.getByRole("button", {
    name: "推演一拍",
    exact: true,
  });
  await expect(draft).toHaveValue("");
  await expect(composer.getByLabel("行动身份", { exact: true })).toHaveCount(0);
  await composer.getByLabel("更多", { exact: true }).click();
  await expect(
    composer.getByRole("button", { name: "继续故事", exact: true }),
  ).toHaveCount(0);
  // No current dialog yet: the blank primary shortcut is still available,
  // but there is no ordinary continuation to send.
  await composer.getByLabel("更多", { exact: true }).click();
  replies.push({ text: "哈德森太太将茶杯放在你面前。" });
  await expect(observe).toBeEnabled();
  await observe.click();
  await settle(page, inspector, "哈德森太太将茶杯放在你面前。");
  expect(await playerEvents()).toMatchObject([
    { text: "", action: { intent: "observe" } },
  ]);
  expect(wireInput(0)).toContain("[行动身份：旁观推演]");
  expect(wireInput(0)).toContain("推进当前局面。");

  const identity = await revealIdentity(composer);
  await expect(identity).toHaveValue("roleplay");
  await composer.getByRole("button", { name: "频道", exact: true }).click();
  await composer.getByLabel("频道名称").fill("客厅");
  await draft.fill("推演到客人放下茶杯为止。");
  replies.push({ text: "雷斯垂德放下茶杯，等你作出决定。" });
  let intercepted = 0;
  let completeReceiptLoss!: () => void;
  const receiptLost = new Promise<void>((resolve) => {
    completeReceiptLoss = resolve;
  });
  // Lose the response after the real Runtime has accepted and settled the
  // operation. The subsequent authoritative observation must clear the original
  // roleplay draft rather than comparing it to the temporary observe request.
  await page.route("**/api/runtime/v1", async (route) => {
    const input = (route.request().postDataJSON() as { request: V1Request })
      .request;
    if (input.type !== "play.chain.append") return route.continue();
    intercepted++;
    expect(input.action?.intent).toBe("observe");
    expect(input.playerText).toBe("推演到客人放下茶杯为止。");
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort("failed");
    completeReceiptLoss();
  });
  await submitStop(composer);
  await receiptLost;
  await settle(page, inspector, "雷斯垂德放下茶杯，等你作出决定。");
  await expect(draft).toHaveValue("");
  await expect(identity).toHaveValue("roleplay");
  await expect(composer.getByLabel("频道名称")).toHaveValue("客厅");
  expect(intercepted).toBe(1);
  await page.unroute("**/api/runtime/v1");
  expect(await playerEvents()).toMatchObject([
    { text: "", action: { intent: "observe" } },
    { text: "推演到客人放下茶杯为止。", action: { intent: "observe" } },
  ]);
  expect(wireInput(1)).toContain("[行动身份：旁观推演");
  expect(wireInput(1)).toContain("推演到客人放下茶杯为止。");

  // A later normal action retains the draft identity and is not mistaken for
  // additional narration or an observe stopping point.
  await page.reload();
  await expect(draft).toHaveValue("");
  await expect(identity).toHaveValue("roleplay");
  await expect(composer.getByLabel("频道名称")).toHaveValue("客厅");
  await draft.fill("我请维金斯上楼。");
  replies.push({ text: "维金斯走上楼梯。" });
  await composer.getByRole("button", { name: "追加行动", exact: true }).click();
  await settle(page, inspector, "维金斯走上楼梯。");
  expect((await playerEvents()).at(-1)).toMatchObject({
    text: "我请维金斯上楼。",
    action: { intent: "roleplay", channel: "客厅" },
  });
  expect(wireInput(2)).toContain("扮演");
  expect(wireInput(2)).toContain("频道：客厅");

  // A new empty co-play request is an explicit player action. A failed one
  // must keep its frozen request; the next empty primary action is retry, not
  // an additional explicit observe action or a new context.
  replies.push({ reject: true });
  await expect(observe).toBeEnabled();
  await observe.click();
  await expect
    .poll(async () => {
      const chain = await inspector();
      return { status: chain.status, failure: chain.lastFailure };
    })
    .toMatchObject({
      status: "interrupted",
      failure: expect.stringContaining("Co-play fixture rejected this step"),
    });
  const failed = (await playerEvents()).at(-1);
  expect(failed).toMatchObject({ text: "", action: { intent: "observe" } });
  await expect(observe).toHaveCount(0);
  const beforeRetry = await playerEvents();
  replies.push({ text: "维金斯把借书单递到桌上。" });
  await composer.getByRole("button", { name: "重试本轮", exact: true }).click();
  await settle(page, inspector, "维金斯把借书单递到桌上。");
  expect(await playerEvents()).toEqual(beforeRetry);
  expect(requests).toHaveLength(5);
  expect(wireInput(4)).toBe(wireInput(3));
  await expect(identity).toHaveValue("roleplay");

  // History replays the explicit observe step as an ordinary player event,
  // even if the composer is still in roleplay.
  const lastNarrator = page
    .locator(".call-chain-assistant")
    .filter({ hasText: "维金斯把借书单递到桌上。" });
  await lastNarrator.getByRole("button", { name: "主持消息操作" }).click();
  await page.getByRole("button", { name: "从这里重推", exact: true }).click();
  const replay = page.getByRole("dialog", { name: "从这里重推" });
  await replay.getByRole("radio", { name: "原样重推玩家行动" }).check();
  replies.push({ text: "维金斯展开借书单。" });
  await replay.getByRole("button", { name: "确认重推", exact: true }).click();
  await settle(page, inspector, "维金斯展开借书单。");
  expect(wireInput(5)).toContain("[行动身份：旁观推演");
  expect(wireInput(5)).toContain("推进当前局面。");
  expect((await playerEvents()).at(-1)).toMatchObject({
    text: "",
    action: { intent: "observe" },
  });
  await expect(identity).toHaveValue("roleplay");

  // The existing alternate current-dialog action is a genuinely ordinary
  // continuation, even when the primary blank shortcut is observe.
  const beforeContinue = await playerEvents();
  await composer.getByLabel("更多", { exact: true }).click();
  const continueStory = composer.getByRole("button", {
    name: "继续故事",
    exact: true,
  });
  await expect(observe).toBeEnabled();
  await expect(continueStory).toBeEnabled();
  replies.push({ text: "雷斯垂德端详借书单。" });
  await expectPlayRequest(page, continueStory, "play.chain.append", "");
  await settle(page, inspector, "雷斯垂德端详借书单。");
  expect(await playerEvents()).toEqual(beforeContinue);
  expect(requests).toHaveLength(7);
  await expect(identity).toHaveValue("roleplay");
});

test("自定义代理权属性决定快捷入口；显式角色选择不偷换默认托管角色，严格控制仍可手动旁观", async ({
  page,
}) => {
  const files = applicationPresetFilesForLocale("zh-CN");
  const manifest = parse(files[orchestrationManifest]!) as {
    name: string;
    playPrompts: Record<string, unknown>[];
  };
  const open = builtinPlayPrompts("zh-CN").find(
    ({ id }) => id === "play.agency-open",
  )!;
  // Use a user member independent of the builtin ID. The cloning/editor
  // behavior itself is covered by #598; here exercise the resulting asset.
  for (const entry of manifest.playPrompts) {
    if (entry.builtin === "play.agency-default") entry.enabled = false;
  }
  manifest.name = "自定义托管 596";
  manifest.playPrompts.push({
    id: "custom-agency-596",
    kind: "user",
    name: "自定义代理权",
    group: "agency",
    enabled: true,
    body: open.body,
    turnGuide: open.turnGuide,
    defaultIntent: "roleplay",
    showIdentitySelector: false,
    offerObserveShortcut: true,
  });
  files[orchestrationManifest] = stringify(manifest);
  const { preset } = await command<{ preset: { id: string } }>(page, {
    type: "play.create",
    name: manifest.name,
    files,
  });
  const { worldId, composer, inspector, playerEvents } = await openWorld(
    page,
    "baker-street-fog",
    preset.id,
  );
  const draft = composer.getByLabel("你的行动", { exact: true });
  const observe = composer.getByRole("button", {
    name: "推演一拍",
    exact: true,
  });
  await expect(observe).toBeEnabled();
  const identity = await revealIdentity(composer);
  await composer
    .getByRole("button", { name: "选择角色（可选）", exact: true })
    .click();
  await composer
    .getByRole("region", { name: "选择角色", exact: true })
    .getByRole("button", { name: /雷斯垂德探长/u })
    .click();
  // Empty input must not imply that the default-role coplay shortcut can
  // temporarily take over this explicitly selected actor.
  await expect(observe).toHaveCount(0);
  await expect(identity).toHaveValue("roleplay");
  await composer.getByLabel("更多", { exact: true }).click();
  await expect(observe).toHaveCount(0);
  await draft.fill("观察对方的回应。");
  await expect(
    composer.getByRole("button", { name: "按止点推演", exact: true }),
  ).toHaveCount(0);
  await draft.clear();
  expect(requests).toHaveLength(0);
  // Local choice of strict agency removes shortcuts without forbidding the
  // existing identity picker or observation protocol. Other settings remain.
  await command(page, {
    type: "object-preferences.set",
    target: { kind: "world", id: worldId },
    change: {
      kind: "prompt",
      presetId: preset.id,
      surface: "play",
      entry: "builtin:play.agency-strict",
      enabled: true,
    },
  });
  await page.reload();
  await expect(observe).toHaveCount(0);
  await expect(identity).toHaveValue("roleplay");
  await identity.selectOption("observe");
  await expect(observe).toBeEnabled();
  replies.push({ text: "雷斯垂德扫了一眼窗外的雾。" });
  await observe.click();
  await settle(page, inspector, "雷斯垂德扫了一眼窗外的雾。");
  expect(await playerEvents()).toMatchObject([
    { text: "", action: { intent: "observe" } },
  ]);
  await expect(draft).toHaveValue("");
  await expect(identity).toHaveValue("observe");
  await expect(composer).not.toContainText("当前编排可能侧重角色扮演");
});

test("托管玩法不决定判定工具：不同世界使用对方模板仍有各自真实工具集", async ({
  page,
}) => {
  const fiction = await openWorld(
    page,
    "baker-street-fog",
    builtinOrchestrationId("tabletop-coplay"),
  );
  replies.push({ text: "哈德森太太理好茶盘。" });
  await fiction.composer
    .getByRole("button", { name: "推演一拍", exact: true })
    .click();
  await settle(page, fiction.inspector, "哈德森太太理好茶盘。");
  const firstTools = (requests[0]?.tools ?? []).map(
    ({ function: fn }) => fn.name,
  );
  expect(firstTools).not.toContain("d20_check");
  expect(firstTools).not.toContain("roll_dice");

  const tabletop = await openWorld(
    page,
    "treasure-island",
    builtinOrchestrationId("interactive-fiction-coplay"),
  );
  replies.push({ text: "西尔弗把酒杯放到船栏旁。" });
  await tabletop.composer
    .getByRole("button", { name: "推演一拍", exact: true })
    .click();
  await settle(page, tabletop.inspector, "西尔弗把酒杯放到船栏旁。");
  const secondTools = (requests[1]?.tools ?? []).map(
    ({ function: fn }) => fn.name,
  );
  expect(secondTools).toEqual(
    expect.arrayContaining(["d20_check", "roll_dice", "calculate"]),
  );
  expect(secondTools).not.toContain("percentile_check");
  expect(secondTools).not.toContain("bag_check");
  expect((await tabletop.playerEvents()).at(-1)).toMatchObject({
    text: "",
    action: { intent: "observe" },
  });
  // Controlled fixture deliberately does not fake a hidden roll to make a
  // semantic claim. The real-model test separately judges if rolls are
  // meaningful, appropriately hidden, and backed by actual state changes.
  expect(
    (await tabletop.inspector()).events.filter(
      ({ kind }) => kind === "tool_call",
    ),
  ).toHaveLength(0);
});

for (const agency of ["default", "strict"] as const) {
  test(`${agency}：首轮显式旁观、普通空续写和一次性止点分别按真实身份派发`, async ({
    page,
  }) => {
    const presetId = builtinOrchestrationId("interactive-fiction");
    const { worldId, composer, inspector, playerEvents } = await openWorld(
      page,
      "baker-street-fog",
      presetId,
    );
    if (agency === "strict") {
      await command(page, {
        type: "object-preferences.set",
        target: { kind: "world", id: worldId },
        change: {
          kind: "prompt",
          presetId,
          surface: "play",
          entry: "builtin:play.agency-strict",
          enabled: true,
        },
      });
      await page.reload();
    }
    const draft = composer.getByLabel("你的行动", { exact: true });
    const observe = composer.getByRole("button", {
      name: "推演一拍",
      exact: true,
    });
    const continueStory = composer.getByRole("button", {
      name: "继续故事",
      exact: true,
    });
    await expect(draft).toHaveValue("");
    await expect(
      composer.getByRole("button", { name: "从全新上下文发送行动" }),
    ).toBeDisabled();
    await expect(observe).toHaveCount(0);
    await composer.getByLabel("更多", { exact: true }).click();
    await expect(continueStory).toHaveCount(0);
    await expect(
      composer.getByRole("button", { name: "发送第一步行动" }),
    ).toBeDisabled();
    await expect(observe).toBeEnabled();
    replies.push({ text: "茶壶已经摆在桌上。" });
    await expectPlayRequest(page, observe, "play.chain.start", "", "observe");
    await settle(page, inspector, "茶壶已经摆在桌上。");
    expect(await playerEvents()).toMatchObject([
      { text: "", action: { intent: "observe" } },
    ]);
    expect(wireInput(0)).toContain("[行动身份：旁观推演]");
    await expect(observe).toHaveCount(0);
    const before = await playerEvents();
    await expect(continueStory).toBeEnabled();
    replies.push({ text: "哈德森太太添了茶。" });
    await expectPlayRequest(page, continueStory, "play.chain.append", "");
    await settle(page, inspector, "哈德森太太添了茶。");
    expect(await playerEvents()).toEqual(before);

    // Explicit nonempty observe uses the draft as a stopping point for this
    // submission, without changing its underlying roleplay identity.
    const identity = await revealIdentity(composer);
    await expect(identity).toHaveValue("roleplay");
    await draft.fill("推演到茶会自然结束为止。");
    await composer.getByLabel("更多", { exact: true }).click();
    const stop = composer.getByRole("button", {
      name: "按止点推演",
      exact: true,
    });
    replies.push({ text: "客人们把茶杯放回托盘。" });
    await expectPlayRequest(
      page,
      stop,
      "play.chain.append",
      "推演到茶会自然结束为止。",
      "observe",
    );
    await settle(page, inspector, "客人们把茶杯放回托盘。");
    expect((await playerEvents()).at(-1)).toMatchObject({
      text: "推演到茶会自然结束为止。",
      action: { intent: "observe" },
    });
    expect(wireInput(2)).toContain("推演到茶会自然结束为止。");
    await expect(draft).toHaveValue("");
    await expect(identity).toHaveValue("roleplay");
    await expect(continueStory).toBeEnabled();

    await composer.getByLabel("更多", { exact: true }).click();
    replies.push({ text: "雷斯垂德从椅子上站起来。" });
    await expectPlayRequest(page, observe, "play.chain.append", "", "observe");
    await settle(page, inspector, "雷斯垂德从椅子上站起来。");
    expect((await playerEvents()).at(-1)).toMatchObject({
      text: "",
      action: { intent: "observe" },
    });
    expect(requests).toHaveLength(4);
    await expect(identity).toHaveValue("roleplay");
  });
}
