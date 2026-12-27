import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { orchestrationManifest } from "../../src/shared/application-preset-files.ts";
import { fictionGameplay, type Gameplay } from "../../src/protocol/gameplay.ts";
import {
  builtinOrchestrationId,
  builtinOrchestrationKeys,
  type BuiltinOrchestrationKey,
} from "../../src/shared/builtin-orchestration-templates.ts";
import {
  builtinPlayPrompts,
  type PromptGroup,
} from "../../src/shared/ordered-play-prompts.ts";
import {
  FileNativePlayPresetStore,
  builtinDefaultPlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

const newIds = [
  "play.person-ensemble",
  "play.agency-director",
  "play.ooc-buffer",
  "play.continue-director",
  "play.viewpoint-omniscient",
  "play.format-dialogue",
  "play.stop-ensemble",
  "play.stop-dialogue",
  "play.host-tabletop",
];
const expected = {
  "interactive-fiction": [
    "play.person-second",
    "play.continue-stage",
    "play.agency-default",
    "play.stop-beat",
    "play.viewpoint-limited",
    "play.prose",
  ],
  "interactive-fiction-coplay": [
    "play.person-second",
    "play.continue-stage",
    "play.agency-open",
    "play.stop-beat",
    "play.viewpoint-limited",
    "play.prose",
  ],
  "tabletop-coplay": [
    "play.person-second",
    "play.continue-stage",
    "play.agency-open",
    "play.stop-beat",
    "play.viewpoint-limited",
    "play.prose",
  ],
  "tabletop-host": [
    "play.person-second",
    "play.continue-stage",
    "play.agency-default",
    "play.stop-beat",
    "play.viewpoint-limited",
    "play.prose",
  ],
  "director-sandbox": [
    "play.person-ensemble",
    "play.continue-director",
    "play.agency-director",
    "play.stop-ensemble",
    "play.viewpoint-omniscient",
    "play.prose",
  ],
  "dialogue-roleplay": [
    "play.person-second",
    "play.continue-advance",
    "play.agency-strict",
    "play.stop-dialogue",
    "play.viewpoint-limited",
    "play.format-dialogue",
  ],
  "director-dialogue": [
    "play.person-ensemble",
    "play.continue-director",
    "play.agency-director",
    "play.stop-dialogue",
    "play.viewpoint-omniscient",
    "play.format-dialogue",
  ],
} satisfies Record<BuiltinOrchestrationKey, string[]>;
const gameplays: Gameplay[] = [
  fictionGameplay,
  { mode: "tabletop", scheme: "d20" },
  { mode: "tabletop", scheme: "d100" },
  { mode: "tabletop", scheme: "bag" },
];
const groupNames = new Set<PromptGroup>([
  "person",
  "continue",
  "agency",
  "stop",
  "viewpoint",
  "format",
]);
const bytes = (
  compilation: ReturnType<
    FileNativePromptCompiler["compileSettingImprovement"]
  >,
) =>
  Buffer.byteLength(
    compilation.logicalMessages.map(({ markdown }) => markdown).join("\n"),
    "utf8",
  );

test.each(["en", "zh-CN"] as const)(
  "%s new prompt choices are opt-in and complete at all three injection surfaces",
  (locale) => {
    const catalog = builtinPlayPrompts(locale);
    const def = builtinDefaultPlayPresetBinding(locale);
    for (const id of newIds) {
      const block = catalog.find((e) => e.id === id)!;
      expect(block, id).toBeDefined();
      expect(block.body.trim().length, id).toBeGreaterThan(0);
      expect(block.authorSummary?.trim().length, id).toBeGreaterThan(0);
      expect(Buffer.byteLength(block.authorSummary!, "utf8"), id).toBeLessThan(
        Buffer.byteLength(block.body, "utf8"),
      );
      expect(block.turnGuide?.trim().length, id).toBeGreaterThan(0);
      expect([...block.turnGuide!].length, id).toBeLessThanOrEqual(120);
      const selected = def.definition.playPrompts!.find((e) => e.id === id);
      if (
        [
          "play.person-ensemble",
          "play.continue-director",
          "play.agency-director",
          "play.ooc-buffer",
          "play.stop-ensemble",
          "play.host-tabletop",
        ].includes(id)
      )
        expect(selected, id).toBeUndefined();
      else expect(selected, id).toMatchObject({ enabled: false });
    }
  },
);

test.each(["en", "zh-CN"] as const)(
  "%s official presets compile the intended groups and stable world mechanic tools within the byte budget",
  async (locale) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-557-template-"));
    try {
      const catalog = builtinPlayPrompts(locale);
      const presets = new FileNativePlayPresetStore(root, {
        locale: () => locale,
      });
      await presets.initialize();
      const compiler = new FileNativePromptCompiler({ locale });
      expect([...builtinOrchestrationKeys].sort()).toEqual(
        Object.keys(expected).sort(),
      );
      for (const gameplay of gameplays) {
        const input = previewInputWithGameplay(gameplay, {
          locale,
          playerInputPlacement: "append",
        });
        const base = builtinDefaultPlayPresetBinding(locale);
        const baseline = compiler.preview(input, base).compilation;
        const authorInput = {
          contentPackageTitle: "Market",
          gameplay,
          modelBinding: input.modelBinding,
          tools: settingImprovementToolDefinitions(locale, gameplay),
        };
        const baselineAuthor = compiler.compileSettingImprovement({
          ...authorInput,
          playPreset: base,
        });
        for (const key of builtinOrchestrationKeys) {
          const preset = await presets.bindApplied(builtinOrchestrationId(key));
          const directAndCoplayLabels = {
            "interactive-fiction":
              locale === "zh-CN"
                ? "角色扮演 · 亲自扮演"
                : "Roleplay · Direct play",
            "interactive-fiction-coplay":
              locale === "zh-CN" ? "角色扮演 · 托管推演" : "Roleplay · Co-play",
            "tabletop-host":
              locale === "zh-CN"
                ? "跑团主持 · 亲自扮演"
                : "Tabletop host · Direct play",
            "tabletop-coplay":
              locale === "zh-CN"
                ? "跑团主持 · 托管推演"
                : "Tabletop host · Co-play",
          } as const;
          if (key in directAndCoplayLabels) {
            expect(preset.name).toBe(
              directAndCoplayLabels[key as keyof typeof directAndCoplayLabels],
            );
            expect(parse(preset.files[orchestrationManifest]!)).toMatchObject({
              name: preset.name,
            });
          }
          expect(
            preset.definition.playPrompts!.some(
              ({ id }) => id === "play.ooc-buffer",
            ),
            key,
          ).toBe(key.startsWith("director-"));
          const actual = preset.definition
            .playPrompts!.filter(
              (e) =>
                e.kind === "builtin" &&
                e.enabled &&
                groupNames.has(catalog.find((b) => b.id === e.builtin)!.group!),
            )
            .map((e) => e.id);
          expect(actual.sort(), key).toEqual([...expected[key]].sort());
          const preview = compiler.preview(input, preset);
          const compilation = preview.compilation;
          const blocks = compilation.logicalMessages.flatMap((m) => m.blocks);
          if (locale === "en" && expected[key].includes("play.person-ensemble"))
            expect(
              blocks.find(
                (b) => b.source === "runtime:ordered/play.person-ensemble",
              )?.markdown,
            ).toContain("# Person: ensemble third person");
          if (locale === "en" && expected[key].includes("play.format-dialogue"))
            expect(
              blocks.find(
                (b) => b.source === "runtime:ordered/play.format-dialogue",
              )?.markdown,
            ).toContain("# Format: dialogue drama");
          expect(
            blocks.map((b) => b.source),
            key,
          ).toEqual(
            expect.arrayContaining(
              expected[key].map((id) => "runtime:ordered/" + id),
            ),
          );
          const isDirector =
            key === "director-sandbox" || key === "director-dialogue";
          expect(
            blocks.some(
              (b) => b.source === "runtime:ordered/play.agency-director",
            ),
            key,
          ).toBe(isDirector);
          expect(
            blocks.some(
              (b) => b.source === "runtime:ordered/play.agency-default",
            ),
            key,
          ).toBe(key === "interactive-fiction" || key === "tabletop-host");
          expect(
            blocks.some(
              (b) => b.source === "runtime:ordered/play.agency-strict",
            ),
            key,
          ).toBe(key === "dialogue-roleplay");
          expect(
            blocks.some(
              (b) => b.source === "runtime:ordered/play.host-tabletop",
            ),
            key,
          ).toBe(key === "tabletop-host" || key === "tabletop-coplay");
          expect(compilation.turnGuide!.lines.length, key).toBeLessThanOrEqual(
            10,
          );
          const coplay =
            key === "interactive-fiction-coplay" || key === "tabletop-coplay";
          expect(compilation.playBehavior, key).toMatchObject({
            defaultIntent: isDirector ? "observe" : "roleplay",
            showIdentitySelector: isDirector,
            offerObserveShortcut: coplay,
          });
          expect(
            blocks.some((b) => b.source === "runtime:ordered/play.agency-open"),
            key,
          ).toBe(coplay);
          if (coplay) {
            const agency = catalog.find((b) => b.id === "play.agency-open")!;
            expect(agency.offerObserveShortcut).toBe(true);
            expect(agency.body).toContain(
              locale === "zh-CN"
                ? "以下约定适用于玩家亲自扮演或普通续写。"
                : "These rules govern active roleplay and ordinary continuation.",
            );
            expect(agency.turnGuide).toContain(
              locale === "zh-CN" ? "交回玩家" : "hand back",
            );
            expect(compilation.turnGuide!.lines).toContainEqual(
              expect.objectContaining({
                source: "preset:builtin/play.agency-open",
                text: agency.turnGuide,
              }),
            );
          }
          expect(
            blocks.some((b) => b.source === "runtime:ordered/play.ending"),
            key,
          ).toBe(true);
          expect(compilation.tools, key).toEqual(baseline.tools);
          const rules = blocks.find(
            (b) => b.source === "runtime:world-placeholder/gameplay",
          );
          expect(rules, key).toEqual(
            baseline.logicalMessages
              .flatMap((m) => m.blocks)
              .find((b) => b.source === "runtime:world-placeholder/gameplay"),
          );
          const author = compiler.compileSettingImprovement({
            ...authorInput,
            playPreset: preset,
          });
          const authorText = author.logicalMessages
            .map((m) => m.markdown)
            .join("\n");
          for (const id of [
            ...newIds,
            "play.continue-stage",
            "play.continue-advance",
            "play.agency-strict",
          ]) {
            const block = catalog.find((e) => e.id === id)!;
            const enabled = blocks.some(
              (b) => b.source === "runtime:ordered/" + id,
            );
            expect(
              authorText.includes(block.authorSummary!),
              key + " " + id,
            ).toBe(enabled);
            expect(
              compilation.turnGuide?.lines.some(
                (line) =>
                  line.source === "preset:builtin/" + id &&
                  line.text === block.turnGuide,
              ),
              key + " " + id,
            ).toBe(enabled);
          }
          expect(authorText).toContain(
            locale === "zh-CN"
              ? "按作者定义的展示语义"
              : "respects author-defined display semantics",
          );
          // Same fixture and locale as #558; measures real compiled UTF-8 bytes, not estimated tokens.
          // A chosen mode swaps existing choice bodies; the extra optional tabletop hosting body
          // and compact tail may add modest bytes, bounded for first-party combinations.
          expect(bytes(compilation), key).toBeLessThanOrEqual(
            bytes(baseline) + 1000,
          );
          expect(
            Buffer.byteLength(compilation.turnGuide?.text ?? ""),
            key,
          ).toBeLessThanOrEqual(
            Buffer.byteLength(baseline.turnGuide?.text ?? "") + 240,
          );
          expect(bytes(author), key).toBeLessThanOrEqual(
            bytes(baselineAuthor) + 400,
          );
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test.each(["en", "zh-CN"] as const)(
  "%s director distinguishes event, intervention and explicit character control; optional characterization buffering reaches the real compiler only when enabled",
  async (locale) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-557-ooc-"));
    try {
      const presets = new FileNativePlayPresetStore(root, {
        locale: () => locale,
      });
      await presets.initialize();
      const compiler = new FileNativePromptCompiler({ locale });
      const input = previewInputWithGameplay(fictionGameplay, {
        locale,
        playerInputPlacement: "append",
      });
      const templateId = builtinOrchestrationId("director-sandbox");
      const baseline = compiler.preview(
        input,
        await presets.bindApplied(templateId),
      ).compilation;
      const blocks = (compilation: typeof baseline) =>
        compilation.logicalMessages.flatMap((m) => m.blocks);
      const director = blocks(baseline).find(
        (b) => b.source === "runtime:ordered/play.agency-director",
      )!;
      for (const principle of locale === "en"
        ? [
            "External events",
            "Directing a character",
            "Temporary takeover",
            "natural consequences",
          ]
        : ["外部事件", "导演干预", "临时接管", "自然反馈"]) {
        expect(director.markdown).toContain(principle);
      }
      expect(director.markdown).toContain(
        locale === "en"
          ? "Do not invent consequential decisions the player has not expressed for the character under their control."
          : "不替玩家为接管角色补作未表达的关键决定",
      );
      const continuation = builtinPlayPrompts(locale).find(
        (b) => b.id === "play.continue-director",
      )!;
      expect(continuation.authorSummary).toContain(
        locale === "en" ? "direction" : "导演干预",
      );
      expect(continuation.turnGuide).toContain(
        locale === "en" ? "direction" : "导演干预",
      );
      expect(baseline.turnGuide?.lines).toContainEqual(
        expect.objectContaining({
          source: "preset:builtin/play.continue-director",
          text: continuation.turnGuide,
        }),
      );
      expect(
        blocks(baseline).some(
          (b) => b.source === "runtime:ordered/play.ooc-buffer",
        ),
      ).toBe(false);

      const copied = (await presets.copy(templateId)).preset;
      const structure = copied.structure!;
      const optional = structure.playPrompts!.find(
        (entry) =>
          entry.kind === "builtin" && entry.builtin === "play.ooc-buffer",
      )!;
      expect(optional).toMatchObject({ enabled: false });
      if (optional.kind !== "builtin")
        throw new Error("Missing optional buffering builtin");
      optional.enabled = true;
      await presets.save({
        presetId: copied.id,
        name: copied.name,
        files: copied.files,
        structure,
      });
      await presets.apply(copied.id);
      const selected = await presets.bindApplied(copied.id);
      const enabled = compiler.preview(input, selected).compilation;
      const ooc = builtinPlayPrompts(locale).find(
        (b) => b.id === "play.ooc-buffer",
      )!;
      expect(ooc.name).toBe(
        locale === "zh-CN"
          ? "严重违背人设缓冲"
          : "Serious characterization conflict: pause or decline",
      );
      expect(
        [ooc.body, ooc.authorSummary, ooc.turnGuide].join("\n"),
      ).not.toMatch(/\bOOC\b/u);
      expect(
        blocks(enabled).find(
          (b) => b.source === "runtime:ordered/play.ooc-buffer",
        )?.markdown,
      ).toContain(ooc.body.trim());
      expect(enabled.turnGuide?.lines).toContainEqual(
        expect.objectContaining({
          source: "preset:builtin/play.ooc-buffer",
          text: ooc.turnGuide,
        }),
      );
      expect(enabled.tools).toEqual(baseline.tools);
      expect(
        blocks(enabled).filter(
          (b) =>
            b.source.startsWith("runtime:ordered/") &&
            b.source !== "runtime:ordered/play.ooc-buffer",
        ),
      ).toEqual(
        blocks(baseline).filter((b) => b.source.startsWith("runtime:ordered/")),
      );
      const author = compiler.compileSettingImprovement({
        contentPackageTitle: "Market",
        gameplay: fictionGameplay,
        modelBinding: input.modelBinding,
        tools: settingImprovementToolDefinitions(locale, fictionGameplay),
        playPreset: selected,
      });
      const authorText = author.logicalMessages
        .map((m) => m.markdown)
        .join("\n");
      expect(authorText).toContain(ooc.authorSummary);
      expect(authorText).toContain(continuation.authorSummary);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
