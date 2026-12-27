import type { AppLocale } from "../protocol/appPreferences.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import { parseDocument } from "yaml";
import {
  applicationPresetFilesForLocale,
  orchestrationManifest,
  defaultPresetMembers,
} from "./application-preset-files.ts";
import {
  playPromptCombinations,
  type PlayPromptCombinationId,
} from "./play-prompt-combinations.ts";
import { builtinPlayPrompts } from "./ordered-play-prompts.ts";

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
      const director = combination.startsWith("director-");
      const { playPrompts, authorPrompts } = defaultPresetMembers(
        director,
        tabletopHosting,
      );
      const catalog = builtinPlayPrompts(locale);
      for (const entry of playPrompts) {
        if (entry.kind !== "builtin") continue;
        const group = catalog.find((item) => item.id === entry.builtin)?.group;
        if (group !== undefined)
          entry.enabled = choices[group] === entry.builtin;
        if (tabletopHosting && entry.builtin === "play.host-tabletop")
          entry.enabled = true;
        // Keep official choices within the normal turn-guide budget.
        if (
          (tabletopHosting || choices.format === "play.format-dialogue") &&
          entry.builtin === "play.ending"
        )
          entry.turnGuide = "";
      }
      const manifest = parseDocument(files[orchestrationManifest]!);
      manifest.set("name", labels[locale]);
      manifest.set("playPrompts", playPrompts);
      manifest.set("authorPrompts", authorPrompts);
      files[orchestrationManifest] = manifest.toString();
      return files;
    },
  };
}

const directRoleplayLabels: Record<AppLocale, string> = {
  "zh-CN": "角色扮演 · 亲自扮演",
  en: "Roleplay · Direct play",
};

/** Stable, language-neutral portable identities for application-owned templates. */
export const builtinOrchestrationTemplates = {
  "interactive-fiction": {
    labels: directRoleplayLabels,
    files: (locale: AppLocale) =>
      applicationPresetFilesForLocale(locale, directRoleplayLabels[locale]),
  },
  "interactive-fiction-coplay": recommendedTemplate(
    { "zh-CN": "角色扮演 · 托管推演", en: "Roleplay · Co-play" },
    "roleplay-coplay",
  ),
  "tabletop-host": recommendedTemplate(
    { "zh-CN": "跑团主持 · 亲自扮演", en: "Tabletop host · Direct play" },
    "roleplay-prose",
    true,
  ),
  "tabletop-coplay": recommendedTemplate(
    { "zh-CN": "跑团主持 · 托管推演", en: "Tabletop host · Co-play" },
    "roleplay-coplay",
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
