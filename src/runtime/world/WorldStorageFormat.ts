import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { identityHash, isMissing } from "../artifact/ArtifactStoreFiles.ts";

export const playTimelineLayoutFile = "play-timeline-layout.json";

/** v1.0.0 can leave an already-restored fork snapshot on disk. */
export async function hasUnconvertedArtifacts(
  worldRoot: string,
): Promise<boolean> {
  const worldId = basename(worldRoot);
  const dataRoot = dirname(dirname(worldRoot));
  return (
    (await exists(
      join(dataRoot, "artifact-store", "worlds", identityHash(worldId)),
    )) ||
    ((await exists(join(worldRoot, "runtime", "artifact-fork.json"))) &&
      !(await exists(join(worldRoot, "fork-restored.json"))))
  );
}

/** The released ledger and layout markers distinguish current data without opening old records. */
export async function hasCurrentWorldStorage(
  worldRoot: string,
): Promise<boolean> {
  const runtime = join(worldRoot, "runtime");
  if (
    !(await exists(join(runtime, "head.json"))) ||
    (await hasUnconvertedArtifacts(worldRoot))
  )
    return false;
  if (
    !(await exists(join(runtime, playTimelineLayoutFile))) &&
    ((await exists(join(runtime, "play-contexts"))) ||
      (await exists(join(runtime, "play-requests"))))
  )
    return false;
  if (await exists(join(runtime, "play-advance-layout.json"))) return true;
  const advances = join(runtime, "play-advances");
  let chains: string[];
  try {
    chains = await readdir(advances);
  } catch (error) {
    if (isMissing(error)) return true;
    throw error;
  }
  for (const chain of chains)
    if (
      (await exists(join(advances, chain, "records"))) ||
      (await exists(join(advances, chain, "current.json")))
    )
      return false;
  return true;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
