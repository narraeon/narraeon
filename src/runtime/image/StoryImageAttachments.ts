import { lstat } from "node:fs/promises";
import { join } from "node:path";
import {
  storyImageKey,
  type StoryImageTarget,
} from "../../protocol/storyImages.ts";
import {
  imageProposal,
  storyVisualSections,
} from "../../shared/story-visual-blocks.ts";
import { WorldLedgerAuthority } from "../world/WorldLedgerAuthority.ts";
import {
  hasImageFileError,
  publishImageFile,
  readImageJson,
} from "./ImageFiles.ts";
import { MediaStore } from "./MediaStore.ts";

export type StoryImageAttachment =
  | { target: StoryImageTarget; assetId: string }
  | {
      target: StoryImageTarget;
      operationId: string;
      connectionId: string;
      prompt: string;
      attachmentError?: string;
    };

const fileName = "story-illustrations.json";

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function operationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}$/u.test(value)
  );
}

function validTarget(value: unknown): value is StoryImageTarget {
  return (
    record(value) &&
    typeof value.messageId === "string" &&
    value.messageId !== "" &&
    (value.blockStart === undefined ||
      (Number.isSafeInteger(value.blockStart) && Number(value.blockStart) >= 0))
  );
}

export function validStoryImageTarget(
  target: StoryImageTarget,
  message: { id: string; role: string; text: string } | undefined,
): boolean {
  if (message?.id !== target.messageId || message.role !== "narrator")
    return false;
  if (target.blockStart === undefined) return true;
  return storyVisualSections(message.text).some(
    (block) =>
      block.start === target.blockStart &&
      block.kind === "image-proposal" &&
      block.complete &&
      imageProposal(block.body).description !== "",
  );
}

export async function readStoryImageAttachments(
  root: string,
): Promise<StoryImageAttachment[]> {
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
  if (!file.isFile()) throw new Error("Invalid story illustration manifest");
  const raw = await readImageJson(path);
  if (!record(raw) || raw.version !== 1 || !Array.isArray(raw.entries))
    throw new Error("Invalid story illustration manifest");
  const keys = new Set<string>();
  const entries: StoryImageAttachment[] = [];
  for (const entry of raw.entries as unknown[]) {
    if (!record(entry) || !validTarget(entry.target))
      throw new Error("Invalid story illustration target");
    const target =
      entry.target.blockStart === undefined
        ? { messageId: entry.target.messageId }
        : {
            messageId: entry.target.messageId,
            blockStart: entry.target.blockStart,
          };
    const key = storyImageKey(target);
    if (keys.has(key)) throw new Error("Duplicate story illustration target");
    keys.add(key);
    if (
      typeof entry.assetId === "string" &&
      entry.assetId !== "" &&
      entry.operationId === undefined
    )
      entries.push({ target, assetId: entry.assetId });
    else if (
      operationId(entry.operationId) &&
      typeof entry.connectionId === "string" &&
      typeof entry.prompt === "string" &&
      entry.prompt.length <= 65_536 &&
      entry.prompt.trim() !== "" &&
      (entry.attachmentError === undefined ||
        typeof entry.attachmentError === "string")
    )
      entries.push({
        target,
        operationId: entry.operationId,
        connectionId: entry.connectionId,
        prompt: entry.prompt,
        ...(entry.attachmentError === undefined
          ? {}
          : { attachmentError: entry.attachmentError }),
      });
    else throw new Error("Invalid story illustration record");
  }
  return entries;
}

export async function saveStoryImageAttachments(
  root: string,
  entries: StoryImageAttachment[],
): Promise<void> {
  await publishImageFile(
    join(root, "media", fileName),
    JSON.stringify({ version: 1, entries }) + "\n",
  );
}

/** After a rewind, and on a staged fork/backup, keep only still-reachable
 * narrative attachments. A discarded paid result may remain an explicitly
 * re-enableable asset but never becomes a current story suggestion.
 * No pending provider task is portable. */
export async function pruneStoryImageAttachments(
  root: string,
  portability: "local" | "portable",
): Promise<void> {
  const entries = await readStoryImageAttachments(root);
  if (entries.length === 0) return;
  const { history } = await new WorldLedgerAuthority(
    root,
  ).recoverCommittedHistory();
  const messages = new Map(
    history.map(({ messageId, role, exactText }) => [
      messageId,
      { id: messageId, role, text: exactText },
    ]),
  );
  const store = new MediaStore(root);
  const assets = (await store.read()).assets;
  const retained: StoryImageAttachment[] = [];
  const discarded = new Set<string>();
  for (const entry of entries) {
    // A stop after local import and before attachment publication can be
    // recovered without a provider call, including when creating a fork.
    const assetId =
      "assetId" in entry
        ? entry.assetId
        : assets.find((a) => a.generatedOperationId === entry.operationId)?.id;
    if (
      validStoryImageTarget(entry.target, messages.get(entry.target.messageId))
    ) {
      if (portability === "local") retained.push(entry);
      else if (assetId !== undefined) {
        if (!assets.some((a) => a.id === assetId))
          throw new Error("Missing story illustration asset: " + assetId);
        retained.push({ target: entry.target, assetId });
      }
    } else if (assetId !== undefined) discarded.add(assetId);
  }
  if (JSON.stringify(entries) === JSON.stringify(retained)) return;
  const retainedAssets = new Set(
    retained.flatMap((entry) => ("assetId" in entry ? [entry.assetId] : [])),
  );
  for (const assetId of discarded) {
    if (
      !retainedAssets.has(assetId) &&
      assets.some((asset) => asset.id === assetId && !asset.retired)
    )
      await store.update(assetId, { retired: true });
  }
  await saveStoryImageAttachments(root, retained);
}
