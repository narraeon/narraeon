// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { AppErrorBoundary } from "../../src/web/AppErrorBoundary.tsx";
import {
  conversationConnectionText,
  observeConversation,
} from "../../src/web/ConversationObserver.ts";
import { preOneUpgradeRequired } from "../../src/runtime/shared/preOneUpgradeRequired.ts";
import { setWebLocale } from "../../src/web/i18n.ts";
import { runtimeErrorText } from "../../src/web/RuntimeErrorText.ts";
import {
  RuntimeClient,
  RuntimeRequestError,
} from "../../src/web/runtimeClient.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setWebLocale("zh-CN");
});

function respondWith(response: Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(response)),
  );
}

test.each([
  ["Enter an API key for this image service.", "API 密钥", "API key"],
  [
    "Select a text input and an image output node from the ComfyUI API workflow.",
    "文本输入字段",
    "text input",
  ],
  [
    "Enter an image prompt of at most 65,536 characters.",
    "65,536 个字符",
    "65,536 characters",
  ],
  ["The image job has expired or was not found.", "已过期", "expired"],
  [
    "The image job ended with status Content Moderated.",
    "已被服务过滤",
    "Content Moderated",
  ],
  [
    "The Runtime stopped. Resume the existing image task.",
    "已有的生图任务",
    "existing image task",
  ],
  ["生图服务拒绝请求（HTTP 429）。请求受到限流或额度不足。", "额度", "quota"],
  [
    "生图服务拒绝请求（HTTP 401）。请检查 API 凭据或模型权限。",
    "模型权限",
    "model access",
  ],
  ["生图服务拒绝请求（HTTP 400）。", "请求参数", "request parameters"],
  [
    "生图服务返回 HTTP 502，无法确认生成结果。",
    "无法确认",
    "outcome is unknown",
  ],
  ["图片下载失败（HTTP 410）。", "图片下载失败", "download failed"],
  [
    "Gemini 回复中没有最终图片。",
    "没有最终图片",
    "did not contain a final image",
  ],
  ["生图服务过滤了本次图片输出。", "过滤", "filtered"],
  [
    "The previous image submission could not be confirmed. A new submission can incur another charge.",
    "再次扣费",
    "another charge",
  ],
])(
  "saved and live image errors follow the current display language: %s",
  (message, zh, en) => {
    setWebLocale("zh-CN");
    const chinese = runtimeErrorText(message);
    expect(chinese).toContain(zh);
    setWebLocale("en");
    const english = runtimeErrorText(message);
    expect(english).toContain(en);
    expect(english).not.toMatch(/\p{Script=Han}/u);
    expect(runtimeErrorText(chinese)).toBe(english);
    setWebLocale("zh-CN");
    expect(runtimeErrorText(english)).toBe(chinese);
  },
);

async function requestFailure(): Promise<unknown> {
  return new RuntimeClient()
    .request({ type: "workspace.read" })
    .catch((error: unknown) => error);
}

test("意外 Runtime 错误显示服务端原文对应的友好提示", async () => {
  respondWith(
    Response.json(
      {
        statusCode: 500,
        error: "Internal Server Error",
        message: "The parent endpoint of the play operation has changed",
      },
      { status: 500 },
    ),
  );
  const failure = await requestFailure();
  expect(failure).toBeInstanceOf(RuntimeRequestError);
  expect(failure).toMatchObject({
    message: "世界端点已经变化。请刷新页面，核对当前记录。",
    protocolCode: undefined,
  });
});

test("未知错误原文不被隐藏，协议错误保留错误码", async () => {
  respondWith(
    Response.json(
      {
        protocol: "narraeon.runtime/v1",
        error: { code: "invalid_request", message: "Some new failure." },
      },
      { status: 400 },
    ),
  );
  expect(await requestFailure()).toMatchObject({
    message: "Some new failure.",
    protocolCode: "invalid_request",
  });
});

test("反向代理返回 HTML 时说明服务暂时不可用", async () => {
  respondWith(
    new Response("<html><body>502 Bad Gateway</body></html>", {
      status: 502,
      headers: { "Content-Type": "text/html" },
    }),
  );
  const failure = await requestFailure();
  expect(failure).toMatchObject({ reason: "html_body" });
  expect((failure as Error).message).toContain(
    "Narraeon 服务暂时不可用（HTTP 502）",
  );
});

test("网络断开时说明无法连接服务", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
  );
  expect(await requestFailure()).toMatchObject({
    message: "无法连接到 Narraeon 服务。请确认服务正在运行、网络连接正常。",
  });
});

test("常见 Runtime 错误都有中英文提示", () => {
  const samples = [
    preOneUpgradeRequired().message,
    "A model request is still running; wait for it to return before revising committed history.",
    "Another operation has advanced the current world; use a fresh context.",
    "Timeline editing is locked while a world revision is open",
    "This world was imported from a backup; start a fresh context before continuing.",
    "The current model context cannot continue; use a fresh context.",
    "The selected model protocol differs from this context. Switch back to its original protocol to continue, or start a fresh context.",
    "The call chain does not exist; start from the latest world state.",
    "World does not exist",
    "World Authority is being updated by another durable operation",
    "The timeline revision was committed, but current-world materialization has not reached the new endpoint.",
    "A world backup is being exported; wait for it to finish",
    "World name must contain 1 to 160 characters and no line breaks",
    "Edited player message cannot be empty",
    "The world-revision worktree changed; refresh it before writing",
    "Wait for or cancel the running AI response before changing the revision",
  ];
  for (const sample of samples) {
    setWebLocale("zh-CN");
    const chinese = runtimeErrorText(sample);
    expect(chinese, sample).toMatch(/\p{Script=Han}/u);
    setWebLocale("en");
    const english = runtimeErrorText(sample);
    expect(english, sample).not.toMatch(/\p{Script=Han}/u);
    expect(english, sample).not.toBe(sample);
  }
});

test("ordinary observation reads the same typed target snapshot using POST", async () => {
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json({
        protocol: "narraeon.runtime/v1",
        result: { kind: "setting", value: { revision: "r1", selected: null } },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(
    new RuntimeClient().readConversation({
      kind: "setting",
      id: "package-one",
      sessionId: "session-one",
    }),
  ).resolves.toEqual({
    kind: "setting",
    value: { revision: "r1", selected: null },
  });
  expect(fetch).toHaveBeenCalledWith(
    "/api/runtime/v1/observation?kind=setting&id=package-one&sessionId=session-one",
    { method: "POST" },
  );
});

test("对话同步失败时显示服务端给出的原因", async () => {
  respondWith(
    new Response(
      `event: failure\ndata: ${JSON.stringify({ message: "World does not exist" })}\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    ),
  );
  const connection = vi.fn();
  const close = observeConversation(
    { kind: "play", id: "world-one" },
    () => undefined,
    connection,
  );
  await vi.waitFor(() => expect(connection).toHaveBeenCalled());
  expect(connection).toHaveBeenCalledWith(
    "failed",
    "世界不存在，可能已被删除。",
  );
  expect(
    conversationConnectionText("failed", "世界不存在，可能已被删除。"),
  ).toBe("对话同步失败：世界不存在，可能已被删除。\u3000请重新打开此页面。");
  expect(conversationConnectionText("failed")).toBe(
    "对话同步失败，请重新打开此页面。",
  );
  close();
});

test("页面渲染出错时显示原因和重新加载按钮，而不是空白页", () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  function Broken(): never {
    throw new Error("Cannot read properties of undefined (reading 'events')");
  }
  render(createElement(AppErrorBoundary, null, createElement(Broken)));
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(screen.getByText("页面出错了")).toBeTruthy();
  expect(
    screen.getByText("Cannot read properties of undefined (reading 'events')"),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "重新加载页面" })).toBeTruthy();
  expect(screen.getByText("技术详情")).toBeTruthy();
});

test.each([
  null,
  [],
  {},
  { protocol: "narraeon.runtime/v1" },
  { protocol: "narraeon.runtime/v1", result: 42, error: {} },
])("rejects malformed successful RPC envelopes (%j)", async (payload) => {
  respondWith(Response.json(payload));
  expect(await requestFailure()).toMatchObject({
    name: "RuntimeRequestError",
    kind: "unreadable_response",
    status: 200,
  });
});

test.each([null, false, 0, ""])(
  "preserves a valid RPC result (%j)",
  async (result) => {
    respondWith(Response.json({ protocol: "narraeon.runtime/v1", result }));
    expect(await new RuntimeClient().request({ type: "workspace.read" })).toBe(
      result,
    );
  },
);

test("an unacknowledged write reports an unknown outcome without replaying the request", async () => {
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json(
        { error: { code: "proxy_error", message: "Bad gateway" } },
        { status: 502 },
      ),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  const command = new RuntimeClient().request({ type: "content.create" });
  await expect(command).rejects.toThrow("请先核对当前记录");
  await expect(command).rejects.toMatchObject({
    kind: "http",
    status: 502,
    protocolCode: undefined,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("明确拒绝重命名时直接显示原因", async () => {
  respondWith(
    Response.json(
      {
        protocol: "narraeon.runtime/v1",
        error: {
          code: "invalid_request",
          message:
            "World name must contain 1 to 160 characters and no line breaks",
        },
      },
      { status: 400 },
    ),
  );
  await expect(
    new RuntimeClient().request({
      type: "world.rename",
      worldId: "world-one",
      name: " ",
    }),
  ).rejects.toMatchObject({
    kind: "runtime",
    protocolCode: "invalid_request",
    message: "世界名称须为 1–160 个字符，且不能换行。",
  });
});

for (const locale of ["zh-CN", "en"] as const)
  test.each([
    ["", "empty_body"],
    ["<html>private-world-content</html>", "html_body"],
    ['{"private-world-content":', "invalid_json"],
    ['{"private-world-content":true}', "invalid_envelope"],
  ])("safe RPC diagnostic in " + locale + " (%s)", async (body, reason) => {
    setWebLocale(locale);
    respondWith(
      new Response(body, {
        headers: { "x-narraeon-request-id": "req-487" },
      }),
    );
    const error = await requestFailure();
    expect(error).toMatchObject({
      kind: "unreadable_response",
      status: 200,
      reason,
      requestType: "workspace.read",
      requestId: "req-487",
    });
    const message = (error as Error).message;
    expect(message).toContain("req-487");
    expect(message).not.toContain("reason=");
    expect(message).not.toContain("private-world-content");
    if (locale === "en") expect(message).not.toMatch(/\p{Script=Han}/u);
    else expect(message).toMatch(/\p{Script=Han}/u);
  });

test.each(["zh-CN", "en"] as const)(
  "a 200 response whose body stream fails is identified separately from malformed JSON (%s)",
  async (locale) => {
    setWebLocale(locale);
    respondWith(
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"protocol":'));
            controller.error(new Error("private transport detail"));
          },
        }),
        { status: 200, headers: { "x-narraeon-request-id": "req-487" } },
      ),
    );
    expect(await requestFailure()).toMatchObject({
      kind: "unreadable_response",
      status: 200,
      reason: "body_interrupted",
      requestType: "workspace.read",
      requestId: "req-487",
    });
  },
);

test("an untrusted request identifier is excluded from the safe diagnostic", async () => {
  respondWith(
    new Response("", {
      headers: { "x-narraeon-request-id": "private world text" },
    }),
  );
  const error = await requestFailure();
  expect(error).toMatchObject({ requestId: undefined });
  expect((error as Error).message).not.toContain("private world text");
});

for (const locale of ["zh-CN", "en"] as const)
  test(`an unknown write outcome keeps diagnostics without suggesting retry (${locale})`, async () => {
    setWebLocale(locale);
    respondWith(
      new Response("<html>unavailable</html>", {
        status: 503,
        headers: { "x-narraeon-request-id": "write-487" },
      }),
    );
    const failure = await new RuntimeClient()
      .request({ type: "content.create" })
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({
      reason: "html_body",
      requestType: "content.create",
      requestId: "write-487",
    });
    const message = (failure as Error).message;
    expect(message).toContain("content.create");
    expect(message).toContain("write-487");
    expect(message).toContain("503");
    expect(message).toMatch(
      locale === "en" ? /Check the current record/ : /请先核对当前记录/u,
    );
    expect(message).not.toMatch(/请稍后重试|Try again|reason=/iu);
  });

test("valid protocol JSON remains readable when incorrectly labeled as HTML", async () => {
  respondWith(
    new Response(
      JSON.stringify({
        protocol: "narraeon.runtime/v1",
        result: "valid story",
      }),
      { headers: { "content-type": "text/html" } },
    ),
  );
  expect(await new RuntimeClient().request({ type: "workspace.read" })).toBe(
    "valid story",
  );
});
