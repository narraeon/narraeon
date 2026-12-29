import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { googleText } from "./support/google-authoring.ts";

test("a failed prompt draft leaves the package editable and never dispatches an image", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-background-prompt-"));
  const calls: string[] = [];
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
    modelFetch: (url) => {
      calls.push(url instanceof Request ? url.url : url.toString());
      return Promise.resolve(new Response(null, { status: 401 }));
    },
  });
  try {
    await runtime.initialize();
    await runtime.handle({ type: "preferences.save", locale: "zh-CN" });
    const { result } = await runtime.handle({ type: "content.create" });
    const { localId } = result as { localId: string };
    const read = { type: "content.read", packageId: localId } as const;
    const original = await runtime.handle(read);
    const request = {
      type: "content.backgrounds.suggest",
      packageId: localId,
    } as const;
    await expect(runtime.handle(request)).rejects.toMatchObject({
      code: "invalid_request",
      details: { reason: "background_prompt_connection_missing" },
    });
    expect(calls).toHaveLength(0);
    await runtime.handle({
      type: "model.save",
      connection: {
        name: "Background writer",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "https://text.example/v1",
        apiKey: "test-only",
        modelId: "writer",
        contextWindowTokens: 16_000,
        maxOutputTokens: 1024,
      },
    });
    await expect(runtime.handle(request)).rejects.toMatchObject({
      code: "invalid_request",
      details: { reason: "background_prompt_failed" },
    });
    expect(calls).toEqual(["https://text.example/v1/chat/completions"]);
    await expect(runtime.handle(read)).resolves.toEqual(original);
    await expect(
      runtime.handle({ type: "content.backgrounds.list", packageId: localId }),
    ).resolves.toMatchObject({ result: [] });
  } finally {
    await runtime.images.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("Google 连接试发与背景图提示词拟写都省略工具", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-google-no-tools-"));
  const calls: { path: string; body: unknown }[] = [];
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
    modelFetch: async (url, options) => {
      const address = url instanceof Request ? url.url : url.toString();
      const body = await new Response(options?.body).json();
      calls.push({ path: new URL(address).pathname, body });
      return new Response(
        googleText("Soft blue light on a quiet harbor.")
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  try {
    await runtime.initialize();
    const connection = {
      name: "Background writer",
      presetId: "google-interactions",
      provider: "google_interactions",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      apiKey: "test-only",
      modelId: "writer",
      contextWindowTokens: 16_000,
      maxOutputTokens: 1024,
    } as const;
    await expect(
      runtime.handle({ type: "model.test", connection }),
    ).resolves.toMatchObject({
      result: { outcome: "success" },
    });
    await runtime.handle({ type: "model.save", connection });
    const { result } = await runtime.handle({ type: "content.create" });
    const { localId } = result as { localId: string };
    await expect(
      runtime.handle({
        type: "content.backgrounds.suggest",
        packageId: localId,
      }),
    ).resolves.toMatchObject({
      result: { prompt: "Soft blue light on a quiet harbor." },
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1beta/interactions",
      "/v1beta/interactions",
    ]);
    for (const { body } of calls) {
      expect(body).not.toHaveProperty("tools");
      expect(body).toHaveProperty("generation_config");
      expect(body).not.toHaveProperty("generation_config.tool_choice");
    }
  } finally {
    await runtime.images.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("media suggestion drafts a separate title, description and generation prompt in one optional text request", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-media-prompt-"));
  const calls: { path: string; body: unknown }[] = [];
  const suggestion = {
    title: "Evening harbor",
    description: "Quiet boats and a copper sunset",
    prompt: "Paint a wide harbor in watercolor at dusk",
  };
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
    modelFetch: async (url, options) => {
      const request = new Request(url, options);
      calls.push({
        path: new URL(request.url).pathname,
        body: await request.json(),
      });
      return new Response(
        googleText(JSON.stringify(suggestion))
          .map((event) => `data: ${JSON.stringify(event)}\n\n`)
          .join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  try {
    await runtime.initialize();
    const { result } = await runtime.handle({ type: "content.create" });
    const { localId } = result as { localId: string };
    const owner = { kind: "package", id: localId } as const;
    await runtime.handle({
      type: "media.visual-style.set",
      owner,
      visualStyle: "Watercolor palette",
    });
    await runtime.handle({
      type: "model.save",
      connection: {
        name: "fixture",
        presetId: "google-interactions",
        provider: "google_interactions",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        apiKey: "fixture",
        modelId: "writer",
        contextWindowTokens: 16_000,
        maxOutputTokens: 1024,
      },
    });
    await expect(
      runtime.handle({ type: "media.suggest", owner, intent: "harbor" }),
    ).resolves.toMatchObject({ result: suggestion });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe("/v1beta/interactions");
    expect(JSON.stringify(calls[0]?.body)).toContain("Watercolor palette");
    expect(JSON.stringify(calls[0]?.body)).toContain("harbor");
    expect(calls[0]?.body).not.toHaveProperty("tools");
    await expect(
      runtime.handle({ type: "media.list", owner }),
    ).resolves.toMatchObject({ result: { assets: [] } });
  } finally {
    await runtime.images.close();
    await rm(root, { recursive: true, force: true });
  }
});
