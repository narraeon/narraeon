import { expect, type Page } from "@playwright/test";
import {
  chatGptUsageUrl,
  type ChatGptAccount,
} from "../../src/protocol/chatGptAuth.ts";
import type {
  ModelConnectionLibraryView,
  ModelConnectionView,
} from "../../src/protocol/modelConnections.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import { v1Protocol } from "../../src/protocol/v1Version.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({ runtimeScope: "chatgpt-model-connection" });

function androidBack(page: Page) {
  return page.evaluate(() =>
    (window as { narraeonAndroidBack?: () => boolean }).narraeonAndroidBack?.(),
  );
}

for (const locale of ["zh-CN", "en"] as const) {
  test(`shows ChatGPT consent, account catalog, probe costs, and disconnect in ${locale}`, async ({
    page,
  }) => {
    const t = (zh: string, en: string) => (locale === "zh-CN" ? zh : en);
    const account: ChatGptAccount = {
      id: "workspace-chatgpt-account",
      label: "Fixture account",
      email: "account@example.test",
      status: "signed_out",
    };
    const signInRequests: boolean[] = [];
    let probes = 0;
    let refreshes = 0;
    let saved: ModelConnectionView | undefined;
    await page.request.post("/api/runtime/v1", {
      data: {
        protocol: v1Protocol,
        request: { type: "preferences.save", locale },
      },
    });
    await page.route("**/api/runtime/v1", async (route) => {
      const request = (route.request().postDataJSON() as { request: V1Request })
        .request;
      const respond = (result: unknown) =>
        route.fulfill({ json: { protocol: v1Protocol, result } });
      if (
        request.type === "model.read" ||
        request.type === "workspace.read" ||
        request.type === "model.save"
      ) {
        if (request.type === "model.save") {
          const { connection } = request;
          expect(connection.apiKey).toBeUndefined();
          expect(connection.chatGptAccountId).toBe(account.id);
          saved = {
            ...connection,
            id: "plan-connection",
            dialect: "standard",
            reasoningEffort: "provider_default",
            reasoningSummary: "provider_default",
            thinkingMode: "provider_default",
            thinkingBudgetTokens: null,
            supportsAllowedTools: false,
            assistantPrefillMode: "disabled",
            hasApiKey: false,
          };
        }
        const response = await route.fetch({
          ...(request.type === "model.save"
            ? {
                postData: JSON.stringify({
                  protocol: v1Protocol,
                  request: { type: "model.read" },
                }),
              }
            : {}),
        });
        const { result } = (await response.json()) as {
          result:
            ModelConnectionLibraryView | { model: ModelConnectionLibraryView };
        };
        const library = {
          ...("model" in result ? result.model : result),
          chatGptAvailable: true,
          configured:
            saved !== undefined && account.status === "plan_authorized",
          activeConnectionId: saved?.id ?? null,
          connections: saved === undefined ? [] : [saved],
        };
        await respond(
          request.type === "workspace.read"
            ? { ...result, model: library }
            : request.type === "model.save"
              ? { ...library, savedConnectionId: saved?.id }
              : library,
        );
      } else if (request.type === "model.chatgpt.accounts") {
        await respond(
          account.status === "signed_out" && saved === undefined
            ? []
            : [account],
        );
      } else if (request.type === "model.chatgpt.sign-in") {
        signInRequests.push(request.requestPlanConsent);
        if (request.requestPlanConsent)
          expect(request.accountId).toBe(account.id);
        await respond({ attemptId: `attempt-${signInRequests.length}` });
      } else if (request.type === "model.chatgpt.sign-in-status") {
        account.status =
          request.attemptId === "attempt-1" ? "signed_in" : "plan_authorized";
        await respond({ status: "completed", account });
      } else if (request.type === "model.chatgpt.models") {
        expect(account.status).toBe("plan_authorized");
        await respond([
          { id: "account-model", displayName: "Fixture plan model" },
        ]);
      } else if (request.type === "model.chatgpt.refresh") {
        refreshes++;
        await respond(account);
      } else if (request.type === "model.chatgpt.disconnect") {
        account.status = "signed_out";
        await respond({ account, remoteRevocationConfirmed: false });
      } else if (request.type === "model.test") {
        expect(request.connection.chatGptAccountId).toBe(account.id);
        expect(request.connection.modelId).toBe("account-model");
        probes++;
        await respond({ outcome: "quota" });
      } else {
        await route.continue();
      }
    });

    await page.goto("/#/models");
    const settings = page.getByRole("button", {
      name: t("模型设置", "Model settings"),
      exact: true,
    });
    const connectionName = "Plan fixture";
    const form = page.locator("form.config-form");
    await form.locator("#model-preset").selectOption("chatgpt-plan");
    await form
      .getByLabel(t("配置名称", "Configuration name"))
      .fill(connectionName);
    const signIn = form.getByRole("button", {
      name: t("使用 ChatGPT 继续", "Continue with ChatGPT"),
    });
    await expect(signIn).toHaveAttribute("data-oai-siwc-button", "");
    const probe = form.getByRole("button", {
      name: t("试发一条消息", "Send a test message"),
    });
    const save = form.locator("button.primary-button[type=submit]");
    await expect(probe).toBeDisabled();
    await expect(save).toBeDisabled();
    await expect(form.getByLabel("API Key", { exact: true })).toHaveCount(0);
    await expect(form.getByLabel("Base URL", { exact: true })).toHaveCount(0);
    await signIn.click();
    await expect(
      form.getByText(
        t(
          "已登录 ChatGPT，尚未授权使用套餐",
          "Signed in to ChatGPT. Plan usage is awaiting authorization.",
        ),
      ),
    ).toBeVisible();
    await expect(
      form.getByLabel(t("ChatGPT 模型", "ChatGPT model")),
    ).toHaveCount(0);
    await form
      .getByRole("button", {
        name: t("授权使用 ChatGPT 套餐", "Enable ChatGPT plan usage"),
      })
      .click();
    const intro = page.getByRole("dialog", {
      name: t("你已授权使用 ChatGPT 套餐", "You’ve enabled ChatGPT plan usage"),
    });
    await expect(intro).toBeVisible();
    await expect(intro.getByRole("link")).toHaveAttribute(
      "href",
      chatGptUsageUrl,
    );
    const gotIt = intro.getByRole("button", { name: t("知道了", "Got it") });
    await expect(gotIt).toBeFocused();
    await page.keyboard.press("Tab");
    await expect.soft(intro.getByRole("link")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect.soft(gotIt).toBeFocused();
    if (locale === "zh-CN") await page.keyboard.press("Escape");
    else expect.soft(await androidBack(page)).toBe(true);
    await expect(intro).toBeHidden();
    await expect(form.locator("#chatgpt-account")).toBeFocused();
    await expect(
      form.getByText(
        t("已授权使用 ChatGPT 套餐", "ChatGPT plan usage is authorized"),
      ),
    ).toBeVisible();
    const model = form.getByLabel(t("ChatGPT 模型", "ChatGPT model"), {
      exact: true,
    });
    await model.selectOption({ label: "Fixture plan model" });
    const followups = form.getByRole("checkbox", {
      name: t(
        "允许此连接在每轮游玩结束后自动发送额外请求，使用我的 ChatGPT 套餐或额度。",
        "Allow this connection to automatically send extra requests after each play turn using my ChatGPT plan or credits.",
      ),
    });
    await expect(followups).toHaveCount(0);
    await expect(probe).toHaveAccessibleDescription(
      t(
        "试发会发送一条短消息，使用你的 ChatGPT 套餐或额度。输出上限由 ChatGPT 决定。",
        "The test sends one short message using your ChatGPT plan or credits. ChatGPT sets the output limit.",
      ),
    );
    expect(probes).toBe(0);
    await probe.click();
    const quota = form.getByText(
      t(
        "ChatGPT 套餐或此应用的使用已达到上限。",
        "Your ChatGPT plan or this app has reached its usage limit.",
      ),
    );
    await expect(quota).toBeVisible();
    await expect(quota.getByRole("link")).toHaveAttribute(
      "href",
      chatGptUsageUrl,
    );
    expect(probes).toBe(1);
    expect(signInRequests).toEqual([false, true]);

    await save.click();
    await expect(
      page.locator(".model-active-summary").getByText("account-model"),
    ).toBeVisible();
    await expect(settings.getByText(connectionName)).toBeVisible();
    await expect(
      settings.getByText(t("ChatGPT 套餐", "ChatGPT plan")),
    ).toBeVisible();
    await expect(settings).toHaveAccessibleDescription(
      t(
        `当前连接：${connectionName} · 正在使用 ChatGPT 套餐`,
        `Current connection: ${connectionName} · Using ChatGPT plan`,
      ),
    );
    expect(saved).not.toHaveProperty("chatGptAllowFollowups");
    await page.reload();
    await expect(model).toHaveValue("account-model");
    await expect(followups).toHaveCount(0);
    await form
      .getByRole("button", {
        name: t("刷新 ChatGPT 授权", "Refresh ChatGPT authorization"),
      })
      .click();
    await expect(
      form.getByText(
        t("已刷新 ChatGPT 授权。", "ChatGPT authorization refreshed."),
      ),
    ).toBeVisible();
    expect(refreshes).toBe(1);
    await form
      .getByRole("button", {
        name: t("断开 ChatGPT 账号", "Disconnect ChatGPT account"),
      })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("断开", "Disconnect") })
      .click();
    await expect(
      form.getByText(t("已退出 ChatGPT", "Signed out of ChatGPT")),
    ).toBeVisible();
    await expect(settings.getByText(connectionName)).toBeVisible();
    await expect(
      settings.getByText(t("ChatGPT 需授权", "Authorize ChatGPT")),
    ).toBeVisible();
    await expect(settings).toHaveAccessibleDescription(
      t(
        `当前连接：${connectionName} · 需要启用 ChatGPT 套餐`,
        `Current connection: ${connectionName} · ChatGPT plan needs authorization`,
      ),
    );
    await expect(probe).toBeDisabled();
    await expect(save).toBeDisabled();
    expect(probes).toBe(1);

    // Exercise first-time plan confirmation through the other sign-in entry.
    await page.evaluate((id) => {
      localStorage.removeItem(`narraeon.chatgpt.intro.${id}`);
    }, account.id);
    const anotherAccount = form.getByRole("button", {
      name: t("登录另一个 ChatGPT 账号", "Sign in to another ChatGPT account"),
    });
    await anotherAccount.click();
    await expect(gotIt).toBeFocused();
    await gotIt.click();
    await expect(intro).toBeHidden();
    await expect(anotherAccount).toBeFocused();
    expect(signInRequests).toEqual([false, true, false]);
  });
}

test("desktop pending sign-in can be cancelled and started again", async ({
  page,
}) => {
  await page.request.post("/api/runtime/v1", {
    data: {
      protocol: v1Protocol,
      request: { type: "preferences.save", locale: "en" },
    },
  });
  let attempts = 0;
  let cancelled: string | null = null;
  const account: ChatGptAccount = {
    id: "desktop-account",
    label: "Desktop fixture",
    status: "plan_authorized",
  };
  let completed = false;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    const respond = (result: unknown) =>
      route.fulfill({ json: { protocol: v1Protocol, result } });
    if (request.type === "model.chatgpt.accounts")
      return respond(completed ? [account] : []);
    if (request.type === "model.chatgpt.sign-in")
      return respond({ attemptId: `desktop-${++attempts}` });
    if (request.type === "model.chatgpt.sign-in-status") {
      if (request.attemptId === "desktop-2")
        return respond({
          status: "expired",
          message: "Authorization timed out.",
        });
      if (
        request.attemptId === "desktop-3" &&
        cancelled === request.attemptId
      ) {
        completed = true;
        return respond({ status: "completed", account });
      }
      return respond({
        status: cancelled === request.attemptId ? "denied" : "pending",
      });
    }
    if (request.type === "model.chatgpt.sign-in-cancel") {
      cancelled = request.attemptId;
      // The third callback is already being consumed; cancellation does not
      // imply denial, and polling must still accept a successful terminal state.
      return respond({
        status: request.attemptId === "desktop-3" ? "pending" : "denied",
      });
    }
    if (request.type === "model.chatgpt.models")
      return respond([{ id: "fixture-model", displayName: "Fixture model" }]);
    return route.continue();
  });
  await page.goto("/#/models");
  await page.locator("#model-preset").selectOption("chatgpt-plan");
  const signIn = page.getByRole("button", { name: "Continue with ChatGPT" });
  await expect(page.locator("#chatgpt-account")).toHaveCount(0);
  await expect(signIn).toHaveClass(/primary-button/u);
  await signIn.click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Finish signing in to ChatGPT/u }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Cancel sign-in" })
    .click({ timeout: 2000 });
  await expect(
    page.getByText("ChatGPT sign-in was canceled.", { exact: true }),
  ).toBeVisible();
  await expect(signIn).toBeEnabled();
  await expect(signIn).toBeFocused();
  expect(cancelled).toBe("desktop-1");
  await signIn.click();
  await expect(
    page.getByText("Authorization timed out.", { exact: true }),
  ).toBeVisible();
  await expect(signIn).toBeEnabled();
  await signIn.click();
  await page.getByRole("button", { name: "Cancel sign-in" }).click();
  const intro = page.getByRole("dialog", {
    name: "You’ve enabled ChatGPT plan usage",
  });
  await expect(intro).toBeVisible();
  await intro.getByRole("button", { name: "Got it" }).click();
  await expect(page.locator("#chatgpt-account")).toHaveValue(account.id);
  await expect(page.locator("#chatgpt-account")).toBeFocused();
  await expect(
    page.getByText("ChatGPT sign-in was canceled.", { exact: true }),
  ).toHaveCount(0);
  expect(attempts).toBe(3);
  expect(cancelled).toBe("desktop-3");
});

test("pending cancel exposes failure, guards rapid retries, and follows the terminal poll", async ({
  page,
}) => {
  await page.request.post("/api/runtime/v1", {
    data: {
      protocol: v1Protocol,
      request: { type: "preferences.save", locale: "en" },
    },
  });
  const accountsGate = Promise.withResolvers<void>();
  const cancelGate = Promise.withResolvers<void>();
  const lateCancelGate = Promise.withResolvers<void>();
  let attempts = 0;
  let cancels = 0;
  let terminal = false;
  let nextAttemptPolls = 0;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    const respond = (result: unknown) =>
      route.fulfill({ json: { protocol: v1Protocol, result } });
    const reject = (message: string) =>
      route.fulfill({
        status: 400,
        json: {
          protocol: v1Protocol,
          error: { code: "invalid_request", message },
        },
      });
    if (request.type === "model.chatgpt.accounts") {
      await accountsGate.promise;
      return respond([]);
    }
    if (request.type === "model.chatgpt.sign-in")
      return respond({ attemptId: `cancel-${++attempts}` });
    if (request.type === "model.chatgpt.sign-in-status") {
      if (request.attemptId === "cancel-2") nextAttemptPolls++;
      return respond({
        status:
          request.attemptId === "cancel-1" && terminal ? "denied" : "pending",
      });
    }
    if (request.type === "model.chatgpt.sign-in-cancel") {
      cancels++;
      if (cancels === 1) {
        await cancelGate.promise;
        return reject("The cancel request failed.");
      }
      if (cancels === 2) {
        terminal = true;
        await lateCancelGate.promise;
        return reject("Late cancel failure.");
      }
      return reject("Unexpected duplicate cancellation.");
    }
    return route.continue();
  });
  try {
    await page.goto("/#/models");
    await page.locator("#model-preset").selectOption("chatgpt-plan");
    await expect(page.getByText("Loading ChatGPT accounts…")).toBeVisible();
    await expect(page.locator("#chatgpt-account")).toHaveCount(0);
    accountsGate.resolve();
    const signIn = page.getByRole("button", { name: "Continue with ChatGPT" });
    await expect(signIn).toHaveClass(/primary-button/u);
    await signIn.click();
    const cancel = page.getByRole("button", { name: "Cancel sign-in" });
    await cancel.click();
    await expect.poll(() => cancels).toBe(1);
    await expect(cancel).toBeDisabled();
    await expect(
      page.getByRole("status").filter({ hasText: "Canceling sign-in…" }),
    ).toBeVisible();
    // A rapid second click while the first RPC has not returned must do nothing.
    await cancel.evaluate((button: HTMLButtonElement) => button.click());
    cancelGate.resolve();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "The cancel request failed." }),
    ).toBeVisible();
    await expect(cancel).toBeEnabled();
    await expect(cancel).toBeFocused();
    expect(cancels).toBe(1);

    await cancel.click();
    await expect.poll(() => cancels).toBe(2);
    await expect(signIn).toBeEnabled();
    await expect(signIn).toBeFocused();
    await expect(
      page.getByText("ChatGPT sign-in was canceled.", { exact: true }),
    ).toBeVisible();
    // The terminal poll won the race. A late RPC failure must not affect the
    // next attempt, even if the first cancellation had no HTTP receipt.
    await signIn.click();
    await expect(cancel).toBeEnabled();
    const lateResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith("/api/runtime/v1") &&
        (response.request().postDataJSON() as { request: V1Request }).request
          .type === "model.chatgpt.sign-in-cancel",
    );
    lateCancelGate.resolve();
    expect((await lateResponse).status()).toBe(400);
    const pollsAtResponse = nextAttemptPolls;
    await expect.poll(() => nextAttemptPolls).toBeGreaterThan(pollsAtResponse);
    await expect(
      page.getByText("Late cancel failure.", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: /Finish signing in to ChatGPT/u }),
    ).toBeVisible();
    expect(attempts).toBe(2);
    expect(cancels).toBe(2);
  } finally {
    accountsGate.resolve();
    cancelGate.resolve();
    lateCancelGate.resolve();
  }
});

test("mobile pending sign-in to another account can be cancelled without losing the selected account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.request.post("/api/runtime/v1", {
    data: {
      protocol: v1Protocol,
      request: { type: "preferences.save", locale: "en" },
    },
  });
  // Simulate the native bridge receipt; the browser must never open an actual
  // OAuth provider while exercising the shared mobile cancellation form.
  await page.addInitScript(() => {
    class Bridge extends EventTarget {
      postMessage(message: string): void {
        if (message.startsWith("open-chatgpt-browser:")) {
          const attemptId = message.split(":")[2];
          this.dispatchEvent(
            new MessageEvent("message", {
              data: `chatgpt-browser-opened:${attemptId}`,
            }),
          );
        }
      }
    }
    Object.defineProperty(window, "NarraeonAndroid", { value: new Bridge() });
  });
  const accounts: ChatGptAccount[] = [
    {
      id: "active-account",
      label: "Existing account",
      status: "plan_authorized",
    },
    { id: "other-account", label: "Other account", status: "signed_out" },
  ];
  let cancelled = false;
  await page.route("**/api/runtime/v1", async (route) => {
    const { request } = route.request().postDataJSON() as {
      request: V1Request;
    };
    const respond = (result: unknown) =>
      route.fulfill({ json: { protocol: v1Protocol, result } });
    if (request.type === "model.chatgpt.accounts") return respond(accounts);
    if (request.type === "model.chatgpt.models")
      return respond([{ id: "fixture-model", displayName: "Fixture model" }]);
    if (request.type === "model.chatgpt.sign-in")
      return respond({
        attemptId: "mobile-attempt",
        androidBrowserPort: 12345,
      });
    if (request.type === "model.chatgpt.sign-in-status")
      return respond({ status: cancelled ? "denied" : "pending" });
    if (request.type === "model.chatgpt.sign-in-cancel") {
      expect(request.attemptId).toBe("mobile-attempt");
      cancelled = true;
      return respond({ status: "denied" });
    }
    return route.continue();
  });
  await page.goto("/#/models");
  await page.locator("#model-preset").selectOption("chatgpt-plan");
  const account = page.locator("#chatgpt-account");
  await account.selectOption("active-account");
  await page
    .getByRole("button", { name: "Sign in to another ChatGPT account" })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: /Finish signing in/u }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel sign-in" }).click();
  await expect(
    page.getByText("ChatGPT sign-in was canceled.", { exact: true }),
  ).toBeVisible();
  await expect(account).toHaveValue("active-account");
  await expect(account).toBeFocused();
  expect(cancelled).toBe(true);
});
