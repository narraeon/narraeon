import { expect, test } from "vitest";
import type {
  BuiltinPlayPrompt,
  OrderedPlayPrompt,
} from "../../src/shared/ordered-play-prompts.ts";
import {
  applyPromptCombination,
  classifyPromptCombination,
  effectiveBuiltinSwitches,
  promptSoftConflicts,
  type PromptCombinationFamily,
} from "../../src/web/play-prompt-projection.ts";

const family: PromptCombinationFamily = {
  managed: ["one", "two"],
  choices: [
    { id: "one", enabled: ["one"] },
    { id: "two", enabled: ["two"] },
  ],
};
const catalog: BuiltinPlayPrompt[] = ["one", "two"].map((id) => ({
  id,
  name: id,
  body: id,
  category: "choice",
  required: false,
}));
const entries: OrderedPlayPrompt[] = [
  {
    kind: "builtin",
    id: "a",
    enabled: true,
    builtin: "one",
    turnGuide: "",
    messageRole: "user",
  },
  {
    kind: "user",
    id: "user",
    name: "My prompt",
    body: "Keep me exactly",
    enabled: true,
    messageRole: "assistant",
  },
  { kind: "world", id: "world" },
  {
    kind: "builtin",
    id: "b",
    enabled: false,
    builtin: "two",
    turnGuide: "custom",
  },
  { kind: "tail", id: "tail", name: "tail", body: "also keep", enabled: true },
];

test("classifies the enabled builtin combination rather than relying on a saved mode", () => {
  expect(
    classifyPromptCombination(effectiveBuiltinSwitches(entries), family),
  ).toBe("one");
  const mixed = [
    { builtin: "one", enabled: true },
    { builtin: "two", enabled: true },
  ];
  expect(classifyPromptCombination(mixed, family)).toBeUndefined();
  expect(classifyPromptCombination(mixed.slice(0, 1), family)).toBeUndefined();
  expect(
    classifyPromptCombination([...mixed, mixed[0]!], family),
  ).toBeUndefined();
  expect(
    classifyPromptCombination(
      mixed.map((entry) => ({ ...entry, enabled: false })),
      family,
    ),
  ).toBeUndefined();
});

test("explicit choice changes only enabled flags; preserves custom entries, order, overrides", () => {
  const snapshot = structuredClone(entries);
  const changed = applyPromptCombination(entries, family, "two", catalog);
  expect(entries).toEqual(snapshot);
  expect(changed).toEqual([
    { ...entries[0], enabled: false },
    entries[1],
    entries[2],
    { ...entries[3], enabled: true },
    entries[4],
  ]);
  expect(changed[1]).toBe(entries[1]);
  expect(
    classifyPromptCombination(effectiveBuiltinSwitches(changed), family),
  ).toBe("two");
  expect(applyPromptCombination(entries, family, "unknown", catalog)).toBe(
    entries,
  );
  expect(
    applyPromptCombination(entries, family, "two", catalog.slice(0, 1)),
  ).toBe(entries);
});

test("soft conflicts only match explicitly declared simultaneously enabled references", () => {
  const conflicts = [
    { id: "conflict", enabledTogether: ["one", "two"], turnOff: "two" },
  ];
  expect(
    promptSoftConflicts(effectiveBuiltinSwitches(entries), conflicts),
  ).toEqual([]);
  expect(
    promptSoftConflicts(
      [
        { builtin: "one", enabled: true },
        { builtin: "two", enabled: true },
      ],
      conflicts,
    ),
  ).toEqual(conflicts);
});

test("local navigation follows the effective controls, while every omitted item remains available", async () => {
  const { localPlayPromptNavigation } =
    await import("../../src/web/play-prompt-mode-data.ts");
  const prompts = [
    { entry: "builtin:play.agency-director", enabled: true },
    { entry: "builtin:play.agency-default", enabled: false },
    { entry: "builtin:play.continue-stage", enabled: true },
    { entry: "builtin:play.continue-director", enabled: false },
    { entry: "builtin:play.continue-advance", enabled: false },
    { entry: "builtin:play.stop-ensemble", enabled: true },
    { entry: "builtin:play.stop-dialogue", enabled: true },
    { entry: "builtin:play.prose", enabled: true },
    { entry: "builtin:play.format-dialogue", enabled: false },
    { entry: "entry:my-style", enabled: true },
  ].map((prompt) => ({
    ...prompt,
    name: prompt.entry,
    defaultEnabled: prompt.enabled,
    applies: true,
    required: false,
    local: null,
  }));
  const original = structuredClone(prompts);
  const director = localPlayPromptNavigation(prompts, []);
  expect(director.conflicts).toHaveLength(1);
  expect(director.common.map(({ entry }) => entry)).toContain(
    "builtin:play.continue-stage",
  );
  expect(director.common.map(({ entry }) => entry)).toContain(
    "builtin:play.stop-ensemble",
  );
  expect(director.common.map(({ entry }) => entry)).toContain("entry:my-style");
  expect(director.remaining.map(({ entry }) => entry)).toContain(
    "builtin:play.continue-advance",
  );
  expect(director.remaining.map(({ entry }) => entry)).toContain(
    "builtin:play.stop-dialogue",
  );
  expect([...director.common, ...director.remaining]).toHaveLength(
    prompts.length,
  );
  expect(prompts).toEqual(original);
  const roleplay = localPlayPromptNavigation(
    prompts.map((prompt) =>
      prompt.entry === "builtin:play.agency-director"
        ? { ...prompt, enabled: false }
        : prompt.entry === "builtin:play.agency-default"
          ? { ...prompt, enabled: true }
          : prompt,
    ),
    [],
  );
  expect(roleplay.conflicts).toHaveLength(0);
  expect(roleplay.common.map(({ entry }) => entry)).toContain(
    "builtin:play.continue-advance",
  );
  expect(roleplay.remaining.map(({ entry }) => entry)).toContain(
    "builtin:play.stop-ensemble",
  );
  const effectiveDialogue = [...roleplay.common, ...roleplay.remaining].map(
    (prompt) =>
      prompt.entry === "builtin:play.prose"
        ? { ...prompt, enabled: false }
        : prompt.entry === "builtin:play.format-dialogue"
          ? { ...prompt, enabled: true }
          : prompt,
  );
  const { setWebLocale, getWebLocale } = await import("../../src/web/i18n.ts");
  const locale = getWebLocale();
  try {
    setWebLocale("zh-CN");
    const dialogue = localPlayPromptNavigation(effectiveDialogue, []);
    expect(dialogue.conflicts).toEqual([
      "对话剧先演玩家行动时，AI 可能重复呈现玩家台词；可改为直接推进。",
    ]);
    setWebLocale("en");
    expect(localPlayPromptNavigation(effectiveDialogue, []).conflicts).toEqual([
      "Staging the player's action in dialogue drama may repeat their lines. Consider advancing directly.",
    ]);
    const advance = effectiveDialogue.map((prompt) =>
      prompt.entry === "builtin:play.continue-stage"
        ? { ...prompt, enabled: false }
        : prompt.entry === "builtin:play.continue-advance"
          ? { ...prompt, enabled: true }
          : prompt,
    );
    expect(localPlayPromptNavigation(advance, []).conflicts).toEqual([]);
  } finally {
    setWebLocale(locale);
  }
});

test("shared official combinations round-trip; perspective is independent and only known host mismatch warns", async () => {
  const { builtinPlayPrompts, defaultOrderedPlayPrompts } =
    await import("../../src/shared/ordered-play-prompts.ts");
  const { playPromptCombinations } =
    await import("../../src/shared/play-prompt-combinations.ts");
  const { promptModeFamilies, playPromptModeConflicts } =
    await import("../../src/web/play-prompt-mode-data.ts");
  const catalog = builtinPlayPrompts("en");
  const families = promptModeFamilies(catalog, playPromptCombinations);
  const combo = families[0]!;
  const initial = defaultOrderedPlayPrompts();
  const warnings = playPromptModeConflicts(families);
  for (const id of Object.keys(playPromptCombinations)) {
    const prepared = applyPromptCombination(initial, combo, id, catalog);
    expect(
      classifyPromptCombination(effectiveBuiltinSwitches(prepared), combo),
    ).toBe(id);
    expect(
      promptSoftConflicts(effectiveBuiltinSwitches(prepared), warnings),
    ).toEqual([]);
  }
  const dialogue = applyPromptCombination(
    initial,
    combo,
    "roleplay-dialogue",
    catalog,
  );
  expect(
    effectiveBuiltinSwitches(dialogue)
      .filter(
        ({ builtin, enabled }) =>
          builtin.startsWith("play.continue-") && enabled,
      )
      .map(({ builtin }) => builtin),
  ).toEqual(["play.continue-advance"]);
  const changeAxis = (entries: OrderedPlayPrompt[], id: string) => {
    const axis = families
      .slice(1)
      .find(({ choices }) => choices.some((choice) => choice.id === id))!;
    return applyPromptCombination(entries, axis, id, catalog);
  };
  expect(
    effectiveBuiltinSwitches(dialogue)
      .filter(
        ({ builtin, enabled }) => builtin.startsWith("play.agency-") && enabled,
      )
      .map(({ builtin }) => builtin),
  ).toEqual(["play.agency-strict"]);
  const openDialogue = changeAxis(dialogue, "play.agency-open");
  expect(effectiveBuiltinSwitches(openDialogue)).toEqual(
    expect.arrayContaining([
      { builtin: "play.agency-open", enabled: true },
      { builtin: "play.agency-strict", enabled: false },
      { builtin: "play.continue-advance", enabled: true },
      { builtin: "play.stop-dialogue", enabled: true },
    ]),
  );
  expect(
    promptSoftConflicts(effectiveBuiltinSwitches(openDialogue), warnings),
  ).toEqual([]);
  const stagedDialogue = changeAxis(dialogue, "play.continue-stage");
  const dialogueWarnings = promptSoftConflicts(
    effectiveBuiltinSwitches(stagedDialogue),
    warnings,
  );
  expect(dialogueWarnings).toEqual([
    expect.objectContaining({
      enabledTogether: ["play.format-dialogue", "play.continue-stage"],
    }),
  ]);
  const dialogueRepair = warnings.find(
    (warning) => warning.id === dialogueWarnings[0]!.id,
  )!.repair!;
  expect(
    applyPromptCombination(
      stagedDialogue,
      dialogueRepair.family,
      dialogueRepair.choiceId,
      catalog,
    ),
  ).toEqual(dialogue);
  const omniscient = changeAxis(
    applyPromptCombination(initial, combo, "roleplay-prose", catalog),
    "play.viewpoint-omniscient",
  );
  expect(
    classifyPromptCombination(effectiveBuiltinSwitches(omniscient), combo),
  ).toBeUndefined();
  expect(
    promptSoftConflicts(effectiveBuiltinSwitches(omniscient), warnings),
  ).toEqual([]);
  const mixed = changeAxis(omniscient, "play.agency-director");
  const conflicts = promptSoftConflicts(
    effectiveBuiltinSwitches(mixed),
    warnings,
  );
  expect(conflicts).toHaveLength(1);
  const repair = warnings.find(
    (warning) => warning.id === conflicts[0]!.id,
  )!.repair!;
  expect(
    promptSoftConflicts(
      effectiveBuiltinSwitches(
        applyPromptCombination(mixed, repair.family, repair.choiceId, catalog),
      ),
      warnings,
    ),
  ).toEqual([]);
});
