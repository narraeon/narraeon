import type { ImageOperationView } from "./imageConnections.ts";

/** A history identity, never a mutable timeline index. A blockStart is the
 * UTF-16 source offset of an original, committed image-proposal fence. Without
 * it the image is a player-added illustration of the entire passage. */
export interface StoryImageTarget {
  messageId: string;
  blockStart?: number;
}

export function storyImageKey(target: StoryImageTarget): string {
  return JSON.stringify([target.messageId, target.blockStart ?? null]);
}

/** Play narrative commits contain one narrator message at the committed head. */
export function storyNarrativeMessageId(
  head: string | undefined,
): string | undefined {
  const matched = /^commit:([1-9][0-9]*)$/u.exec(head ?? "");
  return matched ? "message." + matched[1] + ".1.narrator" : undefined;
}

export type StoryImageView =
  | { target: StoryImageTarget; assetId: string }
  | {
      target: StoryImageTarget;
      operationId: string;
      connectionId: string;
      prompt: string;
      status: ImageOperationView["status"] | "not_recorded";
      error?: string;
      attachmentError?: string;
    };

export type StoryImageRequest =
  | { type: "story-image.list"; worldId: string }
  | {
      type: "story-image.start";
      worldId: string;
      target: StoryImageTarget;
      operationId: string;
      connectionId: string;
      prompt: string;
      /** Explicitly confirm a new paid attempt on an existing card. */
      replaceOperationId?: string;
    }
  | {
      type: "story-image.resume" | "story-image.finish";
      worldId: string;
      target: StoryImageTarget;
      operationId: string;
    };
