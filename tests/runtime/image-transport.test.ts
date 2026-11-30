import { createServer } from "node:http";
import { expect, test, vi } from "vitest";
import {
  decodeImage,
  readBoundedBody,
  maxBase64Length,
} from "../../src/runtime/image/ImageBytes.ts";
import type { ImageProviderCall } from "../../src/runtime/image/ImageProvider.ts";
import {
  imageProviderUrl,
  imageServiceJson,
  imageServiceRequest,
  readImageResponse,
  readImageResult,
} from "../../src/runtime/image/ImageTransport.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4f6oDAAUdAlIoRUOeAAAAAElFTkSuQmCC";
const jpeg =
  "/9j//gAPTGF2YzYzLjEuMTAyAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAE0AAQEAAAAAAAAAAAAAAAAAAAAHAQEBAQAAAAAAAAAAAAAAAAAABQYQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAABAAEDARIAAhIAAxIA/9oADAMBAAIRAxEAPwCpDKi+P//Z";
const webp = "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAdQ5f4Xsf+BiOh/AAA=";
const gif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

function setup(fetchImplementation: typeof fetch): ImageProviderCall {
  return {
    connection: {
      provider: "openai_images",
      baseUrl: "http://127.0.0.1:7860/custom/",
      model: "gpt-image-2",
      apiKey: "not-for-download",
    },
    fetch: fetchImplementation,
    signal: AbortSignal.timeout(5000),
    prompt: "test",
    onTask: vi.fn(() => Promise.resolve()),
  };
}

test.each([
  ["image/png", png],
  ["image/jpeg", jpeg],
  ["image/webp", webp],
  ["image/gif", gif],
])("recognizes a real %s from bytes", (mime, encoded) => {
  expect(decodeImage(encoded).mediaType).toBe(mime);
  expect(decodeImage(`data:${mime};base64,${encoded}`).bytes).toEqual(
    Buffer.from(encoded, "base64"),
  );
});

test("rejects corrupt, incomplete, incorrectly typed and oversized images", async () => {
  const bytes = Buffer.from(png, "base64");
  const damaged = Buffer.from(bytes);
  damaged[45] = (damaged[45] ?? 0) ^ 0xff;
  expect(() => decodeImage(damaged.toString("base64"))).toThrow("完整");
  expect(() => decodeImage(bytes.subarray(0, -6).toString("base64"))).toThrow(
    "完整",
  );
  expect(() => decodeImage("not!base64")).toThrow("Base64");
  expect(() => decodeImage("data:image/jpeg;base64," + png)).toThrow("不符");
  expect(() => decodeImage("a".repeat(maxBase64Length + 257))).toThrow(
    "32 MiB",
  );
  await expect(
    readImageResponse(
      new Response(bytes, { headers: { "content-type": "text/html" } }),
    ),
  ).rejects.toThrow("不符");
  await expect(
    readImageResponse(
      new Response("<html>x</html>", {
        headers: { "content-type": "image/jpeg" },
      }),
    ),
  ).rejects.toThrow("完整");
});

test("bounds declared and chunked response lengths before collecting the entire body", async () => {
  const end = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(6));
    },
    cancel: end,
  });
  await expect(readBoundedBody(new Response(stream), 5)).rejects.toThrow(
    "大小上限",
  );
  expect(end).toHaveBeenCalledOnce();
  await expect(
    readBoundedBody(
      new Response("x", { headers: { "content-length": "1000" } }),
      5,
    ),
  ).rejects.toThrow("大小上限");
});

test("preserves configured endpoint prefixes and a full endpoint only once", () => {
  expect(
    imageProviderUrl("https://example.com/proxy/api/v1/", "images/generations")
      .href,
  ).toBe("https://example.com/proxy/api/v1/images/generations");
  expect(
    imageProviderUrl(
      "https://example.com/proxy/api/v1/images/generations/",
      "/images/generations",
    ).href,
  ).toBe("https://example.com/proxy/api/v1/images/generations");
});

test("downloads from the configured local service with independent credentials", async () => {
  const f = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(Buffer.from(png, "base64"), {
        headers: { "content-type": "image/png" },
      }),
    ),
  );
  const call = setup(f);
  await readImageResult(call, "http://127.0.0.1:7860/one.png");
  const [, init] = f.mock.calls[0]!;
  expect(new Headers(init?.headers).has("authorization")).toBe(false);
  expect(init?.redirect).toBe("manual");
  expect(init?.credentials).toBe("omit");
  expect(call.onTask).toHaveBeenCalledOnce();
});

test.each([
  "http://localhost:7861/private",
  "http://127.0.0.1:7861/private",
  "http://[::1]:7861/private",
  "http://[::ffff:127.0.0.1]/file",
  "http://local-service/private",
  "https://user:secret@files.example/one.png",
])("blocks untrusted file address %s before fetching", async (url) => {
  const f = vi.fn<typeof fetch>();
  await expect(readImageResult(setup(f), url)).rejects.toThrow();
  expect(f).not.toHaveBeenCalled();
});

test("validates each redirect before reading the next origin", async () => {
  const f = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(null, {
        status: 302,
        headers: { location: "http://localhost:9876/private" },
      }),
    ),
  );
  await expect(
    readImageResult(setup(f), "https://cdn.example/result"),
  ).rejects.toThrow("本地");
  expect(f).toHaveBeenCalledOnce();
});

test("does not send service credentials to an unapproved origin or across its redirect", async () => {
  const f = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(null, {
        status: 302,
        headers: { location: "https://unrelated.example/private" },
      }),
    ),
  );
  const call = setup(f);
  await expect(
    imageServiceRequest(call, new URL("https://other.example/jobs/1"), {
      headers: { Authorization: "Bearer key" },
    }),
  ).rejects.toThrow("来源");
  expect(f).not.toHaveBeenCalled();
  await expect(
    imageServiceRequest(call, new URL("http://127.0.0.1:7860/jobs/1"), {
      headers: { Authorization: "Bearer key" },
    }),
  ).rejects.toThrow();
  expect(f).toHaveBeenCalledOnce();
});

test("native fetch has no replayable paid request after HTTP 421", async () => {
  let submissions = 0;
  const server = createServer((request, response) => {
    submissions++;
    request.resume();
    response.writeHead(421);
    response.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("missing port");
    const call = setup(fetch);
    call.connection.baseUrl = `http://127.0.0.1:${address.port}`;
    await expect(
      imageServiceJson(call, new URL(call.connection.baseUrl), {
        method: "POST",
        body: "{}",
      }),
    ).rejects.toMatchObject({ status: 421 });
    expect(submissions).toBe(1);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
