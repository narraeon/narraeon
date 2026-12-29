import type { MediaAssetView, MediaFocalPoint } from "./media.ts";

/** Display-only projection. Never contains source document contents or private
 * asset descriptions (the explicit gallery has its separate management view). */
interface DisplayImageIdentity {
  id: string;
  title: string;
  description?: string;
  focalPoint?: MediaFocalPoint;
}
export interface ReadyDisplayImage extends DisplayImageIdentity {
  state?: "ready";
  assetUrl: string;
  legacyBackground?: boolean;
}
export interface PlannedDisplayImage extends DisplayImageIdentity {
  state: "planned";
  assetUrl?: never;
}
export type DisplayImage = ReadyDisplayImage | PlannedDisplayImage;

/** Only deliberately selected public label, no authored asset metadata. */
export function publicDisplayImage(
  asset: MediaAssetView,
  title = "",
  legacyBackground = false,
): DisplayImage {
  const { id, focalPoint } = asset;
  if (asset.state === "planned") return { id, title, state: "planned" };
  return {
    id,
    title,
    assetUrl: asset.assetUrl,
    ...(focalPoint ? { focalPoint } : {}),
    ...(legacyBackground ? { legacyBackground } : {}),
  };
}
export interface PlayerImages {
  background?: DisplayImage;
  portraits: DisplayImage[];
  /** Name mappings are from explicitly selected public fields or the original
   * packaged avatar mapping, not a search of private character documents. */
  avatars: { name: string; assetUrl: string }[];
  diagnostics: string[];
}
