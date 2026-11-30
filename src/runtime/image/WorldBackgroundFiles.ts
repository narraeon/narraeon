import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { defaultPortableContentTreeLimits } from "../../protocol/contentTree.ts";
import {
  backgroundFolder,
  describeBackground,
  validBackgroundId,
  validateBackgroundBytes,
  type BackgroundFile,
} from "./BackgroundFiles.ts";
import { maxImageBytes } from "./ImageBytes.ts";
import { hasImageFileError } from "./ImageFiles.ts";

/** A world's read-only images are outside ledger text projections and editor drafts. */
export async function worldBackgrounds(
  directory: string,
): Promise<BackgroundFile[]> {
  const found: BackgroundFile[] = [];
  const ids = new Set<string>();
  async function walk(dir: string, depth: number) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (depth === 0 && !validBackgroundId(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() && depth < 2) await walk(path, depth + 1);
      else if (entry.isFile()) {
        const background = describeBackground(
          backgroundFolder +
            "/" +
            relative(directory, path).split(sep).join("/"),
        );
        if (
          ids.has(background.id) ||
          ids.size >= defaultPortableContentTreeLimits.maxFiles
        )
          throw new Error("世界背景图片重复或超过数量限制。");
        ids.add(background.id);
        found.push(background);
      } else throw new Error("世界中含有无效的背景资源路径。");
    }
  }
  try {
    // A pre-gallery world could have an ordinary file literally named "backgrounds".
    if ((await lstat(directory)).isFile()) return [];
    await walk(directory, 0);
  } catch (error) {
    if (!hasImageFileError(error, "ENOENT")) throw error;
  }
  return found;
}

export async function readWorldBackground(
  directory: string,
  file: BackgroundFile,
  remaining = maxImageBytes,
) {
  const path = join(directory, file.path.slice(backgroundFolder.length + 1));
  const info = await lstat(path);
  if (!info.isFile() || info.size > remaining)
    throw new Error("世界背景图片超过容量限制。");
  const bytes = await readFile(path);
  validateBackgroundBytes(file, bytes);
  return bytes;
}

export async function validateArchivedBackgrounds(worldRoot: string) {
  const directory = join(worldRoot, backgroundFolder);
  let remaining: number = defaultPortableContentTreeLimits.maxTotalBytes;
  for (const file of await worldBackgrounds(directory)) {
    const bytes = await readWorldBackground(directory, file, remaining);
    remaining -= bytes.byteLength;
  }
}
