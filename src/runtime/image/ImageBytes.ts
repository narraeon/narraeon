import { crc32 } from "node:zlib";
import { maxImageBytes } from "../../protocol/imageConnections.ts";
import type { GeneratedImage } from "./ImageProvider.ts";

export { maxImageBytes };
export const maxBase64Length = 4 * Math.ceil(maxImageBytes / 3);
export class ImageBodyInterruptedError extends Error {}

export async function readBoundedBody(response: Response, limit: number) {
  const declared = Number(response.headers.get("content-length"));
  if (declared > limit) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error("图片服务返回的数据超过大小上限。");
  }
  if (!response.body) throw new Error("图片服务没有返回数据。");
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = false;
  try {
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        throw new ImageBodyInterruptedError("图片数据接收中断。");
      });
      if (done) {
        complete = true;
        return Buffer.concat(chunks, size);
      }
      size += value.byteLength;
      if (size > limit) throw new Error("图片服务返回的数据超过大小上限。");
      chunks.push(value);
    }
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function png(bytes: Buffer): boolean {
  if (
    bytes.length < 45 ||
    !bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("ascii", 12, 16) !== "IHDR" ||
    !bytes.readUInt32BE(16) ||
    !bytes.readUInt32BE(20)
  )
    return false;
  let hasImageData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const checksumStart = offset + 4;
    offset += length + 12;
    if (offset > bytes.length) return false;
    if (
      crc32(bytes.subarray(checksumStart, offset - 4)) !==
      bytes.readUInt32BE(offset - 4)
    )
      return false;
    if (type === "IDAT" && length > 0) hasImageData = true;
    if (type === "IEND")
      return hasImageData && length === 0 && offset === bytes.length;
  }
  return false;
}

function jpeg(bytes: Buffer): boolean {
  if (
    bytes.length < 12 ||
    bytes.readUInt16BE(0) !== 0xffd8 ||
    bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
  )
    return false;
  let frame = false;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    if (offset + 2 >= bytes.length) return false;
    const marker = bytes.readUInt8(offset++);
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length - 2) return false;
    if (marker === 0xda)
      return frame && length >= 6 && offset + length < bytes.length - 2;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      if (
        length < 8 ||
        !bytes.readUInt16BE(offset + 3) ||
        !bytes.readUInt16BE(offset + 5)
      )
        return false;
      frame = true;
    }
    offset += length;
  }
  return false;
}

function imageType(bytes: Buffer) {
  if (png(bytes)) return "image/png";
  if (jpeg(bytes)) return "image/jpeg";
  if (
    bytes.length >= 20 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.readUInt32LE(4) === bytes.length - 8 &&
    bytes.toString("ascii", 8, 12) === "WEBP" &&
    bytes.readUInt32LE(16) > 0 &&
    bytes.readUInt32LE(16) <= bytes.length - 20 &&
    ["VP8 ", "VP8L", "VP8X"].includes(bytes.toString("ascii", 12, 16))
  )
    return "image/webp";
  if (
    bytes.length >= 14 &&
    ["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)) &&
    bytes.readUInt16LE(6) > 0 &&
    bytes.readUInt16LE(8) > 0 &&
    bytes.at(-1) === 0x3b
  )
    return "image/gif";
  throw new Error("服务返回的文件不是完整的 PNG、JPEG、WebP 或 GIF 图片。");
}

export function checkedImage(
  bytes: Buffer,
  ...mediaTypes: unknown[]
): GeneratedImage {
  if (bytes.length > maxImageBytes) throw new Error("图片超过 32 MiB 上限。");
  const mediaType = imageType(bytes);
  for (const declaration of mediaTypes) {
    if (declaration === null || declaration === undefined) continue;
    const type =
      typeof declaration === "string"
        ? declaration.split(";")[0]?.trim().toLowerCase()
        : "";
    if (
      type !== mediaType &&
      type !== "application/octet-stream" &&
      !(mediaType === "image/jpeg" && type === "image/jpg")
    )
      throw new Error("服务声明的图片类型与文件内容不符。");
  }
  return { bytes, mediaType };
}

export function decodeImage(
  source: string,
  ...mediaTypes: unknown[]
): GeneratedImage {
  if (source.length > maxBase64Length + 256)
    throw new Error("图片超过 32 MiB 上限。");
  const encoded = source.trim();
  const comma = encoded.startsWith("data:") ? encoded.indexOf(",") : -1;
  let base64 = encoded;
  if (encoded.startsWith("data:")) {
    const match = /^data:(image\/[a-z0-9.+-]+);base64$/iu.exec(
      encoded.slice(0, comma),
    );
    if (!match) throw new Error("服务返回的图片 data URL 无效。");
    mediaTypes.push(match[1]);
    base64 = encoded.slice(comma + 1);
  }
  if (
    base64.length > maxBase64Length ||
    base64.length % 4 === 1 ||
    (base64.endsWith("=") && base64.length % 4 !== 0) ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)
  )
    throw new Error("服务返回的图片 Base64 数据无效。");
  return checkedImage(Buffer.from(base64, "base64"), ...mediaTypes);
}
