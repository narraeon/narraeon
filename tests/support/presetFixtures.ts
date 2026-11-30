import { parseDocument } from "yaml";
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import { defaultNarrationPromptForLocale } from "../../src/shared/default-play-prompts.ts";
import { defaultPresetHostFilesForLocale } from "../../src/shared/default-preset-host.ts";
import {
  defaultSettingImprovementPromptPath,
  defaultSettingImprovementPromptForLocale,
} from "../../src/shared/default-setting-improvement-prompt.ts";
import { defaultOrderedPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import { defaultOrderedAuthorPrompts } from "../../src/shared/ordered-author-prompts.ts";

/** Synthetic ordered-list fixture for codec behavior; not released-storage evidence. */
export function orderedListPresetFilesForLocale(
  locale: AppLocale,
): Record<string, string> {
  const files = legacyDefaultPlayPresetFilesForLocale(locale);
  const preset = parseDocument(files["preset.yaml"]!);
  preset.set("format", "narraeon.play-preset/v2");
  preset.set("playPrompts", defaultOrderedPlayPrompts());
  preset.set("authorPrompts", defaultOrderedAuthorPrompts());
  preset.set("mergeConsecutiveMessages", false);
  files["preset.yaml"] = preset.toString();
  return files;
}

/** File shape retained by v1.0.0 in historical model bindings. */
export function legacyDefaultPlayPresetFilesForLocale(
  locale: AppLocale,
): Record<string, string> {
  return {
    "preset.yaml": `format: narraeon.play-preset/v1
name: ${locale === "zh-CN" ? "系统推荐" : "System recommended"}
callChain: call-chain.yaml
settingImprovement:
  markdown: prompts/setting-improvement.md
mounts: []
extensions: []
`,
    "call-chain.yaml": `format: narraeon.play-call-chain/v1
narrative:
  - markdown: prompts/narrate.md
followups: []
`,
    ...defaultPresetHostFilesForLocale(locale),
    "prompts/narrate.md": defaultNarrationPromptForLocale(locale),
    [defaultSettingImprovementPromptPath]:
      defaultSettingImprovementPromptForLocale(locale),
  };
}
