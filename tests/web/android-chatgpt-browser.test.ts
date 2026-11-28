// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { openAndroidChatGptBrowser } from "../../src/web/androidBridge.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("receives Android's browser launch result for the matching attempt", async () => {
  const messages = new EventTarget();
  const send = vi.fn();
  vi.stubGlobal("NarraeonAndroid", {
    postMessage: send,
    addEventListener: messages.addEventListener.bind(messages),
    removeEventListener: messages.removeEventListener.bind(messages),
  });
  const id = "00000000-0000-4000-8000-000000000001";
  const opened = openAndroidChatGptBrowser(5001, id);
  expect(send).toHaveBeenCalledWith(`open-chatgpt-browser:5001:${id}`);
  const reply = (data: string) =>
    messages.dispatchEvent(new MessageEvent("message", { data }));
  reply("chatgpt-browser-failed:different");
  reply(`chatgpt-browser-opened:${id}`);
  await expect(opened).resolves.toBe("opened");

  const failed = openAndroidChatGptBrowser(5002, id);
  reply(`chatgpt-browser-failed:${id}`);
  await expect(failed).resolves.toBe("failed");
  vi.useFakeTimers();
  const unanswered = openAndroidChatGptBrowser(5003, id);
  await vi.runAllTimersAsync();
  await expect(unanswered).resolves.toBe("unconfirmed");
});
