import { expect, test } from "vitest";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { continuationNotice } from "../../src/runtime/play/PlayContinuity.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";
import type { Gameplay } from "../../src/protocol/gameplay.ts";

// Measured on the same synthetic fixture at main bf1da592 before #558.
// UTF-8 bytes, not provider-token counts or real-model behavior measurements.
// #609 introduces new visible-rendering capabilities. Reserve a fixed small
// additive allowance for their bilingual instructions and examples rather than
// a percentage increase to the whole older prompt. Measured additional legacy
// budget use on this fixture: 1,352 B (EN), 1,095 B (ZH).
test.each([
  {
    locale: "en",
    mode: "interactive-fiction",
    play: 22922,
    tail: 1070,
    author: 14044,
    continuation: 545,
  },
  {
    locale: "en",
    mode: "tabletop",
    play: 28974,
    tail: 1191,
    author: 18364,
    continuation: 545,
  },
  {
    locale: "zh-CN",
    mode: "interactive-fiction",
    play: 20780,
    tail: 1365,
    author: 11595,
    continuation: 471,
  },
  {
    locale: "zh-CN",
    mode: "tabletop",
    play: 26186,
    tail: 1452,
    author: 15442,
    continuation: 471,
  },
] as const)(
  "$locale/$mode default composition preserves prompt budget",
  (before) => {
    const { locale, mode } = before;
    const gameplay: Gameplay =
      mode === "tabletop" ? { mode, scheme: "d20" } : { mode };
    const compiler = new FileNativePromptCompiler({ locale });
    const preset = builtinDefaultPlayPresetBinding(locale);
    const input = previewInputWithGameplay(gameplay, {
      locale,
      playerInputPlacement: "append",
    });
    const play = compiler.compilePlayCallChain(input, preset).bootstrap;
    const author = compiler.compileSettingImprovement({
      gameplay,
      playPreset: preset,
      modelBinding: input.modelBinding,
      tools: settingImprovementToolDefinitions(locale, gameplay),
      contentPackageTitle: "Fixture",
    });
    const bytes = (c: typeof play) =>
      Buffer.byteLength(
        c.logicalMessages.map(({ markdown }) => markdown).join("\n"),
      );
    expect(
      bytes(play) + Buffer.byteLength(play.turnGuide?.text ?? ""),
    ).toBeLessThanOrEqual(
      before.play + before.tail + (locale === "en" ? 1500 : 1250),
    );
    expect(bytes(author)).toBeLessThanOrEqual(before.author * 1.05);
    expect(
      Buffer.byteLength(continuationNotice(locale).text),
    ).toBeLessThanOrEqual(before.continuation);
    expect(play.turnGuide?.lines).toHaveLength(mode === "tabletop" ? 10 : 9);
  },
);
