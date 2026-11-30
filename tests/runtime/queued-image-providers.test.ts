import { expect, test, vi } from "vitest";
import {
  imageProviderPresets,
  type ImageComfyWorkflow,
  type ImageProviderId,
} from "../../src/protocol/imageConnections.ts";
import {
  ImageOutcomeUnknownError,
  type ImageProviderCall,
  type ImageTask,
} from "../../src/runtime/image/ImageProvider.ts";
import {
  generateQueuedImage,
  ImageJobFailedError,
  isQueuedImageProvider,
} from "../../src/runtime/image/QueuedImageProviders.ts";

const base = "https://image.example/v1";
const source = "https://cdn.example/generated.png?expires=1";
const prompt = "A lighthouse in fog";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC",
  "base64",
);
function pixel() {
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png" },
  });
}

function fixture(
  provider: ImageProviderId,
  replies: (Record<string, unknown> | (() => Response))[],
  overrides: Partial<ImageProviderCall> = {},
) {
  const tasks: ImageTask[] = [];
  const requests: {
    url: string;
    method: string;
    headers: Headers;
    body: unknown;
  }[] = [];
  const events: string[] = [];
  const controller = new AbortController();
  const call: ImageProviderCall = {
    connection: {
      provider,
      baseUrl: base,
      model: imageProviderPresets[provider].model,
      apiKey: "secret",
    },
    prompt,
    signal: controller.signal,
    fetch: vi.fn<typeof fetch>(async (url, init) => {
      const req = new Request(url, init);
      events.push(req.method);
      requests.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
        body: req.body ? await req.json() : undefined,
      });
      const next = replies.shift();
      if (next === undefined) throw new Error("Unexpected HTTP request.");
      return typeof next === "function" ? next() : Response.json(next);
    }),
    onTask: (task) => {
      events.push("saved");
      tasks.push(task);
      return Promise.resolve();
    },
    ...overrides,
  };
  return {
    call,
    controller,
    requests,
    tasks,
    events,
    run: () => generateQueuedImage(call),
  };
}

const comfy: ImageComfyWorkflow = {
  workflow: {
    "4": {
      class_type: "CLIPTextEncode",
      inputs: { text: "original", clip: ["3", 1] },
    },
    "8": { class_type: "SaveImage", inputs: { filename_prefix: "scene" } },
    "9": { class_type: "SaveImage", inputs: { filename_prefix: "extra" } },
  },
  promptNode: "4",
  promptInput: "text",
  outputNode: "8",
};
const graph = {
  ...comfy.workflow,
  "4": {
    class_type: "CLIPTextEncode",
    inputs: { text: prompt, clip: ["3", 1] },
  },
};
const output = {
  filename: "scene one.png",
  subfolder: "album/first",
  type: "output",
};

interface Example {
  provider: ImageProviderId;
  path: string;
  body: unknown;
  first: Record<string, unknown>;
  polls: Record<string, unknown>[];
  locations: string[];
  job: ImageTask;
  authHeader?: string;
  auth?: string;
}
const examples: Example[] = [
  {
    provider: "dashscope_async",
    path: "services/aigc/image-generation/generation",
    body: {
      model: "wan2.6-t2i",
      input: { messages: [{ role: "user", content: [{ text: prompt }] }] },
      parameters: { n: 1 },
    },
    first: { output: { task_status: "PENDING", task_id: "abc" } },
    polls: [
      {
        output: {
          task_status: "SUCCEEDED",
          choices: [
            {
              message: {
                content: [{ text: "scene" }, { type: "image", image: source }],
              },
            },
          ],
        },
      },
    ],
    locations: ["tasks/abc", source],
    job: { kind: "job", id: "abc" },
  },
  {
    provider: "dashscope_legacy",
    path: "services/aigc/text2image/image-synthesis",
    body: { model: "wan2.2-t2i-plus", input: { prompt }, parameters: { n: 1 } },
    first: { output: { task_id: "abc" } },
    polls: [
      { output: { task_status: "SUCCEEDED", results: [{ url: source }] } },
    ],
    locations: ["tasks/abc", source],
    job: { kind: "job", id: "abc" },
  },
  {
    provider: "fal",
    path: "fal-ai/flux/schnell",
    body: { prompt, num_images: 1 },
    auth: "Key secret",
    first: {
      request_id: "abc",
      status_url: base + "/fal-ai/flux/requests/abc/status",
      response_url: base + "/fal-ai/flux/requests/abc",
    },
    polls: [{ status: "COMPLETED" }, { images: [{ url: source }] }],
    locations: [
      "fal-ai/flux/requests/abc/status",
      "fal-ai/flux/requests/abc",
      source,
    ],
    job: {
      kind: "job",
      id: "abc",
      statusUrl: base + "/fal-ai/flux/requests/abc/status",
      resultUrl: base + "/fal-ai/flux/requests/abc",
    },
  },
  {
    provider: "replicate",
    path: "models/black-forest-labs/flux-schnell/predictions",
    body: { input: { prompt } },
    first: { id: "abc", urls: { get: base + "/predictions/abc" } },
    polls: [{ status: "succeeded", output: [source] }],
    locations: ["predictions/abc", source],
    job: { kind: "job", id: "abc", statusUrl: base + "/predictions/abc" },
  },
  {
    provider: "bfl",
    path: "flux-2-pro",
    body: { prompt },
    authHeader: "x-key",
    auth: "secret",
    first: { id: "abc", polling_url: base + "/get_result?id=abc" },
    polls: [{ status: "Ready", result: { sample: source } }],
    locations: ["get_result?id=abc", source],
    job: { kind: "job", id: "abc", statusUrl: base + "/get_result?id=abc" },
  },
  {
    provider: "xai_deferred",
    path: "images/generations",
    body: { model: "grok-imagine-image-2.0", prompt, n: 1, deferred: true },
    first: { request_id: "abc" },
    polls: [{ status: "done", data: [{ url: source }] }],
    locations: ["images/abc", source],
    job: { kind: "job", id: "abc" },
  },
  {
    provider: "comfyui",
    path: "prompt",
    body: { prompt: graph, partial_execution_targets: ["8"] },
    first: { prompt_id: "abc", number: 1 },
    polls: [
      {
        abc: {
          status: { status_str: "success", completed: true },
          outputs: {
            "9": {
              images: [
                { filename: "wrong.png", subfolder: "", type: "output" },
              ],
            },
            "8": { images: [output] },
          },
        },
      },
    ],
    locations: [
      "history/abc",
      "view?filename=scene+one.png&subfolder=album%2Ffirst&type=output",
    ],
    job: { kind: "job", id: "abc" },
  },
];

test.each(examples)(
  "$provider submits one job, persists it, and returns the selected image",
  async (example) => {
    const f = fixture(example.provider, [
      example.first,
      ...example.polls,
      pixel,
    ]);
    if (example.provider === "comfyui") f.call.connection.comfy = comfy;
    const result = await f.run();
    expect(result.mediaType).toBe("image/png");
    expect(Buffer.from(result.bytes)).toEqual(png);
    expect(f.requests.map((r) => r.url)).toEqual(
      [example.path, ...example.locations].map((path) =>
        path.startsWith("https:") ? path : base + "/" + path,
      ),
    );
    expect(f.requests[0]?.body).toEqual(example.body);
    expect(f.events).toEqual([
      "POST",
      "saved",
      ...example.locations.map(() => "GET"),
    ]);
    expect(f.tasks).toEqual([example.job]);
    for (const req of f.requests.filter((r) => r.url.startsWith(base + "/")))
      expect(req.headers.get(example.authHeader ?? "Authorization")).toBe(
        example.auth ?? "Bearer secret",
      );
    for (const req of f.requests.filter((r) => r.url === source))
      expect([...req.headers].flat().join(" ")).not.toContain("secret");
    if (example.provider.startsWith("dashscope"))
      expect(f.requests[0]?.headers.get("X-DashScope-Async")).toBe("enable");
    expect(comfy.workflow["4"]).toEqual({
      class_type: "CLIPTextEncode",
      inputs: { text: "original", clip: ["3", 1] },
    });
  },
);

test("a restored fal job uses the model's owner/app tracking URL and never submits again", async () => {
  const f = fixture(
    "fal",
    [{ status: "COMPLETED" }, { image: { url: source } }, pixel],
    { task: { kind: "job", id: "123" } },
  );
  await f.run();
  expect(f.events).toEqual(["GET", "GET", "GET"]);
  expect(f.requests[0]?.url).toBe(base + "/fal-ai/flux/requests/123/status");
});

test("a download failure retains the BFL job so a later status check can provide a fresh signed URL", async () => {
  const f = fixture("bfl", [
    { id: "abc", polling_url: base + "/get_result?id=abc" },
    { status: "Ready", result: { sample: source } },
    () => new Response(null, { status: 403 }),
  ]);
  await expect(f.run()).rejects.toThrow();
  const task = f.tasks[0]!;
  expect(task.kind).toBe("job");
  const resumed = fixture(
    "bfl",
    [{ status: "Ready", result: { sample: source + "0" } }, pixel],
    { task },
  );
  await resumed.run();
  expect(resumed.events).toEqual(["GET", "GET"]);
  expect(resumed.requests.at(-1)?.url).toBe(source + "0");
});

test("BFL can authenticate to a regional cluster only when the configured service is official", async () => {
  const statusUrl = "https://api.eu2.bfl.ai/v1/get_result?id=abc";
  const task: ImageTask = { kind: "job", id: "abc", statusUrl };
  const f = fixture(
    "bfl",
    [{ status: "Ready", result: { sample: source } }, pixel],
    { task },
  );
  f.call.connection.baseUrl = "https://api.bfl.ai/v1";
  await f.run();
  expect(f.requests[0]?.headers.get("x-key")).toBe("secret");
  const custom = fixture("bfl", [], { task });
  await expect(custom.run()).rejects.toThrow();
  expect(custom.requests).toEqual([]);
  for (const untrusted of [
    "https://api.eu2.bfl.ai.other.example/v1/result",
    "http://api.eu2.bfl.ai/v1/result",
    "https://evil.example/result",
    "https://api.eu2.bfl.ai:444/result",
  ]) {
    const unsafe = fixture("bfl", [], {
      task: { ...task, statusUrl: untrusted },
    });
    unsafe.call.connection.baseUrl = "https://api.bfl.ai/v1";
    await expect(unsafe.run()).rejects.toThrow();
    expect(unsafe.requests).toEqual([]);
  }
});

test("Replicate sends its token only for same-service private API files", async () => {
  const file = base + "/files/a/content";
  const f = fixture(
    "replicate",
    [{ status: "succeeded", output: file }, pixel],
    { task: { kind: "job", id: "1" } },
  );
  await f.run();
  expect(f.requests[1]?.headers.get("Authorization")).toBe("Bearer secret");
  const cdn = fixture(
    "replicate",
    [
      { status: "succeeded", output: "https://files.replicate.delivery/a.png" },
      pixel,
    ],
    { task: { kind: "job", id: "1" } },
  );
  await cdn.run();
  expect(cdn.requests[1]?.headers.has("Authorization")).toBe(false);
});

test.each([
  ["fal", { status: "COMPLETED", error_type: "unprocessable_entity" }],
  ["dashscope_async", { output: { task_status: "CANCELED" } }],
  ["replicate", { status: "failed" }],
  ["xai_deferred", { status: "failed", error: { message: "failed" } }],
  ["xai_deferred", { status: "done", data: [] }],
  [
    "xai_deferred",
    { status: "done", data: [{ url: source, respect_moderation: false }] },
  ],
  ["bfl", { status: "Request Moderated" }],
  ["comfyui", { abc: { status: { status_str: "error", completed: false } } }],
  [
    "comfyui",
    {
      abc: {
        status: { completed: true },
        outputs: { "9": { images: [output] } },
      },
    },
  ],
  [
    "comfyui",
    {
      abc: {
        status: { completed: true },
        outputs: { "8": { images: [{ ...output, filename: "../private" }] } },
      },
    },
  ],
] satisfies [ImageProviderId, Record<string, unknown>][])(
  "reports the terminal outcome for %s",
  async (provider, body) => {
    const f = fixture(provider, [body], {
      task: { kind: "job", id: "abc", statusUrl: base + "/status" },
    });
    if (provider === "comfyui") f.call.connection.comfy = comfy;
    await expect(f.run()).rejects.toBeInstanceOf(ImageJobFailedError);
    expect(f.events).toEqual(["GET"]);
  },
);

test.each(["Pending", "Reasoning", "Generating"])(
  "BFL %s can stop waiting without another submission",
  async (status) => {
    const controller = new AbortController();
    const f = fixture(
      "bfl",
      [
        () => {
          controller.abort();
          return Response.json({ status });
        },
      ],
      {
        task: { kind: "job", id: "1", statusUrl: base + "/get_result?id=1" },
        signal: controller.signal,
      },
    );
    await expect(f.run()).rejects.toMatchObject({ name: "AbortError" });
    expect(f.events).toEqual(["GET"]);
  },
);

test("an accepted submission without a usable identifier has an unknown outcome", async () => {
  const unpublished = fixture("comfyui", []);
  unpublished.controller.abort();
  await expect(unpublished.run()).rejects.toMatchObject({ name: "AbortError" });
  expect(unpublished.events).toEqual([]);
  const f = fixture("replicate", [{}]);
  await expect(f.run()).rejects.toBeInstanceOf(ImageOutcomeUnknownError);
  expect(f.events).toEqual(["POST"]);
});

test.each([404, 410, 422])(
  "an expired or rejected fal job is terminal (HTTP %i)",
  async (status) => {
    const f = fixture("fal", [() => new Response(null, { status })], {
      task: { kind: "job", id: "gone" },
    });
    await expect(f.run()).rejects.toBeInstanceOf(ImageJobFailedError);
    expect(f.events).toEqual(["GET"]);
  },
);

test("a transient outage polling a saved job is recoverable", async () => {
  const f = fixture("replicate", [() => new Response(null, { status: 503 })], {
    task: { kind: "job", id: "existing" },
  });
  await expect(f.run()).rejects.toMatchObject({ status: 503 });
  expect(f.events).toEqual(["GET"]);
});

test("ComfyUI validates graph bindings before submission", async () => {
  const f = fixture("comfyui", []);
  f.call.connection.comfy = { ...comfy, promptInput: "clip" };
  await expect(f.run()).rejects.toThrow("text input");
  expect(f.requests).toHaveLength(0);
});

test("only queued providers use job submission and polling", () => {
  expect(
    Object.keys(imageProviderPresets)
      .filter((p) => isQueuedImageProvider(p as ImageProviderId))
      .sort(),
  ).toEqual(examples.map((e) => e.provider).sort());
});
