import { buffer } from "node:stream/consumers";
import type {
  BackgroundImageSource,
  BackgroundImageView,
} from "../../protocol/backgrounds.ts";
import type { MediaOwner } from "../../protocol/media.ts";
import { V1ProtocolError } from "../../protocol/v1.ts";
import type { ContentWorkspace } from "../content/ContentWorkspace.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import type { ImageGeneration } from "./ImageGeneration.ts";
import { backgroundPath, validBackgroundId } from "./BackgroundFiles.ts";
import { MediaLibrary } from "./MediaLibrary.ts";

/** The former background gallery is an alias view over the managed media assets. */
export class BackgroundLibrary {
  readonly #media: MediaLibrary;
  constructor(
    content: ContentWorkspace,
    worlds: FileNativeWorldStore,
    images: ImageGeneration,
    media?: MediaLibrary,
  ) {
    this.#media = media ?? new MediaLibrary(content, worlds, images);
  }
  async #list(owner: MediaOwner): Promise<BackgroundImageView[]> {
    const { assets } = await this.#media.list(owner);
    return assets
      .filter((a) => !a.retired && a.legacyBackgroundId !== undefined)
      .map((a) => ({
        id: a.legacyBackgroundId!,
        title: a.title,
        assetUrl: `/api/runtime/v1/backgrounds/${owner.kind}/${encodeURIComponent(owner.id)}/${a.legacyBackgroundId}`,
      }))
      .sort(
        (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id),
      );
  }
  listPackage(packageId: string) {
    return this.#list({ kind: "package", id: packageId });
  }
  listWorld(worldId: string) {
    return this.#list({ kind: "world", id: worldId });
  }
  async add(packageId: string, title: string, source: BackgroundImageSource) {
    try {
      backgroundPath("0".repeat(64), title.trim(), "image/png");
    } catch (error) {
      throw new V1ProtocolError(
        "invalid_request",
        error instanceof Error ? error.message : "Invalid background title",
      );
    }
    await this.#media.add(
      { kind: "package", id: packageId },
      { title, source },
      true,
    );
    return this.listPackage(packageId);
  }
  async remove(packageId: string, id: string) {
    if (!validBackgroundId(id))
      throw new V1ProtocolError("invalid_request", "背景图片标识无效。");
    const owner = { kind: "package" as const, id: packageId };
    const a = (await this.#media.list(owner)).assets.find(
      (a) => a.legacyBackgroundId === id,
    );
    if (a) await this.#media.update(owner, a.id, { retired: true });
    return this.listPackage(packageId);
  }
  async open(
    kind: MediaOwner["kind"],
    ownerId: string,
    id: string,
  ): Promise<{ mediaType: string; bytes: Buffer } | undefined> {
    if (!validBackgroundId(id)) return undefined;
    try {
      const a = (await this.#media.list({ kind, id: ownerId })).assets.find(
        (a) => !a.retired && a.legacyBackgroundId === id,
      );
      if (!a) return;
      const opened = await this.#media.open(kind, ownerId, a.id);
      if (!opened) return;
      return {
        mediaType: opened.mediaType,
        bytes: await buffer(opened.stream),
      };
    } catch {
      return undefined;
    }
  }
}
