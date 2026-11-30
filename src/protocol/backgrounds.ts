export { maxImageBytes as maxBackgroundImageBytes } from "./imageConnections.ts";
export const maxBackgroundTitleBytes = 96;

/** An image carried by a content package or its independent world copy. */
export interface BackgroundImageView {
  id: string;
  title: string;
  assetUrl: string;
}

export type BackgroundImageSource =
  | { kind: "upload"; base64: string }
  | { kind: "generated"; operationId: string };

export type BackgroundRequest =
  | { type: "content.backgrounds.list"; packageId: string }
  | {
      type: "content.backgrounds.add";
      packageId: string;
      title: string;
      source: BackgroundImageSource;
    }
  | { type: "content.backgrounds.remove"; packageId: string; id: string }
  | { type: "content.backgrounds.suggest"; packageId: string }
  | { type: "world.backgrounds.list"; worldId: string };
