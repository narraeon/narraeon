import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { FileNativePlayPresetStore } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

test.each(["en", "zh-CN"] as const)(
  "%s dialogue prompt keeps named characters on pure action lines in every surface",
  async (locale) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-dialogue-prompt-"));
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
      const preset = await presets.bindApplied(
        builtinOrchestrationId("director-dialogue"),
      );
      const { compilation } = compiler.preview(input, preset);
      const format = compilation.logicalMessages
        .flatMap(({ blocks }) => blocks)
        .find(
          ({ source }) => source === "runtime:ordered/play.format-dialogue",
        );
      const author = compiler.compileSettingImprovement({
        contentPackageTitle: "Market",
        gameplay: fictionGameplay,
        modelBinding: input.modelBinding,
        tools: settingImprovementToolDefinitions(locale, fictionGameplay),
        playPreset: preset,
      });
      const example =
        locale === "zh-CN" ? "[角色名]：（动作）" : "[Speaker]: (action)";
      expect(format?.markdown).toContain(example);
      expect(
        author.logicalMessages.map(({ markdown }) => markdown).join("\n"),
      ).toContain(example);
      expect(
        compilation.turnGuide?.lines.find(
          ({ source }) => source === "preset:builtin/play.format-dialogue",
        )?.text,
      ).toContain(example);
      expect(format?.markdown).toContain(
        locale === "zh-CN" ? "[阿博]：（点头）" : "[Bo]: (nods)",
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
