import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import type { Gameplay } from "../../src/protocol/gameplay.ts";
import { builtinOrchestrationTemplates } from "../../src/shared/builtin-orchestration-templates.ts";
import {
  actionModelText,
  actionSourceGuide,
} from "../../src/shared/action-identity.ts";
import { builtinPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import {
  applyEditOperation,
  parseEditOperation,
} from "../../src/runtime/orchestration/EditorOperations.ts";
import { parsePlayPresetFiles } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

const cases = [
  ["en", "interactive-fiction-coplay", { mode: "interactive-fiction" }],
  ["zh-CN", "interactive-fiction-coplay", { mode: "interactive-fiction" }],
  ["en", "tabletop-coplay", { mode: "tabletop", scheme: "d20" }],
  ["zh-CN", "tabletop-coplay", { mode: "tabletop", scheme: "d20" }],
] as const satisfies readonly [
  AppLocale,
  keyof typeof builtinOrchestrationTemplates,
  Gameplay,
][];

// #596/#607/#609/#617/#618/#620: actual co-play prompt (including reusable media references and tools),
// tail, behavior and author projection are
// golden on both locales using the ordinary fictional and d20 world fixtures.
// #619 changes shared authoring guidance; #615 changes the document-tool contract.
// This is compiler evidence, not a claim that every model obeys the prose.
const expected: Record<string, string> = {
  "en/interactive-fiction-coplay":
    "2b5da0e118dfa288db3b3555a19c0bf56d0c6ccf2ea83aa7c858f116078c3c6f",
  "zh-CN/interactive-fiction-coplay":
    "9bd12728a521363a8920f8574cda804895de6d55dde60ebd12eea0f265065985",
  "en/tabletop-coplay":
    "b8200b058ac22df3a8dead255197f4472a8ef9b87832b521152bad2e6ef06c3a",
  "zh-CN/tabletop-coplay":
    "ef817a6d32fde355ae82bd6811d4c8107d1f28f70cb2d500d6ea8c44ca28116e",
};

test.each(cases)(
  "%s/%s co-play request and author reference preserve the compiled contract",
  (locale, key, gameplay) => {
    const files = builtinOrchestrationTemplates[key].files(locale);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const binding = {
      id: key,
      name: builtinOrchestrationTemplates[key].labels[locale],
      revision: "coplay-golden",
      files,
      definition: parsed.definition,
      scriptsEnabled: true,
    };
    const input = previewInputWithGameplay(gameplay, {
      locale,
      playerInputPlacement: "append",
    });
    input.playerInput = actionModelText("", {
      version: 1,
      locale,
      intent: "observe",
      presentation: "direct",
    });
    const compiler = new FileNativePromptCompiler({ locale });
    const preview = compiler.preview(input, binding);
    const chain = compiler.compilePlayCallChain(input, binding);
    const author = compiler.compileSettingImprovement({
      contentPackageTitle: "Co-play fixture",
      gameplay,
      playPreset: binding,
      modelBinding: input.modelBinding,
      tools: settingImprovementToolDefinitions(locale, gameplay),
    });
    expect(chain.bootstrap.playBehavior).toEqual({
      defaultIntent: "roleplay",
      showIdentitySelector: false,
      offerObserveShortcut: true,
      playerPresentation: "staged",
      textFormat: "markdown",
    });
    expect(preview.compilation.playBehavior).toEqual(
      chain.bootstrap.playBehavior,
    );
    expect(chain.bootstrap.turnGuide?.lines.length).toBeLessThanOrEqual(10);
    const digest = createHash("sha256")
      .update(
        JSON.stringify({
          preview: preview.compilation,
          initialAppend: preview.initialAppend,
          bootstrap: chain.bootstrap,
          toolUniverse: chain.toolUniverse,
          toolStrategy: chain.toolStrategy,
          followups: chain.followups,
          author,
        }),
      )
      .digest("hex");
    expect(digest).toBe(expected[locale + "/" + key]);
  },
);

test.each(["en", "zh-CN"] as const)(
  "%s empty observation does not override the selected stopping rule",
  (locale) => {
    const key = "interactive-fiction-coplay";
    const files = builtinOrchestrationTemplates[key].files(locale);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const input = previewInputWithGameplay(
      { mode: "interactive-fiction" },
      {
        locale,
        playerInputPlacement: "append",
      },
    );
    input.playerInput = actionModelText("", {
      version: 1,
      locale,
      intent: "observe",
      presentation: "staged",
    });
    const compiler = new FileNativePromptCompiler({ locale });
    const stops = [
      "play.stop-beat",
      "play.stop-scene",
      "play.stop-dialogue",
    ] as const;
    for (const stop of stops) {
      const binding = {
        id: key,
        name: builtinOrchestrationTemplates[key].labels[locale],
        revision: "neutral-observation",
        files,
        definition: {
          ...parsed.definition,
          playPrompts: parsed.definition.playPrompts!.map((entry) =>
            entry.kind === "builtin" && entry.builtin.startsWith("play.stop-")
              ? { ...entry, enabled: entry.builtin === stop }
              : entry,
          ),
        },
        scriptsEnabled: true,
      };
      const preview = compiler.preview(input, binding);
      const blocks = preview.compilation.logicalMessages.flatMap(
        ({ blocks }) => blocks,
      );
      expect(
        blocks
          .filter(({ source }) =>
            source.startsWith("runtime:ordered/play.stop-"),
          )
          .map(({ source }) => source),
      ).toEqual(["runtime:ordered/" + stop]);
      expect(
        preview.compilation.turnGuide?.lines
          .filter(({ source }) =>
            source.startsWith("preset:builtin/play.stop-"),
          )
          .map(({ source }) => source),
      ).toEqual(["preset:builtin/" + stop]);
      expect(preview.initialAppend?.logical.text).toBe(
        locale === "zh-CN"
          ? "[行动身份：旁观推演]\n推进当前局面。"
          : "[Action identity: Observe]\nAdvance the current situation.",
      );
      expect(preview.initialAppend?.provider.content).toContain(
        input.playerInput,
      );
      expect(preview.initialAppend?.provider.content).not.toMatch(
        /推演一拍。|Advance one beat\./u,
      );
      expect(
        blocks.find(
          ({ source }) => source === "runtime:ordered/play.agency-open",
        )?.markdown,
      ).toContain(
        locale === "zh-CN"
          ? "以下约定适用于玩家亲自扮演或普通续写。"
          : "These rules govern active roleplay and ordinary continuation.",
      );
    }
  },
);

test.each(cases)(
  "%s/%s explicit one-turn observation is independent of ordinary agency and tool identity",
  (locale, key, gameplay) => {
    const zh = locale === "zh-CN";
    const files = builtinOrchestrationTemplates[key].files(locale);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const catalog = builtinPlayPrompts(locale);
    const compiler = new FileNativePromptCompiler({ locale });
    const input = previewInputWithGameplay(gameplay, {
      locale,
      playerInputPlacement: "append",
    });
    const observe = {
      version: 1,
      locale,
      intent: "observe",
      presentation: "staged",
    } as const;
    const source = actionSourceGuide(observe);
    expect(source).toContain(
      zh
        ? "玩家把本轮演出交给主持"
        : "The player delegates this turn’s performance to the host",
    );
    expect(source).toContain(
      zh
        ? "通常由玩家扮演的角色（如有）的行动与决定"
        : "the actions and decisions of the character normally played by the player, if there is one",
    );
    expect(source).toContain(
      zh
        ? "本轮明确的要求与保留的决定"
        : "explicit requests and reserved decisions for this turn",
    );
    expect(source).toContain(
      zh ? "停笔位置是上限" : "stopping point is an upper bound",
    );
    const ordinary = { ...observe, intent: "roleplay" } as const;
    expect(actionSourceGuide(ordinary)).not.toContain(
      zh ? "本轮演出交给主持" : "delegates this turn",
    );
    const scope = zh
      ? "亲自扮演或普通续写"
      : /roleplay.*ordinary continuation/iu;
    const resolution = catalog.find(({ id }) => id === "play.tabletop")!;
    expect(resolution.body).toContain(
      zh
        ? "针对已选择且实际尝试的行动作判定"
        : "Resolve the action actually chosen and attempted.",
    );
    for (const text of [
      resolution.body,
      resolution.authorSummary!,
      resolution.turnGuide!,
    ])
      expect(text).not.toMatch(
        /不能替玩家选方案|不替他选方案|新关键选择交回玩家|the player chooses|Key choices: player|do not choose a consequential approach/u,
      );

    const agencyIds = [
      "play.agency-default",
      "play.agency-strict",
      "play.agency-open",
    ] as const;
    for (const id of agencyIds) {
      const selected = catalog.find((block) => block.id === id)!;
      expect(selected.body).toContain(
        zh
          ? "以下约定适用于玩家亲自扮演或普通续写。"
          : "These rules govern active roleplay and ordinary continuation.",
      );
      for (const text of [
        selected.body,
        selected.authorSummary!,
        selected.turnGuide!,
      ]) {
        if (typeof scope === "string") expect(text).toContain(scope);
        else expect(text).toMatch(scope);
        expect(text).not.toContain(
          zh
            ? "旁观推演也不代作"
            : "observation without new character action cannot add",
        );
      }
      const entries = parsed.definition.playPrompts!.map((entry) =>
        entry.kind === "builtin" && entry.builtin.startsWith("play.agency-")
          ? { ...entry, enabled: entry.builtin === id }
          : { ...entry },
      );
      const binding = {
        id: key,
        name: builtinOrchestrationTemplates[key].labels[locale],
        revision: "whole-turn-observe",
        files,
        definition: { ...parsed.definition, playPrompts: entries },
        scriptsEnabled: true,
      };
      input.playerInput = actionModelText(
        zh ? "到需要我决定为止。" : "Until I need to decide.",
        observe,
      );
      const preview = compiler.preview(input, binding);
      const blocks = preview.compilation.logicalMessages.flatMap(
        ({ blocks }) => blocks,
      );
      expect(
        blocks
          .filter(({ source }) =>
            source.startsWith("runtime:ordered/play.agency-"),
          )
          .map(({ source }) => source),
      ).toEqual(["runtime:ordered/" + id]);
      expect(
        blocks.find(({ source }) => source === "runtime:ordered/" + id)
          ?.markdown,
      ).toContain(selected.body.trim());
      expect(preview.compilation.turnGuide?.lines).toContainEqual(
        expect.objectContaining({
          source: "preset:builtin/" + id,
          text: selected.turnGuide,
        }),
      );
      expect(preview.initialAppend?.provider.content).toContain(
        input.playerInput,
      );
      expect(preview.compilation.playBehavior?.offerObserveShortcut).toBe(
        id === "play.agency-open",
      );
      const author = compiler.compileSettingImprovement({
        gameplay,
        contentPackageTitle: "Whole-turn fixture",
        playPreset: binding,
        modelBinding: input.modelBinding,
        tools: settingImprovementToolDefinitions(locale, gameplay),
      });
      expect(
        author.logicalMessages.map(({ markdown }) => markdown).join("\n"),
      ).toContain(selected.authorSummary);
      // The existing clone/group operation retains the newly scoped text without adding a mode.
      applyEditOperation({
        entries,
        operation: parseEditOperation({
          operationId: "scope-clone",
          op: "replace_builtin",
          entryId: id,
          newEntryId: "custom-scoped-agency",
          name: "Scoped clone",
          body:
            selected.body +
            (zh ? "\n语言贴合人物。" : "\nKeep the character's voice."),
        }),
        catalog,
        surface: "playPrompts",
        wasRead: () => true,
      });
      const cloned = compiler.preview(input, binding).compilation;
      expect(cloned.playBehavior).toEqual(preview.compilation.playBehavior);
      const cloneBlocks = cloned.logicalMessages.flatMap(
        ({ blocks }) => blocks,
      );
      expect(
        cloneBlocks.find(
          ({ source }) => source === "preset:prompt/custom-scoped-agency",
        )?.markdown,
      ).toContain(selected.body.trim());
      expect(
        cloneBlocks.some(({ source }) => source === "runtime:ordered/" + id),
      ).toBe(false);
    }
  },
);
