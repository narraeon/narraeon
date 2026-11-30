// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { SyncNotice } from "../../src/web/SyncNotice.tsx";
import { RuntimeRequestError } from "../../src/web/RuntimeResponse.ts";
import { setWebLocale } from "../../src/web/i18n.ts";
afterEach(cleanup);
test("a connection failure explains the problem and a pending read prevents duplicate clicks", async () => {
  setWebLocale("zh-CN");
  const pending = Promise.withResolvers<null>();
  const read = vi.fn(() => pending.promise);
  render(
    createElement(SyncNotice, {
      failed: true,
      reason: new RuntimeRequestError("无法连接到 Narraeon 服务。", {
        kind: "connection",
      }),
      onRead: read,
    }),
  );
  expect(screen.getByText("无法连接到 Narraeon 服务。")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  const button = screen.getByRole("button", { name: "正在重新加载…" });
  expect(button.hasAttribute("disabled")).toBe(true);
  fireEvent.click(button);
  expect(read).toHaveBeenCalledTimes(1);
  pending.resolve(null);
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "重新加载" }).hasAttribute("disabled"),
    ).toBe(false),
  );
  expect(
    screen.getByText("本次重新加载仍未成功，请检查原因后重试。"),
  ).toBeTruthy();
});
test("unknown exceptions never reveal raw sensitive details", () => {
  render(
    createElement(SyncNotice, {
      failed: true,
      reason: new Error("secret token raw dump"),
      onRead: vi.fn(),
    }),
  );
  expect(screen.queryByText(/secret token/)).toBeNull();
  expect(
    screen.getByText(
      "读取页面数据失败，请重新加载。如果仍然失败，请检查服务日志。",
    ),
  ).toBeTruthy();
});

test.each(["http", "protocol", "unreadable_response", "runtime"] as const)(
  "%s failures preserve their player-facing reason",
  (kind) => {
    render(
      createElement(SyncNotice, {
        failed: true,
        reason: new RuntimeRequestError("Narraeon 服务暂时不可用（HTTP 503）", {
          kind,
          status: 503,
        }),
        onRead: vi.fn(),
      }),
    );
    expect(
      screen.getByText("Narraeon 服务暂时不可用（HTTP 503）"),
    ).toBeTruthy();
  },
);

test("successful recovery removes feedback and a later fault starts a fresh attempt", async () => {
  const read = vi.fn(() => Promise.resolve(null));
  const props = { failed: true, onRead: read };
  const view = render(createElement(SyncNotice, props));
  fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
  await screen.findByText("本次重新加载仍未成功，请检查原因后重试。");
  view.rerender(createElement(SyncNotice, { ...props, failed: false }));
  expect(screen.queryByText("暂时无法同步")).toBeNull();
  view.rerender(createElement(SyncNotice, props));
  expect(
    screen.queryByText("本次重新加载仍未成功，请检查原因后重试。"),
  ).toBeNull();
});
