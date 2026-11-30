import {
  readAndroidWorldBackground,
  saveAndroidWorldBackground,
} from "./androidBridge.ts";

export interface WorldBackgroundBlend {
  imageOpacity: number;
  textBackdropOpacity: number;
}

export const defaultWorldBackgroundBlend: WorldBackgroundBlend = {
  imageOpacity: 65,
  textBackdropOpacity: 40,
};

type Setting = "choice" | "blend";

function key(worldId: string, setting: Setting): string {
  const prefix =
    setting === "choice"
      ? "narraeon.world-background.v1:"
      : "narraeon.world-background-blend.v1:";
  return prefix + encodeURIComponent(worldId);
}

async function read(worldId: string, setting: Setting): Promise<string | null> {
  const value = await readAndroidWorldBackground(worldId, setting);
  if (value !== undefined) return value;
  try {
    return window.localStorage.getItem(key(worldId, setting));
  } catch {
    return null;
  }
}

function write(worldId: string, setting: Setting, value: string | null) {
  saveAndroidWorldBackground(worldId, value, setting);
  try {
    const storageKey = key(worldId, setting);
    if (value === null) window.localStorage.removeItem(storageKey);
    else window.localStorage.setItem(storageKey, value);
  } catch {
    // The mounted reader still keeps its settings when storage is unavailable.
  }
}

export async function readWorldBackgroundPreferences(worldId: string) {
  const [choice, stored] = await Promise.all([
    read(worldId, "choice"),
    read(worldId, "blend"),
  ]);
  const match = /^(100|[1-9]?\d),(100|[1-9]?\d)$/u.exec(stored ?? "");
  const blend = match
    ? { imageOpacity: Number(match[1]), textBackdropOpacity: Number(match[2]) }
    : defaultWorldBackgroundBlend;
  return { choice, blend };
}

export function saveWorldBackgroundChoice(
  worldId: string,
  choice: string | null,
) {
  write(worldId, "choice", choice);
}

export function saveWorldBackgroundBlend(
  worldId: string,
  blend: WorldBackgroundBlend | null,
) {
  write(
    worldId,
    "blend",
    blend === null
      ? null
      : blend.imageOpacity + "," + blend.textBackdropOpacity,
  );
}
