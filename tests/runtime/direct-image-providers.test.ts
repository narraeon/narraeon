import { expect, test, vi } from "vitest";
import {
  imageProviderPresets,
  type ImageProviderId,
} from "../../src/protocol/imageConnections.ts";
import { generateDirectImage } from "../../src/runtime/image/DirectImageProviders.ts";
import {
  ImageOutcomeUnknownError,
  type ImageProviderCall,
  type ImageTask,
} from "../../src/runtime/image/ImageProvider.ts";

const prompt = "画一座雾中的灯塔";
const model = "fixture-model";
const key = "test-credential";
const encoded =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";
const pixel = Uint8Array.from(Buffer.from(encoded, "base64"));
const imageUrl = "https://files.example/generated.png?signature=fixture";
const dataUrl = "data:image/png;base64," + encoded;
const image = () =>
  new Response(pixel, { headers: { "content-type": "image/png" } });
const base = { model, prompt };
const base64Reply = { data: [{ b64_json: encoded }] };
const urlReply = { data: [{ url: imageUrl }] };

interface Example {
  provider: ImageProviderId;
  path: string;
  body: Record<string, unknown>;
  response: Record<string, unknown> | (() => Response);
  downloaded?: boolean;
  apiKey?: string;
  google?: boolean;
}

const examples: Example[] = [
  {
    provider: "openai_images",
    path: "images/generations",
    body: { ...base, n: 1 },
    response: base64Reply,
  },
  {
    provider: "qwen_images",
    path: "images/generations",
    body: { ...base, n: 1 },
    response: urlReply,
    downloaded: true,
  },
  {
    provider: "seedream",
    path: "images/generations",
    body: base,
    response: urlReply,
    downloaded: true,
  },
  {
    provider: "zai_images",
    path: "images/generations",
    body: base,
    response: urlReply,
    downloaded: true,
  },
  {
    provider: "xai_images",
    path: "images/generations",
    body: { ...base, n: 1, response_format: "b64_json" },
    response: base64Reply,
  },
  {
    provider: "gemini_images",
    path: "images/generations",
    body: { ...base, n: 1, response_format: "b64_json" },
    response: base64Reply,
  },
  {
    provider: "siliconflow",
    path: "images/generations",
    body: base,
    response: { images: [{ url: imageUrl }] },
    downloaded: true,
  },
  {
    provider: "openrouter_images",
    path: "images",
    body: base,
    response: { data: [{ b64_json: encoded, media_type: "image/png" }] },
  },
  {
    provider: "openrouter_chat",
    path: "chat/completions",
    body: {
      model,
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    },
    response: {
      choices: [
        { message: { content: "", images: [{ image_url: { url: dataUrl } }] } },
      ],
    },
  },
  {
    provider: "openai_responses_image",
    path: "responses",
    body: {
      model,
      input: prompt,
      store: false,
      tools: [{ type: "image_generation", model: "configured-tool" }],
      tool_choice: { type: "image_generation" },
      max_tool_calls: 1,
    },
    response: {
      status: "completed",
      output: [
        { type: "reasoning" },
        { type: "image_generation_call", result: encoded, status: "completed" },
      ],
    },
  },
  {
    provider: "gemini_interactions",
    path: "interactions",
    google: true,
    body: {
      model,
      input: [{ type: "text", text: prompt }],
      response_format: { type: "image" },
      store: false,
    },
    response: {
      status: "completed",
      steps: [
        { type: "thought", content: [{ type: "image", data: "incomplete" }] },
        {
          type: "model_output",
          content: [
            { type: "text", text: "here" },
            { type: "image", data: encoded, mime_type: "image/png" },
          ],
        },
      ],
    },
  },
  {
    provider: "gemini_generate_content",
    path: "models/fixture-model:generateContent",
    google: true,
    body: {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"] },
    },
    response: {
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              { thought: true, inlineData: { data: "incomplete" } },
              { inlineData: { mimeType: "image/png", data: encoded } },
            ],
          },
        },
      ],
    },
  },
  {
    provider: "dashscope_sync",
    path: "services/aigc/multimodal-generation/generation",
    body: {
      model,
      input: { messages: [{ role: "user", content: [{ text: prompt }] }] },
      parameters: { n: 1 },
    },
    response: {
      output: {
        choices: [
          { message: { content: [{ text: "x" }, { image: imageUrl }] } },
        ],
      },
    },
    downloaded: true,
  },
  {
    provider: "stability",
    path: "stable-image/generate/core",
    body: { prompt, output_format: "png" },
    response: image,
  },
  {
    provider: "novelai",
    path: "ai/generate-image",
    body: {
      input: prompt,
      model,
      action: "generate",
      parameters: {
        width: 1024,
        height: 1024,
        n_samples: 1,
        steps: 23,
        scale: 5,
        sampler: "k_euler_ancestral",
      },
    },
    response: { images: [{ image: encoded }] },
  },
  {
    provider: "sd_webui",
    path: "sdapi/v1/txt2img",
    apiKey: "user:password",
    body: {
      prompt,
      batch_size: 1,
      n_iter: 1,
      override_settings: { sd_model_checkpoint: model },
      override_settings_restore_afterwards: true,
    },
    response: { images: [encoded] },
  },
];

function fixture(
  provider: ImageProviderId,
  replies: (Response | Record<string, unknown>)[],
  apiKey = key,
) {
  const requests: {
    url: string;
    method: string;
    headers: Headers;
    body: unknown;
  }[] = [];
  const events: string[] = [];
  const tasks: ImageTask[] = [];
  const call: ImageProviderCall = {
    connection: {
      provider,
      model,
      apiKey,
      baseUrl: imageProviderPresets[provider].baseUrl,
      toolModel: "configured-tool",
    },
    prompt,
    signal: new AbortController().signal,
    onTask(task) {
      tasks.push(task);
      events.push("saved");
      return Promise.resolve();
    },
    fetch: vi.fn<typeof fetch>(async (url, init) => {
      const req = new Request(url, init);
      const body: unknown =
        req.body === null
          ? null
          : req.headers.get("content-type")?.startsWith("multipart/")
            ? Object.fromEntries(await req.formData())
            : await req.json();
      requests.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
        body,
      });
      events.push(req.method);
      const reply = replies.shift();
      if (reply === undefined) throw new Error("unexpected request");
      return reply instanceof Response ? reply : Response.json(reply);
    }),
  };
  return { call, requests, tasks, events };
}

test.each(examples)(
  "$provider sends its documented one-image request and reads its wire response",
  async (example) => {
    const first =
      typeof example.response === "function"
        ? example.response()
        : example.response;
    const { call, requests, events, tasks } = fixture(
      example.provider,
      [first, ...(example.downloaded ? [image()] : [])],
      example.apiKey,
    );
    const result = await generateDirectImage(call);
    expect(result.mediaType).toBe("image/png");
    expect([...result.bytes]).toEqual([...pixel]);
    const req = requests[0]!;
    expect(req.url).toBe(call.connection.baseUrl + "/" + example.path);
    expect(req.body).toEqual(example.body);
    if (example.google) {
      expect(req.headers.get("x-goog-api-key")).toBe(key);
      expect(req.headers.get("authorization")).toBeNull();
    } else {
      expect(req.headers.get("authorization")).toBe(
        example.apiKey
          ? `Basic ${Buffer.from(example.apiKey).toString("base64")}`
          : `Bearer ${key}`,
      );
    }
    if (example.provider === "gemini_interactions")
      expect(req.headers.get("api-revision")).toBe("2026-05-20");
    if (example.provider === "stability")
      expect(req.headers.get("accept")).toBe("image/*");
    else expect(req.headers.get("accept")).toBe("application/json");
    expect(events).toEqual(
      example.downloaded ? ["POST", "saved", "GET"] : ["POST"],
    );
    if (example.downloaded) {
      expect(tasks[0]).toMatchObject({ kind: "download", resultUrl: imageUrl });
      expect(requests[1]?.url).toBe(imageUrl);
      expect(requests[1]?.headers.has("authorization")).toBe(false);
      expect(requests[1]?.headers.has("x-goog-api-key")).toBe(false);
    }
  },
);

test.each(examples)(
  "an empty $provider result never produces an image",
  async ({ provider }) => {
    const { call, requests } = fixture(provider, [{}]);
    await expect(generateDirectImage(call)).rejects.toThrow(/图|PNG/u);
    expect(requests).toHaveLength(1);
  },
);

test("a saved download resumes with GET after failure and never repeats the generation", async () => {
  const first = fixture("siliconflow", [
    { images: [{ url: imageUrl }] },
    new Response(null, { status: 503 }),
  ]);
  await expect(generateDirectImage(first.call)).rejects.toThrow("503");
  const second = fixture("siliconflow", [image()]);
  await generateDirectImage({ ...second.call, task: first.tasks[0]! });
  expect(second.events).toEqual(["GET"]);
});

test.each([
  ["xai_images", { data: [{ respect_moderation: false, b64_json: encoded }] }],
  ["gemini_generate_content", { promptFeedback: { blockReason: "SAFETY" } }],
  [
    "gemini_generate_content",
    {
      candidates: [
        {
          finishReason: "IMAGE_SAFETY",
          content: { parts: [{ inlineData: { data: encoded } }] },
        },
      ],
    },
  ],
  [
    "openrouter_chat",
    {
      choices: [
        {
          finish_reason: "content_filter",
          message: { images: [{ image_url: { url: dataUrl } }] },
        },
      ],
    },
  ],
  [
    "stability",
    new Response(pixel, {
      headers: {
        "finish-reason": "CONTENT_FILTERED",
        "content-type": "image/png",
      },
    }),
  ],
] as const)(
  "%s refuses a provider-filtered result",
  async (provider, response) => {
    const { call } = fixture(provider, [response]);
    await expect(generateDirectImage(call)).rejects.toThrow("过滤");
  },
);

test("NovelAI V4 keeps the actual user prompt in the positive caption", async () => {
  const { call, requests } = fixture("novelai", [
    { images: [{ image: encoded }] },
  ]);
  call.connection.model = "nai-diffusion-4-5-full";
  await generateDirectImage(call);
  expect(requests[0]?.body).toMatchObject({
    parameters: {
      params_version: 3,
      v4_prompt: { caption: { base_caption: prompt } },
      v4_negative_prompt: { caption: { base_caption: "" } },
    },
  });
});

test("Stability reports HTTP 403 as its documented moderation outcome", async () => {
  const { call } = fixture("stability", [new Response(null, { status: 403 })]);
  await expect(generateDirectImage(call)).rejects.toMatchObject({
    status: 403,
    message: "Stability AI 因内容过滤拒绝了请求（HTTP 403）。",
  });
});

test("a dropped or undecodable paid response is reported as an unknown outcome", async () => {
  for (const replies of [
    [],
    [new Response("broken JSON")],
    [new Response(null, { status: 502 })],
  ]) {
    const { call, events } = fixture("openai_images", replies);
    await expect(generateDirectImage(call)).rejects.toBeInstanceOf(
      ImageOutcomeUnknownError,
    );
    expect(events).toEqual(["POST"]);
  }
});
