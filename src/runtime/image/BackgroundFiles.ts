import { createHash } from "node:crypto";
import { maxBackgroundTitleBytes } from "../../protocol/backgrounds.ts";
import { checkedImage, maxImageBytes } from "./ImageBytes.ts";

export const backgroundFolder = "control/backgrounds";
/** Existing ordinary control/backgrounds files remain ordinary controls. */
export function isBackgroundPath(path: string): boolean {
  return /^control\/backgrounds\/[a-f0-9]{64}(?:\/|$)/iu.test(
    path.normalize("NFKC"),
  );
}

const extensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const;
export type BackgroundMediaType = keyof typeof extensions;

export interface BackgroundFile {
  id: string;
  title: string;
  mediaType: BackgroundMediaType;
  path: string;
}

export function imageId(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
export function validBackgroundId(id: string): boolean {
  return /^[a-f0-9]{64}$/u.test(id);
}
function titleSegments(title: string): string {
  if (
    !title ||
    !title.isWellFormed() ||
    title !== title.trim() ||
    Buffer.byteLength(title, "utf8") > maxBackgroundTitleBytes ||
    [...title].some(
      (character) =>
        character.codePointAt(0)! < 32 || character.codePointAt(0) === 127,
    )
  )
    throw new Error(
      "背景名称不能为空，最多 96 个 UTF-8 字节（约 32 个汉字），且不能含控制字符。",
    );
  // Each portable path segment is limited to 80 bytes, including the extension.
  return Buffer.from(title)
    .toString("base64url")
    .match(/.{1,64}/gu)!
    .join("/");
}
export function backgroundPath(
  id: string,
  title: string,
  mediaType: string,
): string {
  if (!Object.hasOwn(extensions, mediaType))
    throw new Error("不支持这种背景图片格式。");
  return `${backgroundFolder}/${id}/${titleSegments(title)}.${extensions[mediaType as BackgroundMediaType]}`;
}

export function describeBackground(path: string): BackgroundFile {
  const match =
    /^control\/backgrounds\/([a-f0-9]{64})\/([A-Za-z0-9_/-]+)\.(png|jpg|gif|webp)$/u.exec(
      path,
    );
  if (!match) throw new Error("内容包中的背景图片路径无效。");
  const [, id, encoded, ext] = match;
  const title = Buffer.from(encoded!.replaceAll("/", ""), "base64url").toString(
    "utf8",
  );
  const mediaType =
    ext === "jpg" ? "image/jpeg" : (`image/${ext}` as BackgroundMediaType);
  if (backgroundPath(id!, title, mediaType) !== path)
    throw new Error("内容包中的背景图片名称或路径无效。");
  return { id: id!, title, mediaType, path };
}

export function validateBackgroundBytes(
  file: BackgroundFile,
  bytes: Buffer,
): void {
  checkedImage(bytes, file.mediaType);
  if (imageId(bytes) !== file.id)
    throw new Error("背景图片的内容与文件名中的标识不符。");
}

export function portableFileLimit(
  path: string,
  limits: { maxFileBytes: number; maxTotalBytes: number },
): number {
  return isBackgroundPath(path)
    ? Math.min(limits.maxTotalBytes, maxImageBytes)
    : limits.maxFileBytes;
}
