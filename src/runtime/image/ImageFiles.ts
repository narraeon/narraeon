import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { linkExclusive } from "../FileNativeExclusiveLink.ts";

export function hasImageFileError(
  error: unknown,
  code: "ENOENT" | "EEXIST",
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

export async function readImageJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error) {
    if (hasImageFileError(error, "ENOENT")) return undefined;
    if (!(error instanceof SyntaxError)) throw error;
  }
  // A native JSON parse error can quote part of a private key or signed URL.
  throw new Error("The local image record contains invalid JSON.");
}

/** A partial job, credential update or image must never be published. */
export async function publishImageFile(
  path: string,
  data: Uint8Array | string,
  createOnly = false,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const staging = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(staging, data, { flag: "wx", mode: 0o600 });
    if (createOnly) await linkExclusive(staging, path);
    else await rename(staging, path);
  } finally {
    await rm(staging, { force: true });
  }
}
