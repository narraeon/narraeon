import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, readdir, mkdir } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import {
  maxMediaBytes,
  maxMediaAssets,
  maxMediaIndexBytes,
  type MediaAsset,
  type MediaFocalPoint,
  type MediaUpdateInput,
} from "../../protocol/media.ts";
export { maxMediaBytes, maxMediaAssets } from "../../protocol/media.ts";
import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import {
  documentIdPattern,
  shortRefPattern,
} from "../../shared/world-documents/WorldDocumentSource.ts";
import {
  backgroundFolder,
  describeBackground,
  imageId,
  isBackgroundPath,
  validateBackgroundBytes,
} from "./BackgroundFiles.ts";
import { checkedImage, maxImageBytes } from "./ImageBytes.ts";
import {
  hasImageFileError,
  publishImageFile,
  readImageJson,
} from "./ImageFiles.ts";

export const mediaIndexPath = "media/index.json";
const mediaBlobPrefix = "media/blobs/";
export const maxMediaPixels = 64 * 1024 * 1024;
const hashPattern = /^[a-f0-9]{64}$/u;
const avatarPath =
  /^control\/assets\/avatars\/([^/\\]+)\.(png|jpg|jpeg|webp|gif)$/iu;

export interface MediaIndex {
  schemaVersion: 1;
  visualStyle: string;
  assets: MediaAsset[];
}

export function isMediaPath(path: string): boolean {
  return path === mediaIndexPath || path.startsWith(mediaBlobPrefix);
}
export function isLegacyAvatarPath(path: string): boolean {
  return avatarPath.test(path);
}
export function isManagedMediaFile(path: string): boolean {
  return (
    isMediaPath(path) || isBackgroundPath(path) || isLegacyAvatarPath(path)
  );
}

function cleanText(
  value: unknown,
  max: number,
  empty = false,
): value is string {
  return (
    typeof value === "string" &&
    value.isWellFormed() &&
    (empty || value.trim().length > 0) &&
    Buffer.byteLength(value, "utf8") <= max &&
    !value.includes(String.fromCharCode(0))
  );
}
function focalPoint(value: unknown): value is MediaFocalPoint {
  if (!value || typeof value !== "object") return false;
  const { x, y } = value as Partial<MediaFocalPoint>;
  return (
    typeof x === "number" &&
    Number.isFinite(x) &&
    x >= 0 &&
    x <= 1 &&
    typeof y === "number" &&
    Number.isFinite(y) &&
    y >= 0 &&
    y <= 1
  );
}
function validSize(w: unknown, h: unknown): w is number {
  return (
    typeof w === "number" &&
    typeof h === "number" &&
    Number.isSafeInteger(w) &&
    Number.isSafeInteger(h) &&
    w > 0 &&
    h > 0 &&
    w * h <= maxMediaPixels
  );
}
function imageDimensions(
  bytes: Buffer,
  mediaType: MediaAsset["mediaType"],
): { width: number; height: number } {
  let width = 0;
  let height = 0;
  switch (mediaType) {
    case "image/png":
      width = bytes.readUInt32BE(16);
      height = bytes.readUInt32BE(20);
      break;
    case "image/gif":
      width = bytes.readUInt16LE(6);
      height = bytes.readUInt16LE(8);
      break;
    case "image/jpeg": {
      for (let offset = 2; offset + 9 < bytes.length;) {
        if (bytes[offset] !== 0xff) break;
        while (bytes[offset] === 0xff) offset++;
        const marker = bytes[offset++]!;
        if (marker === 0xda || offset + 2 > bytes.length) break;
        const size = bytes.readUInt16BE(offset);
        if (size < 2 || offset + size > bytes.length) break;
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          ![0xc4, 0xc8, 0xcc].includes(marker) &&
          size >= 8
        ) {
          height = bytes.readUInt16BE(offset + 3);
          width = bytes.readUInt16BE(offset + 5);
          break;
        }
        offset += size;
      }
      break;
    }
    case "image/webp": {
      const type = bytes.toString("ascii", 12, 16);
      if (type === "VP8X" && bytes.length >= 30) {
        width = bytes.readUIntLE(24, 3) + 1;
        height = bytes.readUIntLE(27, 3) + 1;
      } else if (type === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
        const n = bytes.readUInt32LE(21);
        width = (n & 0x3fff) + 1;
        height = ((n >>> 14) & 0x3fff) + 1;
      } else if (
        type === "VP8 " &&
        bytes.length >= 30 &&
        bytes[23] === 0x9d &&
        bytes[24] === 0x01 &&
        bytes[25] === 0x2a
      ) {
        width = bytes.readUInt16LE(26) & 0x3fff;
        height = bytes.readUInt16LE(28) & 0x3fff;
      }
      break;
    }
  }
  if (!validSize(width, height))
    throw new Error(
      "Invalid image dimensions or image exceeds the decoded pixel limit",
    );
  return { width, height };
}

function newAsset(input: {
  id: string;
  ref: string;
  title: string;
  description?: string;
  bytes: Buffer;
  legacyBackgroundId?: string;
  legacyAvatarName?: string;
  generatedOperationId?: string;
}): MediaAsset {
  const image = checkedImage(input.bytes);
  const type = image.mediaType as MediaAsset["mediaType"];
  return parseAsset({
    id: input.id,
    ref: input.ref,
    title: input.title,
    description: input.description ?? "",
    retired: false,
    mediaType: type,
    ...imageDimensions(input.bytes, type),
    byteLength: input.bytes.length,
    blobId: imageId(input.bytes),
    ...(input.legacyBackgroundId
      ? { legacyBackgroundId: input.legacyBackgroundId }
      : {}),
    ...(input.legacyAvatarName
      ? { legacyAvatarName: input.legacyAvatarName }
      : {}),
    ...(input.generatedOperationId
      ? { generatedOperationId: input.generatedOperationId }
      : {}),
  });
}
function parseAsset(value: unknown): MediaAsset {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid media asset metadata");
  const v = value as Partial<MediaAsset>;
  if (
    !cleanText(v.id, 128) ||
    !documentIdPattern.test(v.id) ||
    !cleanText(v.ref, 96) ||
    !shortRefPattern.test(v.ref) ||
    !cleanText(v.title, 512) ||
    !cleanText(v.description, 16 * 1024, true) ||
    !validSize(v.width, v.height) ||
    typeof v.byteLength !== "number" ||
    !Number.isSafeInteger(v.byteLength) ||
    v.byteLength <= 0 ||
    v.byteLength > maxImageBytes ||
    typeof v.blobId !== "string" ||
    !hashPattern.test(v.blobId) ||
    typeof v.retired !== "boolean" ||
    !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
      v.mediaType ?? "",
    ) ||
    (v.focalPoint !== undefined && !focalPoint(v.focalPoint)) ||
    (v.legacyBackgroundId !== undefined &&
      (!hashPattern.test(v.legacyBackgroundId) ||
        v.legacyBackgroundId !== v.blobId)) ||
    (v.legacyAvatarName !== undefined && !cleanText(v.legacyAvatarName, 512)) ||
    (v.generatedOperationId !== undefined &&
      !cleanText(v.generatedOperationId, 128))
  )
    throw new Error("Invalid media asset metadata");
  return {
    id: v.id,
    ref: v.ref,
    title: v.title,
    description: v.description,
    mediaType: v.mediaType!,
    width: v.width,
    height: v.height!,
    byteLength: v.byteLength,
    blobId: v.blobId,
    retired: v.retired,
    ...(v.focalPoint
      ? { focalPoint: { x: v.focalPoint.x, y: v.focalPoint.y } }
      : {}),
    ...(v.legacyBackgroundId
      ? { legacyBackgroundId: v.legacyBackgroundId }
      : {}),
    ...(v.legacyAvatarName ? { legacyAvatarName: v.legacyAvatarName } : {}),
    ...(v.generatedOperationId
      ? { generatedOperationId: v.generatedOperationId }
      : {}),
  };
}
export function parseMediaIndex(raw: unknown): MediaIndex {
  if (raw === undefined)
    return { schemaVersion: 1, visualStyle: "", assets: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("Invalid media index");
  const value = raw as Partial<MediaIndex>;
  if (
    value.schemaVersion !== 1 ||
    !cleanText(value.visualStyle, 16 * 1024, true) ||
    !Array.isArray(value.assets) ||
    value.assets.length > maxMediaAssets
  )
    throw new Error("Invalid media index");
  const assets = value.assets.map(parseAsset);
  const ids = new Set<string>(),
    refs = new Set<string>(),
    operations = new Set<string>(),
    blobs = new Map<string, number>();
  let total = 0;
  for (const a of assets) {
    if (
      ids.has(a.id) ||
      refs.has(a.ref) ||
      (a.generatedOperationId !== undefined &&
        operations.has(a.generatedOperationId))
    )
      throw new Error("Duplicate media identity or reference");
    ids.add(a.id);
    refs.add(a.ref);
    if (a.generatedOperationId) operations.add(a.generatedOperationId);
    const previous = blobs.get(a.blobId);
    if (previous === undefined) {
      blobs.set(a.blobId, a.byteLength);
      total += a.byteLength;
    } else if (previous !== a.byteLength)
      throw new Error("Inconsistent image byte length");
  }
  if (total > maxMediaBytes)
    throw new Error("Media library exceeds capacity limit");
  return { schemaVersion: 1, visualStyle: value.visualStyle, assets };
}
export function validateMediaBytes(asset: MediaAsset, bytes: Buffer): void {
  checkedImage(bytes, asset.mediaType);
  const size = imageDimensions(bytes, asset.mediaType);
  if (
    asset.blobId !== imageId(bytes) ||
    asset.byteLength !== bytes.length ||
    asset.width !== size.width ||
    asset.height !== size.height
  )
    throw new Error(`Image data does not match its metadata: ${asset.ref}`);
}

/** Media publication uses an atomic index, after its immutable blobs exist. No ledger writes. */
export class MediaStore {
  readonly #root: string;
  constructor(ownerRoot: string) {
    this.#root = ownerRoot;
  }
  async read(): Promise<MediaIndex> {
    // Reject symlinked owners/media directories without creating a path on read.
    for (const path of [this.#root, join(this.#root, "media")]) {
      const info = await lstat(path).catch((e: unknown) => {
        if (hasImageFileError(e, "ENOENT")) return undefined;
        throw e;
      });
      if (!info) return parseMediaIndex(undefined);
      if (!info.isDirectory()) throw new Error("Invalid media directory");
    }
    const index = join(this.#root, mediaIndexPath);
    const file = await lstat(index).catch((e: unknown) => {
      if (hasImageFileError(e, "ENOENT")) return undefined;
      throw e;
    });
    if (file && (!file.isFile() || file.size > maxMediaIndexBytes))
      throw new Error("Invalid media index file");
    return parseMediaIndex(await readImageJson(index));
  }
  async #publish(index: MediaIndex) {
    await publishImageFile(
      join(this.#root, mediaIndexPath),
      JSON.stringify(parseMediaIndex(index)) + "\n",
    );
  }
  async #writeBlob(asset: MediaAsset, bytes: Buffer) {
    validateMediaBytes(asset, bytes);
    const root = join(this.#root, "media", "blobs");
    await mkdir(root, { recursive: true, mode: 0o700 });
    if (!(await lstat(root)).isDirectory())
      throw new Error("Invalid media blob directory");
    const path = join(root, asset.blobId);
    try {
      await publishImageFile(path, bytes, true);
    } catch (error) {
      if (!hasImageFileError(error, "EEXIST")) throw error;
      await this.#bytes(asset);
    }
  }
  async #bytes(asset: MediaAsset) {
    const root = join(this.#root, "media", "blobs");
    const path = join(root, asset.blobId);
    if (!(await lstat(root)).isDirectory())
      throw new Error("Invalid media blob directory");
    const info = await lstat(path);
    if (!info.isFile() || info.size !== asset.byteLength)
      throw new Error(`Missing or invalid image: ${asset.ref}`);
    const bytes = await readFile(path);
    validateMediaBytes(asset, bytes);
    return bytes;
  }
  async validate(): Promise<MediaIndex> {
    const index = await this.read();
    for (const a of index.assets) await this.#bytes(a);
    return index;
  }
  async open(id: string) {
    const asset = (await this.read()).assets.find((a) => a.id === id);
    if (!asset) return undefined;
    // Verify immutable data on access, then expose a backpressured file stream.
    await this.#bytes(asset);
    return {
      stream: createReadStream(join(this.#root, mediaBlobPrefix, asset.blobId)),
      size: asset.byteLength,
      mediaType: asset.mediaType,
    };
  }
  async add(
    input: {
      title: string;
      description?: string;
      ref?: string;
      bytes: Buffer;
      generatedOperationId?: string;
      legacyBackgroundId?: string;
    },
    check: (assets: readonly MediaAsset[]) => void,
  ) {
    const index = await this.read();
    const previous = index.assets.find(
      (a) =>
        (input.generatedOperationId !== undefined &&
          a.generatedOperationId === input.generatedOperationId) ||
        (input.legacyBackgroundId !== undefined &&
          a.legacyBackgroundId === input.legacyBackgroundId),
    );
    if (previous) {
      if (previous.blobId !== imageId(input.bytes))
        throw new Error("Saved image operation does not match its asset");
      if (previous.retired && input.legacyBackgroundId)
        return this.update(previous.id, { retired: false });
      return previous;
    }
    const id = `image-${randomUUID()}`;
    const ref =
      input.ref === undefined
        ? `img-${id.slice(-12)}`
        : input.ref.replace(/^@/u, "");
    const a = newAsset({ ...input, id, ref });
    const next = parseMediaIndex({ ...index, assets: [...index.assets, a] });
    check(next.assets);
    await this.#writeBlob(a, input.bytes);
    await this.#publish(next);
    return a;
  }
  async update(id: string, changes: MediaUpdateInput) {
    const index = await this.read();
    const before = index.assets.find((a) => a.id === id);
    if (!before) throw new Error("Image asset does not exist");
    const next = {
      ...before,
      ...(changes.title === undefined ? {} : { title: changes.title }),
      ...(changes.description === undefined
        ? {}
        : { description: changes.description }),
      ...(changes.retired === undefined ? {} : { retired: changes.retired }),
    };
    if (changes.focalPoint === null) delete next.focalPoint;
    else if (changes.focalPoint !== undefined)
      next.focalPoint = changes.focalPoint;
    const a = parseAsset(next);
    await this.#publish({
      ...index,
      assets: index.assets.map((v) => (v.id === id ? a : v)),
    });
    return a;
  }
  async setVisualStyle(visualStyle: string) {
    const i = await this.read();
    await this.#publish({ ...i, visualStyle });
    return { ...i, visualStyle };
  }

  /** Fully validate a portable imported media closure; all assets must have a local blob. */
  async importFiles(files: readonly ContentTreeFile[]) {
    const mediaFiles = files.filter((f) => isMediaPath(f.path));
    if (mediaFiles.length === 0) return;
    const indexFile = mediaFiles.find((f) => f.path === mediaIndexPath);
    if (!indexFile || indexFile.encoding)
      throw new Error("Missing media index");
    const index = parseMediaIndex(JSON.parse(indexFile.contents));
    const blobs = new Map<string, ContentTreeFile>();
    for (const f of mediaFiles) {
      if (f.path === mediaIndexPath) continue;
      const id = f.path.slice(mediaBlobPrefix.length);
      if (!hashPattern.test(id) || f.encoding !== "base64" || blobs.has(id))
        throw new Error("Invalid imported media blob");
      blobs.set(id, f);
    }
    const seen = new Set<string>();
    for (const a of index.assets) {
      const f = blobs.get(a.blobId);
      if (!f) throw new Error(`Missing imported media: ${a.ref}`);
      const bytes = Buffer.from(f.contents, "base64");
      if (bytes.toString("base64") !== f.contents)
        throw new Error("Invalid imported media encoding");
      validateMediaBytes(a, bytes);
      if (!seen.has(a.blobId)) {
        await this.#writeBlob(a, bytes);
        seen.add(a.blobId);
      }
    }
    if (seen.size !== blobs.size)
      throw new Error("Unreferenced imported media blob");
    await this.#publish(index);
  }
  /** Build an independently owned library without accumulating binary blobs in JSON. */
  async copyTo(ownerRoot: string) {
    const index = await this.read();
    const destination = new MediaStore(ownerRoot);
    for (const a of index.assets)
      await destination.#writeBlob(a, await this.#bytes(a));
    if (index.assets.length || index.visualStyle)
      await destination.#publish(index);
    return index;
  }
  async archiveEntries(): Promise<{
    index: MediaIndex;
    blobs: { path: string; absolutePath: string }[];
  }> {
    const index = await this.validate();
    const used = new Set<string>();
    const blobs: { path: string; absolutePath: string }[] = [];
    for (const a of index.assets)
      if (!used.has(a.blobId)) {
        used.add(a.blobId);
        const path = mediaBlobPrefix + a.blobId;
        blobs.push({ path, absolutePath: join(this.#root, path) });
      }
    return { index, blobs };
  }
  async exportFiles(): Promise<ContentTreeFile[]> {
    const index = await this.read();
    if (!index.assets.length && !index.visualStyle) return [];
    const files: ContentTreeFile[] = [
      { path: mediaIndexPath, contents: JSON.stringify(index) + "\n" },
    ];
    const seen = new Set<string>();
    for (const a of index.assets)
      if (!seen.has(a.blobId)) {
        files.push({
          path: mediaBlobPrefix + a.blobId,
          encoding: "base64",
          contents: (await this.#bytes(a)).toString("base64"),
        });
        seen.add(a.blobId);
      }
    return files;
  }
  /** Deterministic migration, in the owning package/world's operation. Existing aliases are retained. */
  async migrateLegacy(
    files: readonly ContentTreeFile[],
    check?: (assets: readonly MediaAsset[]) => void,
  ) {
    const current = await this.read();
    const assets = [...current.assets];
    const writes: { asset: MediaAsset; bytes: Buffer }[] = [];
    for (const f of [...files].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
    )) {
      const key = createHash("sha256").update(f.path).digest("hex");
      const id = `image-${key}`;
      if (assets.some((a) => a.id === id)) continue;
      let legacyBackgroundId: string | undefined,
        legacyAvatarName: string | undefined,
        title: string;
      if (isBackgroundPath(f.path)) {
        const background = describeBackground(f.path);
        legacyBackgroundId = background.id;
        title = background.title;
        if (!f.encoding) throw new Error("Legacy background must be binary");
        if (assets.some((a) => a.legacyBackgroundId === legacyBackgroundId))
          continue;
      } else if (avatarPath.test(f.path)) {
        legacyAvatarName = avatarPath.exec(f.path)![1]!;
        title = legacyAvatarName;
        if (!f.encoding) throw new Error("Legacy avatar must be binary");
        // The former renderer picked the first exact filename stem. Preserve
        // that mapping and retain further files as ordinary gallery assets.
        if (assets.some((a) => a.legacyAvatarName === legacyAvatarName))
          legacyAvatarName = undefined;
      } else continue;
      const bytes = Buffer.from(f.contents, "base64");
      if (bytes.toString("base64") !== f.contents)
        throw new Error("Invalid legacy media encoding");
      if (legacyBackgroundId)
        validateBackgroundBytes(describeBackground(f.path), bytes);
      else {
        const extension = avatarPath.exec(f.path)?.[2]?.toLowerCase();
        if (extension)
          checkedImage(
            bytes,
            extension === "jpg" || extension === "jpeg"
              ? "image/jpeg"
              : `image/${extension}`,
          );
      }
      const ref = `img-${key.slice(0, 12)}`;
      const asset = newAsset({
        id,
        ref,
        title,
        bytes,
        ...(legacyBackgroundId ? { legacyBackgroundId } : {}),
        ...(legacyAvatarName ? { legacyAvatarName } : {}),
      });
      assets.push(asset);
      writes.push({ asset, bytes });
    }
    if (!writes.length) return current;
    const next = parseMediaIndex({ ...current, assets });
    check?.(next.assets);
    for (const w of writes) await this.#writeBlob(w.asset, w.bytes);
    await this.#publish(next);
    return next;
  }
}

/** Old worlds retain historical control bytes; import them once without rewriting the ledger. */
export async function legacyWorldMedia(
  root: string,
): Promise<ContentTreeFile[]> {
  const result: ContentTreeFile[] = [];
  async function walk(path: string, depth: number) {
    const directory = join(root, path);
    const info = await lstat(directory).catch((e: unknown) => {
      if (hasImageFileError(e, "ENOENT")) return undefined;
      throw e;
    });
    if (!info?.isDirectory()) return;
    for (const e of await readdir(directory, { withFileTypes: true })) {
      const name = `${path}/${e.name}`;
      if (e.isDirectory() && depth > 0) await walk(name, depth - 1);
      else if (
        (isBackgroundPath(name) && e.isFile()) ||
        (isLegacyAvatarPath(name) && e.isFile())
      ) {
        const file = join(root, name);
        const s = await lstat(file);
        if (!s.isFile() || s.size > maxImageBytes)
          throw new Error("Invalid legacy image");
        result.push({
          path: name,
          encoding: "base64",
          contents: (await readFile(file)).toString("base64"),
        });
      }
    }
  }
  await walk(backgroundFolder, 2);
  await walk("control/assets/avatars", 0);
  return result;
}
