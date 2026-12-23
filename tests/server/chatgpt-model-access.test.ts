import { createHmac, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import openBrowser from "open";

import {
  chatGptPlanBaseUrl,
  type ChatGptAccount,
  type ChatGptSignInAttempt,
} from "../../src/protocol/chatGptAuth.ts";
import type { SaveModelConnectionInput } from "../../src/protocol/modelConnections.ts";
import type {
  ConversationState,
  ConversationUpdate,
} from "../../src/protocol/conversationObservation.ts";
import { v1Protocol, type V1Request } from "../../src/protocol/v1.ts";
import { ChatGptAuth } from "../../src/runtime/model/ChatGptAuth.ts";
import { startWebServer } from "../../src/server/startWebServer.ts";
import { availableRuntimePort } from "../support/runtimeServer.ts";

vi.mock("open", () => ({ default: vi.fn() }));

const accountId = "opaque-local-account";
const bearer = "the-fixture-subscription-token";
const plan: SaveModelConnectionInput = {
  name: "Local subscription",
  presetId: "chatgpt-plan",
  authMode: "chatgpt",
  provider: "openai_responses",
  baseUrl: chatGptPlanBaseUrl,
  chatGptAccountId: accountId,
  modelId: "test-account-model",
  contextWindowTokens: 128_000,
  maxOutputTokens: 16_000,
};

async function start(
  workspace: string,
  host: "127.0.0.1" | "0.0.0.0",
  trustedOrigins?: string[],
  mobileStartupKey?: Buffer,
) {
  const port = await availableRuntimePort();
  const server = await startWebServer({
    host,
    port,
    paths: {
      dataRoot: join(workspace, "data"),
      configRoot: join(workspace, "config"),
      logRoot: join(workspace, "logs"),
    },
    staticRoot: workspace,
    logger: false,
    ...(trustedOrigins === undefined ? {} : { trustedOrigins }),
    ...(mobileStartupKey === undefined ? {} : { mobileStartupKey }),
  });
  const origin = trustedOrigins?.[0] ?? `http://127.0.0.1:${port}`;
  return {
    origin,
    server,
    close: () => server.close(),
    async rpc(
      request: V1Request,
      headers: Record<string, string> = { origin },
    ) {
      const response = await server.inject({
        method: "POST",
        url: "/api/runtime/v1",
        headers: { host: new URL(origin).host, ...headers },
        payload: { protocol: v1Protocol, request },
      });
      expect(response.body).not.toContain(bearer);
      return response.json<unknown>();
    },
  };
}

test("self-hosted Web origins can use a saved ChatGPT plan, including after restart", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "narraeon-chatgpt-access-"));
  const configRoot = join(workspace, "config");
  const identity: ChatGptAccount = {
    id: accountId,
    label: "Fixture",
    status: "plan_authorized",
  };
  vi.spyOn(ChatGptAuth.prototype, "listAccounts").mockImplementation(() =>
    Promise.resolve([{ ...identity }]),
  );
  const listModels = vi
    .spyOn(ChatGptAuth.prototype, "listModels")
    .mockResolvedValue([{ id: plan.modelId, displayName: "Fixture model" }]);
  const readToken = vi
    .spyOn(ChatGptAuth.prototype, "getAccessToken")
    .mockResolvedValue(bearer);
  vi.spyOn(ChatGptAuth.prototype, "disconnect").mockImplementation(() => {
    identity.status = "signed_out";
    return Promise.resolve({
      account: { ...identity },
      remoteRevocationConfirmed: true,
    });
  });
  const modelFetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    const event = {
      type: "response.completed",
      response: {
        id: "resp-plan",
        status: "completed",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [
              { type: "output_text", text: "The local fixture replied." },
            ],
          },
        ],
      },
    };
    return Promise.resolve(
      new Response(`data: ${JSON.stringify(event)}\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
  });

  try {
    await writeFile(join(workspace, "index.html"), "<main>Narraeon</main>");
    const lan = await start(workspace, "0.0.0.0", ["http://192.168.1.8:4317"]);
    try {
      await expect(
        lan.rpc({ type: "model.chatgpt.accounts" }),
      ).resolves.toMatchObject({
        result: [{ id: accountId, status: "plan_authorized" }],
      });
      await expect(
        lan.rpc({ type: "model.chatgpt.accounts" }, {}),
      ).resolves.toMatchObject({
        error: { details: { chatGptAuthError: "local_only" } },
      });
      await expect(
        lan.rpc({
          type: "model.save",
          connection: { ...plan, baseUrl: "https://not-openai.example/v1" },
        }),
      ).resolves.toMatchObject({ error: { code: "invalid_request" } });
      expect(listModels).not.toHaveBeenCalled();
      await expect(
        lan.rpc({ type: "model.save", connection: plan }),
      ).resolves.toMatchObject({
        result: {
          chatGptAvailable: true,
          configured: true,
          connections: [
            {
              chatGptAccountId: accountId,
              hasApiKey: false,
            },
          ],
        },
      });
      const stored = await readFile(
        join(configRoot, "model-connections-v1.json"),
        "utf8",
      );
      expect(stored).not.toMatch(
        /apiKey|accessToken|refreshToken|chatGptAllowFollowups/u,
      );
      await expect(
        lan.rpc({ type: "model.test", connection: plan }),
      ).resolves.toMatchObject({
        result: { outcome: "success" },
      });
      expect(readToken).toHaveBeenCalledTimes(1);
      expect(modelFetch).toHaveBeenCalledTimes(1);
      const [url, init] = modelFetch.mock.calls[0]!;
      expect(url instanceof Request ? url.url : url.toString()).toBe(
        `${chatGptPlanBaseUrl}/responses`,
      );
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        `Bearer ${bearer}`,
      );
    } finally {
      await lan.close();
    }
    for (const deployment of [
      {
        host: "0.0.0.0",
        origin: "http://192.168.1.8:4317",
        headers: {},
      },
      {
        host: "127.0.0.1",
        origin: "https://proxy.example",
        headers: { forwarded: "for=192.168.1.42;proto=https" },
      },
    ] as const) {
      const remote = await start(workspace, deployment.host, [
        deployment.origin,
      ]);
      try {
        const headers = {
          ...deployment.headers,
          host: new URL(deployment.origin).host,
          origin: deployment.origin,
        };
        await expect(
          remote.rpc({ type: "model.read" }, headers),
        ).resolves.toMatchObject({
          result: {
            chatGptAvailable: true,
            configured: true,
            connections: [{ chatGptAccountId: accountId }],
          },
        });
        await expect(
          remote.rpc({ type: "model.chatgpt.accounts" }, headers),
        ).resolves.toMatchObject({
          result: [{ id: accountId, status: "plan_authorized" }],
        });
        await expect(
          remote.rpc({ type: "model.chatgpt.models", accountId }, headers),
        ).resolves.toMatchObject({
          result: [{ id: plan.modelId }],
        });
        await expect(
          remote.rpc({ type: "model.test", connection: plan }, headers),
        ).resolves.toMatchObject({
          result: { outcome: "success" },
        });
        await expect(
          remote.rpc(
            { type: "model.test", connection: plan },
            {
              ...headers,
              origin: "https://untrusted.example",
              "x-forwarded-host": headers.host,
            },
          ),
        ).resolves.toMatchObject({ error: "Untrusted Runtime origin" });
        await expect(
          remote.rpc(
            { type: "model.test", connection: plan },
            {
              ...headers,
              host: "untrusted.example",
              "x-forwarded-host": headers.host,
            },
          ),
        ).resolves.toMatchObject({ error: "Untrusted Runtime host" });
      } finally {
        await remote.close();
      }
    }
    expect(readToken).toHaveBeenCalledTimes(3);
    expect(modelFetch).toHaveBeenCalledTimes(3);

    const reopened = await start(workspace, "127.0.0.1");
    try {
      await expect(reopened.rpc({ type: "model.read" })).resolves.toMatchObject(
        {
          result: { configured: true },
        },
      );
      await reopened.rpc({ type: "model.chatgpt.disconnect", accountId });
      await expect(reopened.rpc({ type: "model.read" })).resolves.toMatchObject(
        {
          result: {
            configured: false,
            connections: [{ chatGptAccountId: accountId }],
          },
        },
      );
      await expect(
        reopened.rpc({ type: "model.test", connection: plan }),
      ).resolves.toMatchObject({
        error: { details: { chatGptAuthError: "sign_in_required" } },
      });
      expect(modelFetch).toHaveBeenCalledTimes(3);
    } finally {
      await reopened.close();
    }
  } finally {
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("play workspace POST read and SSE share scoped plan capability through reconnect and revocation", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "narraeon-workspace-plan-"));
  const identity: ChatGptAccount = {
    id: accountId,
    label: "Fixture",
    status: "plan_authorized",
  };
  vi.spyOn(ChatGptAuth.prototype, "listAccounts").mockImplementation(() =>
    Promise.resolve([{ ...identity }]),
  );
  vi.spyOn(ChatGptAuth.prototype, "listModels").mockResolvedValue([
    { id: plan.modelId, displayName: "Fixture" },
  ]);
  const readToken = vi
    .spyOn(ChatGptAuth.prototype, "getAccessToken")
    .mockResolvedValue(bearer);
  vi.spyOn(ChatGptAuth.prototype, "disconnect").mockImplementation(() => {
    identity.status = "signed_out";
    return Promise.resolve({
      account: { ...identity },
      remoteRevocationConfirmed: true,
    });
  });
  const aborts: AbortController[] = [];
  try {
    await writeFile(join(workspace, "index.html"), "<main>Fixture</main>");
    const web = await start(workspace, "127.0.0.1");
    try {
      const connection = await web.rpc({
        type: "model.save",
        connection: plan,
      });
      expect(connection).toMatchObject({ result: { configured: true } });
      const pkg = (await web.rpc({
        type: "content.create-sample",
        locale: "en",
      })) as { result: { localId: string } };
      const created = (await web.rpc({
        type: "world.create",
        operationId: "plan-world",
        packageId: pkg.result.localId,
      })) as { result: { world: { worldId: string } } };
      const worldId = created.result.world.worldId;
      const query = `kind=play&id=${worldId}`;
      const snapshot = async (origin?: string) => {
        const response = await web.server.inject({
          method: "POST",
          url: `/api/runtime/v1/observation?${query}`,
          headers: {
            host: new URL(web.origin).host,
            ...(origin === undefined ? {} : { origin }),
          },
        });
        expect(response.body).not.toContain(bearer);
        expect(response.statusCode).toBe(200);
        const body = response.json<{ result: ConversationState }>();
        if (body.result.kind !== "play") throw Error("Unexpected target");
        return body.result.workspace;
      };
      const connect = async (method: "GET" | "POST", origin?: string) => {
        const abort = new AbortController();
        aborts.push(abort);
        const response = await fetch(
          `${web.origin}/api/runtime/v1/events?${query}`,
          {
            method,
            headers: origin === undefined ? {} : { origin },
            signal: abort.signal,
          },
        );
        expect(response.status).toBe(200);
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const read = async () => {
          for (;;) {
            const end = buffer.indexOf("\n\n");
            if (end !== -1) {
              const frame = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const data = frame
                .split("\n")
                .find((line) => line.startsWith("data: "));
              if (!frame.includes("event: observation") || data === undefined)
                continue;
              expect(data).not.toContain(bearer);
              const update = (
                JSON.parse(data.slice(6)) as { update: ConversationUpdate }
              ).update;
              if (
                update.kind === "snapshot" &&
                update.value.kind === "play" &&
                update.value.workspace != null
              )
                return update.value.workspace;
              continue;
            }
            const next = await reader.read();
            if (next.done) throw Error("SSE ended before a play snapshot");
            const bytes: unknown = next.value;
            if (!(bytes instanceof Uint8Array))
              throw Error("Invalid SSE bytes");
            buffer += decoder.decode(bytes, { stream: true });
          }
        };
        return { read, abort };
      };
      const authorized = await snapshot(web.origin);
      expect(authorized?.core.model).toMatchObject({
        configured: true,
        usingChatGptPlan: true,
      });
      const stream = await connect("POST", web.origin);
      expect((await stream.read()).core.model).toEqual(authorized?.core.model);
      const native = await snapshot();
      expect(native?.core.model).toMatchObject({
        configured: false,
        usingChatGptPlan: false,
      });
      const legacy = await connect("GET", web.origin);
      expect((await legacy.read()).core.model.configured).toBe(false);
      legacy.abort.abort();
      const untrusted = await web.server.inject({
        method: "POST",
        url: `/api/runtime/v1/observation?${query}`,
        headers: {
          host: new URL(web.origin).host,
          origin: "https://untrusted.example",
        },
      });
      expect(untrusted.statusCode).toBe(403);
      await web.rpc({ type: "model.chatgpt.disconnect", accountId });
      const revoked = await stream.read();
      expect(revoked.core.model).toMatchObject({
        configured: false,
        usingChatGptPlan: false,
      });
      stream.abort.abort();
      const reconnect = await connect("POST", web.origin);
      expect((await reconnect.read()).core.model).toEqual(
        (await snapshot(web.origin))?.core.model,
      );
      reconnect.abort.abort();
      expect(readToken).not.toHaveBeenCalled();
    } finally {
      for (const abort of aborts) abort.abort();
      await web.close();
    }
  } finally {
    vi.restoreAllMocks();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("sign-in from a trusted proxy still returns through the Runtime host's loopback browser callback", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "narraeon-chatgpt-sign-in-"));
  try {
    await writeFile(join(workspace, "index.html"), "<main>Narraeon</main>");
    const proxy = await start(workspace, "127.0.0.1", [
      "https://proxy.example",
    ]);
    try {
      const response = await proxy.rpc({
        type: "model.chatgpt.sign-in",
        requestPlanConsent: false,
      });
      const { result } = response as { result: { attemptId: string } };
      expect(result.attemptId).toBeTypeOf("string");
      expect(Object.keys(result)).toEqual(["attemptId"]);
      expect(openBrowser).toHaveBeenCalledOnce();
      const [authorization] = vi.mocked(openBrowser).mock.calls[0]!;
      const parameters = new URL(authorization).searchParams;
      const callback = new URL(parameters.get("redirect_uri")!);
      expect(callback.protocol).toBe("http:");
      expect(callback.hostname).toBe("127.0.0.1");
      expect(callback.pathname).toBe("/auth/callback");
      callback.searchParams.set("state", parameters.get("state")!);
      callback.searchParams.set("error", "access_denied");
      expect((await fetch(callback)).status).toBe(200);
      await expect(
        proxy.rpc({
          type: "model.chatgpt.sign-in-status",
          attemptId: result.attemptId,
        }),
      ).resolves.toMatchObject({
        result: { status: "denied" },
      });
    } finally {
      await proxy.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("Android opens a single-use browser handoff on its callback listener and can retry after cancelling", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "narraeon-android-sign-in-"));
  const key = randomBytes(32);
  const cookie =
    "narraeon_mobile_runtime=" +
    createHmac("sha256", key)
      .update("narraeon-mobile-runtime/v1")
      .digest("hex");
  try {
    await writeFile(join(workspace, "index.html"), "<main>Narraeon</main>");
    const mobile = await start(workspace, "127.0.0.1", undefined, key);
    const headers = { origin: mobile.origin, cookie };
    const signIn = {
      type: "model.chatgpt.sign-in",
      requestPlanConsent: false,
    } as const;
    try {
      await expect(
        mobile.rpc(signIn, { origin: mobile.origin }),
      ).resolves.toMatchObject({ error: "Untrusted Android Runtime caller" });
      await expect(mobile.rpc(signIn, { cookie })).resolves.toMatchObject({
        error: { details: { chatGptAuthError: "local_only" } },
      });
      const begin = async () => {
        const { result } = (await mobile.rpc(signIn, headers)) as {
          result: ChatGptSignInAttempt;
        };
        expect(Object.keys(result).sort()).toEqual([
          "androidBrowserPort",
          "attemptId",
        ]);
        return {
          id: result.attemptId,
          start: new URL(
            `http://127.0.0.1:${result.androidBrowserPort}/auth/start/${result.attemptId}`,
          ),
        };
      };
      const first = await begin();
      const redirect = await fetch(first.start, { redirect: "manual" });
      expect(redirect.status).toBe(302);
      expect(redirect.headers.get("referrer-policy")).toBe("no-referrer");
      expect(redirect.headers.get("cache-control")).toBe("no-store");
      const auth = new URL(redirect.headers.get("location")!);
      expect(auth.origin + auth.pathname).toBe(
        "https://auth.openai.com/api/accounts/authorize",
      );
      expect(auth.searchParams.get("redirect_uri")).toBe(
        first.start.origin + "/auth/callback",
      );
      expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
      expect((await fetch(first.start, { redirect: "manual" })).status).toBe(
        400,
      );
      const cancel = {
        type: "model.chatgpt.sign-in-cancel",
        attemptId: first.id,
      } as const;
      await expect(mobile.rpc(cancel, headers)).resolves.toMatchObject({
        result: { status: "denied" },
      });
      const next = await begin();
      expect(next.id).not.toBe(first.id);
      await mobile.rpc(cancel, headers);
      await expect(
        mobile.rpc(
          { type: "model.chatgpt.sign-in-status", attemptId: next.id },
          headers,
        ),
      ).resolves.toMatchObject({ result: { status: "pending" } });
      const response = await fetch(next.start, { redirect: "manual" });
      const params = new URL(response.headers.get("location")!).searchParams;
      const callback = new URL(params.get("redirect_uri")!);
      callback.searchParams.set("state", params.get("state")!);
      callback.searchParams.set("error", "access_denied");
      expect((await fetch(callback)).status).toBe(200);
      await expect(
        mobile.rpc(
          { type: "model.chatgpt.sign-in-status", attemptId: next.id },
          headers,
        ),
      ).resolves.toMatchObject({ result: { status: "denied" } });
    } finally {
      await mobile.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
