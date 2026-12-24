import type { AppLocale } from "../protocol/appPreferences.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import { applicationPresetFilesForLocale } from "./application-preset-files.ts";

interface Template {
  labels: Record<AppLocale, string>;
  files: (locale: AppLocale) => Record<string, string>;
}

/** Stable, language-neutral portable identities for application-owned templates. */
export const builtinOrchestrationTemplates = {
  "interactive-fiction": {
    labels: { "zh-CN": "互动式小说", en: "Interactive fiction" },
    files: applicationPresetFilesForLocale,
  },
  "tabletop-host": {
    labels: { "zh-CN": "跑团主持", en: "Tabletop host" },
    files: applicationPresetFilesForLocale,
  },
} satisfies Record<string, Template>;

export type BuiltinOrchestrationKey =
  keyof typeof builtinOrchestrationTemplates;
export const builtinOrchestrationKeys = Object.keys(
  builtinOrchestrationTemplates,
) as BuiltinOrchestrationKey[];

const prefix = "builtin-template-";

export function isBuiltinOrchestrationKey(
  key: string,
): key is BuiltinOrchestrationKey {
  return Object.hasOwn(builtinOrchestrationTemplates, key);
}

export function isPortableOrchestrationKey(key: unknown): key is string {
  return typeof key === "string" && /^[a-z][a-z0-9-]{0,63}$/u.test(key);
}

export function builtinOrchestrationId(key: string): string {
  return prefix + key;
}

/** Recognizes even unknown future template keys, so archives preserve the choice. */
export function builtinOrchestrationKeyForId(
  id: string | undefined,
): string | undefined {
  if (!id?.startsWith(prefix)) return;
  const key = id.slice(prefix.length);
  return isPortableOrchestrationKey(key) ? key : undefined;
}

export function defaultOrchestrationKey(
  gameplay: Gameplay,
): BuiltinOrchestrationKey {
  return gameplay.mode === "tabletop" ? "tabletop-host" : "interactive-fiction";
}
