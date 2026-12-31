import { parsePlayPresetFiles as parseEffectivePreset } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { orderedListPresetFilesForLocale as defaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";

import { parseDocument, stringify } from "yaml";
import { describe, expect, test } from "vitest";

import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import {
  isPlayPresetBinding,
  parsePlayPresetFiles,
  revisionForPlayPresetFiles,
  type PlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { retiredBuiltinReplacements } from "../../src/shared/prompt-arrangement.ts";
import {
  FileNativePromptCompiler,
  createMinimalFileNativePreviewInput,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";
import {
  builtinPlayPrompts,
  promptGroups,
  turnGuideLineSoftLimit,
  turnGuideLinesSoftLimit,
  type PromptGroup,
} from "../../src/shared/ordered-play-prompts.ts";
import {
  turnGuideHeader,
  turnGuideText,
  turnGuideWarnings,
} from "../../src/shared/turn-guide.ts";

interface Entry {
  id: string;
  kind: string;
  builtin?: string;
  enabled?: boolean;
  name?: string;
  body?: string;
  turnGuide?: string;
  messageRole?: string;
}

function members(group: PromptGroup): string[] {
  return builtinPlayPrompts("en")
    .filter((item) => item.group === group)
    .map(({ id }) => id);
}

function playList(files: Record<string, string>): Entry[] {
  if (
    files["orchestration.yaml"] !== undefined ||
    parseDocument(files["preset.yaml"]!).get("format") ===
      "narraeon.play-preset/v3"
  ) {
    const parsed = parseEffectivePreset(files);
    if (parsed.kind !== "valid") throw parsed.error;
    return parsed.definition.playPrompts!;
  }
  return (
    parseDocument(files["preset.yaml"]!).toJS() as { playPrompts: Entry[] }
  ).playPrompts;
}

function filesWith(
  locale: AppLocale,
  edit: (items: Entry[]) => Entry[],
): Record<string, string> {
  const files = { ...defaultPlayPresetFilesForLocale(locale) };
  const preset = parseDocument(files["preset.yaml"]!);
  preset.set("playPrompts", edit(playList(files)));
  files["preset.yaml"] = stringify(preset.toJS());
  return files;
}

function bindingFrom(files: Record<string, string>): PlayPresetBinding {
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id: "turn-guide-preset",
    name: parsed.definition.name,
    revision: "rev-turn-guide",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

function compile(
  locale: AppLocale,
  binding: PlayPresetBinding,
  worldFrame?: string,
) {
  const input = createMinimalFileNativePreviewInput({
    provider: "chat_completions",
    modelId: "turn-guide-model",
    contextWindowTokens: 200_000,
    maxOutputTokens: 4096,
    playerInput: "I nod to Alex.",
    playerInputPlacement: "append",
    locale,
  });
  if (worldFrame !== undefined)
    input.world.documentSnapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: input.world.documentSnapshot.files.map((file) =>
        file.path === "control/frame.yaml"
          ? { ...file, contents: worldFrame }
          : file,
      ),
    });
  return new FileNativePromptCompiler({ locale }).compilePlayCallChain(
    input,
    binding,
  ).bootstrap;
}

function cartesian(groups: string[][]): string[][] {
  return groups.reduce<string[][]>(
    (combos, group) =>
      combos.flatMap((combo) => group.map((id) => [...combo, id])),
    [[]],
  );
}

describe("choice groups", () => {
  test("every combination sends exactly one block and an optional turn-guide line per group", () => {
    const combos = cartesian(promptGroups.map(members));
    expect(combos).toHaveLength(
      promptGroups
        .map(members)
        .reduce((count, group) => count * group.length, 1),
    );
    const catalog = builtinPlayPrompts("en");
    for (const choice of combos) {
      const binding = bindingFrom(
        filesWith("en", (items) =>
          items.map((entry) =>
            entry.kind === "builtin" &&
            catalog.find((item) => item.id === entry.builtin)?.group !==
              undefined
              ? { ...entry, enabled: choice.includes(entry.builtin!) }
              : entry,
          ),
        ),
      );
      const bootstrap = compile("en", binding);
      const sources = bootstrap.logicalMessages.flatMap(({ blocks }) =>
        blocks.map(({ source }) => source),
      );
      const lines = bootstrap.turnGuide!.lines;
      for (const [index, group] of promptGroups.entries()) {
        const ids = members(group);
        expect(
          sources.filter((source) =>
            ids.some((id) => source === `runtime:ordered/${id}`),
          ),
        ).toEqual([`runtime:ordered/${choice[index]}`]);
        expect(
          lines.filter(({ source }) =>
            ids.some((id) => source === `preset:builtin/${id}`),
          ),
        ).toEqual(
          catalog.find((item) => item.id === choice[index])!.turnGuide
            ? [
                {
                  source: `preset:builtin/${choice[index]}`,
                  text: catalog.find((item) => item.id === choice[index])!
                    .turnGuide,
                },
              ]
            : [],
        );
      }
    }
  });

  test.each(["en", "zh-CN"] as const)(
    "%s: the default preset's turn guide lists the enabled lines in list order under the fixed header",
    (locale) => {
      const bootstrap = compile(
        locale,
        bindingFrom(defaultPlayPresetFilesForLocale(locale)),
      );
      const catalog = builtinPlayPrompts(locale);
      const expected = [
        "play.person-second",
        "play.viewpoint-limited",
        "play.continue-stage",
        "play.agency-default",
        "play.stop-beat",
        "play.ending",
        "play.output",
        "play.facts",
        "play.save-timing",
      ];
      expect(bootstrap.turnGuide?.lines).toEqual(
        expected.map((id) => ({
          source: `preset:builtin/${id}`,
          text: catalog.find((item) => item.id === id)!.turnGuide,
        })),
      );
      expect(bootstrap.turnGuide?.text).toBe(
        turnGuideText(locale, bootstrap.turnGuide!.lines),
      );
      expect(
        bootstrap.turnGuide?.text.startsWith(turnGuideHeader(locale)),
      ).toBe(true);
      expect(turnGuideWarnings(bootstrap.turnGuide!.lines)).toEqual([]);
      // The suffix is not a logical message: the prefix carries only blocks.
      expect(
        bootstrap.logicalMessages.some(({ markdown }) =>
          markdown.includes(turnGuideHeader(locale)),
        ),
      ).toBe(false);
    },
  );
});

describe("turn guide composition", () => {
  test.each(["en", "zh-CN"] as const)(
    "%s: empty previews have no current-player boundary",
    (locale) => {
      const compiler = new FileNativePromptCompiler({ locale });
      const preset = bindingFrom(defaultPlayPresetFilesForLocale(locale));
      for (const text of ["", "  \n"]) {
        const preview = compiler.preview(
          createMinimalFileNativePreviewInput({
            provider: "chat_completions",
            modelId: "turn-guide-model",
            contextWindowTokens: 200_000,
            maxOutputTokens: 4096,
            playerInput: text,
            playerInputPlacement: "append",
          }),
          preset,
        );
        expect(preview.initialAppend?.provider.content).toBe(text);
        expect(preview.compilation.turnGuide?.text).toBe(
          turnGuideText(locale, preview.compilation.turnGuide!.lines, false),
        );
      }
    },
  );

  const worldFrame = `format: narraeon.world-frame/v1
bindings:
  currentSituation: "@current-situation"
instructions:
  - markdown: blocks/world-style.md
    turnGuide: "  Alex never speaks first in the dorm.  "
  - turnGuide: Keep the corridor lamp lit.
  - turnGuide: ""
context:
  - slot: { kind: current_situation }
  - slot: { kind: catalog, directory: characters, maxEntries: 24 }
  - slot: { kind: additional_materials }
`;

  test("tail entries, user lines, builtin overrides and world frame lines compose in list order", () => {
    const binding = bindingFrom(
      filesWith("en", (items) =>
        items.flatMap((entry) => {
          if (entry.builtin === "play.ending")
            return [{ ...entry, turnGuide: "Custom ending line." }];
          if (entry.builtin === "play.facts")
            return [{ ...entry, turnGuide: "" }];
          if (entry.builtin === "play.output")
            return [
              entry,
              {
                id: "tail-lamp",
                kind: "tail",
                name: "Lamp",
                enabled: true,
                body: " Keep the lamp lit. ",
              },
              {
                id: "tail-off",
                kind: "tail",
                name: "Off",
                enabled: false,
                body: "Never sent.",
              },
            ];
          if (entry.kind === "world")
            return [
              {
                id: "user-mine",
                kind: "user",
                name: "Mine",
                enabled: true,
                body: "My rule.",
                turnGuide: "My line.",
              },
              {
                id: "user-plain",
                kind: "user",
                name: "Plain",
                enabled: true,
                body: "No line.",
              },
              entry,
            ];
          return [entry];
        }),
      ),
    );
    const bootstrap = compile("en", binding, worldFrame);
    const catalog = builtinPlayPrompts("en");
    const line = (id: string) => ({
      source: `preset:builtin/${id}`,
      text: catalog.find((item) => item.id === id)!.turnGuide,
    });
    expect(bootstrap.turnGuide?.lines).toEqual([
      line("play.person-second"),
      line("play.viewpoint-limited"),
      line("play.continue-stage"),
      line("play.agency-default"),
      line("play.stop-beat"),
      { source: "preset:builtin/play.ending", text: "Custom ending line." },
      line("play.output"),
      { source: "preset:prompt/tail-lamp", text: "Keep the lamp lit." },
      line("play.save-timing"),
      { source: "preset:prompt/user-mine", text: "My line." },
      {
        source: "world:control/frame.yaml#instructions[0]",
        text: "Alex never speaks first in the dorm.",
      },
      {
        source: "world:control/frame.yaml#instructions[1]",
        text: "Keep the corridor lamp lit.",
      },
    ]);
    expect(bootstrap.turnGuide?.text).toBe(
      [
        turnGuideHeader("en"),
        ...bootstrap.turnGuide!.lines.map(({ text }) => `- ${text}`),
      ].join("\n"),
    );
    // Tail entries never become prefix messages; user bodies still do.
    const sources = bootstrap.logicalMessages.flatMap(({ blocks }) =>
      blocks.map(({ source }) => source),
    );
    expect(sources).not.toContain("preset:prompt/tail-lamp");
    expect(sources).toContain("preset:prompt/user-mine");
    expect(sources).toContain("preset:prompt/user-plain");
    // The world frame's block still joins the prefix at the world placeholder.
    expect(sources).toContain("world:control/blocks/world-style.md");
  });

  test("the player's one-turn request is the last preview line from source player:turn, and only the preview carries it", () => {
    const binding = bindingFrom(filesWith("en", (items) => items));
    const input = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "turn-guide-model",
      contextWindowTokens: 200_000,
      maxOutputTokens: 4096,
      playerInput: "I nod to Alex.",
      playerInputPlacement: "append",
      locale: "en",
    });
    const compiler = new FileNativePromptCompiler({ locale: "en" });
    const plain = compiler.compilePlayCallChain(input, binding).bootstrap;
    const withNote = compiler.compilePlayCallChain(
      { ...input, turnNote: "Write the fight in short beats." },
      binding,
    ).bootstrap;
    expect(withNote.turnGuide?.lines.at(-1)).toEqual({
      source: "player:turn",
      text: "Player's request for this turn: Write the fight in short beats.",
    });
    expect(withNote.turnGuide?.text).toBe(
      turnGuideText("en", withNote.turnGuide!.lines),
    );
    expect(withNote.turnGuide?.lines.slice(0, -1)).toEqual(
      plain.turnGuide?.lines,
    );
    // The request line counts toward the soft limits like any other line.
    expect(turnGuideWarnings(withNote.turnGuide!.lines)).toEqual([]);

    // Preview shows the same suffix as the request it would send.
    const preview = compiler.preview(
      { ...input, turnNote: "Write the fight in short beats." },
      binding,
    );
    expect(preview.initialAppend?.afterPlayer?.logical).toEqual({
      kind: "runtime_notice",
      notice: "turn_guide",
      text: withNote.turnGuide!.text,
    });

    const responsesPreview = compiler.preview(
      {
        ...input,
        modelBinding: { ...input.modelBinding, provider: "openai_responses" },
        turnNote: "Write the fight in short beats.",
      },
      binding,
    );
    expect(responsesPreview.initialAppend?.afterPlayer?.logical).toMatchObject({
      text: withNote.turnGuide!.text,
      responsesInstructions: {
        fixed: turnGuideText("en", plain.turnGuide!.lines, "conditional"),
        player:
          "Player's request for this turn: Write the fight in short beats.",
      },
    });
    // With no preset or world line, the request alone still forms a suffix.
    const quiet = bindingFrom(
      filesWith("en", (items) =>
        items.map((entry) =>
          entry.kind === "builtin" && entry.builtin !== "play.model-prompt"
            ? { ...entry, turnGuide: "" }
            : entry,
        ),
      ),
    );
    const alone = compiler.compilePlayCallChain(
      { ...input, turnNote: "Keep it brief." },
      quiet,
    ).bootstrap;
    expect(alone.turnGuide?.lines).toEqual([
      {
        source: "player:turn",
        text: "Player's request for this turn: Keep it brief.",
      },
    ]);
    expect(alone.turnGuide?.text.startsWith(turnGuideHeader("en"))).toBe(true);
  });

  test("the Runtime header points to the current input, with generic continuation wording", () => {
    expect(turnGuideHeader("zh-CN")).toBe(
      "[Runtime 本轮提示]\n请回应 <本轮玩家输入> 中的内容，撰写最终正文时遵循以下要求。",
    );
    expect(turnGuideHeader("en")).toBe(
      "[Runtime turn guide]\nRespond to the content in <current_player_input>, following these requirements when writing the final prose.",
    );
  });

  test.each(["en", "zh-CN"] as const)(
    "%s: continuations use a generic header",
    (locale) => {
      expect(turnGuideHeader(locale, false)).not.toContain(
        locale === "zh-CN" ? "<本轮玩家输入>" : "<current_player_input>",
      );
    },
  );

  test("a preset without any line sends no suffix", () => {
    const binding = bindingFrom(
      filesWith("en", (items) =>
        items.map((entry) =>
          entry.kind === "builtin" && entry.builtin !== "play.model-prompt"
            ? { ...entry, turnGuide: "" }
            : entry,
        ),
      ),
    );
    expect(compile("en", binding).turnGuide).toBeUndefined();
  });

  test("multi-line tail bodies and turn-guide lines are rejected by the preset parser", () => {
    for (const edit of [
      (items: Entry[]) => [
        {
          id: "tail-bad",
          kind: "tail",
          name: "Bad",
          enabled: true,
          body: "two\nlines",
        },
        ...items,
      ],
      (items: Entry[]) =>
        items.map((entry) =>
          entry.builtin === "play.ending"
            ? { ...entry, turnGuide: "two\nlines" }
            : entry,
        ),
      (items: Entry[]) => [
        {
          id: "tail-role",
          kind: "tail",
          name: "Role",
          enabled: true,
          body: "fine",
          messageRole: "user",
        },
        ...items,
      ],
    ])
      expect(parsePlayPresetFiles(filesWith("en", edit)).kind).toBe("invalid");
  });

  test("soft limits warn without blocking compilation", () => {
    const long = "x".repeat(turnGuideLineSoftLimit + 1);
    expect(turnGuideWarnings([{ text: "fine" }, { text: long }])).toEqual([
      { kind: "line_length", index: 1 },
    ]);
    expect(
      turnGuideWarnings(
        Array.from({ length: turnGuideLinesSoftLimit + 1 }, () => ({
          text: "fine",
        })),
      ),
    ).toEqual([{ kind: "line_count" }]);
    const binding = bindingFrom(
      filesWith("en", (items) => [
        ...Array.from({ length: 4 }, (_, index) => ({
          id: `tail-${index}`,
          kind: "tail",
          name: `Tail ${index}`,
          enabled: true,
          body: index === 0 ? long : `Line ${index}`,
        })),
        ...items,
      ]),
    );
    const bootstrap = compile("en", binding);
    expect(bootstrap.turnGuide?.lines).toHaveLength(13);
    expect(turnGuideWarnings(bootstrap.turnGuide!.lines)).toEqual([
      { kind: "line_length", index: 0 },
      { kind: "line_count" },
    ]);
  });
});

describe("restructure migration", () => {
  /** Synthetic v2 behavior fixture without the one-rule blocks saved it. */
  function composedFiles(extra: Entry[] = []): Record<string, string> {
    return filesWith("en", () => [
      {
        id: "play.mechanics",
        kind: "builtin",
        builtin: "play.mechanics",
        enabled: true,
      },
      ...extra,
      {
        id: "play.style",
        kind: "builtin",
        builtin: "play.style",
        enabled: true,
        messageRole: "user",
      },
      {
        id: "play.person-second",
        kind: "builtin",
        builtin: "play.person-second",
        enabled: true,
      },
      {
        id: "play.person-first",
        kind: "builtin",
        builtin: "play.person-first",
        enabled: false,
      },
      {
        id: "play.person-third",
        kind: "builtin",
        builtin: "play.person-third",
        enabled: false,
      },
      {
        id: "play.adjudication",
        kind: "builtin",
        builtin: "play.adjudication",
        enabled: false,
      },
      {
        id: "play.narrative",
        kind: "builtin",
        builtin: "play.narrative",
        enabled: true,
      },
      {
        id: "play.continue-stage",
        kind: "builtin",
        builtin: "play.continue-stage",
        enabled: true,
      },
      {
        id: "play.continue-advance",
        kind: "builtin",
        builtin: "play.continue-advance",
        enabled: false,
      },
      {
        id: "play.state",
        kind: "builtin",
        builtin: "play.state",
        enabled: true,
      },
      {
        id: "play.tabletop",
        kind: "builtin",
        builtin: "play.tabletop",
        enabled: true,
      },
      { id: "world", kind: "world" },
    ]);
  }

  test("a frozen binding captured before the restructure still validates and compiles as its successors", () => {
    const files = composedFiles();
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    // The parser reads retired entries as the blocks that replaced them.
    expect(
      parsed.definition.playPrompts?.map(({ id }) => id).slice(0, 3),
    ).toEqual(["play.mechanics", "play.prose", "play.scene"]);
    const stale = structuredClone(parsed.definition);
    // A session stored before the restructure froze the old list verbatim.
    stale.playPrompts = playList(files) as NonNullable<
      typeof stale.playPrompts
    >;
    const binding = {
      id: "frozen",
      name: "frozen",
      revision: revisionForPlayPresetFiles(files),
      definition: stale,
      files,
      scriptsEnabled: true,
    };
    expect(isPlayPresetBinding(binding)).toBe(true);
    const sources = compile("en", binding).logicalMessages.flatMap(
      ({ blocks }) => blocks.map(({ source }) => source),
    );
    expect(sources).toContain("runtime:ordered/play.prose");
    for (const retired of Object.keys(retiredBuiltinReplacements))
      expect(sources).not.toContain(`runtime:ordered/${retired}`);
  });
});

describe("Batch 1 prompt cleanup invariants (#245)", () => {
  for (const locale of ["en", "zh-CN"] as const) {
    test(`every builtin turnGuide stays within the soft limit (${locale})`, () => {
      for (const item of builtinPlayPrompts(locale)) {
        if (item.turnGuide === undefined) continue;
        expect(turnGuideWarnings([{ text: item.turnGuide }]), item.id).toEqual(
          [],
        );
      }
    });

    test(`option-group blocks omit self-referential replacement lines and preserve ownership/C4 invariants (${locale})`, () => {
      const catalog = builtinPlayPrompts(locale);
      for (const item of catalog.filter((entry) => entry.group !== undefined)) {
        expect(item.body, item.id).not.toMatch(
          /本块启用时取代|When this block is enabled it replaces/u,
        );
      }
      const ownership = catalog.find((entry) => entry.id === "play.ownership")!;
      expect(ownership.body).not.toMatch(/玩家角色|player[- ]character/u);
      const agency = catalog.find(
        (entry) => entry.id === "play.agency-default",
      )!;
      expect(agency.body).toContain(
        locale === "zh-CN"
          ? "只将玩家明确表达的感情写入玩家角色的认知和态度"
          : "Record only feelings the player actually expresses for their character",
      );
      const saveTiming = catalog.find(
        (entry) => entry.id === "play.save-timing",
      )!;
      // Existing current-situation nodes are independent of field names and UI.
      expect(saveTiming.body).toContain(
        locale === "zh-CN"
          ? "不论字段名或是否绑定玩家视图"
          : "regardless of field names or player-view bindings",
      );
      expect(saveTiming.turnGuide).toContain(
        locale === "zh-CN" ? "当前情境已记录" : "situation/view values",
      );
    });
  }
});

test.each(["en", "zh-CN"] as const)(
  "%s common policy and every output representation stay role-neutral",
  async (locale) => {
    const { builtinAuthorPrompts } =
      await import("../../src/shared/ordered-author-prompts.ts");
    const catalog = builtinPlayPrompts(locale);
    for (const item of [...catalog, ...builtinAuthorPrompts(locale)].filter(
      (item) => item.category === "policy",
    )) {
      expect(
        [
          item.body,
          "authorSummary" in item ? item.authorSummary : undefined,
          "turnGuide" in item ? item.turnGuide : undefined,
        ].join("\n"),
        item.id,
      ).not.toMatch(/玩家角色|player[- ]character|\bprotagonist\b|\bNPCs?\b/iu);
    }
    const find = (id: string) => catalog.find((item) => item.id === id)!;
    const output = find("play.output");
    expect(output.body).toContain(
      locale === "en"
        ? "explicit direction, observation for progress, and event instructions call for advancing them"
        : "明确的导演推进、旁观推演与事件指令则按其意图推进",
    );
    expect(find("play.prose").group).toBe("format");
    expect(find("play.viewpoint-limited").group).toBe("viewpoint");
    expect(find("play.person-second").group).toBe("person");
  },
);
