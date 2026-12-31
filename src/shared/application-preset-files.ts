import type { AppLocale } from "../protocol/appPreferences.ts";
import { stringify } from "yaml";
import type { OrderedPlayPrompt } from "./ordered-play-prompts.ts";
import { defaultFollowupItems } from "./ordered-followups.ts";

export const orchestrationManifest = "orchestration.yaml";
export const legacyOrchestrationFormat = "narraeon.orchestration/v1";
export const orchestrationFormat = "narraeon.orchestration/v2";

/** A recommendation explicitly owns its scope, order and defaults.
 * Catalog order/defaults are not consulted; new optional catalog entries
 * become candidates only through an application template edit or author choice. */
export function defaultPresetMembers(director = false, tabletop = false) {
  const member = (builtin: string, enabled = true): OrderedPlayPrompt => ({
    id: builtin,
    kind: "builtin",
    builtin,
    enabled,
  });
  const playPrompts: OrderedPlayPrompt[] = [
    member("play.mechanics"),
    member("play.model-prompt"),
    ...(director
      ? [member("play.person-ensemble")]
      : [
          member("play.person-second"),
          member("play.person-first", false),
          member("play.person-third", false),
        ]),
    member("play.viewpoint-limited", !director),
    member("play.viewpoint-omniscient", director),
    ...(director
      ? [member("play.continue-director")]
      : [
          member("play.continue-stage"),
          member("play.continue-advance", false),
        ]),
    ...(director
      ? [member("play.agency-director")]
      : [
          member("play.agency-default"),
          member("play.agency-strict", false),
          member("play.agency-open", false),
        ]),
    ...(director ? [member("play.ooc-buffer", false)] : []),
    member("play.stop-beat", !director),
    member("play.stop-scene", false),
    ...(director ? [member("play.stop-ensemble")] : []),
    member("play.stop-dialogue", false),
    member("play.prose"),
    member("play.format-dialogue", false),
    member("play.scene"),
    member("play.ending"),
    member("play.output"),
    member("play.facts"),
    member("play.world-beyond-records", false),
    member("play.npc"),
    member("play.save-timing"),
    member("play.ownership"),
    member("play.situation"),
    member("play.checkpoint-policy"),
    ...(tabletop ? [member("play.host-tabletop")] : []),
    member("play.style-intimate", false),
    member("play.style-noir", false),
    member("play.style-wuxia", false),
    member("play.style-horror", false),
    member("play.style-action", false),
    member("play.style-literary", false),
    member("play.tabletop"),
    { id: "world", kind: "world" },
  ];
  const authorPrompts = [
    member("author.mechanics"),
    member("author.model-prompt"),
    member("author.guidance"),
    member("author.tabletop"),
    member("author.target"),
    member("author.play-reference"),
  ];
  return { playPrompts, authorPrompts };
}

export function defaultPresetMembersYaml() {
  return stringify(defaultPresetMembers());
}

/** App-owned defaults contain declarations, never copies of the prompt catalog. */
export function applicationPresetFilesForLocale(
  locale: AppLocale,
  name = locale === "zh-CN" ? "系统推荐" : "System recommended",
): Record<string, string> {
  return {
    [orchestrationManifest]: stringify({
      format: orchestrationFormat,
      name,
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
