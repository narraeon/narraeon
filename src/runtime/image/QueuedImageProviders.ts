import { setTimeout as wait } from "node:timers/promises";
import type { ImageProviderId } from "../../protocol/imageConnections.ts";
import { isRecord } from "../model/ProviderValues.ts";
import {
  comfyFileParameters,
  configuredComfyGraph,
} from "./ComfyImageWorkflow.ts";
import {
  ImageOutcomeUnknownError,
  type GeneratedImage,
  type ImageProviderCall,
  type ImageTask,
} from "./ImageProvider.ts";
import {
  ImageServiceHttpError,
  imageProviderUrl,
  imageServiceJson,
  imageServiceRequest,
  readImageResponse,
  readImageResult,
} from "./ImageTransport.ts";

/** The provider confirmed a terminal outcome. Retrying this job cannot produce an image. */
export class ImageJobFailedError extends Error {}

type JobResponse = Record<string, unknown>;
interface QueuedProvider {
  submit(call: ImageProviderCall): Promise<ImageTask>;
  /** No image yet means the provider explicitly reported that the job is still running. */
  poll(
    call: ImageProviderCall,
    job: ImageTask,
  ): Promise<GeneratedImage | undefined>;
  pollIntervalMs: number;
}

function object(value: unknown): JobResponse {
  return isRecord(value) ? value : {};
}

function records(value: unknown): JobResponse[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function queueHeaders(call: ImageProviderCall): Record<string, string> {
  const key = call.connection.apiKey;
  if (!key) {
    if (call.connection.provider === "comfyui") return {};
    throw new Error("Configure an API key for the selected image service.");
  }
  if (call.connection.provider === "bfl") return { "x-key": key };
  if (call.connection.provider === "fal")
    return { Authorization: "Key " + key };
  return { Authorization: "Bearer " + key };
}

function modelSegments(model: string, count?: number): string[] {
  const segments = model.split("/");
  if (
    (count !== undefined && segments.length !== count) ||
    !segments.every((s) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(s))
  )
    throw new Error("Enter a valid image model path for the selected service.");
  return segments;
}

function submit(
  call: ImageProviderCall,
  path: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
) {
  return imageServiceJson(
    call,
    imageProviderUrl(call.connection.baseUrl, path),
    {
      method: "POST",
      headers: {
        ...queueHeaders(call),
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    },
  );
}

/** Only this provider can hand a credentialed status request off to another origin. */
function regionalBflOrigin(
  call: ImageProviderCall,
  url: URL,
): string | undefined {
  const official = (target: URL) =>
    target.protocol === "https:" &&
    !target.port &&
    !target.username &&
    !target.password &&
    /^api(?:\.(?:eu|us)\d*)?\.bfl\.ai$/u.test(target.hostname);
  if (
    call.connection.provider === "bfl" &&
    official(new URL(call.connection.baseUrl)) &&
    official(url)
  )
    return url.origin;
}

async function pollJson(call: ImageProviderCall, url: URL) {
  try {
    return await imageServiceJson(
      call,
      url,
      { method: "GET", headers: queueHeaders(call) },
      regionalBflOrigin(call, url),
    );
  } catch (error) {
    if (error instanceof ImageServiceHttpError) {
      if (error.status === 404 || error.status === 410)
        throw new ImageJobFailedError(
          "The image job has expired or was not found.",
        );
      if (call.connection.provider === "fal" && error.status === 422)
        throw new ImageJobFailedError("The fal image job failed.");
    }
    throw error;
  }
}

function submissionId(id: unknown): string {
  if (
    typeof id !== "string" ||
    !id.trim() ||
    id.length > 1024 ||
    id === "." ||
    id === ".." ||
    /[/\\?#]/u.test(id)
  )
    throw new ImageOutcomeUnknownError(
      "The image provider accepted the submission without returning a usable task ID.",
    );
  return id;
}

function job(id: unknown, statusUrl?: unknown, resultUrl?: unknown): ImageTask {
  return {
    kind: "job",
    id: submissionId(id),
    ...(typeof statusUrl === "string" && statusUrl ? { statusUrl } : {}),
    ...(typeof resultUrl === "string" && resultUrl ? { resultUrl } : {}),
  };
}

function pending(
  status: unknown,
  waiting: string[],
  failed: string[],
): undefined {
  if (typeof status === "string" && waiting.includes(status)) return;
  if (typeof status === "string" && failed.includes(status))
    throw new ImageJobFailedError(
      "The image job ended with status " + status + ".",
    );
  throw new Error("The image provider returned an unrecognized job status.");
}

function image(
  call: ImageProviderCall,
  task: ImageTask,
  source: unknown,
  mediaType?: unknown,
) {
  if (typeof source !== "string" || !source.trim())
    throw new ImageJobFailedError("The completed image job returned no image.");
  return readImageResult({ ...call, task }, source, mediaType);
}

const dashScope: QueuedProvider = {
  pollIntervalMs: 10_000,
  async submit(call) {
    const legacy = call.connection.provider === "dashscope_legacy";
    const response = await submit(
      call,
      legacy
        ? "services/aigc/text2image/image-synthesis"
        : "services/aigc/image-generation/generation",
      {
        model: call.connection.model,
        input: legacy
          ? { prompt: call.prompt }
          : { messages: [{ role: "user", content: [{ text: call.prompt }] }] },
        parameters: { n: 1 },
      },
      { "X-DashScope-Async": "enable" },
    );
    return job(object(response.output).task_id);
  },
  async poll(call, task) {
    const response = await pollJson(
      call,
      imageProviderUrl(
        call.connection.baseUrl,
        "tasks/" + encodeURIComponent(task.id),
      ),
    );
    const output = object(response.output);
    if (output.task_status !== "SUCCEEDED")
      return pending(
        output.task_status,
        ["PENDING", "RUNNING"],
        ["FAILED", "CANCELED", "CANCELLED", "UNKNOWN"],
      );
    const source =
      call.connection.provider === "dashscope_legacy"
        ? records(output.results).find((r) => typeof r.url === "string")?.url
        : records(output.choices)
            .flatMap((choice) => records(object(choice.message).content))
            .find((part) => typeof part.image === "string")?.image;
    return image(call, task, source);
  },
};

const fal: QueuedProvider = {
  pollIntervalMs: 1_500,
  async submit(call) {
    const segments = modelSegments(call.connection.model);
    if (segments.length < 2)
      throw new Error("A fal model path must include its owner and app.");
    const response = await submit(call, segments.join("/"), {
      prompt: call.prompt,
      num_images: 1,
    });
    return job(response.request_id, response.status_url, response.response_url);
  },
  async poll(call, task) {
    // fal's tracking URLs omit any endpoint path after the owner and app.
    const path =
      modelSegments(call.connection.model).slice(0, 2).join("/") +
      "/requests/" +
      encodeURIComponent(task.id);
    const statusUrl = task.statusUrl
      ? new URL(task.statusUrl)
      : imageProviderUrl(call.connection.baseUrl, path + "/status");
    const status = await pollJson(call, statusUrl);
    if (status.status !== "COMPLETED")
      return pending(
        status.status,
        ["IN_QUEUE", "IN_PROGRESS"],
        ["FAILED", "CANCELLED", "CANCELED"],
      );
    if (status.error || status.error_type)
      throw new ImageJobFailedError("The fal image job failed.");
    const resultUrl =
      task.resultUrl ??
      (typeof status.response_url === "string"
        ? status.response_url
        : undefined);
    const result = await pollJson(
      call,
      resultUrl
        ? new URL(resultUrl)
        : imageProviderUrl(call.connection.baseUrl, path),
    );
    const file = records(result.images)[0] ?? object(result.image);
    return image(call, task, file.url, file.content_type);
  },
};

const replicate: QueuedProvider = {
  pollIntervalMs: 1_500,
  async submit(call) {
    const model = modelSegments(call.connection.model, 2).join("/");
    const response = await submit(call, "models/" + model + "/predictions", {
      input: { prompt: call.prompt },
    });
    return job(response.id, object(response.urls).get);
  },
  async poll(call, task) {
    const url = task.statusUrl
      ? new URL(task.statusUrl)
      : imageProviderUrl(
          call.connection.baseUrl,
          "predictions/" + encodeURIComponent(task.id),
        );
    const result = await pollJson(call, url);
    if (result.status !== "succeeded")
      return pending(
        result.status,
        ["starting", "processing"],
        ["failed", "canceled", "aborted"],
      );
    const source: unknown = Array.isArray(result.output)
      ? result.output[0]
      : result.output;
    // Delivery CDN URLs are signed bearer URLs. Only an API-origin file resource
    // can receive the API token (private deployments can serve those directly).
    if (typeof source === "string" && /^https?:\/\//iu.test(source)) {
      const file = new URL(source);
      const prefix = imageProviderUrl(call.connection.baseUrl, "files/");
      if (
        file.origin === prefix.origin &&
        file.pathname.startsWith(
          prefix.pathname.endsWith("/")
            ? prefix.pathname
            : prefix.pathname + "/",
        )
      )
        return readImageResponse(
          await imageServiceRequest(call, file, {
            method: "GET",
            headers: queueHeaders(call),
          }),
        );
    }
    return image(call, task, source);
  },
};

const bfl: QueuedProvider = {
  pollIntervalMs: 1_500,
  async submit(call) {
    const response = await submit(
      call,
      modelSegments(call.connection.model, 1).join("/"),
      { prompt: call.prompt },
    );
    return job(response.id, response.polling_url);
  },
  async poll(call, task) {
    if (!task.statusUrl)
      throw new Error("The FLUX job is missing its regional polling URL.");
    const response = await pollJson(call, new URL(task.statusUrl));
    if (response.status !== "Ready")
      return pending(
        response.status,
        ["Pending", "Reasoning", "Generating"],
        [
          "Error",
          "Failed",
          "No Card Generated",
          "Request Moderated",
          "Content Moderated",
          "Task not found",
        ],
      );
    return image(call, task, object(response.result).sample);
  },
};

const xai: QueuedProvider = {
  pollIntervalMs: 1_500,
  async submit(call) {
    const response = await submit(call, "images/generations", {
      model: call.connection.model,
      prompt: call.prompt,
      n: 1,
      deferred: true,
    });
    return job(response.request_id);
  },
  async poll(call, task) {
    const response = await pollJson(
      call,
      imageProviderUrl(
        call.connection.baseUrl,
        "images/" + encodeURIComponent(task.id),
      ),
    );
    if (response.status !== "done")
      return pending(response.status, ["pending"], ["failed", "expired"]);
    const file = records(response.data)[0];
    if (
      file?.respect_moderation === false ||
      response.respect_moderation === false
    )
      throw new ImageJobFailedError(
        "The image provider filtered the generated image.",
      );
    return image(call, task, file?.url, file?.mime_type);
  },
};

const comfy: QueuedProvider = {
  pollIntervalMs: 1_000,
  async submit(call) {
    const response = await submit(
      call,
      "prompt",
      configuredComfyGraph(call.connection.comfy, call.prompt),
    );
    return job(response.prompt_id);
  },
  async poll(call, task) {
    const history = await pollJson(
      call,
      imageProviderUrl(
        call.connection.baseUrl,
        "history/" + encodeURIComponent(task.id),
      ),
    );
    if (!Object.hasOwn(history, task.id)) return;
    const entry = object(history[task.id]);
    const status = object(entry.status);
    if (
      status.status_str === "error" ||
      (Array.isArray(status.messages) &&
        status.messages.some(
          (m: unknown) =>
            Array.isArray(m) &&
            (m[0] === "execution_error" || m[0] === "execution_interrupted"),
        ))
    )
      throw new ImageJobFailedError("ComfyUI could not complete the workflow.");
    if (status.completed === false) return;
    const nodeId = call.connection.comfy?.outputNode;
    const outputs = object(entry.outputs);
    const selected =
      nodeId && Object.hasOwn(outputs, nodeId) ? object(outputs[nodeId]) : {};
    const params = comfyFileParameters(records(selected.images)[0]);
    if (!params)
      throw new ImageJobFailedError(
        "ComfyUI returned no usable image from the configured output node.",
      );
    const result = imageProviderUrl(call.connection.baseUrl, "view");
    result.search = params.toString();
    return readImageResponse(
      await imageServiceRequest(call, result, {
        method: "GET",
        headers: queueHeaders(call),
      }),
    );
  },
};

const queues = {
  dashscope_async: dashScope,
  dashscope_legacy: dashScope,
  fal,
  replicate,
  bfl,
  xai_deferred: xai,
  comfyui: comfy,
} satisfies Partial<Record<ImageProviderId, QueuedProvider>>;

export function isQueuedImageProvider(
  provider: ImageProviderId,
): provider is keyof typeof queues {
  return Object.hasOwn(queues, provider);
}

export async function generateQueuedImage(
  call: ImageProviderCall,
): Promise<GeneratedImage> {
  const id = call.connection.provider;
  if (!isQueuedImageProvider(id))
    throw new Error("This image connection does not use a generation queue.");
  const provider = queues[id];
  call.signal.throwIfAborted();
  let task = call.task;
  if (!task) {
    task = await provider.submit(call);
    try {
      await call.onTask(task);
    } catch {
      throw new ImageOutcomeUnknownError(
        "The image provider accepted the job, but its task ID could not be saved.",
      );
    }
  }
  if (task.kind !== "job")
    throw new Error("The saved task is not an image generation job.");
  for (;;) {
    call.signal.throwIfAborted();
    const result = await provider.poll(call, task);
    if (result) return result;
    await wait(provider.pollIntervalMs, undefined, { signal: call.signal });
  }
}
