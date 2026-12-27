import { describe, expect, test } from "vitest";

import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import {
  gameplayFile,
  gameplayPath,
  type Gameplay,
} from "../../src/protocol/gameplay.ts";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { resolutionToolDefinition } from "../../src/runtime/play/TabletopResolution.ts";
import {
  FileNativePromptCompiler,
  type PromptCompilation,
  type PromptPreview,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  SettingAuthoringTransaction,
  settingImprovementToolDefinitions,
} from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";
import { builtinAuthorPrompts } from "../../src/shared/ordered-author-prompts.ts";
import { builtinPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import {
  worldRevisionRuntimeContract,
  worldRevisionToolDefinitions,
} from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";

const fiction: Gameplay = { mode: "interactive-fiction" };
const d20: Gameplay = { mode: "tabletop", scheme: "d20" };
const bag: Gameplay = { mode: "tabletop", scheme: "bag" };

function compileSetting(
  gameplay: Gameplay,
  locale: AppLocale,
): PromptCompilation {
  const input = previewInputWithGameplay(gameplay, { locale });
  return new FileNativePromptCompiler({ locale }).compileSettingImprovement({
    contentPackageTitle: "Authoring awareness",
    gameplay,
    playPreset: builtinDefaultPlayPresetBinding(locale),
    modelBinding: input.modelBinding,
    tools: settingImprovementToolDefinitions(locale, gameplay),
  });
}

function compileRevision(
  gameplay: Gameplay,
  locale: AppLocale,
): PromptCompilation {
  const input = previewInputWithGameplay(gameplay, { locale });
  return new FileNativePromptCompiler({ locale }).compileWorldRevision({
    worldTitle: "Revision awareness",
    epoch: { id: "epoch-awareness", baseHead: "head-awareness" },
    gameplay,
    playPreset: builtinDefaultPlayPresetBinding(locale),
    modelBinding: input.modelBinding,
    tools: worldRevisionToolDefinitions(locale, gameplay),
  });
}

/** The gameplay block carried inside the author.target message, if any. */
function gameplayTargetBlock(
  compilation: PromptCompilation,
): string | undefined {
  const target = compilation.logicalMessages.find(
    ({ promptId }) => promptId === "author.target",
  );
  return target?.blocks.find(({ source }) => source.endsWith("/gameplay"))
    ?.markdown;
}

describe("tabletop authoring target", () => {
  test("a tabletop package states its current tools, rules and owner-only change", () => {
    const en = gameplayTargetBlock(compileSetting(d20, "en"))!;
    expect(en).toContain("# Resolution tools\n");
    expect(en).toContain("This content package uses d20.");
    expect(en).toContain("idle content-package settings");
    expect(en).toContain(
      resolutionToolDefinition("d20_check", "en").description,
    );
    expect(en).toContain("control/gameplay.json");
    expect(en).toContain("is read-only");
    expect(en).toContain("existing worlds never follow the source package");

    const zh = gameplayTargetBlock(compileSetting(bag, "zh-CN"))!;
    expect(zh).toContain("# 判定工具\n");
    expect(zh).toContain("当前内容包的判定工具为 混乱袋");
    expect(zh).toContain("内容包闲置时通过界面切换");
    expect(zh).toContain("已有世界不随源内容包变化");
    expect(zh).toContain(
      resolutionToolDefinition("bag_check", "zh-CN").description,
    );
    expect(zh).toContain("control/gameplay.json");
    expect(zh).toContain("只读");
  });

  test("a tabletop world revision states its fixed scheme and that a revision cannot change it", () => {
    const en = gameplayTargetBlock(compileRevision(bag, "en"))!;
    expect(en).toContain("# Resolution tools (fixed)");
    expect(en).toContain("The world under revision uses Chaos bag.");
    expect(en).toContain("fixed at creation");
    expect(en).toContain(
      resolutionToolDefinition("bag_check", "en").description,
    );
    expect(en).toContain("cannot change control/gameplay.json");
    expect(en).not.toContain("may be changed");

    const zh = gameplayTargetBlock(compileRevision(d20, "zh-CN"))!;
    expect(zh).toContain("# 判定工具（固定）");
    expect(zh).toContain("当前修订的世界使用 d20");
    expect(zh).toContain("判定工具在世界创建后固定");
    expect(zh).toContain("修订不能修改 control/gameplay.json");
  });

  test("fiction packages and revisions add no gameplay block to the target", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      expect(
        gameplayTargetBlock(compileSetting(fiction, locale)),
      ).toBeUndefined();
      expect(
        gameplayTargetBlock(compileRevision(fiction, locale)),
      ).toBeUndefined();
    }
  });
});

describe("setting_write_file respects the package resolution identity", () => {
  const preview = {
    compilation: { coverage: [], logicalMessages: [] },
    leakage: { status: "clean", checkedFields: [] },
  } as unknown as PromptPreview;

  for (const locale of ["en", "zh-CN"] as const)
    test(`a scheme change cannot alter the current tool contract (${locale})`, () => {
      const transaction = new SettingAuthoringTransaction({
        baseFiles: [
          ...minimalFileNativeContentScaffold(locale),
          gameplayFile({ mode: "tabletop", scheme: "d20" }),
        ],
        locale,
        preview: () => preview,
      });
      const results = transaction.execute([
        {
          id: "read-gameplay",
          name: "setting_read",
          arguments: { documents: [gameplayPath] },
        },
        {
          id: "write-gameplay",
          name: "setting_write_file",
          arguments: {
            documents: [
              {
                path: gameplayPath,
                contents: gameplayFile({ mode: "tabletop", scheme: "bag" })
                  .contents,
              },
            ],
          },
        },
      ]);
      expect(results[1]?.isError).toBe(true);
      expect(results[1]?.markdown).toContain(
        locale === "zh-CN" ? "只读" : "read-only",
      );
      expect(transaction.files()).toContainEqual(
        gameplayFile({ mode: "tabletop", scheme: "d20" }),
      );
      expect(results[1]?.markdown).not.toContain(
        resolutionToolDefinition("bag_check", locale).description,
      );
      expect(results[1]?.markdown).not.toContain(
        resolutionToolDefinition("d20_check", locale).description,
      );
    });
});

describe("chaos-bag guidance lives with the bag scheme", () => {
  const bagHeading = {
    en: "Chaos-bag contents",
    "zh-CN": "混乱袋内容",
  } as const;
  for (const locale of ["en", "zh-CN"] as const) {
    test(`bag packages and bag revisions state the default and world-documented bag (${locale})`, () => {
      const bagPackage = gameplayTargetBlock(
        compileSetting({ mode: "tabletop", scheme: "bag" }, locale),
      )!;
      const bagRevision = gameplayTargetBlock(
        compileRevision({ mode: "tabletop", scheme: "bag" }, locale),
      )!;
      for (const block of [bagPackage, bagRevision]) {
        expect(block).toContain(bagHeading[locale]);
        expect(block).toContain(locale === "zh-CN" ? "默认袋" : "Default bag");
        expect(block).toContain(
          locale === "zh-CN" ? "世界文档" : "world documents",
        );
      }
    });

    test(`non-bag tabletop schemes carry no bag guidance (${locale})`, () => {
      for (const scheme of ["d20", "d100"] as const) {
        const block = gameplayTargetBlock(
          compileSetting({ mode: "tabletop", scheme }, locale),
        )!;
        // The package may switch to bag, so the scheme list may name it; the guidance may not appear.
        expect(block).not.toContain(bagHeading[locale]);
        expect(block).not.toMatch(/默认袋|Default bag/u);
      }
    });

    test(`a rejected bag scheme write does not inject new bag guidance (${locale})`, () => {
      const transaction = new SettingAuthoringTransaction({
        baseFiles: [
          ...minimalFileNativeContentScaffold(locale),
          gameplayFile({ mode: "tabletop", scheme: "d20" }),
        ],
        locale,
        preview: () =>
          ({
            compilation: { coverage: [], logicalMessages: [] },
            leakage: { status: "clean", checkedFields: [] },
          }) as unknown as PromptPreview,
      });
      const [, write] = transaction.execute([
        {
          id: "read",
          name: "setting_read",
          arguments: { documents: [gameplayPath] },
        },
        {
          id: "write",
          name: "setting_write_file",
          arguments: {
            documents: [
              {
                path: gameplayPath,
                contents: gameplayFile({ mode: "tabletop", scheme: "bag" })
                  .contents,
              },
            ],
          },
        },
      ]);
      expect(write?.isError).toBe(true);
      expect(write?.markdown).not.toContain(bagHeading[locale]);
    });
  }

  test("builtin tabletop prompts are scheme-independent and never mention a bag", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      const play = builtinPlayPrompts(locale).find(
        ({ id }) => id === "play.tabletop",
      )!;
      const author = builtinAuthorPrompts(locale).find(
        ({ id }) => id === "author.tabletop",
      )!;
      expect(play.body).not.toMatch(/bag|混乱袋/iu);
      expect(author.body).not.toMatch(/bag|混乱袋/iu);
    }
  });

  test("a fiction world revision contract never names the gameplay file, a tabletop one does", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      expect(
        worldRevisionRuntimeContract(locale, { mode: "interactive-fiction" }),
      ).not.toContain("gameplay.json");
      expect(
        worldRevisionRuntimeContract(locale, {
          mode: "tabletop",
          scheme: "d20",
        }),
      ).toContain("gameplay.json");
    }
  });
});

test.each(["en", "zh-CN"] as const)(
  "compiled author patch fields explain grouped document operations and edit locators in %s",
  (locale) => {
    for (const [compiled, name] of [
      [compileSetting(fiction, locale), "setting_patch"],
      [compileRevision(fiction, locale), "world_revision_patch"],
    ] as const) {
      const tool = compiled.tools.find((t) => t.name === name)!;
      const schema = tool.inputSchema as {
        required: string[];
        properties: {
          documents: {
            minItems: number;
            maxItems: number;
            items: {
              required: string[];
              properties: {
                target: { description: string };
                edits: {
                  maxItems: number;
                  items: {
                    properties: Record<string, { description: string }>;
                  };
                };
              };
            };
          };
        };
      };
      expect(schema.required).toEqual(["documents"]);
      const documents = schema.properties.documents;
      expect(documents.minItems).toBe(1);
      expect(documents.maxItems).toBe(32);
      expect(documents.items.required).toEqual(["target", "edits"]);
      const { target, edits } = documents.items.properties;
      expect(edits.maxItems).toBe(32);
      expect(target.description).toMatch(
        locale === "en" ? /[a-z]/u : /[一-龥]/u,
      );
      const properties = edits.items.properties;
      for (const field of [
        "locator",
        "op",
        "value",
        "markdown",
        "title",
        "summary",
        "aliases",
      ])
        expect(properties[field]?.description).toMatch(
          locale === "en" ? /[a-z]/u : /[一-龥]/u,
        );
      expect(properties.locator?.description).toContain("[]");
      expect(properties.value?.description).toContain("append");
      expect(properties.op?.description).toContain(
        locale === "en" ? "One operation for this edit." : "本条编辑的操作。",
      );
    }
  },
);
