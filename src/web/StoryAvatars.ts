import { useEffect, useState } from "react";
import type { ContentTreeFile } from "../protocol/v1.ts";
import type { StoryAvatars } from "./StoryDialogue.tsx";
import { requestRuntime, type WorldPageClient } from "./WorldPlayStore.ts";

const avatarPath = /^assets\/avatars\/([^/\\]+)\.(png|jpg|jpeg|webp|gif)$/iu;
const imageTypes = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;
const empty: StoryAvatars = new Map();

/** Inspect only existing local control files, never construct a path from a speaker. */
export function storyAvatarsFromControl(
  files: readonly ContentTreeFile[],
): StoryAvatars {
  const result = new Map<string, string>();
  for (const file of files) {
    const match = avatarPath.exec(file.path);
    if (file.encoding !== "base64" || !match || file.contents === "") continue;
    const name = match[1]!;
    const extension = match[2]!.toLowerCase() as keyof typeof imageTypes;
    if (!result.has(name))
      result.set(name, `data:${imageTypes[extension]};base64,${file.contents}`);
  }
  return result;
}

/** Opaque packaged control assets don't change during ordinary play; one
 * optional read when a world first uses bubbles, not a read per model turn. */
export function useStoryAvatars(
  client: WorldPageClient | undefined,
  worldId: string | undefined,
  enabled: boolean,
): StoryAvatars {
  const [projection, setProjection] = useState<{
    worldId: string;
    avatars: StoryAvatars;
  }>();
  useEffect(() => {
    if (!enabled || !client || !worldId || projection?.worldId === worldId)
      return;
    let stopped = false;
    void requestRuntime<ContentTreeFile[]>(client, {
      type: "world.surface.read",
      worldId,
      surface: "control",
    })
      .then((files) => {
        if (!stopped)
          setProjection({ worldId, avatars: storyAvatarsFromControl(files) });
      })
      .catch(() => {
        /* Optional avatars never block story rendering. */
      });
    return () => {
      stopped = true;
    };
  }, [client, worldId, enabled, projection?.worldId]);
  return projection?.worldId === worldId
    ? (projection?.avatars ?? empty)
    : empty;
}
