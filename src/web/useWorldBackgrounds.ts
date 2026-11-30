import { useCallback, useEffect, useRef, useState } from "react";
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

interface WorldBackgroundList {
  worldId: string;
  images: BackgroundImageView[];
  choice: string | null;
  listFailed: boolean;
  blend: WorldBackgroundBlend;
}

export function useWorldBackgrounds(client: WorldPageClient, worldId: string) {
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
        const images = await client.request({
          type: "world.backgrounds.list",
          worldId,
        });
        if (!Array.isArray(images) || !images.every(isBackground))
          throw new Error("Invalid world background list");
        if (!current) return;
        const preferences = images.length
          ? await readWorldBackgroundPreferences(worldId)
          : { choice: null, blend: defaultWorldBackgroundBlend };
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
  }, [client, worldId, reload]);

  const current = list?.worldId === worldId ? list : undefined;
  const images = current?.images ?? [];
  // A missing choice uses the package order. An empty choice means "No background".
  const selected =
    current?.choice === ""
      ? undefined
      : (images.find((image) => image.id === current?.choice) ?? images[0]);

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
