import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "orchestration-status" });

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

test("clean current orchestration leaves room for both prompt editors", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "en" });
  const { preset } = await runtime<{ preset: { id: string } }>(page, {
    type: "play.copy",
    presetId: "builtin-template-interactive-fiction",
  });
  for (const { width, height, widerText } of [
    { width: 390, height: 844, widerText: true },
    { width: 390, height: 844 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(`/#/orchestrations/${preset.id}`);
    // Exercise text wrapping and the measured footprint of wider navigation
    // labels without depending on the fonts installed on the host.
    const textSpacing = widerText
      ? await page.addStyleTag({
          content:
            ":root { letter-spacing: 0.04em; } .play-prompt-view-nav > button { min-inline-size: 182px; }",
        })
      : undefined;
    for (const name of ["Play", "Setting improvement"]) {
      await page.getByRole("tab", { name, exact: true }).click();
      if (name === "Play") {
        const standard = page.getByRole("button", {
          name: "Standard configuration",
          exact: true,
        });
        const advanced = page.getByRole("button", {
          name: "Advanced arrangement",
          exact: true,
        });
        await advanced.click();
        if (width === 390) {
          const standardBounds = (await standard.boundingBox())!;
          const advancedBounds = (await advanced.boundingBox())!;
          expect(standardBounds.y).toBe(advancedBounds.y);
          expect(standardBounds.height).toBeGreaterThanOrEqual(36);
          expect(advancedBounds.height).toBeGreaterThanOrEqual(36);
        }
      }
      const panel = page.getByRole("tabpanel", { name, exact: true });
      const prompt = panel.getByLabel("Prompt text", { exact: true });
      const status = page.locator(".play-preset-editor-actions details");
      const summary = status.locator("summary");
      await expect(summary).toHaveText("Orchestration validated");
      await expect(status).not.toHaveAttribute("open", "");
      await expect
        .poll(async () => (await status.boundingBox())?.height)
        .toBeLessThan(46);
      await expect(prompt).toBeInViewport({ ratio: 0.15 });
      // The sticky footer can cover part of the textarea within the viewport.
      const { visibleHeight, visibleLines } = await prompt.evaluate(
        (element) => {
          const body = element.getBoundingClientRect();
          const editor = element.closest(".ordered-play-content")!;
          const editorBounds = editor.getBoundingClientRect();
          const footer = document.querySelector(".play-preset-editor-actions")!;
          const clipTop = Math.max(0, editorBounds.top);
          const clipBottom = Math.min(
            window.innerHeight,
            editorBounds.bottom,
            footer.getBoundingClientRect().top,
          );
          const visibleHeight =
            Math.min(body.bottom, clipBottom) - Math.max(body.top, clipTop);
          const style = getComputedStyle(element);
          const textTop =
            body.top +
            parseFloat(style.borderTopWidth) +
            parseFloat(style.paddingTop);
          const textBottom =
            body.bottom -
            parseFloat(style.borderBottomWidth) -
            parseFloat(style.paddingBottom);
          const visibleTextHeight =
            Math.min(textBottom, clipBottom) - Math.max(textTop, clipTop);
          return {
            visibleHeight,
            visibleLines: visibleTextHeight / parseFloat(style.lineHeight),
          };
        },
      );
      const layout = `${name} at ${width}×${height}${widerText ? " with wider text" : ""}`;
      expect(visibleHeight, layout).toBeGreaterThan(44);
      expect(visibleLines, layout).toBeGreaterThanOrEqual(3);
      await expect(
        page.getByRole("button", { name: "Save draft only" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Apply orchestration changes" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Save and apply" }),
      ).toHaveCount(0);
      await summary.press("Enter");
      await expect(status).toHaveAttribute("open", "");
      await expect(status).toContainText(
        "Worlds and content packages using this orchestration will use its applied changes on their next normal send.",
      );
      await summary.press("Enter");
      await expect(status).not.toHaveAttribute("open", "");
      await expect(summary).toBeFocused();
    }
    await textSpacing?.evaluate((style) => {
      style.parentNode?.removeChild(style);
    });
  }
});

for (const locale of ["en", "zh-CN"] as const) {
  test(`next play send uses the applied orchestration revision (${locale})`, async ({
    page,
  }) => {
    const cn = locale === "zh-CN";
    const requests: string[] = [];
    const provider = createServer((request, response) => {
      request.setEncoding("utf8");
      let body = "";
      request.on("data", (chunk: string) => {
        body += chunk;
      });
      request.on("end", () => {
        requests.push(body);
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(
          `data: ${JSON.stringify({
            choices: [
              { delta: { content: `Orchestration reply ${requests.length}` } },
            ],
          })}\n\ndata: [DONE]\n\n`,
        );
      });
    });
    await new Promise<void>((resolve) =>
      provider.listen(0, "127.0.0.1", resolve),
    );
    const address = provider.address();
    if (!address || typeof address === "string")
      throw new Error("No fixture port");
    try {
      await runtime(page, { type: "preferences.save", locale });
      const model = {
        provider: "chat_completions" as const,
        modelId: "orchestration-status",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
      };
      await runtime(page, {
        type: "model.save",
        activate: true,
        connection: {
          ...model,
          name: "Status fixture",
          presetId: "custom",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "fixture",
        },
      });
      const { localId: packageId } = await runtime<{ localId: string }>(page, {
        type: "content.create",
      });
      const {
        world: { worldId },
      } = await runtime<{ world: { worldId: string } }>(page, {
        type: "world.create",
        operationId: crypto.randomUUID(),
        packageId,
        model,
      });
      const create = (name: string) =>
        runtime<{ preset: { id: string } }>(page, {
          type: "play.create",
          name,
        });
      const { preset: a } = await create("Preset A");
      const { preset: b } = await create("Preset B");
      const chooseWorld = (id: string) =>
        runtime(page, {
          type: "object-preferences.set",
          target: { kind: "world", id: worldId },
          change: { kind: "preset", id },
        });
      await chooseWorld(a.id);
      const open = async (id: string) => {
        await page.goto(`/#/orchestrations/${id}`);
        // A hash transition may briefly leave the previous scheme's editor
        // mounted. Wait for the intended scheme, then enter its own advanced view.
        const picker = page.getByRole("combobox", {
          name: cn ? "切换编排方案" : "Switch orchestration",
          exact: true,
        });
        await expect(picker).toHaveValue(id);
        const advanced = editor.getByRole("button", {
          name: cn ? "高级编排" : "Advanced arrangement",
          exact: true,
        });
        await expect(advanced).toBeEnabled();
        if ((await advanced.getAttribute("aria-pressed")) !== "true")
          await advanced.click();
        await expect(advanced).toHaveAttribute("aria-pressed", "true");
        await expect(
          editor.getByRole("button", {
            name: cn ? "新增提示词" : "Add prompt",
            exact: true,
          }),
        ).toBeVisible();
      };
      const editor = page.getByRole("region", {
        name: cn ? "编排方案编辑器" : "Orchestration editor",
      });
      const activeHint = cn
        ? "选择此方案的世界或内容包将在下次正常发送使用已应用修改。"
        : "Worlds and content packages using this orchestration will use its applied changes on their next normal send.";
      const savedDraftHint = cn
        ? "请应用已保存的草稿以使其在选择此方案的对象中生效。"
        : "Apply the saved draft to use it in objects that select this orchestration.";
      const save = editor.getByRole("button", {
        name: cn ? "仅保存草稿" : "Save draft only",
        exact: true,
      });
      const apply = editor.getByRole("button", {
        name: cn ? "应用方案修改" : "Apply orchestration changes",
        exact: true,
      });
      const expectApplied = async () => {
        const status = editor.locator(".play-preset-editor-actions details");
        const summary = status.locator("summary");
        await expect(summary).toBeFocused();
        await summary.press("Enter");
        await expect(
          status.getByText(activeHint, { exact: true }),
        ).toBeVisible();
      };
      const addPrompt = async (body: string, publish = false) => {
        await editor
          .getByRole("button", {
            name: cn ? "新增提示词" : "Add prompt",
            exact: true,
          })
          .click();
        await editor
          .getByRole("textbox", {
            name: cn ? "提示词正文" : "Prompt text",
            exact: true,
          })
          .fill(body);
        if (publish) {
          await editor
            .getByRole("button", {
              name: cn ? "保存并应用" : "Save and apply",
              exact: true,
            })
            .press("Enter");
        } else {
          await save.click();
          await expect(save).toBeDisabled();
          await expect(apply).toBeEnabled();
        }
      };
      const send = async (turn: number) => {
        await page.goto(`/#/world/${worldId}`);
        const input = page.getByRole("textbox", {
          name: cn ? "你的行动" : "Your action",
          exact: true,
        });
        await input.fill(`Orchestration status turn ${turn}`);
        await page.getByLabel(cn ? "更多" : "More", { exact: true }).click();
        await page
          .getByRole("button", {
            name: cn
              ? "用新对话继续（保留故事进度）"
              : "Continue in a new chat (keep story progress)",
            exact: true,
          })
          .click();
        await expect(
          page.getByText(`Orchestration reply ${turn}`, { exact: true }),
        ).toBeVisible();
        await expect(input).toBeEnabled();
        return requests[turn - 1];
      };

      await open(a.id);
      const aPrompt = "A applied revision marker.";
      await addPrompt(aPrompt, true);
      await expectApplied();

      await open(b.id);
      await editor
        .locator(".play-preset-editor-actions details summary")
        .click();
      await expect(editor.getByText(activeHint, { exact: true })).toBeVisible();
      const appliedPrompt = "B applied revision marker.";
      await addPrompt(appliedPrompt);
      await expect(
        editor.getByText(savedDraftHint, { exact: true }),
      ).toBeVisible();
      // Editing B neither applies its draft nor changes the existing world binding to A.
      const aRequest = await send(1);
      expect(aRequest).toContain(aPrompt);
      expect(aRequest).not.toContain(appliedPrompt);

      await open(b.id);
      await apply.press("Enter");
      await expectApplied();
      await chooseWorld(b.id);
      const bRequest = await send(2);
      expect(bRequest).toContain(appliedPrompt);
      expect(bRequest).not.toContain(aPrompt);

      await open(b.id);
      const draftPrompt = "B newer revision marker.";
      await addPrompt(draftPrompt);
      await expect(
        editor.getByText(savedDraftHint, { exact: true }),
      ).toBeVisible();
      const previousRevision = await send(3);
      expect(previousRevision).toContain(appliedPrompt);
      expect(previousRevision).not.toContain(draftPrompt);

      await open(b.id);
      await apply.press("Enter");
      await expectApplied();
      expect(await send(4)).toContain(draftPrompt);
    } finally {
      provider.closeAllConnections();
      await new Promise<void>((resolve) => provider.close(() => resolve()));
    }
  });
}
