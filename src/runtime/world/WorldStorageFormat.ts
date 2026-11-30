import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  identityHash,
  isMissing,
  isRecord,
} from "../artifact/ArtifactStoreFiles.ts";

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
    !(await hasLayoutMarker(
      join(runtime, playTimelineLayoutFile),
      "play_timeline_layout",
    )) &&
    ((await exists(join(runtime, "play-contexts"))) ||
      (await exists(join(runtime, "play-requests"))))
  )
    return false;
  if (
    await hasLayoutMarker(
      join(runtime, "play-advance-layout.json"),
      "play_advance_layout",
    )
  )
    return true;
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

async function hasLayoutMarker(path: string, kind: string): Promise<boolean> {
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    return isRecord(value) && value.schemaVersion === 1 && value.kind === kind;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
