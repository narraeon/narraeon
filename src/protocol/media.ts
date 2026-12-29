import type { ImageOperationView } from "./imageConnections.ts";

/** Content-package streaming archive limits are separate from the text-tree budget. */
export const maxMediaBytes = 512 * 1024 * 1024;
export const maxMediaAssets = 4096;
export const maxMediaIndexBytes = 80 * 1024 * 1024;
export const maxContentStreamArchiveBytes = 640 * 1024 * 1024;

export type MediaType = "image/png" | "image/jpeg" | "image/webp" | "image/gif";

interface MediaIdentity {
  id: string;
  /** Short reference (without the leading @), shared with document references. */
  ref: string;
  title: string;
  description: string;
  focalPoint?: MediaFocalPoint;
  retired: boolean;
  /** Local tool settlement identity; never sent to a model. */
  creation?: { operationId: string; fingerprint: string };
  /** Kept when a planned image is filled, as its original intent. */
  prompt?: string;
  aspect?: string;
  legacyBackgroundId?: string;
  legacyAvatarName?: string;
  generatedOperationId?: string;
}

export interface MediaGenerationBinding {
  operationId: string;
  connectionId: string;
  prompt: string;
}

/** A planned image is a valid referent even before its first binary exists. */
export interface PlannedMediaAsset extends MediaIdentity {
  state: "planned";
  prompt: string;
  generationBinding?: MediaGenerationBinding;
  mediaType?: never;
  width?: never;
  height?: never;
  byteLength?: never;
  blobId?: never;
}

export interface ReadyMediaAsset extends MediaIdentity {
  state: "ready";
  mediaType: MediaType;
  width: number;
  height: number;
  byteLength: number;
  /** Content-addressed immutable binary, never sent to a text model. */
  blobId: string;
}

export type MediaAsset = PlannedMediaAsset | ReadyMediaAsset;

export interface MediaFocalPoint {
  x: number;
  y: number;
}

export interface MediaOwner {
  kind: "package" | "world";
  id: string;
}

export interface MediaGenerationView extends MediaGenerationBinding {
  status: ImageOperationView["status"] | "not_recorded";
  error?: string;
  assetUrl?: string;
}

export type MediaAssetView =
  | (ReadyMediaAsset & { assetUrl: string })
  | (PlannedMediaAsset & {
      assetUrl?: never;
      generation?: MediaGenerationView;
    });

export interface MediaLibraryView {
  assets: MediaAssetView[];
  visualStyle: string;
}

export type MediaSource =
  | { kind: "upload"; base64: string }
  | { kind: "generated"; operationId: string };

export interface MediaCreateInput {
  title: string;
  description?: string;
  ref?: string;
  source: MediaSource;
}

export interface MediaProposalInput {
  /** Model tools require an explicit ref; manual UI may request allocation. */
  ref?: string;
  title: string;
  description: string;
  prompt: string;
  aspect?: string;
}

export interface MediaUpdateInput {
  title?: string;
  description?: string;
  focalPoint?: MediaFocalPoint | null;
  retired?: boolean;
  prompt?: string;
  aspect?: string | null;
}

export interface MediaSuggestion {
  prompt: string;
  title: string;
  description: string;
}

export type MediaRequest =
  | { type: "media.list"; owner: MediaOwner }
  | ({ type: "media.add"; owner: MediaOwner } & MediaCreateInput)
  | ({ type: "media.propose"; owner: MediaOwner } & MediaProposalInput)
  | ({ type: "media.update"; owner: MediaOwner; id: string } & MediaUpdateInput)
  | { type: "media.fill"; owner: MediaOwner; id: string; source: MediaSource }
  | ({
      type: "media.generate.start";
      owner: MediaOwner;
      id: string;
      replaceOperationId?: string;
    } & MediaGenerationBinding)
  | {
      type: "media.generate.resume" | "media.generate.finish";
      owner: MediaOwner;
      id: string;
      operationId: string;
    }
  | { type: "media.visual-style.set"; owner: MediaOwner; visualStyle: string }
  | {
      type: "media.suggest";
      owner: MediaOwner;
      documentRef?: string;
      /** Frozen committed narrator target, exclusive with documentRef. */
      storyMessageId?: string;
      intent?: string;
    };

export function mediaAssetView(
  asset: MediaAsset,
  owner: MediaOwner,
  generation?: MediaGenerationView,
): MediaAssetView {
  if (asset.state === "planned")
    return { ...asset, ...(generation === undefined ? {} : { generation }) };
  return {
    ...asset,
    assetUrl: `/api/runtime/v1/media/${owner.kind}/${encodeURIComponent(owner.id)}/${encodeURIComponent(asset.id)}`,
  };
}
