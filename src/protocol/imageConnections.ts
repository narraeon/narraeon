export const maxImageBytes = 32 * 1024 * 1024;

const openAI = "https://api.openai.com/v1";
const openRouter = "https://openrouter.ai/api/v1";
const gemini = "https://generativelanguage.googleapis.com/v1beta";
const dashScope = "https://dashscope.aliyuncs.com/api/v1";
const xai = "https://api.x.ai/v1";

function preset(label: string, baseUrl: string, model: string) {
  return { label, baseUrl, model };
}

/** Starting points for a new connection. The saved endpoint and model are editable. */
export const imageProviderPresets = {
  openai_images: preset("OpenAI Images", openAI, "gpt-image-2"),
  seedream: preset(
    "Seedream · 火山方舟",
    "https://ark.cn-beijing.volces.com/api/v3",
    "doubao-seedream-5-5-261028",
  ),
  qwen_images: preset(
    "Qwen Image · OpenAI API",
    "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "qwen-image-3.0",
  ),
  gemini_images: preset(
    "Gemini · OpenAI API",
    gemini + "/openai",
    "gemini-2.5-flash-image",
  ),
  zai_images: preset(
    "Z.AI · GLM-Image",
    "https://api.z.ai/api/paas/v4",
    "glm-image",
  ),
  xai_images: preset("xAI · Grok Imagine", xai, "grok-imagine-image-2.0"),
  xai_deferred: preset(
    "xAI · Grok Imagine (deferred)",
    xai,
    "grok-imagine-image-2.0",
  ),
  siliconflow: preset(
    "SiliconFlow",
    "https://api.siliconflow.cn/v1",
    "Kwai-Kolors/Kolors",
  ),
  openrouter_images: preset(
    "OpenRouter Images",
    openRouter,
    "black-forest-labs/flux.2-klein-4b",
  ),
  openrouter_chat: preset(
    "OpenRouter Chat Completions",
    openRouter,
    "google/gemini-3.1-flash-image",
  ),
  openai_responses_image: preset("OpenAI Responses", openAI, "gpt-6.2-astra"),
  gemini_interactions: preset(
    "Gemini Interactions",
    gemini,
    "gemini-nano-banana-2.1",
  ),
  gemini_generate_content: preset(
    "Gemini generateContent",
    gemini,
    "gemini-3.1-flash-image",
  ),
  dashscope_sync: preset("DashScope · Sync", dashScope, "wan2.6-t2i"),
  dashscope_async: preset("DashScope · Async", dashScope, "wan2.6-t2i"),
  dashscope_legacy: preset(
    "DashScope · Legacy async",
    dashScope,
    "wan2.2-t2i-plus",
  ),
  fal: preset("fal", "https://queue.fal.run", "fal-ai/flux/schnell"),
  replicate: preset(
    "Replicate",
    "https://api.replicate.com/v1",
    "black-forest-labs/flux-schnell",
  ),
  bfl: preset("Black Forest Labs", "https://api.bfl.ai/v1", "flux-2-pro"),
  stability: preset(
    "Stability AI · Stable Image Core",
    "https://api.stability.ai/v2beta",
    "",
  ),
  novelai: preset(
    "NovelAI",
    "https://image.novelai.net",
    "nai-diffusion-4-5-full",
  ),
  sd_webui: preset("AUTOMATIC1111 WebUI", "http://127.0.0.1:7860", ""),
  comfyui: preset("ComfyUI", "http://127.0.0.1:8188", ""),
};

export type ImageProviderId = keyof typeof imageProviderPresets;

export function isImageProviderId(value: unknown): value is ImageProviderId {
  return (
    typeof value === "string" && Object.hasOwn(imageProviderPresets, value)
  );
}

export interface ImageComfyWorkflow {
  workflow: Record<string, unknown>;
  promptNode: string;
  promptInput: string;
  outputNode: string;
}

export interface ImageConnectionSettings {
  name: string;
  provider: ImageProviderId;
  baseUrl: string;
  model: string;
  toolModel?: string;
  comfy?: ImageComfyWorkflow;
}

export interface SaveImageConnectionInput extends ImageConnectionSettings {
  connectionId?: string;
  /** Omit to reuse a saved credential for the same provider and origin. An empty string clears it. */
  apiKey?: string;
}

export interface ImageConnectionView extends ImageConnectionSettings {
  connectionId: string;
  hasApiKey: boolean;
}

export interface ImageConnectionLibraryView {
  connections: ImageConnectionView[];
  selectedConnectionId: string | null;
}

export interface ImageOperationView {
  operationId: string;
  connectionId: string;
  prompt: string;
  status: "running" | "succeeded" | "failed" | "recoverable" | "unknown";
  error?: string;
  mediaType?: string;
  assetUrl?: string;
}

export type ImageRequest =
  | { type: "image.connections.read" }
  | { type: "image.connections.save"; connection: SaveImageConnectionInput }
  | { type: "image.connections.select"; connectionId: string }
  | { type: "image.connections.delete"; connectionId: string }
  | {
      type: "image.generate";
      operationId: string;
      connectionId: string;
      prompt: string;
    }
  | { type: "image.operation.read"; operationId: string }
  | { type: "image.operation.resume"; operationId: string }
  | { type: "image.operation.latest"; connectionId: string };
