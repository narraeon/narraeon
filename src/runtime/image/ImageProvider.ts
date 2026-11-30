import type {
  ImageComfyWorkflow,
  ImageProviderId,
} from "../../protocol/imageConnections.ts";

export interface ImageProviderConnection {
  provider: ImageProviderId;
  baseUrl: string;
  model: string;
  apiKey?: string;
  toolModel?: string;
  comfy?: ImageComfyWorkflow;
}

export interface ImageTask {
  kind: "job" | "download";
  id: string;
  statusUrl?: string;
  resultUrl?: string;
}

export interface GeneratedImage {
  bytes: Uint8Array;
  mediaType: string;
}

export interface ImageProviderCall {
  connection: ImageProviderConnection;
  prompt: string;
  signal: AbortSignal;
  fetch: typeof fetch;
  task?: ImageTask;
  onTask: (task: ImageTask) => Promise<void>;
}

/** A submitted generation may have been billed even though its reply was lost. */
export class ImageOutcomeUnknownError extends Error {}
