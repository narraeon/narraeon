import { isRecord } from "../model/ProviderValues.ts";
import { ImageBodyInterruptedError } from "./ImageBytes.ts";
import {
  ImageOutcomeUnknownError,
  type GeneratedImage,
  type ImageProviderCall,
} from "./ImageProvider.ts";
import {
  ImageServiceHttpError,
  imageProviderUrl,
  imageServiceJson,
  imageServiceRequest,
  readImageResponse,
  readImageResult,
} from "./ImageTransport.ts";

type Json = Record<string, unknown>;

function rows(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function bearer(key?: string): Record<string, string> {
  return key ? { Authorization: `Bearer ${key}` } : {};
}

async function post(
  call: ImageProviderCall,
  path: string,
  body: Json,
  auth = bearer(call.connection.apiKey),
) {
  const result = await imageServiceJson(
    call,
    imageProviderUrl(call.connection.baseUrl, path),
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...auth,
      },
      body: JSON.stringify(body),
    },
  );
  if (result.error) throw new Error("生图服务报告生成失败。");
  return result;
}

function filtered(): never {
  throw new Error("生图服务过滤了本次图片输出。");
}

function generated(call: ImageProviderCall, result: Json) {
  if (result.respect_moderation === false) filtered();
  const item = rows(result.data)[0];
  if (item?.error) throw new Error("生图服务报告图片生成失败。");
  if (item?.respect_moderation === false) filtered();
  const mediaType =
    item?.media_type ??
    (typeof result.output_format === "string"
      ? `image/${result.output_format}`
      : undefined);
  return readImageResult(call, item?.b64_json ?? item?.url, mediaType);
}

async function openRouterChat(call: ImageProviderCall) {
  const result = await post(call, "chat/completions", {
    model: call.connection.model,
    messages: [{ role: "user", content: call.prompt }],
    modalities: ["image", "text"],
  });
  for (const choice of rows(result.choices)) {
    if (choice.finish_reason === "content_filter") filtered();
    if (!isRecord(choice.message)) continue;
    for (const item of rows(choice.message.images)) {
      if (isRecord(item.image_url) && typeof item.image_url.url === "string")
        return readImageResult(call, item.image_url.url);
    }
  }
  throw new Error("聊天模型回复中没有生成的图片。");
}

async function openAIResponses(call: ImageProviderCall) {
  const { model, toolModel } = call.connection;
  const result = await post(call, "responses", {
    model,
    input: call.prompt,
    store: false,
    max_tool_calls: 1,
    tools: [
      { type: "image_generation", ...(toolModel ? { model: toolModel } : {}) },
    ],
    tool_choice: { type: "image_generation" },
  });
  if (result.status === "in_progress" || result.status === "queued")
    throw new ImageOutcomeUnknownError("服务尚未交回最终的生图工具结果。");
  if (result.status && result.status !== "completed")
    throw new Error("生图工具未正常完成。");
  const output = rows(result.output).find(
    (item) =>
      item.type === "image_generation_call" &&
      (!item.status || item.status === "completed") &&
      typeof item.result === "string",
  );
  return readImageResult(call, output?.result);
}

function googleAuth(key?: string): Record<string, string> {
  return key ? { "x-goog-api-key": key } : {};
}

async function geminiInteractions(call: ImageProviderCall) {
  const { model, apiKey } = call.connection;
  const result = await post(
    call,
    "interactions",
    {
      model,
      input: [{ type: "text", text: call.prompt }],
      response_format: { type: "image" },
      store: false,
    },
    { ...googleAuth(apiKey), "Api-Revision": "2026-05-20" },
  );
  if (result.status === "in_progress")
    throw new ImageOutcomeUnknownError("Gemini 尚未交回最终图片。");
  if (result.status && result.status !== "completed")
    throw new Error("Gemini 生图未正常完成。");
  for (const step of rows(result.steps)) {
    if (step.type !== "model_output") continue;
    for (const part of rows(step.content))
      if (part.type === "image" && typeof part.data === "string")
        return readImageResult(call, part.data, part.mime_type);
  }
  throw new Error("Gemini 回复中没有最终图片。");
}

async function geminiGenerateContent(call: ImageProviderCall) {
  const { model, apiKey } = call.connection;
  const modelId = model.replace(/^models\//u, "");
  const result = await post(
    call,
    `models/${encodeURIComponent(modelId)}:generateContent`,
    {
      contents: [{ role: "user", parts: [{ text: call.prompt }] }],
      generationConfig: { responseModalities: ["IMAGE"] },
    },
    googleAuth(apiKey),
  );
  if (isRecord(result.promptFeedback) && result.promptFeedback.blockReason)
    filtered();
  for (const item of rows(result.candidates)) {
    if (
      typeof item.finishReason === "string" &&
      !["STOP", "FINISH_REASON_UNSPECIFIED"].includes(item.finishReason)
    ) {
      if (
        [
          "SAFETY",
          "BLOCKLIST",
          "PROHIBITED_CONTENT",
          "IMAGE_SAFETY",
          "IMAGE_PROHIBITED_CONTENT",
          "IMAGE_RECITATION",
        ].includes(item.finishReason)
      )
        filtered();
      continue;
    }
    if (!isRecord(item.content)) continue;
    for (const part of rows(item.content.parts))
      if (
        part.thought !== true &&
        isRecord(part.inlineData) &&
        typeof part.inlineData.data === "string"
      )
        return readImageResult(
          call,
          part.inlineData.data,
          part.inlineData.mimeType,
        );
  }
  throw new Error("Gemini 的最终候选回复没有图片。");
}

async function dashScope(call: ImageProviderCall) {
  const result = await post(
    call,
    "services/aigc/multimodal-generation/generation",
    {
      model: call.connection.model,
      input: { messages: [{ role: "user", content: [{ text: call.prompt }] }] },
      parameters: { n: 1 },
    },
  );
  if (result.code) throw new Error("百炼服务拒绝或未能完成生图。");
  if (isRecord(result.output))
    for (const choice of rows(result.output.choices)) {
      if (choice.finish_reason === "content_filter") filtered();
      if (!isRecord(choice.message)) continue;
      for (const part of rows(choice.message.content))
        if (typeof part.image === "string")
          return readImageResult(call, part.image);
    }
  throw new Error("百炼回复中没有图片。");
}

async function stability(call: ImageProviderCall) {
  const form = new FormData();
  form.set("prompt", call.prompt);
  form.set("output_format", "png");
  const response = await imageServiceRequest(
    call,
    imageProviderUrl(call.connection.baseUrl, "stable-image/generate/core"),
    {
      method: "POST",
      headers: { ...bearer(call.connection.apiKey), Accept: "image/*" },
      body: form,
    },
  ).catch((error: unknown) => {
    if (error instanceof ImageServiceHttpError && error.status === 403)
      throw new ImageServiceHttpError(
        "Stability AI 因内容过滤拒绝了请求（HTTP 403）。",
        403,
      );
    throw error;
  });
  if (response.headers.get("finish-reason") === "CONTENT_FILTERED") {
    void response.body?.cancel().catch(() => undefined);
    filtered();
  }
  try {
    return await readImageResponse(response);
  } catch (error) {
    if (error instanceof ImageBodyInterruptedError)
      throw new ImageOutcomeUnknownError(
        "生图已提交，但图片传输中断，无法确认结果。",
      );
    throw error;
  }
}

function novelCaption(base: string) {
  return {
    caption: { base_caption: base, char_captions: [] },
    use_coords: false,
    use_order: true,
  };
}

async function novelAI(call: ImageProviderCall) {
  const { model } = call.connection;
  const result = await post(call, "ai/generate-image", {
    input: call.prompt,
    model,
    action: "generate",
    parameters: {
      width: 1024,
      height: 1024,
      n_samples: 1,
      steps: 23,
      scale: 5,
      sampler: "k_euler_ancestral",
      ...(model.startsWith("nai-diffusion-4")
        ? {
            params_version: 3,
            v4_prompt: novelCaption(call.prompt),
            v4_negative_prompt: novelCaption(""),
          }
        : {}),
    },
  });
  return readImageResult(call, rows(result.images)[0]?.image);
}

async function sdWebui(call: ImageProviderCall) {
  const { model, apiKey } = call.connection;
  const auth = apiKey?.includes(":")
    ? { Authorization: `Basic ${Buffer.from(apiKey).toString("base64")}` }
    : bearer(apiKey);
  const result = await post(
    call,
    "sdapi/v1/txt2img",
    {
      prompt: call.prompt,
      batch_size: 1,
      n_iter: 1,
      ...(model
        ? {
            override_settings: { sd_model_checkpoint: model },
            override_settings_restore_afterwards: true,
          }
        : {}),
    },
    auth,
  );
  return readImageResult(
    call,
    Array.isArray(result.images) ? result.images[0] : undefined,
  );
}

export async function generateDirectImage(
  call: ImageProviderCall,
): Promise<GeneratedImage> {
  if (call.task?.kind === "download")
    return readImageResult(call, call.task.resultUrl);
  if (call.task) throw new Error("此生图接口无法恢复队列任务。");
  const { model, provider } = call.connection;
  const basic = { model, prompt: call.prompt };
  const path = "images/generations";
  switch (provider) {
    case "openai_images":
    case "qwen_images":
      return generated(call, await post(call, path, { ...basic, n: 1 }));
    case "seedream":
    case "zai_images":
      // Both default to one picture. Older Seedream models reject a grouping option.
      return generated(call, await post(call, path, basic));
    case "gemini_images":
    case "xai_images":
      return generated(
        call,
        await post(call, path, { ...basic, n: 1, response_format: "b64_json" }),
      );
    case "siliconflow": {
      const result = await post(call, path, basic);
      return readImageResult(call, rows(result.images)[0]?.url);
    }
    case "openrouter_images":
      return generated(call, await post(call, "images", basic));
    case "openrouter_chat":
      return openRouterChat(call);
    case "openai_responses_image":
      return openAIResponses(call);
    case "gemini_interactions":
      return geminiInteractions(call);
    case "gemini_generate_content":
      return geminiGenerateContent(call);
    case "dashscope_sync":
      return dashScope(call);
    case "stability":
      return stability(call);
    case "novelai":
      return novelAI(call);
    case "sd_webui":
      return sdWebui(call);
    case "xai_deferred":
    case "dashscope_async":
    case "dashscope_legacy":
    case "fal":
    case "replicate":
    case "bfl":
    case "comfyui":
      throw new Error("该生图来源需要任务队列。");
  }
}
