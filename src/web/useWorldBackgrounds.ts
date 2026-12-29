import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaLibraryView } from "../protocol/media.ts";
import type { DisplayImage } from "../protocol/playerImages.ts";
import type { BackgroundImageView } from "../protocol/backgrounds.ts";
import type { WorldPageClient } from "./WorldPlayStore.ts";
import { isResponseRecord } from "./RuntimeResponse.ts";
import {
  defaultWorldBackgroundBlend,
  readWorldBackgroundPreferences,
  saveWorldBackgroundBlend,
  saveWorldBackgroundChoice,
  type WorldBackgroundBlend,
} from "./WorldBackgroundPreferences.ts";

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

type Background = BackgroundImageView &
  DisplayImage & {
    legacyBackgroundId?: string;
    blobId?: string;
    retired?: boolean;
  };

interface WorldBackgroundList {
  worldId: string;
  images: Background[];
  choice: string | null;
  listFailed: boolean;
  blend: WorldBackgroundBlend;
}

export function useWorldBackgrounds(
  client: WorldPageClient,
  worldId: string,
  automatic?: DisplayImage,
  mediaRevision?: number,
) {
  const [list, setList] = useState<WorldBackgroundList>();
  const [failedImage, setFailedImage] = useState<BackgroundImageView>();
  const [reload, setReload] = useState(0);
  const pendingBlend = useRef<{
    worldId: string;
    value: WorldBackgroundBlend;
    timer: number | undefined;
  } | null>(null);

  const finishBlend = useCallback(() => {
    const pending = pendingBlend.current;
    if (pending === null) return;
    window.clearTimeout(pending.timer);
    pendingBlend.current = null;
    saveWorldBackgroundBlend(pending.worldId, pending.value);
  }, []);

  useEffect(() => {
    const saveWhenHidden = () => {
      if (document.hidden) finishBlend();
    };
    window.addEventListener("pagehide", finishBlend);
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => {
      window.removeEventListener("pagehide", finishBlend);
      document.removeEventListener("visibilitychange", saveWhenHidden);
      finishBlend();
    };
  }, [worldId, finishBlend]);

  useEffect(() => {
    let current = true;
    // A discarded mount or a world switch must not start or apply an old read.
    async function load() {
      if (!current) return;
      try {
        let images: Background[];
        if (mediaRevision !== undefined) {
          const view = (await client.request({
            type: "media.list",
            owner: { kind: "world", id: worldId },
          })) as MediaLibraryView;
          if (!Array.isArray(view.assets) || !view.assets.every(isBackground))
            throw new Error("Invalid media library");
          images = view.assets.map((image) =>
            image.legacyBackgroundId
              ? {
                  ...image,
                  assetUrl:
                    "/api/runtime/v1/backgrounds/world/" +
                    encodeURIComponent(worldId) +
                    "/" +
                    image.legacyBackgroundId,
                }
              : image,
          );
        } else {
          const legacy = await client.request({
            type: "world.backgrounds.list",
            worldId,
          });
          if (!Array.isArray(legacy) || !legacy.every(isBackground))
            throw new Error("Invalid world background list");
          images = legacy;
        }
        if (!current) return;
        const preferences = await readWorldBackgroundPreferences(worldId);
        if (current)
          setList({ worldId, images, ...preferences, listFailed: false });
      } catch {
        if (current)
          setList({
            worldId,
            images: [],
            choice: null,
            blend: defaultWorldBackgroundBlend,
            listFailed: true,
          });
      }
    }
    queueMicrotask(() => void load());
    return () => {
      current = false;
    };
  }, [client, worldId, reload, mediaRevision]);

  const current = list?.worldId === worldId ? list : undefined;
  const images = current?.images ?? [];
  // Empty is explicit no-background. Missing is automatic following with
  // only the legacy default background as fallback (never an arbitrary portrait).
  const fallback =
    mediaRevision === undefined
      ? images[0]
      : images.find((image) => image.legacyBackgroundId && !image.retired);
  const locked = images.find(
    (image) =>
      !image.retired &&
      (image.id === current?.choice ||
        image.legacyBackgroundId === current?.choice ||
        image.blobId === current?.choice),
  );
  const selected =
    current?.choice === ""
      ? undefined
      : current?.choice == null
        ? (automatic ?? fallback)
        : (locked ?? automatic ?? fallback);
  const choice =
    current?.choice === "" ? "" : locked ? locked.id : "__automatic__";

  function choose(choice: string | null) {
    saveWorldBackgroundChoice(worldId, choice);
    setList((previous) =>
      previous?.worldId === worldId ? { ...previous, choice } : previous,
    );
    setFailedImage(undefined);
  }

  function adjustBlend(
    field: keyof WorldBackgroundBlend,
    opacity: number,
    duringGesture = false,
  ) {
    if (!current || !Number.isInteger(opacity) || opacity < 0 || opacity > 100)
      return;
    const pending = pendingBlend.current;
    const previous =
      pending?.worldId === worldId ? pending.value : current.blend;
    if (previous[field] === opacity) return;
    const value = { ...previous, [field]: opacity };
    if (pending) window.clearTimeout(pending.timer);
    // Assistive input can arrive without a pointer or key release.
    const timer = duringGesture
      ? undefined
      : window.setTimeout(finishBlend, 350);
    pendingBlend.current = { worldId, value, timer };
    setList((state) =>
      state?.worldId === worldId ? { ...state, blend: value } : state,
    );
  }

  function reset() {
    choose(null);
    const pending = pendingBlend.current;
    if (pending) window.clearTimeout(pending.timer);
    pendingBlend.current = null;
    saveWorldBackgroundBlend(worldId, null);
    setList((state) =>
      state?.worldId === worldId
        ? { ...state, blend: defaultWorldBackgroundBlend }
        : state,
    );
  }

  return {
    blend: current?.blend ?? defaultWorldBackgroundBlend,
    adjustBlend,
    finishBlend,
    reset,
    images,
    selected,
    choice,
    automatic: mediaRevision !== undefined,
    listFailed: current?.listFailed ?? false,
    imageFailed:
      selected !== undefined && failedImage?.assetUrl === selected.assetUrl,
    markFailed: setFailedImage,
    choose,
    retry: () => {
      if (current?.listFailed) setReload((version) => version + 1);
      else setFailedImage(undefined);
    },
  };
}

export type WorldBackgrounds = ReturnType<typeof useWorldBackgrounds>;
