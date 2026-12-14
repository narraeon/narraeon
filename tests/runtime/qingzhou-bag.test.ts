import { expect, test } from "vitest";
import { appLocales } from "../../src/protocol/appPreferences.ts";
import { inspectContentPackageCurrentTree } from "../../src/runtime/content/FileNativeContentTree.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { sampleContentPackageForLocale } from "../../src/shared/sample-packages/index.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

test.each(appLocales)(
  "Qingzhou bag examples leave other consequential risks open (%s)",
  (locale) => {
    const { files } = sampleContentPackageForLocale(locale, "qingzhou-tales");
    const { worldDocumentSnapshot } = inspectContentPackageCurrentTree(files);
    const input = previewInputWithGameplay(
      { mode: "tabletop", scheme: "bag" },
      { locale },
    );
    input.world.documentSnapshot = worldDocumentSnapshot;
    const { bootstrap } = new FileNativePromptCompiler({
      locale,
    }).compilePlayCallChain(input, builtinDefaultPlayPresetBinding(locale));
    const body = bootstrap.logicalMessages
      .flatMap((m) => m.blocks.map((b) => b.markdown))
      .join("\n");
    const guidance = files.find(
      (f) => f.path === "control/blocks/world.md",
    )!.contents;
    const zh = locale === "zh-CN";
    const tail = bootstrap.turnGuide?.text ?? "";
    for (const text of [guidance, body, tail]) {
      expect(text).not.toMatch(/只在夜探荒寺|draw only when venturing/i);
    }
    for (const text of [guidance, body]) {
      expect(text).toContain(
        zh
          ? "成败难料且有实际后果"
          : "outcome is uncertain and the stakes are real",
      );
      expect(text).toContain(zh ? "只是例子" : "are just examples");
      expect(text).toContain(zh ? "喝茶闲谈" : "ordinary conversation");
      expect(text).toContain(
        zh ? "毫无风险的举动也不抽签" : "risk-free actions without a draw",
      );
    }
    expect(tail).toContain(
      zh
        ? "先调用判定工具并完整兑现回执"
        : "call the resolution tool first and honor its receipt fully",
    );
  },
);
