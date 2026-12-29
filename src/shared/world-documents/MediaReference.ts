import type { MediaAsset } from "../../protocol/media.ts";
import type { InternalDocumentEntry } from "./WorldDocumentCodec.ts";
import { freeze, sourceRange } from "./WorldDocumentSource.ts";

/** Virtual media directory lies outside the editable world/state root. */
export const mediaDirectoryScope = "/media";
export const mediaDirectoryHandle = "@dir-media";

/** The compact, model-facing portion of the independently managed resource. */
export type MediaReference = Pick<
  MediaAsset,
  "id" | "ref" | "title" | "description" | "retired" | "state"
>;

export function imageSummary(description: string): string {
  const characters = Array.from(description.trim().replace(/\s+/gu, " "));
  return characters.length > 120
    ? characters.slice(0, 120).join("") + "…"
    : characters.join("");
}

/** A queryable leaf, never a file in the editable document tree. */
export function mediaReferenceEntry(
  asset: MediaReference,
): InternalDocumentEntry {
  const path = `media/${asset.ref}.md`;
  const contents = [
    asset.title,
    asset.description,
    `Image status: ${asset.state}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const range = sourceRange(contents, 0, contents.length);
  return {
    file: freeze({ path, contents }),
    relativePath: path,
    codec: "markdown",
    descriptor: freeze({
      documentId: asset.id,
      shortRef: asset.ref,
      title: asset.title,
      summary: imageSummary(asset.description),
      aliases: freeze([]),
      retired: asset.retired,
      codec: "markdown",
      logicalPath: path,
      mediaAsset: true,
      mediaState: asset.state,
    }),
    bodyRange: range,
    searchRanges: freeze([range]),
    references: [],
    diagnostics: [],
  };
}
