import type { AppLocale } from "../protocol/appPreferences.ts";
import { stringify } from "yaml";
import {
  defaultOrderedPlayPrompts,
  builtinPlayPrompts,
} from "./ordered-play-prompts.ts";
import { defaultOrderedAuthorPrompts } from "./ordered-author-prompts.ts";
import { defaultFollowupItems } from "./ordered-followups.ts";

export const orchestrationManifest = "orchestration.yaml";
export const legacyOrchestrationFormat = "narraeon.orchestration/v1";
export const orchestrationFormat = "narraeon.orchestration/v2";

/** A recommendation owns its candidate range independently from the catalog. */
export function defaultPresetMembers(director = false, tabletop = false) {
  const irrelevant = new Set(
    director
      ? [
          "play.person-first",
          "play.person-second",
          "play.person-third",
          "play.continue-stage",
          "play.continue-advance",
          "play.agency-default",
          "play.agency-strict",
          "play.agency-open",
        ]
      : [
          "play.person-ensemble",
          "play.continue-director",
          "play.agency-director",
          "play.stop-ensemble",
        ],
  );
  const catalog = builtinPlayPrompts("en");
  const playPrompts = defaultOrderedPlayPrompts().filter(
    (entry) =>
      entry.kind !== "builtin" ||
      (!irrelevant.has(entry.builtin) &&
        (tabletop ||
          (!catalog.find((item) => item.id === entry.builtin)?.gameplay &&
            entry.builtin !== "play.host-tabletop"))),
  );
  const authorPrompts = defaultOrderedAuthorPrompts().filter(
    (entry) =>
      entry.kind !== "builtin" ||
      tabletop ||
      entry.builtin !== "author.tabletop",
  );
  return { playPrompts, authorPrompts };
}

export function defaultPresetMembersYaml() {
  return stringify(defaultPresetMembers());
}

/** App-owned defaults contain declarations, never copies of the prompt catalog. */
export function applicationPresetFilesForLocale(
  locale: AppLocale,
): Record<string, string> {
  return {
    [orchestrationManifest]: stringify({
      format: orchestrationFormat,
      name: locale === "zh-CN" ? "系统推荐" : "System recommended",
      callChain: "call-chain.yaml",
      ...defaultPresetMembers(),
      mergeConsecutiveMessages: false,
      mounts: [],
      extensions: [],
    }),
    "call-chain.yaml": stringify({
      format: "narraeon.play-call-chain/v2",
      narrative: [],
      followups: [],
      followupItems: defaultFollowupItems([]),
    }),
    "frame.yaml": `format: narraeon.host-frame/v1
roles:
  runtime_system:
    - builtin: runtime.play-contract
    - builtin: runtime.tool-contract
    - builtin: runtime.operation-contract
  author_instruction:
    - include: world.instructions
  world_context:
    - include: world.context
    - builtin: runtime.coverage
`,
  };
}
