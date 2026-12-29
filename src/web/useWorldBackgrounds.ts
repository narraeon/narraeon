import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaLibraryView } from "../protocol/media.ts";
import {
  publicDisplayImage,
  type DisplayImage,
  type ReadyDisplayImage,
} from "../protocol/playerImages.ts";
import type { WorldPageClient } from "./WorldPlayStore.ts";
import { isResponseRecord } from "./RuntimeResponse.ts";
import {
  defaultWorldBackgroundBlend,
  readWorldBackgroundPreferences,
  saveWorldBackgroundBlend,
  saveWorldBackgroundChoice,
  type WorldBackgroundBlend,
} from "./WorldBackgroundPreferences.ts";

function isBackground(value: unknown): value is Background {
  if (
    !isResponseRecord(value) ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.title !== "string"
  )
    return false;
  if (value.state === "planned") return value.assetUrl === undefined;
  if (typeof value.assetUrl !== "string" || !value.assetUrl) return false;
  const url = new URL(value.assetUrl, window.location.href);
  return (
    url.protocol === window.location.protocol &&
    url.origin === window.location.origin &&
    !url.username &&
    !url.password
  );
}

type Background = DisplayImage & {
  legacyBackgroundId?: string;
  blobId?: string;
  retired?: boolean;
};

interface WorldBackgroundList {
  worldId: string;
  images: Background[];
  choice: string | null;
  listFailed: boolean;
  listLoaded: boolean;
  blend: WorldBackgroundBlend;
}

export function useWorldBackgrounds(
  client: WorldPageClient,
  worldId: string,
  automatic?: DisplayImage,
  mediaRevision?: number,
  readingOpen = false,
) {
  const [list, setList] = useState<WorldBackgroundList>();
  const [failedImage, setFailedImage] = useState<ReadyDisplayImage>();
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

  const modern = mediaRevision !== undefined;
  useEffect(() => {
    if (!modern) return;
    let active = true;
    void readWorldBackgroundPreferences(worldId).then((preferences) => {
      if (active)
        setList({
          worldId,
          images: [],
          ...preferences,
          listFailed: false,
          listLoaded: false,
        });
    });
    return () => {
      active = false;
    };
  }, [worldId, modern]);

  const current = list?.worldId === worldId ? list : undefined;
  // The automatic image is a minimal server-side player projection; load
  // library metadata only for an explicit selection or reading settings.
  const shouldRead =
    !modern ||
    (current !== undefined &&
      (readingOpen || (current.choice !== null && current.choice !== "")));
  useEffect(() => {
    if (!shouldRead) return;
    let active = true;
    async function load() {
      if (!active) return;
      try {
        let images: Background[];
        if (mediaRevision !== undefined) {
          const view = (await client.request({
            type: "media.list",
            owner: { kind: "world", id: worldId },
          })) as MediaLibraryView;
          if (!Array.isArray(view.assets) || !view.assets.every(isBackground))
            throw new Error("Invalid media library");
          images = view.assets.map((asset) => {
            const legacy =
              asset.state !== "planned" && asset.legacyBackgroundId;
            const image = publicDisplayImage(
              legacy
                ? {
                    ...asset,
                    assetUrl:
                      "/api/runtime/v1/backgrounds/world/" +
                      encodeURIComponent(worldId) +
                      "/" +
                      legacy,
                  }
                : asset,
              asset.title,
              Boolean(legacy),
            );
            return {
              ...image,
              retired: asset.retired,
              ...(asset.legacyBackgroundId
                ? { legacyBackgroundId: asset.legacyBackgroundId }
                : {}),
              ...(asset.blobId ? { blobId: asset.blobId } : {}),
            };
          });
        } else {
          const legacy = await client.request({
            type: "world.backgrounds.list",
            worldId,
          });
          if (!Array.isArray(legacy) || !legacy.every(isBackground))
            throw new Error("Invalid world background list");
          images = legacy;
          // Legacy clients only have a background preference when authored
          // images exist; preserve the original Android no-image behavior.
          const preferences = images.length
            ? await readWorldBackgroundPreferences(worldId)
            : { choice: null, blend: defaultWorldBackgroundBlend };
          if (active)
            setList({
              worldId,
              images,
              ...preferences,
              listFailed: false,
              listLoaded: true,
            });
          return;
        }
        if (active)
          setList((previous) =>
            previous?.worldId === worldId
              ? { ...previous, images, listFailed: false, listLoaded: true }
              : previous,
          );
      } catch {
        if (active && !modern) {
          setList({
            worldId,
            images: [],
            choice: null,
            blend: defaultWorldBackgroundBlend,
            listFailed: true,
            listLoaded: true,
          });
        } else if (active)
          setList((previous) =>
            previous?.worldId === worldId
              ? { ...previous, listFailed: true, listLoaded: true }
              : previous,
          );
      }
    }
    queueMicrotask(() => void load());
    return () => {
      active = false;
    };
  }, [client, worldId, reload, mediaRevision, shouldRead, modern]);

  const images = current?.images ?? [];
  // The server now projects the automatic legacy fallback as well. Never
  // promote a stale gallery entry to an automatic image after retirement.
  const fallback = modern ? undefined : images[0];
  const locked = images.find(
    (image) =>
      !image.retired &&
      (image.id === current?.choice ||
        image.legacyBackgroundId === current?.choice ||
        image.blobId === current?.choice),
  );
  const selected =
    current === undefined || current.choice === ""
      ? undefined
      : current.choice === null
        ? (automatic ?? fallback)
        : (locked ??
          (current.listLoaded && !current.listFailed
            ? (automatic ?? fallback)
            : undefined));
  const waitingForLock =
    current?.choice != null &&
    current.choice !== "" &&
    !locked &&
    (!current.listLoaded || current.listFailed);
  const choice =
    current?.choice === ""
      ? ""
      : locked
        ? locked.id
        : waitingForLock
          ? current!.choice!
          : "__automatic__";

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
    listFailed: shouldRead && (current?.listFailed ?? false),
    imageFailed:
      selected?.state !== "planned" &&
      selected !== undefined &&
      failedImage?.assetUrl === selected.assetUrl,
    markFailed: setFailedImage,
    choose,
    retry: () => {
      if (current?.listFailed) setReload((version) => version + 1);
      else setFailedImage(undefined);
    },
  };
}

export type WorldBackgrounds = ReturnType<typeof useWorldBackgrounds>;
