/** Conversion is optional: sniff the bytes, preserve all animation formats
 * and use the original upload if this browser cannot encode the image. */
export async function optionalWebp(file: File): Promise<Blob> {
  try {
    const bytes = new DataView(await file.arrayBuffer());
    if (bytes.byteLength < 3) return file;
    const jpeg =
      bytes.getUint8(0) === 0xff &&
      bytes.getUint8(1) === 0xd8 &&
      bytes.getUint8(2) === 0xff;
    const png =
      bytes.byteLength >= 8 &&
      bytes.getUint32(0) === 0x89504e47 &&
      bytes.getUint32(4) === 0x0d0a1a0a;
    if (!jpeg && !png) return file;
    if (png) {
      for (let index = 8; index + 12 <= bytes.byteLength;) {
        const count = bytes.getUint32(index);
        const type = bytes.getUint32(index + 4);
        // APNG acTL must precede the image data; never flatten it.
        if (type === 0x6163544c) return file;
        if (count > bytes.byteLength - index - 12) return file;
        index += count + 12;
      }
    }
    if (typeof createImageBitmap !== "function") return file;
    const bitmap = await createImageBitmap(file, {
      imageOrientation: "from-image",
    });
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/webp", 0.95),
      );
      return blob?.type === "image/webp" && blob.size < file.size ? blob : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
