/** Content-package streaming archive limits are separate from the text-tree budget. */
export const maxMediaBytes = 512 * 1024 * 1024;
export const maxMediaAssets = 4096;
export const maxMediaIndexBytes = 80 * 1024 * 1024;
export const maxContentStreamArchiveBytes = 640 * 1024 * 1024;
/** Independently managed, immutable image bytes and stable reference identity. */
export interface MediaAsset {
  id: string;
  /** Short reference (without the leading @), shared with document references. */
  ref: string;
  title: string;
  description: string;
  mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  width: number;
  height: number;
  byteLength: number;
  focalPoint?: MediaFocalPoint;
  retired: boolean;
  /** Content-addressed binary, never sent to a text model. */
  blobId: string;
  legacyBackgroundId?: string;
  legacyAvatarName?: string;
  generatedOperationId?: string;
}

export interface MediaFocalPoint {
  x: number;
  y: number;
}

export interface MediaOwner {
  kind: "package" | "world";
  id: string;
}

export interface MediaAssetView extends MediaAsset {
  assetUrl: string;
}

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

export interface MediaUpdateInput {
  title?: string;
  description?: string;
  focalPoint?: MediaFocalPoint | null;
  retired?: boolean;
}

export type MediaRequest =
  | { type: "media.list"; owner: MediaOwner }
  | ({ type: "media.add"; owner: MediaOwner } & MediaCreateInput)
  | ({ type: "media.update"; owner: MediaOwner; id: string } & MediaUpdateInput)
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
): MediaAssetView {
  return {
    ...asset,
    assetUrl: `/api/runtime/v1/media/${owner.kind}/${encodeURIComponent(owner.id)}/${encodeURIComponent(asset.id)}`,
  };
}
