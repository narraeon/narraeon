import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import type { Gameplay } from "../../src/protocol/gameplay.ts";
import { builtinOrchestrationTemplates } from "../../src/shared/builtin-orchestration-templates.ts";
import { actionModelText } from "../../src/shared/action-identity.ts";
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

// #596: the actual co-play prompt, tail, behavior and author projection are
// golden on both locales using the ordinary fictional and d20 world fixtures.
// This is compiler evidence, not a claim that every model obeys the prose.
const expected: Record<string, string> = {
  "en/interactive-fiction-coplay":
    "8c4bd1e78c462e23f05fe782dc0f31fbe21cbf5010ac98393d4169351260c500",
  "zh-CN/interactive-fiction-coplay":
    "9f830a53a690cfc4e671764a3c9f68bf8f858729cac51a4d0818ba758bb3dd92",
  "en/tabletop-coplay":
    "78ed9d06b6d63f029995093bddd6e3f3e95c5848c57d8c08094b611887bc2a76",
  "zh-CN/tabletop-coplay":
    "6f9b3ee667f7519a191207e59831f3170ddee4510d9d39f8981435ff68f3fad3",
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
          ? "世界设定中由玩家扮演的角色"
          : "the character played by the player in the world setting",
      );
    }
  },
);
