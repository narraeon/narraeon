import { expect, test } from "vitest";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { builtinOrchestrationTemplates } from "../../src/shared/builtin-orchestration-templates.ts";
import { storyVisualGuidance } from "../../src/shared/story-visual-guidance.ts";
import { storyVisualSections } from "../../src/shared/story-visual-blocks.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { parsePlayPresetFiles } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

test.each([
  ["en", "interactive-fiction"],
  ["zh-CN", "interactive-fiction"],
  ["en", "dialogue-roleplay"],
  ["zh-CN", "dialogue-roleplay"],
] as const)(
  "%s %s actual prompt explains the two visual block kinds and planned images, without changing ordinary format",
  (locale, key) => {
    const files = builtinOrchestrationTemplates[key].files(locale);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const binding = {
      id: key,
      name: key,
      revision: "visual-prompt",
      files,
      definition: parsed.definition,
      scriptsEnabled: true,
    };
    const input = previewInputWithGameplay(fictionGameplay, {
      locale,
      playerInputPlacement: "append",
    });
    const compiler = new FileNativePromptCompiler({ locale });
    const { bootstrap } = compiler.compilePlayCallChain(input, binding);
    const guidance = storyVisualGuidance(locale);
    const relevant = bootstrap.logicalMessages.flatMap(({ blocks }) => blocks);
    expect(
      relevant.filter(({ markdown }) => markdown.includes(guidance)),
    ).toHaveLength(1);
    const sections = storyVisualSections(guidance).filter(
      (section) => section.kind !== "text",
    );
    expect(sections.map(({ kind }) => kind)).toEqual(["image", "richtext"]);
    const wire = JSON.stringify(compiler.preview(input, binding));
    expect(wire).not.toContain("image-proposal");
    expect(wire).toContain("media_propose");
    expect(
      bootstrap.tools.filter(({ name }) => name === "media_propose"),
    ).toHaveLength(1);
    expect(wire).toContain("richtext");
    const format = relevant.find(
      ({ source }) =>
        source ===
        "runtime:ordered/play." +
          (key === "interactive-fiction" ? "prose" : "format-dialogue"),
    );
    expect(format?.markdown.toLowerCase()).toContain(
      locale === "en" ? "ordinary" : "普通",
    );
    const author = compiler.compileSettingImprovement({
      contentPackageTitle: "Visual fixture",
      gameplay: fictionGameplay,
      playPreset: binding,
      modelBinding: input.modelBinding,
      tools: settingImprovementToolDefinitions(locale, fictionGameplay),
    });
    expect(
      author.logicalMessages.map(({ markdown }) => markdown).join("\n"),
    ).not.toContain(guidance);
  },
);
