import { once } from "node:events";
import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type { V1PlayCallChainView, V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "retry-effective-connection" });

interface RecordedRequest {
  path: string;
  body: {
    model: string;
    max_tokens: number;
    messages: { role: string; content?: string; tool_call_id?: string }[];
  };
}

test("重试转到当前连接，保留已结算的掷骰与玩家行动", async ({ page }) => {
  const calls: RecordedRequest[] = [];
  const reply = "门后的守卫走了过来。";
  const provider = createServer((request, response) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => (raw += chunk));
    request.on("end", () => {
      calls.push({
        path: request.url!,
        body: JSON.parse(raw) as RecordedRequest["body"],
      });
      const first = calls.length === 1;
      if (!first && request.url !== "/b/v1/chat/completions") {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "Fixture offline" } }));
        return;
      }
      const delta = first
        ? {
            tool_calls: [
              {
                index: 0,
                id: "door-check",
                type: "function",
                function: {
                  name: "d20_check",
                  arguments: JSON.stringify({
                    goal: "推开石门",
                    modifier: 3,
                    difficulty: 15,
                  }),
                },
              },
            ],
          }
        : { content: reply };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: first ? "tool_calls" : "stop" }] })}\n\n` +
          "data: [DONE]\n\n",
      );
    });
  });
  const listening = once(provider, "listening");
  provider.listen(0, "127.0.0.1");
  await listening;
  try {
    const address = provider.address();
    if (address === null || typeof address === "string")
      throw new Error("Fixture provider did not receive a port");

    await runtime(page, { type: "preferences.save", locale: "zh-CN" });
    const saveConnection = (route: string, maxOutputTokens: number) =>
      runtime<ModelConnectionLibraryView>(page, {
        type: "model.save",
        activate: true,
        connection: {
          name: `连接 ${route.toUpperCase()}`,
          presetId: "custom",
          provider: "chat_completions",
          baseUrl: `http://127.0.0.1:${address.port}/${route}/v1`,
          authMode: "none",
          modelId: `model-${route}`,
          contextWindowTokens: 64_000,
          maxOutputTokens,
        },
      });
    await saveConnection("b", 2_048);
    const original = await saveConnection("a", 1_024);
    const { localId } = await runtime<{ localId: string }>(page, {
      type: "content.create",
      gameplay: { mode: "tabletop", scheme: "d20" },
    });
    const { world } = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      packageId: localId,
      operationId: "retry-current-connection",
    });
    const inspect = () =>
      runtime<V1PlayCallChainView>(page, {
        type: "play.chain.inspect",
        worldId: world.worldId,
      });
    await page.goto(`/#/world/${world.worldId}`);
    const action = "我推开石门。";
    await page.getByLabel("你的行动", { exact: true }).fill(action);
    await page
      .getByRole("button", { name: "从全新上下文发送行动", exact: true })
      .click();

    const retry = page.getByRole("button", { name: "重试本轮", exact: true });
    await expect(retry).toBeEnabled();
    const interrupted = await inspect();
    const settled = interrupted.events.filter(
      (event) => event.kind === "tool_result" && event.callId === "door-check",
    );
    expect(settled).toEqual([
      expect.objectContaining({ ok: true, resolution: expect.any(Object) }),
    ]);
    expect(calls.map(({ path }) => path)).toEqual([
      "/a/v1/chat/completions",
      "/a/v1/chat/completions",
    ]);

    const switcher = page.getByRole("button", {
      name: "快速切换模型连接",
      exact: true,
    });
    await switcher.click();
    await page
      .getByRole("menuitemradio", { name: "连接 B model-b", exact: true })
      .click();
    await expect(switcher).toHaveAttribute("aria-expanded", "false");
    await runtime(page, {
      type: "model.delete",
      connectionId: original.activeConnectionId!,
    });
    await page.reload();
    await expect(retry).toBeEnabled();
    await retry.click();

    await expect
      .poll(() => calls.map(({ path }) => path))
      .toEqual([
        "/a/v1/chat/completions",
        "/a/v1/chat/completions",
        "/b/v1/chat/completions",
      ]);
    await expect(page.getByText(reply, { exact: true })).toBeVisible();
    await expect.poll(async () => (await inspect()).status).toBe("ready");
    const failed = calls[1]!.body;
    const retried = calls[2]!.body;
    expect(failed).toMatchObject({ model: "model-a", max_tokens: 1_024 });
    expect(retried).toMatchObject({ model: "model-b", max_tokens: 2_048 });
    expect(retried.messages).toEqual(failed.messages);
    expect(retried.messages).toContainEqual(
      expect.objectContaining({ role: "tool", tool_call_id: "door-check" }),
    );
    const completed = await inspect();
    expect(completed.events.filter((event) => event.kind === "player")).toEqual(
      [
        expect.objectContaining({
          text: action,
          committedHead: expect.any(String),
        }),
      ],
    );
    expect(
      completed.events.filter(
        (event) =>
          event.kind === "tool_result" && event.callId === "door-check",
      ),
    ).toEqual(settled);
  } finally {
    provider.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      provider.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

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
