import type {
  BuiltinPlayPrompt,
  PromptGroup,
} from "../shared/ordered-play-prompts.ts";
import type { ObjectPromptChoice } from "../protocol/objectPreferences.ts";
import type {
  PromptModeChoiceFamily,
  PromptModeConflict,
} from "./PlayPromptModes.tsx";
import { uiText } from "./i18n.ts";
import {
  promptSoftConflicts,
  type EffectiveBuiltinSwitch,
} from "./play-prompt-projection.ts";

const comboNames = {
  "roleplay-prose": "角色扮演 · 散文",
  "director-prose": "导演沙盒 · 散文",
  "roleplay-dialogue": "角色扮演 · 对话剧",
  "director-dialogue": "导演沙盒 · 对话剧",
};
export const groupNames: Record<PromptGroup, string> = {
  person: "叙事人称",
  viewpoint: "镜头范围",
  format: "呈现形式",
  agency: "角色控制",
  continue: "承接玩家输入",
  stop: "停笔时机",
};

/**
 * Reuse the same built-in combination data that seeds the presets. Optional
 * independent policies, custom entries and styles aren't part of this matrix.
 */
export function promptModeFamilies(
  catalog: readonly BuiltinPlayPrompt[],
  combinations: Readonly<
    Record<string, { groups: Readonly<Record<string, string>> }>
  >,
): PromptModeChoiceFamily[] {
  const groups = Object.entries(groupNames).flatMap(
    ([group, label]): PromptModeChoiceFamily[] => {
      const choices = catalog.filter((item) => item.group === group);
      if (choices.length === 0) return [];
      return [
        {
          label: uiText(label),
          secondary:
            group === "agency" || group === "continue" || group === "format",
          managed: choices.map(({ id }) => id),
          choices: [
            ...choices.map(({ id, name }) => ({
              id,
              enabled: [id],
              label: name,
            })),
            { id: "none", enabled: [], label: uiText("不指定") },
          ],
        },
      ];
    },
  );
  return [
    {
      label: uiText("游玩组合"),
      managed: groups.flatMap((group) => group.managed),
      choices: Object.entries(combinations).flatMap(
        ([id, { groups: choices }]) => {
          const enabled = Object.values(choices);
          return enabled.every((id) => catalog.some((item) => item.id === id))
            ? [
                {
                  id,
                  enabled,
                  label: uiText(
                    comboNames[id as keyof typeof comboNames] ?? id,
                  ),
                },
              ]
            : [];
        },
      ),
    },
    ...groups,
  ];
}

/** Mixed continuation choices can make input hard to interpret or replay it unnecessarily. */
const mixedHostConflicts = [
  {
    id: "dialogue/stage",
    enabledTogether: ["play.format-dialogue", "play.continue-stage"],
    turnOff: "play.continue-stage",
    repairChoice: "play.continue-advance",
    label: "对话剧先演玩家行动时，AI 可能重复呈现玩家台词；可改为直接推进。",
  },
  ...["play.continue-stage", "play.continue-advance"].map((continuation) => ({
    id: `director/${continuation}`,
    enabledTogether: ["play.agency-director", continuation],
    turnOff: continuation,
    repairChoice: "play.continue-director",
    label: "导演模式与角色行动承接混用时，纯场外事件可能被当作角色行动。",
  })),
  ...["play.agency-default", "play.agency-strict", "play.agency-open"].map(
    (agency) => ({
      id: `${agency}/director`,
      enabledTogether: [agency, "play.continue-director"],
      turnOff: "play.continue-director",
      repairChoice: "play.continue-stage",
      label: "角色控制与导演承接混用时，事件推进可能与玩家角色的选择边界混淆。",
    }),
  ),
];
export function playPromptModeConflicts(
  families: readonly PromptModeChoiceFamily[],
): PromptModeConflict[] {
  return mixedHostConflicts.flatMap(({ repairChoice, ...conflict }) => {
    // The family is a single choice axis, not a whole combination.
    const family = families
      .slice(1)
      .find(({ choices }) => choices.some(({ id }) => id === repairChoice));
    const choice = family?.choices.find(({ id }) => id === repairChoice);
    return family && choice
      ? [
          {
            ...conflict,
            label: uiText(conflict.label),
            repair: {
              family,
              choiceId: choice.id,
              label: uiText("切换为 {name}", { name: choice.label }),
            },
          },
        ]
      : [{ ...conflict, label: uiText(conflict.label) }];
  });
}

/** Advisory conflict text uses only the authoritative, enabled member projection. */
export function objectPromptConflicts(
  prompts: readonly ObjectPromptChoice[],
): string[] {
  const switches: EffectiveBuiltinSwitch[] = prompts.flatMap((prompt) =>
    prompt.entry.startsWith("builtin:")
      ? [
          {
            builtin: prompt.entry.slice("builtin:".length),
            enabled: prompt.enabled && prompt.applies,
          },
        ]
      : [],
  );
  const conflicts = promptSoftConflicts(switches, mixedHostConflicts);
  return [
    ...new Set(
      mixedHostConflicts
        .filter(({ id }) => conflicts.some((match) => match.id === id))
        .map(({ label }) => uiText(label)),
    ),
  ];
}
