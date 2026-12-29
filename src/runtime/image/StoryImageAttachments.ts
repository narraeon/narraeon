import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { maxMediaIndexBytes, type MediaAsset } from "../../protocol/media.ts";
import type { StoryImageView } from "../../protocol/storyImages.ts";
import { WorldLedgerAuthority } from "../world/WorldLedgerAuthority.ts";
import {
  hasImageFileError,
  publishImageFile,
  readImageJson,
} from "./ImageFiles.ts";

const fileName = "story-illustrations.json";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export async function readStoryImageAttachments(
  root: string,
): Promise<StoryImageView[]> {
  const media = join(root, "media");
  if (
    !(
      await lstat(media).catch((error: unknown) => {
        if (hasImageFileError(error, "ENOENT")) return undefined;
        throw error;
      })
    )?.isDirectory()
  )
    return [];
  const path = join(media, fileName);
  const file = await lstat(path).catch((error: unknown) => {
    if (hasImageFileError(error, "ENOENT")) return undefined;
    throw error;
  });
  if (!file) return [];
  if (!file.isFile() || file.size > maxMediaIndexBytes)
    throw new Error("Invalid story illustration manifest");
  const raw = await readImageJson(path);
  if (!record(raw) || raw.version !== 1 || !Array.isArray(raw.entries))
    throw new Error("Invalid story illustration manifest");
  const keys = new Set<string>();
  return (raw.entries as unknown[]).map((entry) => {
    if (
      !record(entry) ||
      typeof entry.messageId !== "string" ||
      !entry.messageId ||
      typeof entry.assetId !== "string" ||
      !entry.assetId ||
      keys.has(entry.messageId)
    )
      throw new Error("Invalid story illustration record");
    keys.add(entry.messageId);
    return { messageId: entry.messageId, assetId: entry.assetId };
  });
}

export async function saveStoryImageAttachments(
  root: string,
  entries: StoryImageView[],
): Promise<void> {
  const json = JSON.stringify({ version: 1, entries }) + "\n";
  if (Buffer.byteLength(json) > maxMediaIndexBytes)
    throw new Error("Story illustration manifest exceeds capacity");
  await publishImageFile(join(root, "media", fileName), json);
}

/** Validate the association against the already-validated portable media index
 * before an imported world can be published. */
export async function validateStoryImageAttachments(
  root: string,
  assets: readonly MediaAsset[],
): Promise<void> {
  const entries = await readStoryImageAttachments(root);
  const ids = new Set(assets.map((asset) => asset.id));
  if (entries.some((entry) => !ids.has(entry.assetId)))
    throw new Error("Story illustration refers to a missing media asset");
}

/** Only the optional association belongs to the passage. A shared media asset
 * remains reusable even when a message is discarded. Forks/archives copy all
 * media identities (including placeholders) and only reachable associations. */
export async function pruneStoryImageAttachments(root: string): Promise<void> {
  const entries = await readStoryImageAttachments(root);
  if (entries.length === 0) return;
  const { history } = await new WorldLedgerAuthority(
    root,
  ).recoverCommittedHistory();
  const retained = new Set(
    history
      .filter((message) => message.role === "narrator")
      .map((message) => message.messageId),
  );
  const next = entries.filter((entry) => retained.has(entry.messageId));
  if (next.length !== entries.length)
    await saveStoryImageAttachments(root, next);
}
