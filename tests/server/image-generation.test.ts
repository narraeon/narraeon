import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, expect, test } from "vitest";
import type {
  ImageConnectionLibraryView,
  ImageOperationView,
  ImageProviderId,
  ImageRequest,
} from "../../src/protocol/imageConnections.ts";
import { v1Protocol } from "../../src/protocol/v1.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { createServer } from "../../src/server/createServer.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";
const origin = "https://images.example";
const apiKey = "private-image-service-credential";
const roots: string[] = [];
const servers: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function setup(modelFetch: typeof fetch, root?: string) {
  if (!root) {
    root = await mkdtemp(join(tmpdir(), "narraeon-image-server-"));
    roots.push(root);
    await mkdir(join(root, "web"));
    await writeFile(join(root, "web", "index.html"), "<main>Narraeon</main>");
  }
  const runtime = new V1Runtime({
    dataRoot: root,
    configRoot: join(root, "config"),
    logRoot: join(root, "logs"),
    modelFetch,
  });
  await runtime.initialize();
  const server = await createServer({
    runtime,
    port: 3000,
    logger: false,
    staticRoot: join(root, "web"),
  });
  server.addHook("onClose", () => runtime.images.close());
  servers.push(server);
  return { root, server };
}

function submit(server: FastifyInstance, request: ImageRequest) {
  return server.inject({
    authority: "127.0.0.1:3000",
    method: "POST",
    url: "/api/runtime/v1",
    payload: { protocol: v1Protocol, request },
  });
}
async function command<T>(
  server: FastifyInstance,
  request: ImageRequest,
): Promise<T> {
  const response = await submit(server, request);
  expect(response.statusCode).toBe(200);
  return response.json<{ result: T }>().result;
}
async function connect(server: FastifyInstance, provider: ImageProviderId) {
  const library = await command<ImageConnectionLibraryView>(server, {
    type: "image.connections.save",
    connection: {
      name: "Mock service",
      provider,
      model: "image-model",
      apiKey,
      baseUrl: origin + "/v1",
    },
  });
  expect(JSON.stringify(library)).not.toContain(apiKey);
  return library.selectedConnectionId!;
}
async function untilStatus(
  server: FastifyInstance,
  operationId: string,
  status: ImageOperationView["status"],
) {
  const read = () =>
    command<ImageOperationView>(server, {
      type: "image.operation.read",
      operationId,
    });
  await expect
    .poll(async () => (await read()).status, { timeout: 6_000, interval: 10 })
    .toBe(status);
  return read();
}

test("double-click submits once and returns a locally readable image after a Runtime restart", async () => {
  const gate = Promise.withResolvers<void>();
  let submissions = 0;
  const { root, server } = await setup(async (url, init) => {
    const request = new Request(url, init);
    expect(request.url).toBe(origin + "/v1/images/generations");
    expect(request.method).toBe("POST");
    expect(request.headers.get("Authorization")).toBe("Bearer " + apiKey);
    expect(await request.json()).toMatchObject({
      prompt: "一朵花",
      model: "image-model",
    });
    submissions++;
    await gate.promise;
    return Response.json({ data: [{ b64_json: png }] });
  });
  const connectionId = await connect(server, "openai_images");
  const generate = {
    type: "image.generate",
    operationId: "one-picture",
    connectionId,
    prompt: "一朵花",
  } as const;
  try {
    const [first, duplicate] = await Promise.all([
      command<ImageOperationView>(server, generate),
      command<ImageOperationView>(server, generate),
    ]);
    expect(first).toEqual(duplicate);
    expect(first.status).toBe("running");
    const mismatch = await submit(server, { ...generate, prompt: "另一张图" });
    expect(mismatch.json<{ error: { code: string } }>().error.code).toBe(
      "operation_conflict",
    );
  } finally {
    gate.resolve();
  }
  const completed = await untilStatus(
    server,
    generate.operationId,
    "succeeded",
  );
  expect(completed.assetUrl).toBe("/api/runtime/v1/images/one-picture");
  expect(JSON.stringify(completed)).not.toContain(png);
  expect(await command(server, generate)).toEqual(completed);
  await server.close();

  const { server: restarted } = await setup(() => {
    throw new Error("Unexpected provider call after restart");
  }, root);
  expect(
    await command(restarted, { type: "image.operation.latest", connectionId }),
  ).toEqual(completed);
  const file = await restarted.inject(
    "http://127.0.0.1:3000" + completed.assetUrl,
  );
  expect(file.statusCode).toBe(200);
  expect(file.headers["content-type"]).toBe("image/png");
  expect(file.headers["cross-origin-resource-policy"]).toBe("same-origin");
  expect(file.headers["x-content-type-options"]).toBe("nosniff");
  expect(file.rawPayload).toEqual(Buffer.from(png, "base64"));
  expect(
    (await restarted.inject("http://evil.example" + completed.assetUrl))
      .statusCode,
  ).toBe(403);
  expect(
    (
      await restarted.inject(
        "http://127.0.0.1:3000/api/runtime/v1/images/missing",
      )
    ).statusCode,
  ).toBe(404);
  expect(
    (
      await restarted.inject(
        "http://127.0.0.1:3000/config/image-connections/library.json",
      )
    ).statusCode,
  ).toBe(404);
  expect(submissions).toBe(1);

  // If the process stopped between publishing the bytes and recording success,
  // the already-paid result must remain visible without submitting anything.
  const opDir = createHash("sha256").update(generate.operationId).digest("hex");
  const receipt = join(
    root,
    "image-generations-v1",
    "operations",
    opDir,
    "request.json",
  );
  const storedText = await readFile(receipt, "utf8");
  expect(storedText).not.toContain(apiKey);
  expect(storedText).not.toContain(png);
  const stored = JSON.parse(storedText) as Record<string, unknown>;
  await writeFile(
    receipt,
    JSON.stringify({ ...stored, status: "running", mediaType: undefined }),
  );
  expect(await command(restarted, generate)).toEqual(completed);
});

test("two Runtime instances sharing a workspace cannot both submit the same operation", async () => {
  const gate = Promise.withResolvers<void>();
  let submissions = 0;
  const modelFetch: typeof fetch = async () => {
    submissions++;
    await gate.promise;
    return Response.json({ data: [{ b64_json: png }] });
  };
  const initial = await setup(modelFetch);
  const connectionId = await connect(initial.server, "openai_images");
  const other = await setup(modelFetch, initial.root);
  const generate = {
    type: "image.generate",
    operationId: "two-runtimes",
    prompt: "海面",
    connectionId,
  } as const;
  try {
    await Promise.all([
      command(initial.server, generate),
      command(other.server, generate),
    ]);
  } finally {
    gate.resolve();
  }
  await untilStatus(initial.server, generate.operationId, "succeeded");
  expect(await command(initial.server, generate)).toEqual(
    await command(other.server, generate),
  );
  expect(submissions).toBe(1);
});

test("a known cloud task resumes after restart using the original job and the replacement key", async () => {
  const methods: string[] = [];
  const original = await setup(async (url, init) => {
    const request = new Request(url, init);
    methods.push(request.method);
    if (request.method === "POST") {
      expect(await request.json()).toMatchObject({ deferred: true });
      return Response.json({ request_id: "paid-image-job" });
    }
    expect(request.url).toBe(origin + "/v1/images/paid-image-job");
    return new Response(null, { status: 429 });
  });
  const connectionId = await connect(original.server, "xai_deferred");
  const operationId = "resume-one-job";
  const generate = {
    type: "image.generate",
    connectionId,
    operationId,
    prompt: "夜景",
  } as const;
  await command(original.server, generate);
  const interrupted = await untilStatus(
    original.server,
    operationId,
    "recoverable",
  );
  expect(JSON.stringify(interrupted)).not.toContain("paid-image-job");
  expect(await command(original.server, generate)).toEqual(interrupted);
  await original.server.close();

  const { server } = await setup((url, init) => {
    const request = new Request(url, init);
    methods.push(request.method);
    if (request.url.endsWith("/paid-image-job")) {
      expect(request.headers.get("Authorization")).toBe(
        "Bearer replacement-key",
      );
      return Promise.resolve(
        Response.json({
          status: "done",
          data: [{ url: origin + "/asset" }],
        }),
      );
    }
    expect(request.url).toBe(origin + "/asset");
    expect(request.headers.has("Authorization")).toBe(false);
    return Promise.resolve(
      new Response(Buffer.from(png, "base64"), {
        headers: { "Content-Type": "image/png" },
      }),
    );
  }, original.root);
  expect(
    await command(server, { type: "image.operation.latest", connectionId }),
  ).toEqual(interrupted);
  const settings = {
    name: "Moved",
    provider: "xai_deferred",
    model: "other-model",
    connectionId,
  } as const;
  await command(server, {
    type: "image.connections.save",
    connection: {
      ...settings,
      baseUrl: "https://other.example/v1",
      apiKey: "new-origin",
    },
  });
  const forbidden = await submit(server, {
    type: "image.operation.resume",
    operationId,
  });
  expect(forbidden.statusCode).toBe(400);
  await command(server, {
    type: "image.connections.save",
    connection: {
      ...settings,
      baseUrl: origin + "/v1",
      apiKey: "replacement-key",
    },
  });
  const resumed = await command<ImageOperationView>(server, {
    type: "image.operation.resume",
    operationId,
  });
  expect(resumed.status).toBe("running");
  await untilStatus(server, operationId, "succeeded");
  expect(methods.filter((method) => method === "POST")).toHaveLength(1);
  expect(methods.slice(-2)).toEqual(["GET", "GET"]);
});

test("a lost submission with no task ID stays unknown after restart and never automatically retries", async () => {
  let submissions = 0;
  const initial = await setup(() => {
    submissions++;
    throw new Error("upstream dropped the paid request");
  });
  const connectionId = await connect(initial.server, "openai_images");
  const operationId = "lost-submission";
  const generate = {
    type: "image.generate",
    connectionId,
    operationId,
    prompt: "海边",
  } as const;
  await command(initial.server, generate);
  const unknown = await untilStatus(initial.server, operationId, "unknown");
  expect(unknown.error).toBeTruthy();
  await initial.server.close();
  const { server } = await setup(() => {
    submissions++;
    throw new Error("unexpected retry");
  }, initial.root);
  expect(await command(server, generate)).toEqual(unknown);
  expect(
    await command(server, { type: "image.operation.resume", operationId }),
  ).toEqual(unknown);
  expect(submissions).toBe(1);
});
