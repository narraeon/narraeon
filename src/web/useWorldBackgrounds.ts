import { useEffect, useState } from "react";
import type { BackgroundImageView } from "../protocol/backgrounds.ts";
import type { WorldPageClient } from "./WorldPlayStore.ts";
import { isResponseRecord } from "./RuntimeResponse.ts";
import {
  readAndroidWorldBackground,
  saveAndroidWorldBackground,
} from "./androidBridge.ts";

function preferenceKey(worldId: string): string {
  return "narraeon.world-background.v1:" + encodeURIComponent(worldId);
}

function readChoice(worldId: string): string | null {
  try {
    return window.localStorage.getItem(preferenceKey(worldId));
  } catch {
    return null;
  }
}

function isBackground(value: unknown): value is BackgroundImageView {
  if (
    !isResponseRecord(value) ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.title !== "string" ||
    typeof value.assetUrl !== "string" ||
    !value.assetUrl
  )
    return false;
  const url = new URL(value.assetUrl, window.location.href);
  return (
    url.protocol === window.location.protocol &&
    url.origin === window.location.origin &&
    !url.username &&
    !url.password
  );
}

interface WorldBackgroundList {
  worldId: string;
  images: BackgroundImageView[];
  choice: string | null;
  listFailed: boolean;
}

export function useWorldBackgrounds(client: WorldPageClient, worldId: string) {
  const [list, setList] = useState<WorldBackgroundList>();
  const [failedImage, setFailedImage] = useState<BackgroundImageView>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    // A discarded mount or a world switch must not start or apply an old read.
    async function load() {
      if (!current) return;
      try {
        const images = await client.request({
          type: "world.backgrounds.list",
          worldId,
        });
        if (!Array.isArray(images) || !images.every(isBackground))
          throw new Error("Invalid world background list");
        if (!current) return;
        const nativeChoice = images.length
          ? await readAndroidWorldBackground(worldId)
          : undefined;
        if (current)
          setList({
            worldId,
            images,
            choice:
              nativeChoice === undefined ? readChoice(worldId) : nativeChoice,
            listFailed: false,
          });
      } catch {
        if (current)
          setList({ worldId, images: [], choice: null, listFailed: true });
      }
    }
    queueMicrotask(() => void load());
    return () => {
      current = false;
    };
  }, [client, worldId, reload]);

  const current = list?.worldId === worldId ? list : undefined;
  const images = current?.images ?? [];
  // A missing choice uses the package order. An empty choice means "No background".
  const selected =
    current?.choice === ""
      ? undefined
      : (images.find((image) => image.id === current?.choice) ?? images[0]);

  function choose(choice: string | null) {
    saveAndroidWorldBackground(worldId, choice);
    try {
      if (choice === null)
        window.localStorage.removeItem(preferenceKey(worldId));
      else window.localStorage.setItem(preferenceKey(worldId), choice);
    } catch {
      // The current reader keeps the choice when browser storage is unavailable.
    }
    setList((previous) =>
      previous?.worldId === worldId ? { ...previous, choice } : previous,
    );
    setFailedImage(undefined);
  }

  return {
    images,
    selected,
    listFailed: current?.listFailed ?? false,
    imageFailed: selected !== undefined && failedImage === selected,
    markFailed: setFailedImage,
    choose,
    retry: () => {
      if (current?.listFailed) setReload((version) => version + 1);
      else setFailedImage(undefined);
    },
  };
}

export type WorldBackgrounds = ReturnType<typeof useWorldBackgrounds>;
