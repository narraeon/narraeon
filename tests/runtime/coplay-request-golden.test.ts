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
    "14c55a1e3352f858a37407ae244a8510639292fd25e7a8949eb321f1f17e6d84",
  "zh-CN/interactive-fiction-coplay":
    "203f675fb95a740fa88ee3cf9c38447745c34c9fbc1f1967ee68bd665128140e",
  "en/tabletop-coplay":
    "a0641da8d88dc2d0312bd3dfb3d6568f0367385ccb7c3eda9c47f8ed6ad15926",
  "zh-CN/tabletop-coplay":
    "04e182e588cbf2f9eabcfa533c0555ab0d28cc7fec77d870dd71d68e9d998ebf",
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
