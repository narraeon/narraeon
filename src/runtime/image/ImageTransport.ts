import { fetchModelService } from "../model/fetchModelService.ts";
import { isRecord } from "../model/ProviderValues.ts";
import {
  checkedImage,
  decodeImage,
  maxBase64Length,
  maxImageBytes,
  readBoundedBody,
} from "./ImageBytes.ts";
import { downloadImageResponse, validHttpUrl } from "./ImageDownload.ts";
import {
  ImageOutcomeUnknownError,
  type GeneratedImage,
  type ImageProviderCall,
} from "./ImageProvider.ts";

export class ImageServiceHttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function imageProviderUrl(baseUrl: string, suffix: string): URL {
  const url = validHttpUrl(baseUrl);
  const path = url.pathname.replace(/\/+$/u, "");
  const ending = "/" + suffix.replace(/^\/+|\/+$/gu, "");
  url.pathname = path.endsWith(ending) ? path : path + ending;
  url.hash = "";
  return url;
}

/** Only a source-specific allowlist may opt a second credential origin into a service request. */
export async function imageServiceRequest(
  call: ImageProviderCall,
  url: URL,
  init: RequestInit,
  trustedOrigin?: string,
): Promise<Response> {
  const target = validHttpUrl(url.href);
  if (
    target.origin !== validHttpUrl(call.connection.baseUrl).origin &&
    target.origin !== trustedOrigin
  )
    throw new Error("已阻止向其他来源发送生图服务请求。");
  call.signal.throwIfAborted();
  const isPost = init.method?.toUpperCase() === "POST";
  let options: RequestInit = {
    ...init,
    signal: call.signal,
    redirect: "manual",
  };
  if (isPost && init.body != null) {
    // A replayable fetch body can silently send a second paid POST on HTTP 421.
    // Encode FormData once so the boundary and Content-Length remain correct.
    const encoded = new Request(target, options);
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    const headers = new Headers(encoded.headers);
    headers.set("Content-Length", String(bytes.byteLength));
    const once: RequestInit & { duplex: "half" } = {
      ...options,
      headers,
      duplex: "half",
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    };
    options = once;
  }
  call.signal.throwIfAborted();
  let response: Response;
  try {
    response = isPost
      ? await call.fetch(target, options)
      : await fetchModelService(call.fetch, target, options);
  } catch {
    if (isPost)
      throw new ImageOutcomeUnknownError(
        "已发送生图请求，但未能确认服务是否生成或扣费。",
      );
    throw new Error("未能读取生图服务的查询结果。");
  }
  if (response.ok) return response;
  void response.body?.cancel().catch(() => undefined);
  const status = response.status;
  if (isPost && (status >= 500 || status === 408))
    throw new ImageOutcomeUnknownError(
      `生图服务返回 HTTP ${status}，无法确认生成结果。`,
    );
  const reason =
    status === 401 || status === 403
      ? "请检查 API 凭据或模型权限。"
      : status === 429
        ? "请求受到限流或额度不足。"
        : status >= 300 && status < 400
          ? "生成请求不跟随重定向，请检查服务地址。"
          : "";
  throw new ImageServiceHttpError(
    `生图服务拒绝请求（HTTP ${status}）。${reason}`,
    status,
  );
}

export async function imageServiceJson(
  call: ImageProviderCall,
  url: URL,
  init: RequestInit,
  trustedOrigin?: string,
): Promise<Record<string, unknown>> {
  const response = await imageServiceRequest(call, url, init, trustedOrigin);
  try {
    const bytes = await readBoundedBody(
      response,
      maxBase64Length + 1024 * 1024,
    );
    const json: unknown = JSON.parse(bytes.toString("utf8"));
    if (isRecord(json)) return json;
  } catch {
    /* A truncated POST response cannot safely be submitted again. */
  }
  if (init.method?.toUpperCase() === "POST")
    throw new ImageOutcomeUnknownError(
      "生图已提交，但回复无效、不完整或超过上限，无法确认结果。",
    );
  throw new Error("图片查询回复无效、不完整或超过上限。");
}

export async function readImageResponse(
  response: Response,
): Promise<GeneratedImage> {
  const bytes = await readBoundedBody(response, maxImageBytes);
  return checkedImage(bytes, response.headers.get("content-type"));
}

/** Normalizes the three wire formats used in JSON image results. */
export async function readImageResult(
  call: ImageProviderCall,
  source: unknown,
  mediaType?: unknown,
): Promise<GeneratedImage> {
  if (typeof source !== "string" || !source)
    throw new Error("服务没有返回图片。");
  if (!/^https?:\/\//iu.test(source)) return decodeImage(source, mediaType);
  const response = await downloadImageResponse(call, source);
  return checkedImage(
    await readBoundedBody(response, maxImageBytes),
    response.headers.get("content-type"),
    mediaType,
  );
}
