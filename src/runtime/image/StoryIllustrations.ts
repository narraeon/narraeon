import { V1ProtocolError } from "../../protocol/v1.ts";
import type {
  StoryImageView,
  StoryImageRequest,
} from "../../protocol/storyImages.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import {
  readStoryImageAttachments,
  saveStoryImageAttachments,
} from "./StoryImageAttachments.ts";

/** A presentation association only; the MediaLibrary owns all image operations. */
export class StoryIllustrations {
  readonly #worlds: FileNativeWorldStore;
  constructor(worlds: FileNativeWorldStore) {
    this.#worlds = worlds;
  }

  handle(
    request: StoryImageRequest,
  ): Promise<StoryImageView | StoryImageView[]> {
    const { worldId } = request;
    return this.#worlds.operations.withWorldLocalMetadataMutation(
      worldId,
      async () => {
        const root = await this.#worlds.mediaDirectory(worldId);
        const entries = await readStoryImageAttachments(root);
        if (request.type === "story-image.list") return entries;
        const message = (
          await this.#worlds.openHistoryQuery(worldId)
        ).messages.find(
          (entry) =>
            entry.id === request.messageId && entry.role === "narrator",
        );
        if (!message)
          throw new V1ProtocolError(
            "invalid_request",
            "The selected story passage is unavailable.",
          );
        if (
          !(await this.#worlds.readMediaAssets(worldId)).some(
            (asset) => asset.id === request.assetId,
          )
        )
          throw new V1ProtocolError(
            "invalid_request",
            "The selected image is unavailable in this world.",
          );
        const previous = entries.find(
          (entry) => entry.messageId === request.messageId,
        );
        if (previous) {
          if (previous.assetId === request.assetId) return previous;
          throw new V1ProtocolError(
            "operation_conflict",
            "This passage already has an illustration.",
          );
        }
        const entry = {
          messageId: request.messageId,
          assetId: request.assetId,
        };
        await saveStoryImageAttachments(root, [...entries, entry]);
        return entry;
      },
    );
  }
}
