import { buffer } from "node:stream/consumers";
import type {
  BackgroundImageSource,
  BackgroundImageView,
} from "../../protocol/backgrounds.ts";
import { V1ProtocolError } from "../../protocol/v1.ts";
import {
  type ContentWorkspace,
  CurrentTreeContentPackageNotFoundError,
  CurrentTreeContentLibraryError,
  InvalidContentTreeError,
  type ContentTreeFile,
} from "../content/ContentWorkspace.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import {
  backgroundFolder,
  backgroundPath,
  describeBackground,
  imageId,
  isBackgroundPath,
  validBackgroundId,
  type BackgroundFile,
} from "./BackgroundFiles.ts";
import type { ImageGeneration } from "./ImageGeneration.ts";
import { checkedImage, decodeImage, maxImageBytes } from "./ImageBytes.ts";
import {
  worldBackgrounds,
  readWorldBackground,
} from "./WorldBackgroundFiles.ts";
import { hasImageFileError } from "./ImageFiles.ts";

type OwnerKind = "package" | "world";
function invalid(reason: string, message: string): never {
  throw new V1ProtocolError("invalid_request", message, {
    details: { reason },
  });
}
function views(
  files: BackgroundFile[],
  kind: OwnerKind,
  owner: string,
): BackgroundImageView[] {
  return files
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))
    .map(({ id, title }) => ({
      id,
      title,
      assetUrl: `/api/runtime/v1/backgrounds/${kind}/${encodeURIComponent(owner)}/${id}`,
    }));
}
function packageBackgrounds(files: readonly ContentTreeFile[]) {
  return files
    .filter((file) => isBackgroundPath(file.path))
    .map((file) => describeBackground(file.path));
}

export class BackgroundLibrary {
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

  async listPackage(packageId: string): Promise<BackgroundImageView[]> {
    const current = await this.#content.readCurrentTreeContentPackage(
      packageId,
      true,
    );
    return views(packageBackgrounds(current.files), "package", packageId);
  }
  async listWorld(worldId: string): Promise<BackgroundImageView[]> {
    const directory = await this.#worlds.backgroundDirectory(worldId);
    return directory
      ? views(await worldBackgrounds(directory), "world", worldId)
      : [];
  }
  async add(
    packageId: string,
    title: string,
    source: BackgroundImageSource,
  ): Promise<BackgroundImageView[]> {
    const image = await this.#source(source);
    const bytes = Buffer.from(
      image.bytes.buffer,
      image.bytes.byteOffset,
      image.bytes.byteLength,
    );
    const id = imageId(bytes);
    let path: string;
    try {
      path = backgroundPath(id, title.trim(), image.mediaType);
    } catch (error) {
      return invalid(
        "background_title",
        error instanceof Error ? error.message : "背景名称无效。",
      );
    }
    const lease = await this.#content.beginCurrentTreeContentPackageOperation(
      packageId,
      { wait: true, includeBackgrounds: true },
    );
    try {
      const current = lease.package;
      const previous = packageBackgrounds(current.files);
      if (previous.some((file) => file.id === id))
        return views(previous, "package", packageId);
      await lease.replace([
        ...current.files,
        { path, encoding: "base64", contents: bytes.toString("base64") },
      ]);
      return views(
        [...previous, describeBackground(path)],
        "package",
        packageId,
      );
    } catch (error) {
      if (error instanceof InvalidContentTreeError)
        return invalid(
          error.message.includes("limit")
            ? "background_capacity"
            : "background_package",
          error.message,
        );
      throw error;
    } finally {
      lease.release();
    }
  }
  async #source(source: BackgroundImageSource) {
    if (source.kind === "generated") {
      const asset = await this.#images.openAsset(source.operationId);
      if (!asset)
        return invalid(
          "background_generated_missing",
          "所选生图结果不可用，请先完成生成。",
        );
      if (asset.size > maxImageBytes) {
        asset.stream.destroy();
        return invalid("background_image", "背景图片超过 32 MiB 上限。");
      }
      const bytes = await buffer(asset.stream);
      try {
        return checkedImage(bytes, asset.mediaType);
      } catch {
        return invalid("background_image", "生成的背景图片格式无效。");
      }
    }
    try {
      return decodeImage(source.base64);
    } catch (error) {
      return invalid(
        "background_image",
        error instanceof Error ? error.message : "无效的背景图片。",
      );
    }
  }
  async remove(packageId: string, id: string): Promise<BackgroundImageView[]> {
    if (!validBackgroundId(id))
      return invalid("background_id", "背景图片标识无效。");
    const lease = await this.#content.beginCurrentTreeContentPackageOperation(
      packageId,
      { wait: true, includeBackgrounds: true },
    );
    try {
      const current = lease.package;
      const assets = packageBackgrounds(current.files);
      const removal = assets.find((file) => file.id === id);
      if (removal)
        await lease.replace(
          current.files.filter(({ path }) => path !== removal.path),
        );
      return views(
        assets.filter((item) => item.id !== id),
        "package",
        packageId,
      );
    } finally {
      lease.release();
    }
  }
  async open(
    kind: OwnerKind,
    ownerId: string,
    id: string,
  ): Promise<{ mediaType: string; bytes: Buffer } | undefined> {
    if (
      !validBackgroundId(id) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(ownerId)
    )
      return;
    try {
      if (kind === "package") {
        const current = await this.#content.readCurrentTreeContentPackage(
          ownerId,
          true,
        );
        const file = current.files.find(({ path }) =>
          path.startsWith(backgroundFolder + "/" + id + "/"),
        );
        if (!file) return;
        // The package read already verified canonical Base64, bytes and content ID.
        return {
          mediaType: describeBackground(file.path).mediaType,
          bytes: Buffer.from(file.contents, "base64"),
        };
      }
      const directory = await this.#worlds.backgroundDirectory(ownerId);
      if (!directory) return;
      try {
        const file = (await worldBackgrounds(directory)).find(
          (file) => file.id === id,
        );
        if (file)
          return {
            mediaType: file.mediaType,
            bytes: await readWorldBackground(directory, file),
          };
      } catch {
        return;
      }
    } catch (error) {
      if (
        hasImageFileError(error, "ENOENT") ||
        error instanceof CurrentTreeContentPackageNotFoundError ||
        error instanceof CurrentTreeContentLibraryError
      )
        return;
      throw error;
    }
  }
}
