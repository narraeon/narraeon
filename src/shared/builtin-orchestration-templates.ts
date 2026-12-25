import type { AppLocale } from "../protocol/appPreferences.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import { parseDocument } from "yaml";
import {
  applicationPresetFilesForLocale,
  orchestrationManifest,
} from "./application-preset-files.ts";
import {
  playPromptCombinations,
  type PlayPromptCombinationId,
} from "./play-prompt-combinations.ts";
import type { PromptArrangement } from "./prompt-arrangement.ts";

interface Template {
  labels: Record<AppLocale, string>;
  files: (locale: AppLocale) => Record<string, string>;
}

/** A recommendation materializes the same ordinary option selections as the UI. */
function recommendedTemplate(
  labels: Record<AppLocale, string>,
  combination: PlayPromptCombinationId,
  tabletopHosting = false,
): Template {
  return {
    labels,
    files(locale) {
      const files = applicationPresetFilesForLocale(locale);
      const choices = playPromptCombinations[combination].groups;
      const playPrompts: PromptArrangement = {
        groups: Object.fromEntries(
          Object.entries(choices).map(([group, id]) => [group, [id]]),
        ),
      };
      const overrides: NonNullable<PromptArrangement["overrides"]> = [];
      if (tabletopHosting)
        overrides.push({ builtin: "play.host-tabletop", enabled: true });
      // These combinations contribute one additional tail. Retain the full
      // ending body, but omit its repeated tail to keep official choices
      // within the normal tail budget even when world check tools are enabled.
      if (tabletopHosting || choices.format === "play.format-dialogue")
        overrides.push({ builtin: "play.ending", turnGuide: "" });
      if (overrides.length > 0) playPrompts.overrides = overrides;
      const manifest = parseDocument(files[orchestrationManifest]!);
      manifest.set("name", labels[locale]);
      manifest.set("playPrompts", playPrompts);
      files[orchestrationManifest] = manifest.toString();
      return files;
    },
  };
}

/** Stable, language-neutral portable identities for application-owned templates. */
export const builtinOrchestrationTemplates = {
  "interactive-fiction": {
    labels: { "zh-CN": "互动式小说", en: "Interactive fiction" },
    files: applicationPresetFilesForLocale,
  },
  "tabletop-host": recommendedTemplate(
    { "zh-CN": "跑团主持", en: "Tabletop host" },
    "roleplay-prose",
    true,
  ),
  "director-sandbox": recommendedTemplate(
    { "zh-CN": "上帝视角 · 群像沙盒", en: "Director · Ensemble sandbox" },
    "director-prose",
  ),
  "dialogue-roleplay": recommendedTemplate(
    { "zh-CN": "对话剧 · 轻量扮演", en: "Dialogue drama · Roleplay" },
    "roleplay-dialogue",
  ),
  "director-dialogue": recommendedTemplate(
    { "zh-CN": "上帝视角 · 群像小剧场", en: "Director · Ensemble dialogue" },
    "director-dialogue",
  ),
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
