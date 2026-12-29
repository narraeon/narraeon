import type { MediaFocalPoint } from "./media.ts";

/** Display-only projection. Never contains source document contents or private
 * asset descriptions (the explicit gallery has its separate management view). */
export interface DisplayImage {
  id: string;
  assetUrl: string;
  title: string;
  description?: string;
  focalPoint?: MediaFocalPoint;
}

export interface PlayerImages {
  background?: DisplayImage;
  portraits: DisplayImage[];
  /** Name mappings are from explicitly selected public fields or the original
   * packaged avatar mapping, not a search of private character documents. */
  avatars: { name: string; assetUrl: string }[];
  diagnostics: string[];
}
