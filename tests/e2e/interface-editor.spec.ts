import { expect, test, type Page } from "@playwright/test";
import { createServer } from "node:http";
import { firstPartyStatusPanelAssetsForLocale } from "../../src/shared/first-party-player-view.ts";
import { parse, stringify } from "yaml";
import type {
  FrontendPlayerViewPanelProjection,
  previewLocalPlayerViews,
} from "../../src/runtime/extension/PlayerViewPanelProjector.ts";
import type { WorldExtensionsView } from "../../src/protocol/worldExtensions.ts";
interface WorldReadView {
  head: string;
  playerViewPanels: FrontendPlayerViewPanelProjection[];
  suppressedPlayerViewIds: string[];
  extensionControls?: WorldExtensionsView;
}
type LocalPlayerViewPreview = ReturnType<typeof previewLocalPlayerViews>;
import type {
  V1Request,
  V1WorldRevisionOverview,
} from "../../src/protocol/v1.ts";

test("纯界面编辑、草稿预览和游玩显示不增加模型调用，字段提交后更新", async ({
  page,
}) => {
  test.setTimeout(90_000);
  let requests = 0;
  const provider = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      requests += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta: requests === 1 ? { tool_calls: [{ index: 0, id: "update-field", type: "function", function: { name: "world_patch", arguments: JSON.stringify({ documents: [{ target: "@current-situation", edits: [{ op: "set", path: ["Situation"], value: "Updated saved field 42" }] }] }) } }] } : { content: "Alex greets you." } }] })}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("Missing provider address");
  try {
    await page.goto("/");
    await page.locator(".workspace-locale-picker select").selectOption("zh-CN");
    await runtime(page, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Interface fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture",
        modelId: "interface-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const content = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    await runtime(page, {
      type: "content.replace",
      packageId: content.localId,
      baseTreeRevision: (
        await runtime<{ treeRevision: string }>(page, {
          type: "content.read",
          packageId: content.localId,
        })
      ).treeRevision,
      files: contentFiles(),
    });
    await runtime(page, {
      type: "content.rename",
      packageId: content.localId,
      name: `界面验证世界42-${Date.now()}`,
    });
    const beforePreview = await runtime<{ treeRevision: string }>(page, {
      type: "content.read",
      packageId: content.localId,
    });
    const draft = await runtime<LocalPlayerViewPreview>(page, {
      type: "player-view.preview",
      target: { kind: "package", id: content.localId },
      files: contentFiles(),
    });
    expect(draft.panels[0]?.frontend.trustedLocalCode).toBe(false);
    expect(
      (
        await runtime<{ treeRevision: string }>(page, {
          type: "content.read",
          packageId: content.localId,
        })
      ).treeRevision,
    ).toBe(beforePreview.treeRevision);
    // The real authoring page previews the current package without selecting a world.
    await page.reload();
    await page
      .getByRole("button", { name: /打开内容包：界面验证世界42-/u })
      .click();
    await page
      .getByRole("navigation", { name: "设定完善工具" })
      .getByRole("button", { name: "编辑", exact: true })
      .click();
    const editor = page.getByRole("complementary", { name: "内容包文件编辑" });
    await editor
      .getByRole("button", {
        name: "打开 control/player-views.yaml",
        exact: true,
      })
      .click();
    const previewRegion = editor.getByRole("region", {
      name: "玩家视图草稿预览",
    });
    let previewOffline = true;
    await page.route("**/api/runtime/v1", async (route) => {
      const body = route.request().postDataJSON() as {
        request?: { type?: string };
      } | null;
      if (body?.request?.type === "player-view.preview" && previewOffline)
        return route.abort("failed");
      await route.continue();
    });
    await previewRegion.getByRole("button", { name: "预览自定义呈现" }).click();
    await expect(previewRegion.getByRole("alert")).toBeVisible();
    previewOffline = false;
    await previewRegion.getByRole("button", { name: "预览自定义呈现" }).click();
    await expect(
      previewRegion.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await expect(
      previewRegion.getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();
    // Start A, edit locally and preview B before A's response arrives.
    let releaseA!: () => void;
    const holdA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let responseAFetched!: () => void;
    const aFetched = new Promise<void>((resolve) => {
      responseAFetched = resolve;
    });
    let holdFirst = true;
    await page.route("**/api/runtime/v1", async (route) => {
      const body = route.request().postDataJSON() as {
        request?: { type?: string };
      } | null;
      if (body?.request?.type !== "player-view.preview")
        return route.fallback();
      if (!holdFirst) return route.fallback();
      holdFirst = false;
      const response = await route.fetch();
      responseAFetched();
      await holdA;
      await route.fulfill({ response });
    });
    const viewTitle = editor.getByLabel("视图名称");
    await viewTitle.fill("Preview A");
    await previewRegion.getByRole("button", { name: "预览自定义呈现" }).click();
    await aFetched;
    await viewTitle.fill("Preview B");
    await previewRegion.getByRole("button", { name: "预览自定义呈现" }).click();
    await expect(
      previewRegion.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await expect(
      previewRegion.getByText("Preview B", { exact: true }),
    ).toBeVisible();
    const delayedResponse = page.waitForResponse((response) => {
      const body = response.request().postDataJSON() as {
        request?: { type?: string; files?: { contents: string }[] };
      } | null;
      return (
        body?.request?.type === "player-view.preview" &&
        Boolean(
          body.request.files?.some((file) =>
            file.contents.includes("Preview A"),
          ),
        )
      );
    });
    releaseA();
    await delayedResponse;
    // Give the consumer a browser turn to apply A; B must remain rendered.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(
      previewRegion.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await expect(
      previewRegion.getByText("Preview B", { exact: true }),
    ).toBeVisible();
    // Another gallery mutation invalidates the preview, but does not execute
    // custom presentation again until the author explicitly requests it.
    let previewCalls = 0;
    const countPreview = (request: import("@playwright/test").Request) => {
      if (
        request.method() !== "POST" ||
        !request.url().endsWith("/api/runtime/v1")
      )
        return;
      const body = request.postDataJSON() as {
        request?: { type?: string };
      } | null;
      if (body?.request?.type === "player-view.preview") previewCalls++;
    };
    page.on("request", countPreview);
    await runtime(page, {
      type: "media.add",
      owner: { kind: "package", id: content.localId },
      title: "Preview gallery image",
      source: {
        kind: "upload",
        base64:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC",
      },
    });
    await expect(
      previewRegion.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toHaveCount(0);
    expect(previewCalls).toBe(0);
    await previewRegion.getByRole("button", { name: "预览自定义呈现" }).click();
    await expect(
      previewRegion.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    expect(previewCalls).toBe(1);
    page.off("request", countPreview);
    await viewTitle.fill("状态默认卡片");
    expect(requests).toBe(0);
    const created = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: `interface-world-${Date.now()}`,
      packageId: content.localId,
      model: {
        provider: "chat_completions",
        modelId: "interface-fixture",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const worldId = created.world.worldId;
    const workspace = await runtime<{
      worlds: { worldId: string; title: string }[];
    }>(page, { type: "workspace.read" });
    const worldTitle = workspace.worlds.find(
      (world) => world.worldId === worldId,
    )!.title;
    const read = () =>
      runtime<WorldReadView>(page, { type: "world.read", worldId });
    const initial = await read();
    const local = initial.playerViewPanels.find(
      (panel) => panel.panelId === "status",
    )!;
    expect(local).toMatchObject({
      lifecycle: "current_view",
      head: initial.head,
      frontend: { trustedLocalCode: false },
    });
    expect(initial.suppressedPlayerViewIds).toContain("status");
    const style = initial.extensionControls?.items.find(
      (item) => item.id === "builtin:status-panel",
    );
    if (style)
      await runtime(page, {
        type: "world.extensions.set",
        worldId,
        key: style.key,
        value: "on",
      });
    expect(
      (await read()).playerViewPanels.filter(
        (panel) => panel.source.viewId === "status",
      ),
    ).toHaveLength(1);
    await page.goto("/");
    await page
      .getByRole("button", { name: `打开世界：${worldTitle}`, exact: true })
      .click();
    const composerBelow = page.locator(
      '.world-composer-dock [data-extension-mount="composer_below"]',
    );
    await expect(
      composerBelow.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await expect(composerBelow.locator("iframe")).toHaveCount(0);
    await expect(
      composerBelow.getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();
    await composerBelow
      .getByRole("button", { name: "内容包脚本权限", exact: true })
      .click();
    await expect(page.getByRole("dialog", { name: "世界管理" })).toBeVisible();
    await runtime(page, {
      type: "world.package-scripts.set",
      worldId,
      enabled: true,
    });
    await page.reload();
    const panelToggle = composerBelow.locator(
      ".artifact-extension-group-toggle",
    );
    await expect(panelToggle).toHaveAttribute("aria-expanded", "false");
    await panelToggle.click();
    const panel = composerBelow.frameLocator('iframe[title="status"]');
    await expect(
      panel.getByRole("heading", { name: "状态默认卡片" }),
    ).toBeVisible();
    await expect(
      panel.getByText("Alex is folding a jersey.", { exact: true }),
    ).toBeVisible();
    expect((await read()).head).toBe(initial.head);
    expect(requests).toBe(0);
    await page.getByLabel("你的行动").fill("Say hello.");
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();
    await expect(
      page.getByText("Alex greets you.", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "继续故事", exact: true }),
    ).toBeEnabled();
    // Only the main model tool response and final narration were dispatched.
    expect(requests).toBe(2);
    await expect(
      panel.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/#\/world\//u);
    await expect(panelToggle).toHaveAttribute("aria-expanded", "false");
    await panelToggle.click();
    await expect(
      panel.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    const updated = await read();
    await runtime(page, {
      type: "world.extensions.set",
      worldId,
      key: "view:status",
      value: "off",
    });
    const hidden = await read();
    expect(
      hidden.playerViewPanels.some((entry) => entry.panelId === "status"),
    ).toBe(false);
    expect(hidden.suppressedPlayerViewIds).toContain("status");
    expect(hidden.head).toBe(updated.head);
    await runtime(page, {
      type: "world.extensions.set",
      worldId,
      key: "view:status",
      value: "on",
    });
    await runtime(page, {
      type: "world.package-scripts.set",
      worldId,
      enabled: false,
    });
    await page.reload();
    await expect(
      composerBelow.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await expect(
      composerBelow.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    expect((await read()).head).toBe(updated.head);
    await runtime(page, {
      type: "world.package-scripts.set",
      worldId,
      enabled: true,
    });
    const opened = await runtime<V1WorldRevisionOverview>(page, {
      type: "world.revision.open",
      worldId,
    });
    const epoch = opened.epoch!;
    const revisionFiles = epoch.files.map((file) =>
      file.path.endsWith("player-view-status.css")
        ? { ...file, contents: file.contents + "\nbody {color:rgb(120,0,120)}" }
        : file.path === "control/assets/data.json"
          ? { ...file, contents: '{"label":"Updated JSON resource"}' }
          : file,
    );
    const changedPreview = await runtime<LocalPlayerViewPreview>(page, {
      type: "player-view.preview",
      target: { kind: "world", id: worldId },
      files: revisionFiles,
    });
    expect(changedPreview.panels[0]?.frontend.trustedLocalCode).toBe(false);
    expect((await read()).head).toBe(updated.head);
    const revision = await runtime<V1WorldRevisionOverview>(page, {
      type: "world.revision.files.replace",
      worldId,
      epochId: epoch.epochId,
      expectedRevision: epoch.revision,
      files: revisionFiles,
    });
    await page.reload();
    await page.getByRole("button", { name: "世界", exact: true }).click();
    await page
      .getByRole("button", { name: "修订当前世界", exact: true })
      .click();
    await page
      .getByRole("navigation", { name: "世界修订工具" })
      .getByRole("button", { name: "编辑", exact: true })
      .click();
    const revisionEditor = page.getByRole("complementary", {
      name: "世界修订文件编辑",
    });
    await revisionEditor
      .getByRole("button", {
        name: "打开 control/player-views.yaml",
        exact: true,
      })
      .click();
    const revisionPreview = revisionEditor.getByRole("region", {
      name: "玩家视图草稿预览",
    });
    await revisionPreview
      .getByRole("button", { name: "预览自定义呈现", exact: true })
      .click();
    await expect(
      revisionPreview.getByText(
        "自定义玩家界面需要脚本授权，当前显示普通视图。",
      ),
    ).toBeVisible();
    await expect(
      revisionPreview.getByText("Updated saved field 42", { exact: true }),
    ).toBeVisible();
    expect((await read()).head).toBe(updated.head);
    await runtime(page, {
      type: "world.revision.apply",
      worldId,
      epochId: epoch.epochId,
      expectedRevision: revision.epoch!.revision,
    });
    const afterRevision = await read();
    const savedControls = await runtime<{ path: string; contents: string }[]>(
      page,
      {
        type: "world.surface.read",
        worldId,
        surface: "control",
      },
    );
    expect(
      savedControls.find(({ path }) => path === "assets/data.json")?.contents,
    ).toBe('{"label":"Updated JSON resource"}');
    expect(afterRevision.head).not.toBe(updated.head);
    expect(
      afterRevision.playerViewPanels.find(
        (entry) => entry.panelId === "status",
      ),
    ).toMatchObject({
      head: afterRevision.head,
      frontend: { trustedLocalCode: false },
    });
    await page.reload();
    await expect(
      composerBelow.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
    ).toBeVisible();
    await runtime(page, {
      type: "world.package-scripts.set",
      worldId,
      enabled: true,
    });
    await page.reload();
    await panelToggle.click();
    await expect(panel.locator("body")).toHaveCSS("color", "rgb(120, 0, 120)");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(composerBelow).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    expect((await read()).head).toBe(afterRevision.head);
    expect(requests).toBe(2);
  } finally {
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("advanced world control editor previews the local presentation and opens existing script permission controls", async ({
  page,
}) => {
  await page.goto("/");
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  const { localId } = await runtime<{ localId: string }>(page, {
    type: "content.create",
  });
  const { treeRevision } = await runtime<{ treeRevision: string }>(page, {
    type: "content.read",
    packageId: localId,
  });
  await runtime(page, {
    type: "content.replace",
    packageId: localId,
    baseTreeRevision: treeRevision,
    files: contentFiles(),
  });
  const {
    world: { worldId },
  } = await runtime<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: "advanced-panel-preview",
  });
  await page.goto(`/#/world/${worldId}`);
  const head = (
    await runtime<WorldReadView>(page, { type: "world.read", worldId })
  ).head;
  await page.locator('button[aria-label="世界管理"]').click();
  const dialog = page.getByRole("dialog", { name: "世界管理" });
  await dialog.getByText("世界控制 · 高级编辑", { exact: true }).click();
  await dialog
    .getByRole("combobox", { name: "选择控制文件" })
    .selectOption("control/player-views.yaml");
  const preview = dialog.getByRole("region", { name: "玩家视图草稿预览" });
  await preview
    .getByRole("button", { name: "预览自定义呈现" })
    .click({ timeout: 5000 });
  await expect(
    preview.getByText("自定义玩家界面需要脚本授权，当前显示普通视图。"),
  ).toBeVisible();
  await preview
    .getByRole("button", { name: "内容包脚本权限", exact: true })
    .click();
  await expect(dialog.locator(".world-permission-disclosure")).toHaveAttribute(
    "open",
    "",
  );
  // Delete a declared JSON resource in the draft; the preview should keep
  // ordinary values visible and report the missing resource only for its view.
  const picker = dialog.getByRole("combobox", { name: "选择控制文件" });
  await picker.selectOption("control/assets/data.json");
  const deleteResource = dialog.getByRole("button", {
    name: "删除文件",
    exact: true,
  });
  // A destructive action for the world-owned presentation is visibly distinct.
  await expect(deleteResource).toHaveCSS("color", "rgb(161, 62, 53)");
  await expect(deleteResource).toHaveCSS(
    "background-color",
    "rgb(251, 237, 235)",
  );
  await expect(deleteResource).toHaveCSS("border-color", "rgb(161, 62, 53)");
  await expect(deleteResource).toHaveCSS("border-width", "1px");
  await deleteResource.click();
  await page
    .locator("dialog.confirmation-dialog")
    .getByRole("button", { name: "删除文件", exact: true })
    .click();
  await picker.selectOption("control/player-views.yaml");
  await preview.getByRole("button", { name: "预览自定义呈现" }).click();
  await expect(preview.getByRole("alert")).toHaveText(
    "缺少玩家视图资源：assets/data.json",
  );
  await expect(
    preview.getByText("Alex is folding a jersey.", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "其他默认卡片", exact: true })
    .click();
  await expect(preview.getByRole("alert")).toHaveCount(0);
  expect(
    (await runtime<WorldReadView>(page, { type: "world.read", worldId })).head,
  ).toBe(head);
});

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
  const files = [
    { path: "control/assets/data.json", contents: '{"label":"Current data"}' },
    {
      path: "opening.md",
      contents:
        "The dormitory door closes behind you, and Alex waits for you to speak.\n",
    },
    {
      path: "world/current-situation.yaml",
      contents:
        "$document:\n  id: situation.current\n  ref: current-situation\n  title: Current Situation\n  summary: The current situation in the dormitory.\n  aliases: []\nSituation: Alex is folding a jersey.\n",
    },
    {
      path: "control/frame.yaml",
      contents:
        "format: narraeon.world-frame/v1\nbindings:\n  currentSituation: situation.current\ninstructions:\n  - markdown: blocks/world.md\ncontext:\n  - slot: { kind: current_situation }\n  - slot: { kind: history, recent: 4 }\n  - slot: { kind: additional_materials }\n",
    },
    {
      path: "control/blocks/world.md",
      contents:
        "# World rules\n\nKeep facts consistent and do not act for the player.\n",
    },
    {
      path: "control/player-views.yaml",
      contents:
        'format: narraeon.player-views/v1\nviews:\n  - id: status\n    title: 状态默认卡片\n    items:\n      - id: situation\n        label: 当前字段\n        select: { document: "@current-situation", locator: { yaml: [Situation] } }\n  - id: other\n    title: 其他默认卡片\n    items:\n      - id: other-item\n        label: 其他字段\n        select: { document: "@current-situation", locator: { yaml: [Situation] } }\n',
    },
  ];
  const firstParty = firstPartyStatusPanelAssetsForLocale("zh-CN");
  const control = files.find(
    ({ path }) => path === "control/player-views.yaml",
  )!;
  const parsed = parse(control.contents) as {
    views: Record<string, unknown>[];
  };
  parsed.views[0]!.presentation = {
    mount: "composer_below",
    rendererMode: "app",
    renderer: "renderers/player-view-status.html",
    scripts: ["scripts/player-view-status.js"],
    assets: ["assets/player-view-status.css", "assets/data.json"],
  };
  control.contents = stringify(parsed);
  for (const [path, contents] of Object.entries(firstParty))
    if (/^(renderers|scripts|assets)\//u.test(path))
      files.push({ path: `control/${path}`, contents });
  return files;
}

test("document mode is static without grants and a shared orchestration never owns local view identity", async ({
  page,
}) => {
  await page.goto("/");
  await runtime(page, { type: "preferences.save", locale: "en" });
  await runtime(page, {
    type: "model.save",
    connection: {
      name: "Static fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "fixture",
      modelId: "static-fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
    },
  });
  async function create(label: string, id: string) {
    const { localId } = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    const { treeRevision } = await runtime<{ treeRevision: string }>(page, {
      type: "content.read",
      packageId: localId,
    });
    const files = contentFiles().map((file) => {
      if (file.path === "control/player-views.yaml") {
        const control = parse(file.contents) as {
          views: Record<string, unknown>[];
        };
        control.views[0] = {
          ...control.views[0],
          id,
          title: label,
          presentation: {
            rendererMode: "document",
            mount: "composer_below",
            renderer: "renderers/player-view-status.html",
            assets: ["assets/player-view-status.css"],
          },
        };
        return { ...file, contents: stringify(control) };
      }
      if (file.path.endsWith("player-view-status.html"))
        return {
          ...file,
          contents: `<main><h2>${label}</h2><p id="script-check">Static document</p><!-- narraeon:content --><script>document.getElementById("script-check").textContent="Executed";</script></main>`,
        };
      if (file.path.endsWith("player-view-status.css"))
        return { ...file, contents: "body { color: rgb(30, 60, 90) }" };
      return file;
    });
    await runtime(page, {
      type: "content.replace",
      packageId: localId,
      baseTreeRevision: treeRevision,
      files,
    });
    const { world } = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId: localId,
      operationId: `static-${id}`,
    });
    return { packageId: localId, worldId: world.worldId };
  }
  const a = await create("Local A", "view-a");
  const b = await create("Local B", "view-b");
  for (const [target, id, label] of [
    [a, "view-a", "Local A"],
    [b, "view-b", "Local B"],
  ] as const) {
    const read = await runtime<WorldReadView>(page, {
      type: "world.read",
      worldId: target.worldId,
    });
    expect(read.playerViewPanels).toHaveLength(1);
    expect(read.playerViewPanels[0]).toMatchObject({
      worldId: target.worldId,
      head: read.head,
      source: { viewId: id },
      frontend: { trustedLocalCode: false, renderer: { mode: "document" } },
    });
    expect(
      await runtime(page, {
        type: "world.package-scripts.read",
        worldId: target.worldId,
      }),
    ).toEqual({ enabled: false });
    await page.goto(`/#/world/${target.worldId}`);
    const below = page.locator(
      '.world-composer-dock [data-extension-mount="composer_below"]',
    );
    const iframe = below.locator(`iframe[title="${id}"]`);
    await expect(iframe).toHaveAttribute("sandbox", "");
    const toggle = below.locator(".artifact-extension-group-toggle");
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const frame = below.frameLocator(`iframe[title="${id}"]`);
    await expect(frame.getByRole("heading", { name: label })).toBeVisible();
    await expect(frame.getByText("Static document")).toBeVisible();
    await expect(frame.locator("body")).toHaveCSS("color", "rgb(30, 60, 90)");
    await expect(
      below.getByText(/custom player view requires script permission/i),
    ).toHaveCount(0);
    expect(
      (
        await runtime<WorldReadView>(page, {
          type: "world.read",
          worldId: target.worldId,
        })
      ).head,
    ).toBe(read.head);
  }
  // The package's next draft is independent of the previously created world.
  const source = await runtime<{
    treeRevision: string;
    files: { path: string; contents: string }[];
  }>(page, { type: "content.read", packageId: a.packageId });
  await runtime(page, {
    type: "content.replace",
    packageId: a.packageId,
    baseTreeRevision: source.treeRevision,
    files: source.files.map((file) =>
      file.path.endsWith("player-view-status.html")
        ? { ...file, contents: "<main>Changed source only</main>" }
        : file,
    ),
  });
  const unchanged = await runtime<WorldReadView>(page, {
    type: "world.read",
    worldId: a.worldId,
  });
  expect(unchanged.playerViewPanels[0]?.frontend.renderer?.document).toContain(
    "Local A",
  );
  expect(
    unchanged.playerViewPanels[0]?.frontend.renderer?.document,
  ).not.toContain("Changed source only");
});
