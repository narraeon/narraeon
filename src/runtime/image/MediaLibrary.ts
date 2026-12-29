import { buffer } from "node:stream/consumers";
import { V1ProtocolError } from "../../protocol/v1.ts";
import {
  mediaAssetView,
  type MediaAsset,
  type MediaCreateInput,
  type MediaOwner,
  type MediaUpdateInput,
  type MediaSource,
  type MediaLibraryView,
} from "../../protocol/media.ts";
import type {
  ContentWorkspace,
  ContentTreeFile,
} from "../content/ContentWorkspace.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import { WorldDocumentStore } from "../world/WorldDocumentStore.ts";
import type { ImageGeneration } from "./ImageGeneration.ts";
import { checkedImage, decodeImage, maxImageBytes } from "./ImageBytes.ts";
import { imageId } from "./BackgroundFiles.ts";
import { MediaStore } from "./MediaStore.ts";

function invalid(error: unknown): never {
  if (error instanceof V1ProtocolError) throw error;
  throw new V1ProtocolError(
    "invalid_request",
    error instanceof Error ? error.message : "Invalid media request",
    { details: { reason: "invalid_media" } },
  );
}
function validateIdentity(
  owner: MediaOwner,
  files: readonly ContentTreeFile[],
  assets: readonly MediaAsset[],
) {
  const snapshot = WorldDocumentStore.open({
    layout: owner.kind === "package" ? "content_package" : "world_state",
    files,
    mediaAssets: assets,
  });
  const conflict = snapshot.diagnostics.find(
    (d) =>
      d.code === "document_identity_duplicate" ||
      d.code === "document_short_ref_duplicate",
  );
  if (conflict) throw new Error(conflict.message);
  if (assets.some((a) => a.ref.startsWith("dir-")))
    throw new Error("The @dir- prefix is reserved for directory handles");
}

export class MediaLibrary {
  readonly #content: ContentWorkspace;
  readonly #worlds: FileNativeWorldStore;
  readonly #images: ImageGeneration;
  constructor(
    content: ContentWorkspace,
    worlds: FileNativeWorldStore,
    images: ImageGeneration,
  ) {
    this.#content = content;
    this.#worlds = worlds;
    this.#images = images;
  }
  #operation<T>(
    owner: MediaOwner,
    operation: (
      store: MediaStore,
      files: readonly ContentTreeFile[],
    ) => Promise<T>,
  ): Promise<T> {
    return owner.kind === "package"
      ? this.#content.mediaOperation(owner.id, operation)
      : this.#worlds.mediaOperation(owner.id, operation);
  }
  async #read<T>(
    owner: MediaOwner,
    read: (store: MediaStore) => Promise<T>,
  ): Promise<T> {
    return owner.kind === "package"
      ? this.#content.readMedia(owner.id, read)
      : read(new MediaStore(await this.#worlds.mediaDirectory(owner.id)));
  }
  async list(owner: MediaOwner): Promise<MediaLibraryView> {
    try {
      const { assets, visualStyle } = await this.#read(owner, (store) =>
        store.read(),
      );
      return {
        assets: assets.map((a) => mediaAssetView(a, owner)),
        visualStyle,
      };
    } catch (error) {
      return invalid(error);
    }
  }
  async #source(source: MediaSource) {
    if (source.kind === "generated") {
      const asset = await this.#images.openAsset(source.operationId);
      if (!asset) throw new Error("所选生图结果不可用，请先完成生成。");
      if (asset.size > maxImageBytes) {
        asset.stream.destroy();
        throw new Error("图片超过 32 MiB 上限。");
      }
      return checkedImage(await buffer(asset.stream), asset.mediaType);
    }
    return decodeImage(source.base64);
  }
  async add(
    owner: MediaOwner,
    input: MediaCreateInput,
    legacyBackground = false,
  ) {
    try {
      return await this.#operation(owner, async (store, files) => {
        const operationId =
          input.source.kind === "generated"
            ? input.source.operationId
            : undefined;
        const existing = operationId
          ? (await store.read()).assets.find(
              (a) => a.generatedOperationId === operationId,
            )
          : undefined;
        if (existing)
          return mediaAssetView(
            legacyBackground && existing.retired
              ? await store.update(existing.id, { retired: false })
              : existing,
            owner,
          );
        const image = await this.#source(input.source);
        const bytes = Buffer.from(
          image.bytes.buffer,
          image.bytes.byteOffset,
          image.bytes.byteLength,
        );
        const a = await store.add(
          {
            title: input.title.trim(),
            bytes,
            ...(input.description === undefined
              ? {}
              : { description: input.description }),
            ...(input.ref === undefined ? {} : { ref: input.ref }),
            ...(input.source.kind === "generated"
              ? { generatedOperationId: input.source.operationId }
              : {}),
            ...(legacyBackground ? { legacyBackgroundId: imageId(bytes) } : {}),
          },
          (assets) => validateIdentity(owner, files, assets),
        );
        return mediaAssetView(a, owner);
      });
    } catch (error) {
      return invalid(error);
    }
  }
  async update(owner: MediaOwner, id: string, changes: MediaUpdateInput) {
    try {
      return await this.#operation(owner, async (store) =>
        mediaAssetView(await store.update(id, changes), owner),
      );
    } catch (error) {
      return invalid(error);
    }
  }
  async setVisualStyle(
    owner: MediaOwner,
    visualStyle: string,
  ): Promise<MediaLibraryView> {
    try {
      const next = await this.#operation(owner, (store) =>
        store.setVisualStyle(visualStyle),
      );
      return {
        visualStyle: next.visualStyle,
        assets: next.assets.map((a) => mediaAssetView(a, owner)),
      };
    } catch (error) {
      return invalid(error);
    }
  }
  async open(kind: MediaOwner["kind"], ownerId: string, id: string) {
    try {
      return await this.#read({ kind, id: ownerId }, (store) => store.open(id));
    } catch {
      return undefined;
    }
  }
}
