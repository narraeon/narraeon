import { openAdvancedPromptEditor } from "../support/openAdvancedPromptEditor.ts";
import { openWorkspaceCreationTool } from "../support/workspaceNavigation.ts";
import { expect, test, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { V1Request } from "../../src/protocol/v1.ts";
import { defaultPlayPresetFiles } from "../../src/runtime/play/FileNativePlayPresetStore.ts";

test("浏览器多产物编辑、停用及后置内容同端点刷新、观察重连和冷重启恢复", async ({
  page,
}) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(15_000);
  const root = await mkdtemp(join(tmpdir(), "narraeon-extension-browser-"));
  const pending: ServerResponse[] = [];
  let requests = 0;
  let paginationMode = false;
  const requestBodies: string[] = [];
  const provider = createServer((request, response) => {
    request.setEncoding("utf8");
    let body = "";
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      requests += 1;
      requestBodies.push(body);
      if (paginationMode)
        send(response, { content: `Later narrative ${requests}` });
      else if (requests === 1 || requests === 4)
        send(response, { content: "Alex opens the door." });
      else if (requests === 5)
        send(response, { content: "Alex records the scene before leaving." });
      else if (requests === 6)
        send(response, {
          tool_calls: [
            {
              index: 0,
              id: "builtin-recap",
              type: "function",
              function: {
                name: "artifact_emit",
                arguments: JSON.stringify({
                  output: "recap",
                  payload: "Builtin identity survived execution",
                }),
              },
            },
          ],
        });
      else pending.push(response);
    });
  });
  await new Promise<void>((resolve) =>
    provider.listen(0, "127.0.0.1", resolve),
  );
  const address = provider.address();
  if (address === null || typeof address === "string")
    throw new Error("No Provider port");
  const reservation = createServer();
  await new Promise<void>((resolve) =>
    reservation.listen(0, "127.0.0.1", resolve),
  );
  const reserved = reservation.address();
  if (reserved === null || typeof reserved === "string")
    throw new Error("No Runtime port");
  await new Promise<void>((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const url = `http://127.0.0.1:${reserved.port}`;
  let child: ChildProcess | undefined;
  let serverLog = "";
  const start = async () => {
    child = spawn(process.execPath, ["dist/node/server/main.js"], {
      env: {
        ...process.env,
        NARRAEON_PORT: String(reserved.port),
        NARRAEON_DATA_ROOT: join(root, "data"),
        NARRAEON_CONFIG_ROOT: join(root, "config"),
        NARRAEON_LOG_ROOT: join(root, "logs"),
        NARRAEON_HOST: "127.0.0.1",
      },
      stdio: "pipe",
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      serverLog += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      serverLog += chunk.toString();
    });
    await expect
      .poll(async () => {
        if (child?.exitCode !== null) throw new Error(serverLog);
        return fetch(`${url}/health`).then(
          (response) => response.ok,
          () => false,
        );
      })
      .toBe(true);
  };
  const stop = async () => {
    if (child?.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  };
  try {
    await start();
    await page.goto(url);
    await page.locator(".workspace-locale-picker select").selectOption("zh-CN");
    await runtime(page, {
      type: "model.save",
      connection: {
        name: "Deferred panels",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture",
        modelId: "panels",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const preset = await runtime<{ preset: { id: string } }>(page, {
      type: "play.create",
      name: "Deferred panels",
      files: presetFiles(),
    });
    await runtime(page, { type: "play.select", presetId: preset.preset.id });
    await page.reload();
    await openWorkspaceCreationTool(page);
    await openAdvancedPromptEditor(page);
    await page
      .getByRole("list", { name: "后置请求" })
      .getByRole("button", { name: /^first/u })
      .click();
    await page.getByLabel("后置请求名称").fill("Edited multi-output request");
    await page
      .getByLabel("这次额外请求要做什么")
      .fill("Emit panel and output_3 from the settled story.");
    await page.getByRole("button", { name: "界面产物", exact: true }).click();
    await addStyle(page, "body { color: rgb(34, 56, 78); }");
    await page
      .getByRole("button", { name: "＋ 新增产物", exact: true })
      .click();
    await page.getByLabel("产物显示位置").selectOption("sidebar");
    await page
      .getByRole("button", { name: "新建 HTML 模板", exact: true })
      .click();
    await page
      .getByLabel("HTML", { exact: true })
      .fill("<main><h2>Edited renderer</h2><!-- narraeon:content --></main>");
    await addStyle(
      page,
      'h2 { color: rgb(12, 34, 56); } h2::after { content: "<"; } /* </style><script data-css-escape>bad()</script> */',
    );
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(
      page.getByText("编排方案已保存。", { exact: true }),
    ).toBeVisible();
    const savedLibrary = await runtime<{
      presets: { id: string; draft?: { validation: unknown } }[];
    }>(page, { type: "play.read" });
    expect(
      savedLibrary.presets.find((item) => item.id === preset.preset.id)?.draft
        ?.validation,
    ).toEqual({ status: "valid" });
    await page
      .getByRole("button", { name: "应用方案修改", exact: true })
      .click();
    const content = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    await runtime(page, {
      type: "content.rename",
      packageId: content.localId,
      name: "Panel world",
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
    const created = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: "panel-world",
      packageId: content.localId,
      model: {
        provider: "chat_completions",
        modelId: "panels",
        contextWindowTokens: 64000,
        maxOutputTokens: 8192,
      },
    });
    const worldId = created.world.worldId;
    // The workbench is selected above for editing; each world independently
    // binds its own applied orchestration rather than relying on that default.
    await runtime(page, {
      type: "object-preferences.set",
      target: { kind: "world", id: worldId },
      change: { kind: "preset", id: preset.preset.id },
    });
    const head = async () =>
      (await runtime<{ head: string }>(page, { type: "world.read", worldId }))
        .head;
    const open = async () => {
      await page.goto(url);
      await page
        .getByRole("button", { name: "打开世界：Panel world", exact: true })
        .click();
    };
    await open();
    await expect(page.locator('[data-extension-mount="story"]')).toHaveCount(0);
    await page.getByLabel("你的行动").fill("Open the door.");
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();
    await expect.poll(() => pending.length).toBe(1);
    const settledHead = await head();
    expect(requestBodies[1]).toContain(
      "Emit panel and output_3 from the settled story.",
    );
    // Reopen while the follow-up is pending: a new real SSE subscription
    // restores the already committed narrative at the same endpoint.
    await open();
    await expect(page.getByText("Alex opens the door.")).toBeVisible();
    send(pending.shift()!, {
      tool_calls: [
        {
          index: 2,
          id: "emit-suggestions",
          type: "function",
          function: {
            name: "artifact_emit",
            arguments: JSON.stringify({
              output: "suggestions",
              payload: "I knock and ask.",
            }),
          },
        },
        {
          index: 1,
          id: "emit-extra",
          type: "function",
          function: {
            name: "artifact_emit",
            arguments: JSON.stringify({
              output: "output_3",
              payload: "Second edited artifact",
            }),
          },
        },
        {
          index: 0,
          id: "emit-panel",
          type: "function",
          function: {
            name: "artifact_emit",
            arguments: JSON.stringify({
              output: "panel",
              payload: "Saved panel at the same head",
            }),
          },
        },
      ],
    });
    await expect.poll(() => pending.length).toBe(1);
    const storyAttachment = page.locator(
      '.call-chain-assistant [data-extension-mount="story"] iframe[title="panel"]',
    );
    await expect(storyAttachment).toHaveCount(1);
    const panel = page.frameLocator('iframe[title="panel"]');
    await expect(
      panel.getByText("Saved panel at the same head", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .frameLocator('iframe[title="output_3"]')
        .getByText("Second edited artifact", { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .frameLocator('iframe[title="output_3"]')
        .getByText("Edited renderer", { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByText("Saved panel at the same head", { exact: true }),
    ).toHaveCSS("color", "rgb(34, 56, 78)");
    expect(await head()).toBe(settledHead);
    await expect(
      page
        .frameLocator('iframe[title="output_3"]')
        .getByRole("heading", { name: "Edited renderer" }),
    ).toHaveCSS("color", "rgb(12, 34, 56)");
    const renderedHeading = page
      .frameLocator('iframe[title="output_3"]')
      .getByRole("heading", { name: "Edited renderer" });
    expect(
      await renderedHeading.evaluate(
        (element) => getComputedStyle(element, "::after").content,
      ),
    ).toBe('"<"');
    expect(
      await renderedHeading.evaluate(
        (element) =>
          element.ownerDocument.querySelector("script[data-css-escape]") ===
          null,
      ),
    ).toBe(true);
    expect(
      (
        await runtime<{ extensions: unknown }>(page, {
          type: "world.play-decorations.read",
          worldId,
        })
      ).extensions,
    ).toMatchObject([
      {
        requests: [
          {
            displayName: "Edited multi-output request",
            mounts: expect.arrayContaining(["sidebar"]),
            status: "completed",
          },
          { displayName: "second", status: "running" },
        ],
      },
    ]);
    await expect(
      page
        .locator('[data-extension-mount="sidebar"]')
        .getByText("Edited multi-output request · 已更新", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("second · 生成中", { exact: true }),
    ).toBeVisible();
    const sidebar = page.locator('[data-extension-mount="sidebar"]');
    const outputToggle = sidebar
      .locator('[data-artifact-output="output_3"]')
      .locator(".artifact-extension-item-toggle");
    const sidebarToggle = sidebar.locator(".artifact-extension-group-toggle");
    await page.getByRole("button", { name: "此刻", exact: true }).click();
    await outputToggle.click();
    await sidebarToggle.click();
    // A second follow-up fails after the first content has become visible.
    send(pending.shift()!, { content: "No required artifact emitted." });
    await expect(
      page.getByRole("button", { name: "继续故事", exact: true }),
    ).toBeEnabled();
    await expect(sidebarToggle).toHaveAttribute("aria-expanded", "false");
    await expect(sidebarToggle).toContainText("生成失败");
    await sidebarToggle.click();
    await expect(outputToggle).toHaveAttribute("aria-expanded", "false");
    await expect(
      panel.getByText("Saved panel at the same head", { exact: true }),
    ).toBeVisible();
    expect(await head()).toBe(settledHead);
    await open();
    await expect(
      panel.getByText("Saved panel at the same head", { exact: true }),
    ).toBeVisible();
    await stop();
    await start();
    await open();
    await expect(
      panel.getByText("Saved panel at the same head", { exact: true }),
    ).toBeVisible();
    expect(await head()).toBe(settledHead);
    const owner = page
      .locator(".call-chain-assistant")
      .filter({ hasText: "Alex opens the door." });
    await expect(owner.locator('iframe[title="panel"]')).toHaveCount(1);
    await expect(
      owner
        .frameLocator('iframe[title="panel"]')
        .getByText("Saved panel at the same head", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-extension-mount="composer_above"] iframe[title="suggestions"]',
      ),
    ).toHaveCount(1);
    const composerAbove = page.locator(
      '.world-composer-dock [data-extension-mount="composer_above"]',
    );
    const aboveToggle = composerAbove.locator(
      ":scope > .artifact-extension-group-toggle",
    );
    await expect(aboveToggle).toHaveAttribute("aria-expanded", "false");
    await aboveToggle.click();
    const abovePanel = (await composerAbove.boundingBox())!;
    const actionBox = (await page.getByLabel("你的行动").boundingBox())!;
    expect(abovePanel.y + abovePanel.height).toBeLessThanOrEqual(actionBox.y);
    await page
      .frameLocator('iframe[title="suggestions"]')
      .getByRole("button", { name: "敲门询问" })
      .click();
    await expect(page.getByLabel("你的行动")).toHaveValue("I knock and ask.");

    const card = page.frameLocator('iframe[title="suggestions"]');
    await card.getByRole("button", { name: "扮演 Alex" }).click();
    const composer = page.locator(".world-composer-dock");
    await expect(page.getByLabel("你的行动")).toHaveValue("Alex waves.");
    await expect(composer.getByLabel("行动身份", { exact: true })).toHaveValue(
      "roleplay",
    );
    await expect(
      composer.getByRole("button", { name: "Alex", exact: true }),
    ).toBeVisible();
    await card.getByRole("button", { name: "Malformed role card" }).click();
    await expect(card.locator("#role-result")).toHaveText("rejected");
    await expect(page.getByLabel("你的行动")).toHaveValue("Alex waves.");
    await expect(
      composer.getByRole("button", { name: "Alex", exact: true }),
    ).toBeVisible();
    await card.getByRole("button", { name: "敲门询问" }).click();
    await expect(page.getByLabel("你的行动")).toHaveValue("I knock and ask.");
    await expect(
      composer.getByRole("button", { name: "Alex", exact: true }),
    ).toBeVisible();
    await card.getByRole("button", { name: "读取故事" }).click();
    await expect(card.locator("#story-result")).toContainText("narrator");
    await composer.getByRole("button", { name: "Alex", exact: true }).click();
    await composer
      .getByRole("button", { name: "不指定角色", exact: true })
      .click();
    expect(await head()).toBe(settledHead);
    expect(requests).toBe(3);
    await expect(
      page.getByText("second · 生成失败", { exact: true }),
    ).toBeVisible();
    expect(requestBodies[2]).not.toContain("Second edited artifact");
    expect(requestBodies[2]).not.toContain(
      "Emit panel and output_3 from the settled story.",
    );
    await page.goto(url);
    await openWorkspaceCreationTool(page);
    await openAdvancedPromptEditor(page);
    await page.getByLabel("启用 Edited multi-output request").uncheck();
    await page.getByLabel("启用 second").uncheck();
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(
      page.getByText("编排方案已保存。", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "应用方案修改", exact: true })
      .click();
    await open();
    await page
      .getByLabel("你的行动")
      .fill("Continue with saved disabled followups.");
    await page.getByRole("button", { name: "追加行动", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "继续故事", exact: true }),
    ).toBeEnabled();
    await expect.poll(() => requests).toBe(4);
    expect(pending).toHaveLength(0);
    await page.goto(url);
    await openWorkspaceCreationTool(page);
    await openAdvancedPromptEditor(page);
    await page.getByLabel("启用 场景回顾（系统示例）").check();
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(
      page.getByText("编排方案已保存。", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "应用方案修改", exact: true })
      .click();
    await open();
    await page.getByLabel("你的行动").fill("Generate the system recap.");
    await page.getByRole("button", { name: "追加行动", exact: true }).click();
    const recap = () =>
      page
        .frameLocator('iframe[title="recap"]')
        .getByText("Builtin identity survived execution", { exact: true });
    await expect(recap()).toBeVisible();
    await stop();
    await start();
    await open();
    await expect(recap()).toBeVisible();
    const finalHead = await head();
    await page.goto(url);
    await openWorkspaceCreationTool(page);
    await openAdvancedPromptEditor(page);
    await page.getByLabel("启用 场景回顾（系统示例）").uncheck();
    await page.getByRole("button", { name: "保存修改", exact: true }).click();
    await expect(
      page.getByText("编排方案已保存。", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "应用方案修改", exact: true })
      .click();
    await open();
    paginationMode = true;
    for (let index = 0; index < 21; index += 1) {
      await page.getByLabel("你的行动").fill(`Later action ${index}`);
      await page.getByRole("button", { name: "追加行动", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "继续故事", exact: true }),
      ).toBeEnabled();
    }
    await open();
    await expect(page.locator('iframe[title="recap"]')).toHaveCount(0);
    await page.getByRole("button", { name: "加载更早的故事" }).click();
    await expect(page.locator('iframe[title="recap"]')).toHaveCount(1);
    await expect(
      page
        .locator(".call-chain-assistant")
        .filter({ hasText: "Alex records the scene before leaving." })
        .frameLocator('iframe[title="recap"]')
        .getByText("Builtin identity survived execution", { exact: true }),
    ).toBeVisible();

    const fork = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.derive",
      operationId: "browser-artifact-fork",
      sourceWorldId: worldId,
      sourceHead: finalHead,
    });
    await runtime(page, {
      type: "world.rename",
      worldId: fork.world.worldId,
      name: "Artifact fork",
    });
    await runtime(page, { type: "world.delete", worldId });
    await stop();
    await start();
    await page.goto(url);
    await page
      .getByRole("button", { name: "打开世界：Artifact fork", exact: true })
      .click();
    await expect(recap()).toBeVisible();
    await expect(
      page
        .locator(".call-chain-assistant")
        .last()
        .frameLocator('iframe[title="recap"]')
        .getByText("Builtin identity survived execution", { exact: true }),
    ).toBeVisible();
    expect(
      (
        await runtime<{ head: string }>(page, {
          type: "world.read",
          worldId: fork.world.worldId,
        })
      ).head,
    ).toBe(finalHead);
    expect(requests).toBe(27);
  } catch (error: unknown) {
    throw new Error(`${String(error)}\n${serverLog}`, { cause: error });
  } finally {
    await page.goto("about:blank").catch(() => undefined);
    await stop();
    for (const response of pending) response.destroy();
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(root, { recursive: true, force: true });
  }
});

function send(response: ServerResponse, delta: object): void {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(
    `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n`,
  );
}

function presetFiles(): Record<string, string> {
  return {
    ...defaultPlayPresetFiles,
    "orchestration.yaml":
      "format: narraeon.orchestration/v1\nname: panels\ncallChain: call-chain.yaml\nplayPrompts: {}\nmounts:\n  panel: story\n  suggestions: composer_above\n  failed-panel: sidebar\nextensions: [renderers/actions.html]\n",
    "call-chain.yaml": `format: narraeon.play-call-chain/v2
followupItems:
  - { kind: user, id: first, enabled: true }
  - { kind: user, id: second, enabled: true }
  - { kind: builtin, id: "builtin:summary", enabled: false }
  - { kind: content-package, id: "package:followups", enabled: true }
narrative:
  - markdown: prompts/narrate.md
followups:
${["first", "second"]
  .map(
    (id) => `  - id: ${id}
    displayName: ${id}
    prompt: { markdown: prompts/${id}.md }
    maxArtifactBytes: 32768
    artifacts:
      - name: panel
        channel: ${id === "first" ? "panel" : "failed-panel"}
        strategy: replace
        contentType: text/plain
        save: commit
        invalidation: never
        required: true
        maxEmits: 1
${
  id === "first"
    ? `      - name: suggestions
        channel: suggestions
        strategy: replace
        contentType: text/plain
        renderer: renderers/actions.html
        rendererRevision: actions-v1
        rendererMode: app
        save: commit
        invalidation: new_operation
        required: false
        maxEmits: 1
`
    : ""
}`,
  )
  .join("")}`,
    "renderers/actions.html": `<button id="suggest">敲门询问</button><button id="role-card">扮演 Alex</button><button id="bad-role">Malformed role card</button><output id="role-result"></output><button id="read-story">读取故事</button><output id="story-result"></output><script>function ask(command,requestId,payload){parent.postMessage({namespace:"narraeon.extension.v1",command,instanceId:document.documentElement.dataset.narraeonInstance,nonce:document.documentElement.dataset.narraeonNonce,requestId,payload},"*");}document.getElementById("suggest").onclick=()=>ask("composer.set_draft","suggestion",{text:"I knock and ask."});document.getElementById("role-card").onclick=()=>ask("composer.set_draft","role",{text:"Alex waves.",action:{intent:"roleplay",actorName:"Alex"}});document.getElementById("bad-role").onclick=()=>ask("composer.set_draft","bad-role",{text:"Invalid draft",action:{intent:"roleplay",actorName:"   "}});document.getElementById("read-story").onclick=()=>ask("read_story","story",{});window.addEventListener("message",e=>{if(e.data?.type==="bridge.response"&&e.data.requestId==="bad-role")document.getElementById("role-result").textContent=e.data.ok?"accepted":"rejected";if(e.data?.type==="bridge.response"&&e.data.requestId==="story"&&e.data.ok)document.getElementById("story-result").textContent=JSON.stringify(e.data.payload.messages.map(m=>({role:m.role,text:m.text,kind:m.nodes[0]?.kind})));});</script>`,
    "prompts/first.md": "Write the panel.\n",
    "prompts/second.md": "Write the second panel.\n",
    "prompts/narrate.md": "Continue the story.\n",
  };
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
      contents: "format: narraeon.player-views/v1\nviews: []\n",
    },
  ];
}

async function addStyle(page: Page, body: string) {
  await page.getByRole("button", { name: "新建命名资源", exact: true }).click();
  const details = page
    .locator(".preset-display-editor details")
    .filter({ has: page.locator("summary", { hasText: /resource\.css/u }) })
    .last();
  await details.locator("summary").click();
  await details.locator("textarea").fill(body);
}
