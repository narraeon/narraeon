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

test("object advisory conflicts use only current applicable enabled members", async () => {
  const { objectPromptConflicts } =
    await import("../../src/web/play-prompt-mode-data.ts");
  const prompts = ["play.agency-director", "play.continue-stage"].map((id) => ({
    entry: "builtin:" + id,
    name: id,
    enabled: true,
    defaultEnabled: true,
    applies: true,
    required: false,
    local: null,
  }));
  expect(objectPromptConflicts(prompts)).toHaveLength(1);
  expect(objectPromptConflicts(prompts.slice(0, 1))).toEqual([]);
  expect(
    objectPromptConflicts(
      prompts.map((prompt, index) =>
        index === 1 ? { ...prompt, applies: false } : prompt,
      ),
    ),
  ).toEqual([]);
});

test("ordinary modes cannot select omitted catalog members, including whole combinations or repair", async () => {
  const { builtinPlayPrompts } =
    await import("../../src/shared/ordered-play-prompts.ts");
  const { playPromptCombinations } =
    await import("../../src/shared/play-prompt-combinations.ts");
  const { promptModeFamilies, playPromptModeConflicts } =
    await import("../../src/web/play-prompt-mode-data.ts");
  const present = ["play.format-dialogue", "play.continue-stage"];
  const catalog = builtinPlayPrompts("en").filter(({ id }) =>
    present.includes(id),
  );
  const families = promptModeFamilies(catalog, playPromptCombinations);
  expect(families[0]?.choices).toEqual([]);
  expect(
    families
      .flatMap(({ managed }) => managed)
      .every((id) => present.includes(id)),
  ).toBe(true);
  const conflict = playPromptModeConflicts(families).find(
    ({ id }) => id === "dialogue/stage",
  );
  expect(conflict).toMatchObject({ turnOff: "play.continue-stage" });
  expect(conflict?.repair).toBeUndefined();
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

test("ordinary selectors include custom members and switch only those named in the same group", async () => {
  const { builtinPlayPrompts, defaultOrderedPlayPrompts } =
    await import("../../src/shared/ordered-play-prompts.ts");
  const { playPromptCombinations } =
    await import("../../src/shared/play-prompt-combinations.ts");
  const { promptModeFamilies } =
    await import("../../src/web/play-prompt-mode-data.ts");
  const { effectiveChoiceSwitches } =
    await import("../../src/web/play-prompt-projection.ts");
  const catalog = builtinPlayPrompts("en");
  const items: OrderedPlayPrompt[] = [
    ...defaultOrderedPlayPrompts().map((entry) =>
      entry.kind === "builtin" && entry.builtin === "play.agency-default"
        ? { ...entry, enabled: false }
        : entry,
    ),
    {
      kind: "user",
      id: "custom-agency",
      group: "agency",
      name: "My own agency",
      body: "My rules",
      enabled: true,
      offerObserveShortcut: true,
    },
    {
      kind: "user",
      id: "extra-policy",
      name: "Extra policy",
      body: "Other text",
      enabled: true,
    },
  ];
  const families = promptModeFamilies(catalog, playPromptCombinations, items);
  const group = families.find((family) =>
    family.managed.includes("entry:custom-agency"),
  )!;
  const agency = families
    .slice(1)
    .find((family) => family.managed.includes("entry:custom-agency"))!;
  expect(agency.choices).toContainEqual({
    id: "entry:custom-agency",
    enabled: ["entry:custom-agency"],
    label: "My own agency",
  });
  expect(
    classifyPromptCombination(effectiveChoiceSwitches(items), agency),
  ).toBe("entry:custom-agency");
  expect(
    classifyPromptCombination(effectiveChoiceSwitches(items), group),
  ).toBeUndefined();
  const next = applyPromptCombination(
    items,
    agency,
    "play.agency-default",
    catalog,
  );
  expect(next.find(({ id }) => id === "custom-agency")).toMatchObject({
    enabled: false,
    offerObserveShortcut: true,
  });
  expect(next.find(({ id }) => id === "extra-policy")).toBe(items.at(-1));
  expect(
    applyPromptCombination(next, agency, "entry:custom-agency", catalog),
  ).toEqual(items);
});
