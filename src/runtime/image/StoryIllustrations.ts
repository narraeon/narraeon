import { V1ProtocolError } from "../../protocol/v1.ts";
import {
  storyImageKey,
  type StoryImageView,
  type StoryImageRequest,
} from "../../protocol/storyImages.ts";
import type { ImageOperationView } from "../../protocol/imageConnections.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import type { ImageGeneration } from "./ImageGeneration.ts";
import type { MediaLibrary } from "./MediaLibrary.ts";
import {
  readStoryImageAttachments,
  saveStoryImageAttachments,
  validStoryImageTarget,
  type StoryImageAttachment,
} from "./StoryImageAttachments.ts";

function invalid(message: string): never {
  throw new V1ProtocolError("invalid_request", message);
}

type Pending = Exclude<StoryImageAttachment, { assetId: string }>;

export class StoryIllustrations {
  readonly #worlds: FileNativeWorldStore;
  readonly #images: ImageGeneration;
  readonly #media: MediaLibrary;
  constructor(
    worlds: FileNativeWorldStore,
    images: ImageGeneration,
    media: MediaLibrary,
  ) {
    this.#worlds = worlds;
    this.#images = images;
    this.#media = media;
  }

  handle(request: StoryImageRequest): Promise<unknown> {
    const { worldId } = request;
    return this.#worlds.operations.withWorldLocalMetadataMutation(
      worldId,
      async () => {
        const root = await this.#worlds.mediaDirectory(worldId);
        const entries = await readStoryImageAttachments(root);
        if (request.type === "story-image.list") return this.#list(entries);
        const current = (
          await this.#worlds.openHistoryQuery(worldId)
        ).messages.find((m) => m.id === request.target.messageId);
        if (!validStoryImageTarget(request.target, current))
          invalid(
            "This story illustration target is not a committed passage on the current timeline.",
          );
        const previous = entries.find(
          (entry) =>
            storyImageKey(entry.target) === storyImageKey(request.target),
        );
        if (previous && "assetId" in previous) {
          const asset = (await this.#worlds.readMediaAssets(worldId)).find(
            (item) => item.id === previous.assetId,
          );
          if (asset?.generatedOperationId === request.operationId)
            return previous;
          invalid("This passage already has an illustration.");
        }
        if (request.type === "story-image.start") {
          const pending = previous;
          if (pending?.operationId === request.operationId) {
            if (
              pending.connectionId !== request.connectionId ||
              pending.prompt !== request.prompt
            )
              throw new V1ProtocolError(
                "operation_conflict",
                "This illustration operation belongs to a different request.",
              );
            return this.#view(pending, await this.#read(pending.operationId));
          }
          if (pending) {
            const status = (await this.#read(pending.operationId))?.status;
            if (
              request.replaceOperationId !== pending.operationId ||
              status === "running" ||
              status === "succeeded"
            )
              invalid(
                "Recover the original illustration operation before generating another image.",
              );
          }
          if (!request.prompt.trim() || request.prompt.length > 65_536)
            invalid("Enter an image prompt of at most 65,536 characters.");
          if (
            !/^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/u.test(request.operationId)
          )
            invalid("Invalid image operation ID.");
          // Bind the operation to the stable original message before dispatch.
          // A cold restart only reads this ID, never issues a new submission.
          const next: Pending = {
            target: request.target,
            operationId: request.operationId,
            connectionId: request.connectionId,
            prompt: request.prompt,
          };
          if (
            entries.some(
              (entry) =>
                "operationId" in entry &&
                entry.operationId === next.operationId,
            )
          )
            throw new V1ProtocolError(
              "operation_conflict",
              "This image operation belongs to another illustration.",
            );
          entries.splice(
            previous === undefined ? entries.length : entries.indexOf(previous),
            previous === undefined ? 0 : 1,
            next,
          );
          await saveStoryImageAttachments(root, entries);
          const operation = await this.#generate(next);
          return this.#view(next, operation);
        }
        if (
          previous === undefined ||
          previous.operationId !== request.operationId
        )
          invalid("The illustration operation is no longer available.");
        const operation = await this.#read(previous.operationId);
        if (request.type === "story-image.resume") {
          if (operation === null)
            return this.#view(previous, await this.#generate(previous));
          if (operation.status === "recoverable")
            return this.#view(
              previous,
              (await this.#images.handle({
                type: "image.operation.resume",
                operationId: previous.operationId,
              })) as ImageOperationView,
            );
          return this.#view(previous, operation);
        }
        if (operation?.status !== "succeeded")
          invalid("The image is not available for local attachment.");
        return this.#finish(worldId, root, entries, previous);
      },
    );
  }

  async #list(entries: StoryImageAttachment[]): Promise<StoryImageView[]> {
    return Promise.all(
      entries.map(async (entry) =>
        "assetId" in entry
          ? entry
          : this.#view(entry, await this.#read(entry.operationId)),
      ),
    );
  }

  async #finish(
    worldId: string,
    root: string,
    entries: StoryImageAttachment[],
    pending: Pending,
  ): Promise<StoryImageView> {
    try {
      const asset = await this.#media.add(
        { kind: "world", id: worldId },
        {
          title: Array.from(
            pending.prompt
              .replace(/\x00/gu, "")
              .toWellFormed()
              .trim()
              .replace(/\s+/gu, " ") || "Illustration",
          )
            .slice(0, 64)
            .join(""),
          description: Array.from(
            pending.prompt.replace(/\x00/gu, "").toWellFormed(),
          )
            .slice(0, 4000)
            .join(""),
          source: { kind: "generated", operationId: pending.operationId },
        },
      );
      const completed = { target: pending.target, assetId: asset.id };
      entries[entries.indexOf(pending)] = completed;
      await saveStoryImageAttachments(root, entries);
      return completed;
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not save the image locally.";
      const failed: Pending = { ...pending, attachmentError: message };
      const index = entries.findIndex(
        (entry) =>
          storyImageKey(entry.target) === storyImageKey(pending.target),
      );
      entries[index] = failed;
      await saveStoryImageAttachments(root, entries);
      return this.#view(failed, await this.#read(failed.operationId));
    }
  }

  async #read(operationId: string): Promise<ImageOperationView | null> {
    return (await this.#images.handle({
      type: "image.operation.read",
      operationId,
    })) as ImageOperationView | null;
  }

  async #generate(pending: Pending): Promise<ImageOperationView> {
    return (await this.#images.handle({
      type: "image.generate",
      operationId: pending.operationId,
      connectionId: pending.connectionId,
      prompt: pending.prompt,
    })) as ImageOperationView;
  }

  #view(entry: Pending, operation: ImageOperationView | null): StoryImageView {
    return {
      ...entry,
      status: operation?.status ?? "not_recorded",
      ...(operation?.error === undefined ? {} : { error: operation.error }),
    };
  }
}
