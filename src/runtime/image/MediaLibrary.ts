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
  type MediaProposalInput,
  type MediaGenerationBinding,
  type MediaGenerationView,
  type PlannedMediaAsset,
  type MediaAssetView,
} from "../../protocol/media.ts";
import type {
  ContentWorkspace,
  ContentTreeFile,
} from "../content/ContentWorkspace.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import {
  nextAvailableShortRef,
  maxShortRefLength,
} from "../../shared/world-document-format.ts";
import { inspectDocumentFile } from "../../shared/world-documents/WorldDocumentCodec.ts";
import type { ImageOperationView } from "../../protocol/imageConnections.ts";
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
      (d.code === "document_identity_duplicate" ||
        d.code === "document_short_ref_duplicate") &&
      ((d.logicalPath?.startsWith("media/") ?? false) ||
        assets.some(
          (a) => a.id === d.documentId || a.ref === d.targetShortRef,
        )),
  );
  if (conflict) throw new Error(conflict.message);
  if (assets.some((a) => a.ref.startsWith("dir-")))
    throw new Error("The @dir- prefix is reserved for directory handles");
}

function automaticRef(
  owner: MediaOwner,
  files: readonly ContentTreeFile[],
  assets: readonly MediaAsset[],
  hint = "img",
) {
  const root = owner.kind === "package" ? "world" : "state";
  const occupied = new Set(assets.map((a) => a.ref));
  for (const file of files)
    if (file.path.startsWith(root + "/")) {
      const ref = inspectDocumentFile(file, root).descriptor?.shortRef;
      if (ref !== undefined) occupied.add(ref);
    }
  return nextAvailableShortRef(hint, occupied);
}
function validateRef(ref: string) {
  const raw = ref.replace(/^@/u, "");
  if (
    raw.length < 2 ||
    raw.length > maxShortRefLength ||
    !/^[a-z][a-z0-9-]*$/u.test(raw) ||
    raw.startsWith("dir-")
  )
    throw new Error(
      "Use a 2–32 character lowercase image reference outside the reserved @dir- prefix",
    );
}
/** Can be called within the author's already-held package/world operation lease. */
export async function proposeMediaAsset(
  store: MediaStore,
  owner: MediaOwner,
  files: readonly ContentTreeFile[],
  input: MediaProposalInput,
  creationOperationId?: string,
  draftFiles?: readonly ContentTreeFile[],
): Promise<MediaAsset> {
  const assets = (await store.read()).assets;
  const namespace = draftFiles ? [...files, ...draftFiles] : files;
  const requested = input.ref?.replace(/^@/u, "");
  if (requested !== undefined) validateRef(requested);
  // Tool proposals carry a stable request identity. Allocate an available
  // semantic handle while preserving the requested input for replay identity.
  // Explicit user-specified handles retain their direct validation semantics.
  const ref =
    requested === undefined || creationOperationId !== undefined
      ? automaticRef(owner, namespace, assets, requested)
      : requested;
  validateRef(ref);
  return store.propose(
    input,
    (assets) => {
      validateIdentity(owner, files, assets);
      if (draftFiles) validateIdentity(owner, draftFiles, assets);
    },
    creationOperationId,
    ref,
  );
}

export class MediaLibrary {
  readonly #content: ContentWorkspace;
  readonly #worlds: FileNativeWorldStore;
  readonly #images: ImageGeneration;
  readonly #settling = new Set<string>();
  readonly #settled: ((owner: MediaOwner) => void) | undefined;
  readonly #draftFiles:
    | ((worldId: string) => Promise<readonly ContentTreeFile[] | undefined>)
    | undefined;
  constructor(
    content: ContentWorkspace,
    worlds: FileNativeWorldStore,
    images: ImageGeneration,
    draftFiles?: (
      worldId: string,
    ) => Promise<readonly ContentTreeFile[] | undefined>,
    settled?: (owner: MediaOwner) => void,
  ) {
    this.#content = content;
    this.#worlds = worlds;
    this.#images = images;
    this.#draftFiles = draftFiles;
    this.#settled = settled;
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
        assets: await Promise.all(
          assets.map((a) => this.#recoverReady(a, owner)),
        ),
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
        if (input.ref !== undefined) validateRef(input.ref);
        const draftFiles =
          owner.kind === "world"
            ? await this.#draftFiles?.(owner.id)
            : undefined;
        const a = await store.add(
          {
            title: input.title.trim(),
            bytes,
            ...(input.description === undefined
              ? {}
              : { description: input.description }),
            ref:
              input.ref ??
              automaticRef(
                owner,
                draftFiles ? [...files, ...draftFiles] : files,
                (await store.read()).assets,
              ),
            ...(input.source.kind === "generated"
              ? { generatedOperationId: input.source.operationId }
              : {}),
            ...(legacyBackground ? { legacyBackgroundId: imageId(bytes) } : {}),
          },
          (assets) => {
            validateIdentity(owner, files, assets);
            if (draftFiles) validateIdentity(owner, draftFiles, assets);
          },
        );
        return mediaAssetView(a, owner);
      });
    } catch (error) {
      return invalid(error);
    }
  }
  async propose(
    owner: MediaOwner,
    input: MediaProposalInput,
    creationOperationId?: string,
    draftFiles?: readonly ContentTreeFile[],
  ) {
    try {
      return await this.#operation(owner, async (store, files) =>
        this.#view(
          await proposeMediaAsset(
            store,
            owner,
            files,
            input,
            creationOperationId,
            draftFiles ??
              (owner.kind === "world"
                ? await this.#draftFiles?.(owner.id)
                : undefined),
          ),
          owner,
        ),
      );
    } catch (error) {
      return invalid(error);
    }
  }

  async #operationRecord(
    operationId: string,
  ): Promise<ImageOperationView | null> {
    return (await this.#images.handle({
      type: "image.operation.read",
      operationId,
    })) as ImageOperationView | null;
  }
  async #generation(
    asset: PlannedMediaAsset,
  ): Promise<MediaGenerationView | undefined> {
    const binding = asset.generationBinding;
    if (!binding) return undefined;
    const result = await this.#operationRecord(binding.operationId);
    if (!result) return { ...binding, status: "not_recorded" };
    if (
      result.connectionId !== binding.connectionId ||
      result.prompt !== binding.prompt
    )
      throw new Error("The image operation does not match this asset");
    return {
      ...binding,
      status: result.status,
      ...(result.error === undefined ? {} : { error: result.error }),
      ...(result.assetUrl === undefined ? {} : { assetUrl: result.assetUrl }),
    };
  }
  async #view(asset: MediaAsset, owner: MediaOwner): Promise<MediaAssetView> {
    return mediaAssetView(
      asset,
      owner,
      asset.state === "planned" ? await this.#generation(asset) : undefined,
    );
  }
  /** A cold start can find the original completed result before its asset was
   * filled. Finish locally; no provider request is made by a gallery read. */
  async #recoverReady(
    asset: MediaAsset,
    owner: MediaOwner,
  ): Promise<MediaAssetView> {
    const view = await this.#view(asset, owner);
    if (view.state !== "planned" || view.generation?.status !== "succeeded")
      return view;
    try {
      return await this.finishGeneration(
        owner,
        view.id,
        view.generation.operationId,
      );
    } catch (error) {
      return {
        ...view,
        generation: {
          ...view.generation,
          error:
            error instanceof Error
              ? error.message
              : "Could not save the completed image",
        },
      };
    }
  }

  /** The explicit start/resume owns the already-admitted result. Finalize its
   * first binary even after its originating dialog closes, outside owner lock. */
  #settleOnCompletion(owner: MediaOwner, view: MediaAssetView): void {
    if (
      view.state !== "planned" ||
      !view.generation ||
      !["running", "succeeded"].includes(view.generation.status)
    )
      return;
    const { operationId } = view.generation;
    const key = JSON.stringify([owner.kind, owner.id, view.id, operationId]);
    if (this.#settling.has(key)) return;
    this.#settling.add(key);
    void this.#images
      .waitForCompletion(operationId)
      .then(async () => {
        if ((await this.#operationRecord(operationId))?.status === "succeeded")
          await this.finishGeneration(owner, view.id, operationId);
      })
      .catch(() => undefined) // The durable association is recoverable on the next gallery read.
      .finally(() => this.#settling.delete(key));
  }
  async #find(store: MediaStore, id: string) {
    const asset = (await store.read()).assets.find((a) => a.id === id);
    if (!asset) throw new Error("Image asset does not exist");
    return asset;
  }
  /** Write the association before dispatch. Remove it only if admission provably
   * created no operation record; unknown or recoverable paid results remain bound. */
  async #dispatch(
    store: MediaStore,
    owner: MediaOwner,
    asset: PlannedMediaAsset,
    binding: MediaGenerationBinding,
  ) {
    try {
      await this.#images.handle({ type: "image.generate", ...binding });
    } catch (error) {
      const result = await this.#operationRecord(binding.operationId).catch(
        () => undefined,
      );
      if (result === null) await store.bindGeneration(asset.id, undefined);
      throw error;
    }
    return this.#view(await this.#find(store, asset.id), owner);
  }
  async startGeneration(
    owner: MediaOwner,
    id: string,
    binding: MediaGenerationBinding,
    replaceOperationId?: string,
  ) {
    try {
      const view = await this.#operation(owner, async (store) => {
        // Do not persist unrelated request fields.
        const next = {
          operationId: binding.operationId,
          connectionId: binding.connectionId,
          prompt: binding.prompt,
        };
        const asset = await this.#find(store, id);
        if (asset.state === "ready") {
          if (asset.generatedOperationId === next.operationId)
            return this.#view(asset, owner);
          throw new Error("This image already has its immutable binary");
        }
        const previous = await this.#generation(asset);
        if (previous?.operationId === next.operationId) {
          if (
            previous.connectionId !== next.connectionId ||
            previous.prompt !== next.prompt
          )
            throw new Error("This operation belongs to a different request");
          // Explicit re-submission of the same association is safe.
          if (previous.status === "not_recorded")
            return this.#dispatch(store, owner, asset, next);
          return this.#view(asset, owner);
        }
        if (
          previous &&
          (replaceOperationId !== previous.operationId ||
            !["failed", "unknown", "not_recorded"].includes(previous.status))
        )
          throw new Error(
            "Recover the existing image generation before starting another",
          );
        if (!previous && replaceOperationId !== undefined)
          throw new Error("The previous image generation is no longer current");
        if ((await this.#operationRecord(next.operationId)) !== null)
          throw new Error(
            "This generation operation already belongs to another request",
          );
        const planned = await store.bindGeneration(id, next);
        if (planned.state !== "planned")
          throw new Error("Image is already filled");
        return this.#dispatch(store, owner, planned, next);
      });
      this.#settleOnCompletion(owner, view);
      return view;
    } catch (error) {
      return invalid(error);
    }
  }
  async resumeGeneration(owner: MediaOwner, id: string, operationId: string) {
    try {
      const view = await this.#operation(owner, async (store) => {
        const asset = await this.#find(store, id);
        if (
          asset.state === "ready" &&
          asset.generatedOperationId === operationId
        )
          return this.#view(asset, owner);
        if (
          asset.state !== "planned" ||
          asset.generationBinding?.operationId !== operationId
        )
          throw new Error("This image generation is no longer current");
        const previous = await this.#generation(asset);
        if (previous?.status === "not_recorded")
          return this.#dispatch(store, owner, asset, asset.generationBinding);
        if (previous?.status === "recoverable")
          await this.#images.handle({
            type: "image.operation.resume",
            operationId,
          });
        return this.#view(asset, owner);
      });
      this.#settleOnCompletion(owner, view);
      return view;
    } catch (error) {
      return invalid(error);
    }
  }
  async finishGeneration(owner: MediaOwner, id: string, operationId: string) {
    try {
      let filled = false;
      const view = await this.#operation(owner, async (store) => {
        const asset = await this.#find(store, id);
        if (
          asset.state === "ready" &&
          asset.generatedOperationId === operationId
        )
          return this.#view(asset, owner);
        if (
          asset.state !== "planned" ||
          asset.generationBinding?.operationId !== operationId
        )
          throw new Error("This image generation is no longer current");
        if ((await this.#generation(asset))?.status !== "succeeded")
          throw new Error("The generated image is not ready");
        const image = await this.#source({ kind: "generated", operationId });
        const ready = await store.fill(
          id,
          Buffer.from(image.bytes),
          operationId,
        );
        filled = true;
        return this.#view(ready, owner);
      });
      if (filled) this.#settled?.(owner);
      return view;
    } catch (error) {
      return invalid(error);
    }
  }
  async fill(owner: MediaOwner, id: string, source: MediaSource) {
    try {
      return await this.#operation(owner, async (store) => {
        const asset = await this.#find(store, id);
        if (asset.state === "planned" && asset.generationBinding) {
          const previous = await this.#generation(asset);
          if (
            previous &&
            ["running", "recoverable", "succeeded"].includes(previous.status) &&
            !(
              source.kind === "generated" &&
              source.operationId === previous.operationId &&
              previous.status === "succeeded"
            )
          )
            throw new Error(
              "Recover or finish the existing image generation before filling this image",
            );
        }
        const image = await this.#source(source);
        return this.#view(
          await store.fill(
            id,
            Buffer.from(image.bytes),
            source.kind === "generated" ? source.operationId : undefined,
          ),
          owner,
        );
      });
    } catch (error) {
      return invalid(error);
    }
  }

  async update(owner: MediaOwner, id: string, changes: MediaUpdateInput) {
    try {
      return await this.#operation(owner, async (store) =>
        this.#view(await store.update(id, changes), owner),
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
        assets: await Promise.all(next.assets.map((a) => this.#view(a, owner))),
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
