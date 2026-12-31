import { legacyDefaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";
import { rm } from "node:fs/promises";

import { afterEach, describe, expect, test } from "vitest";

import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { inspectContentPackageCurrentTree } from "../../src/runtime/content/FileNativeContentTree.ts";
import {
  builtinDefaultPlayPresetBinding as orderedDefaultPlayPresetBinding,
  parsePlayPresetFiles,
  presetHostBinding,
  validatePlayPresetFiles,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { defaultPresetHostFiles } from "../../src/shared/default-preset-host.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { firstPartyActionChoicesPresetFiles } from "../../src/shared/first-party-action-choices.ts";
import { defaultNarrationPrompt } from "../../src/shared/default-play-prompts.ts";
import { authoringMechanics } from "../../src/shared/ordered-author-prompts.ts";
import {
  defaultSettingImprovementPrompt,
  defaultSettingImprovementPromptEn,
  defaultSettingImprovementPromptForLocale,
  defaultSettingImprovementPromptPath,
  defaultSettingImprovementPromptZhCN,
  revisionSettingImprovementPromptForLocale,
} from "../../src/shared/default-setting-improvement-prompt.ts";
import { firstPartyGenericPanelsPresetFiles } from "../../src/shared/first-party-generic-panels.ts";
import { firstPartyStatusPanelPresetFiles } from "../support/legacyStatusPanelFiles.ts";

// Released v1 fixtures retain their original compiler path for historical recovery.
const defaultPlayPresetFiles = legacyDefaultPlayPresetFilesForLocale("en");
function builtinDefaultPlayPresetBinding(locale: "en" | "zh-CN" = "en") {
  const files = legacyDefaultPlayPresetFilesForLocale(locale);
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id: "legacy-default",
    name: "Legacy default",
    revision: "legacy-v1",
    files,
    definition: parsed.definition,
    scriptsEnabled: true,
  };
}

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("旧格式默认提示词职责", () => {
  test("旧默认正文保持已发布语义，第一方模板引用当前应用目录", () => {
    expect(defaultPlayPresetFiles["prompts/narrate.md"]).toBe(
      defaultNarrationPrompt,
    );
    expect(defaultPlayPresetFiles[defaultSettingImprovementPromptPath]).toBe(
      defaultSettingImprovementPrompt,
    );
    for (const files of [
      firstPartyActionChoicesPresetFiles,
      firstPartyGenericPanelsPresetFiles,
      firstPartyStatusPanelPresetFiles,
    ]) {
      const parsed = parsePlayPresetFiles(files);
      if (parsed.kind !== "valid") throw parsed.error;
      expect(parsed.definition.format).toBe("narraeon.orchestration/v2");
      expect(parsed.definition.narrativePrompts).toEqual([]);
    }
  });

  test("世界修订机械说明允许删除与移动既有状态文档，但仍要求无引用阻挡", () => {
    for (const locale of ["zh-CN", "en"] as const) {
      const mechanics = authoringMechanics(locale, "world-revision");
      expect(mechanics).not.toMatch(
        /不可删除或移动|cannot be deleted or moved/u,
      );
      expect(mechanics).toMatch(/可以删除或移动|can be deleted or moved/u);
    }
  });

  test("创作建议提供两个目标分支而不再将运行中世界限制为创建时状态", () => {
    expect(defaultSettingImprovementPromptZhCN).toContain("运行中世界修订");
    expect(defaultSettingImprovementPromptEn).toContain(
      "Running-world revision",
    );
    expect(defaultSettingImprovementPromptZhCN).not.toContain(
      "世界文档只写创建世界时已经成立的事实",
    );
    expect(defaultSettingImprovementPromptEn).not.toContain(
      "World documents contain only facts and stable rules that already hold when the world is created",
    );
  });

  test("运行中世界修订指导省略内容包专属段落，内容包指导保留它们", () => {
    const contentPackageOnly = {
      "zh-CN": "仅在编辑内容包时检查 `opening.md`",
      en: "Inspect `opening.md` only in content packages",
    } as const;
    const worldStart = {
      "zh-CN": "内容包设定用来确定“开场结束那一刻”的世界起点",
      en: "Content-package authoring defines the world at the exact moment the opening ends",
    } as const;
    const lastingOpeningDetails = {
      "zh-CN": "持续有效的线索和待回应事项也要写入合适的世界文档",
      en: "Save enduring clues and matters awaiting a response in the appropriate world documents",
    } as const;
    for (const locale of ["zh-CN", "en"] as const) {
      const contentPackage = defaultSettingImprovementPromptForLocale(locale);
      const revision = revisionSettingImprovementPromptForLocale(locale);
      expect(contentPackage).toContain(contentPackageOnly[locale]);
      expect(contentPackage).toContain(worldStart[locale]);
      expect(contentPackage).toContain(lastingOpeningDetails[locale]);
      expect(contentPackage).toContain(
        locale === "zh-CN" ? "固定主题槽位" : "stable topic slots",
      );
      expect(revision).toContain(
        locale === "zh-CN" ? "固定主题槽位" : "stable topic slots",
      );
      expect(revision).not.toContain(contentPackageOnly[locale]);
      expect(revision).not.toContain(worldStart[locale]);
      expect(revision).not.toContain("opening.md");
    }
  });

  test("默认 frame 保留职责顺序，世界 scaffold 不复制通用状态流程", () => {
    const frame = defaultPresetHostFiles["frame.yaml"]!;
    expect(frame.indexOf("blocks/prose.md")).toBeLessThan(
      frame.indexOf("blocks/agency-default.md"),
    );
    expect(frame.indexOf("blocks/agency-default.md")).toBeLessThan(
      frame.indexOf("blocks/save-timing.md"),
    );
    expect(frame.indexOf("blocks/save-timing.md")).toBeLessThan(
      frame.indexOf("blocks/checkpoint-policy.md"),
    );
    expect(frame.indexOf("blocks/checkpoint-policy.md")).toBeLessThan(
      frame.indexOf("world.instructions"),
    );
    const files = minimalFileNativeContentScaffold();
    const world = files.find(
      ({ path }) => path === "control/blocks/world.md",
    )?.contents;
    expect(world).toContain("World documents and where changes belong");
    expect(world).not.toContain(
      defaultPresetHostFiles["blocks/save-timing.md"]!,
    );
    expect(inspectContentPackageCurrentTree(files).status).toBe("usable");
  });

  test("生产提示区分随时整理与事件间隙检查点，Runtime 说明重放机制", () => {
    const locales = [
      {
        locale: "zh-CN" as const,
        playerInput: "我和新认识的同学约好明天继续见面。",
        runtime: [
          "结束本次玩家提交触发的模型／工具循环",
          "下一次玩家提交可以选择“全新上下文”",
          "旧模型 transcript 不会进入那个请求",
          "全部已提交玩家原文与最终叙事",
          "没有生效检查点时从世界起点补入，包含玩家已读的开场白",
          "具体保存时机由作者提示规定",
        ],
        state: [
          "其余能从玩家原文和故事正文还原的变化",
          "`world_checkpoint` 只用于事件之间的自然空档",
          "随时可以整理文档，但整理不等于检查点",
          "活动还在进行、或眼前事件仍有未完成的关键回应时",
          "按“事情”建档而非按回合记流水账",
          "先按停笔规则确定本轮故事写到哪里",
        ],
        stateAbsent: ["先写文档还是先写叙事都可以"],
      },
      {
        locale: "en" as const,
        playerInput: "I arrange to meet a newly introduced classmate again.",
        runtime: [
          "ends the model/tool loop started by the current player submission",
          "The player's next submission may choose a fresh context",
          "the old model transcript will not enter that request",
          "all committed original player inputs and final narratives",
          "With no effective checkpoint, replay starts at the world origin with the opening already seen by the player",
          "Author instructions decide save timing",
        ],
        state: [
          "Other durable outcomes recoverable from the player's text and final prose",
          "Use `world_checkpoint` only at natural gaps between events",
          "Whenever a multi-turn activity builds up real progress",
          "Consolidation can happen anytime and is not a checkpoint",
          "While an activity is still underway",
          "organized by what happened—not turn by turn",
          "Decide how far this turn's story advances first",
        ],
        stateAbsent: ["Documents or narrative may be written first"],
      },
    ];

    for (const scenario of locales) {
      const binding = builtinDefaultPlayPresetBinding(scenario.locale);
      const input = createMinimalFileNativePreviewInput({
        provider: "chat_completions",
        modelId: `continuity-contract-${scenario.locale}`,
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_384,
        playerInput: scenario.playerInput,
        playerInputPlacement: "append",
        locale: scenario.locale,
      });
      input.hostBinding = presetHostBinding(binding);
      const compilation = new FileNativePromptCompiler({
        locale: scenario.locale,
      }).compilePlayCallChain(input, binding).bootstrap;
      const runtimePrompt = compilation.logicalMessages
        .filter(({ role }) => role === "runtime_system")
        .map(({ markdown }) => markdown)
        .join("\n");
      const authorPrompt = compilation.logicalMessages
        .filter(({ role }) => role === "author_instruction")
        .map(({ markdown }) => markdown)
        .join("\n");

      for (const phrase of scenario.runtime)
        expect(runtimePrompt).toContain(phrase);
      for (const phrase of scenario.state)
        expect(authorPrompt).toContain(phrase);
      for (const phrase of scenario.stateAbsent)
        expect(authorPrompt).not.toContain(phrase);
    }
  });

  test("生产提示允许部分 metadata 更新且不谎称精确读取只会重复正文", () => {
    const scenarios = [
      {
        locale: "zh-CN" as const,
        playerInput: "夜深了，我回到宿舍。",
        coverage: "已注入完整正文",
        patch: ["只传有变化的元数据字段", "至少传一项", "省略的字段原样保留"],
        read: "YAML 正文不含 $document 头",
        readRef: "整份文档的读取结果包含当前 title、summary 和 aliases",
        absent: [
          "已注入全文",
          "context_read 只会原样返回你已经看到的字节",
          "整组更新，未改项照抄读取结果",
        ],
      },
      {
        locale: "en" as const,
        playerInput: "Night falls, and I return to the dorm.",
        coverage: "full body injected",
        patch: [
          "only changed metadata fields",
          "at least one of title, summary, or aliases",
          "Omitted fields are preserved",
        ],
        read: "YAML bodies omit $document",
        readRef:
          "a full-document read includes the current title, summary, and aliases",
        absent: [
          "full text injected",
          "context_read would return the same bytes",
          "update all three",
        ],
      },
    ];

    for (const scenario of scenarios) {
      const binding = builtinDefaultPlayPresetBinding(scenario.locale);
      const input = createMinimalFileNativePreviewInput({
        provider: "chat_completions",
        modelId: `partial-metadata-contract-${scenario.locale}`,
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_384,
        playerInput: scenario.playerInput,
        playerInputPlacement: "append",
        locale: scenario.locale,
      });
      input.hostBinding = presetHostBinding(binding);
      const compilation = new FileNativePromptCompiler({
        locale: scenario.locale,
      }).compilePlayCallChain(input, binding).bootstrap;
      const runtimePrompt = compilation.logicalMessages
        .filter(({ role }) => role === "runtime_system")
        .map(({ markdown }) => markdown)
        .join("\n");
      const worldPrompt = compilation.logicalMessages
        .filter(({ role }) => role === "world_context")
        .map(({ markdown }) => markdown)
        .join("\n");
      const patch = compilation.tools.find(
        ({ name }) => name === "world_patch",
      );
      const read = compilation.tools.find(
        ({ name }) => name === "context_read",
      );
      const completeContract = [
        runtimePrompt,
        worldPrompt,
        JSON.stringify(patch),
        JSON.stringify(read),
      ].join("\n");

      expect(worldPrompt).toContain(scenario.coverage);
      expect(runtimePrompt).not.toContain(scenario.readRef);
      expect(worldPrompt).not.toContain(scenario.readRef);
      for (const phrase of scenario.patch)
        expect(patch?.inputSchema).toHaveProperty(
          "properties.documents.items.properties.edits.items.oneOf.7.properties.op.description",
          expect.stringContaining(phrase),
        );
      expect(read?.description).toContain(scenario.read);
      expect(read?.inputSchema).toHaveProperty(
        "properties.documents.items.description",
        expect.stringContaining(scenario.readRef),
      );
      for (const phrase of scenario.absent)
        expect(completeContract).not.toContain(phrase);
    }
  });

  test("后置请求携带自己的 Runtime 契约，主链只拿到读写工具", () => {
    const files = structuredClone(firstPartyActionChoicesPresetFiles);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const binding = {
      id: "first-party-action-choices",
      name: "action-choices-recommended",
      revision: "v1",
      definition: parsed.definition,
      files,
      scriptsEnabled: true,
    };
    const preview = new FileNativePromptCompiler().previewPlayPreset(
      createMinimalFileNativePreviewInput({
        provider: "chat_completions",
        modelId: "prompt-contract-test",
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_384,
        playerInput: "I try to push the door open.",
        playerInputPlacement: "append",
      }),
      binding,
    );

    const followups = preview.playPreset!.followups;
    expect(followups.map(({ id }) => id)).toEqual(["player_options"]);
    const contract = followups[0]!.logicalMessages[0]!.markdown;
    // A follow-up states that it runs once after commit and may emit artifacts only.
    expect(contract).toContain(
      "core narrative and world state have already been committed",
    );
    expect(contract).toContain("dispatched once and has no later round trip");
    expect(contract).toContain("output=player_options");
    expect(contract).toContain("channel=player.options");
    expect(followups[0]!.allowedTools).toEqual([
      "artifact_emit",
      "artifact_clear",
    ]);
  });
});

describe("旧格式提示块启用清单", () => {
  test("frame.yaml 决定哪些块进入模型，未列出的块留在树里", () => {
    const withExtraStyle: Record<string, string> = {
      ...defaultPlayPresetFiles,
      "blocks/style-noir.md": "# Noir\n\nShort sentences. No explanations.\n",
    };

    // An unreferenced block remains valid but does not enter the prompt.
    expect(validatePlayPresetFiles(withExtraStyle)).toEqual({
      status: "valid",
    });
    expect(authorBlockSources(withExtraStyle)).not.toContain(
      "host:blocks/style-noir.md",
    );

    // Listing a block enables it, and style blocks may be stacked.
    const bothEnabled: Record<string, string> = {
      ...withExtraStyle,
      "frame.yaml": withExtraStyle["frame.yaml"]!.replace(
        "    - markdown: blocks/prose.md\n",
        "    - markdown: blocks/prose.md\n    - markdown: blocks/style-noir.md\n",
      ),
    };
    expect(authorBlockSources(bothEnabled)).toEqual([
      "host:blocks/prose.md",
      "host:blocks/style-noir.md",
      ...defaultPolicySources.slice(1),
      "world:control/blocks/world-style.md",
      "play:prompts/narrate.md",
    ]);

    // Removing a block from the frame excludes its text but keeps the file.
    const disabled: Record<string, string> = {
      ...defaultPlayPresetFiles,
      "frame.yaml": defaultPlayPresetFiles["frame.yaml"]!.replace(
        "    - markdown: blocks/npc.md\n",
        "",
      ),
    };
    expect(authorBlockSources(disabled)).not.toContain("host:blocks/npc.md");
    expect(disabled["blocks/npc.md"]).toContain(
      "Characters have lives of their own",
    );
  });
});

/** The host blocks the v1 frame lists, in frame order. */
const defaultPolicySources = [
  "host:blocks/prose.md",
  "host:blocks/scene.md",
  "host:blocks/agency-default.md",
  "host:blocks/viewpoint-limited.md",
  "host:blocks/facts.md",
  "host:blocks/npc.md",
  "host:blocks/save-timing.md",
  "host:blocks/ownership.md",
  "host:blocks/situation.md",
  "host:blocks/checkpoint-policy.md",
];

function authorBlockSources(files: Record<string, string>): string[] {
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  const binding = {
    id: "enable-list-preset",
    name: parsed.definition.name,
    revision: "rev-enable-list",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
  const input = createMinimalFileNativePreviewInput({
    provider: "chat_completions",
    modelId: "enable-list-model",
    contextWindowTokens: 128_000,
    maxOutputTokens: 16_384,
    playerInput: "I push through the door.",
    playerInputPlacement: "append",
  });
  input.hostBinding = presetHostBinding(binding);
  return (
    new FileNativePromptCompiler()
      .compilePlayCallChain(input, binding)
      .bootstrap.logicalMessages.find(
        ({ role }) => role === "author_instruction",
      )
      ?.blocks.map(({ source }) => source) ?? []
  );
}

describe("旧格式文风块库", () => {
  test("通用块讲变速，六种文风预置在库里但默认不启用", () => {
    const prose = defaultPresetHostFiles["blocks/prose.md"]!;
    // The prose block requires active detail, quiet unchanged backdrops, and weighted pacing.
    expect(prose).toContain("Give this moment its own detail");
    expect(prose).toContain("leave them in the background");
    expect(prose).toContain("Match the length to the weight of the moment");
    expect(prose).toContain(
      "A direct reply or a routine movement transition can take just a few lines",
    );
    // Sensation lives with the agency rule it must not override.
    expect(defaultPresetHostFiles["blocks/agency-default.md"]).toContain(
      "objective sensory details and involuntary physical reactions grounded in the scene",
    );

    const styles = Object.keys(defaultPresetHostFiles)
      .filter((path) => path.startsWith("blocks/style-"))
      .sort();
    expect(styles).toEqual([
      "blocks/style-action.md",
      "blocks/style-horror.md",
      "blocks/style-intimate.md",
      "blocks/style-literary.md",
      "blocks/style-noir.md",
      "blocks/style-wuxia.md",
    ]);

    // Shipped does not mean enabled: frame.yaml lists only the policy blocks.
    const frame = defaultPresetHostFiles["frame.yaml"]!;
    expect(frame).toContain("markdown: blocks/prose.md");
    for (const path of styles) expect(frame).not.toContain(path);
    expect(authorBlockSources(defaultPlayPresetFiles)).toEqual([
      ...defaultPolicySources,
      "world:control/blocks/world-style.md",
      "play:prompts/narrate.md",
    ]);
  });

  test("情感文风详写已有触感且不凭空添加接触，可以和别的文风叠加", () => {
    const intimate = defaultPresetHostFiles["blocks/style-intimate.md"]!;
    expect(intimate).toContain(
      "Do not skip the process and state only the conclusion",
    );
    expect(intimate).toContain("Without contact");
    expect(intimate).toContain("One action may take three or four lines");
    // Familiar metaphors must return to a concrete location instead of replacing detail.
    expect(intimate).toContain(
      "it replaces description instead of completing it",
    );
    // Intimate scenes preserve both player agency and NPC autonomy.
    expect(intimate).toContain(
      "Do not make them agree merely because the mood is right",
    );

    const stacked: Record<string, string> = {
      ...defaultPlayPresetFiles,
      "frame.yaml": defaultPresetHostFiles["frame.yaml"]!.replace(
        "    - markdown: blocks/prose.md\n",
        "    - markdown: blocks/prose.md\n    - markdown: blocks/style-intimate.md\n    - markdown: blocks/style-wuxia.md\n",
      ),
    };
    expect(authorBlockSources(stacked)).toEqual([
      "host:blocks/prose.md",
      "host:blocks/style-intimate.md",
      "host:blocks/style-wuxia.md",
      ...defaultPolicySources.slice(1),
      "world:control/blocks/world-style.md",
      "play:prompts/narrate.md",
    ]);
  });
});

test("new shipped templates persist app references instead of editable copies of app prompt bodies", () => {
  for (const files of [
    firstPartyActionChoicesPresetFiles,
    firstPartyGenericPanelsPresetFiles,
    firstPartyStatusPanelPresetFiles,
  ]) {
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    expect(parsed.definition.format).toBe("narraeon.orchestration/v2");
    expect(parsed.definition.narrativePrompts).toEqual([]);
    expect(
      parsed.definition.playPrompts!.find((e) => e.id === "play.prose"),
    ).toMatchObject({ kind: "builtin", enabled: true });
    expect(Object.keys(files).some((path) => path.startsWith("blocks/"))).toBe(
      false,
    );
    expect(files["prompts/narrate.md"]).toBeUndefined();
    expect(files["prompts/setting-improvement.md"]).toBeUndefined();
  }
});

describe("Default policy block independence with adjacent blocks disabled", () => {
  test.each(["zh-CN", "en"] as const)(
    "%s each policy retains its guidance when adjacent optional blocks are disabled or swapped",
    (locale) => {
      const compiler = new FileNativePromptCompiler({ locale });
      const compileBlock = (
        targetId: string,
        disabled: readonly string[],
        enabled: readonly string[] = [],
      ) => {
        const binding = orderedDefaultPlayPresetBinding(locale);
        binding.definition.playPrompts = binding.definition.playPrompts!.map(
          (entry) => {
            if (entry.kind !== "builtin") return entry;
            if (disabled.includes(entry.builtin))
              return { ...entry, enabled: false };
            if (enabled.includes(entry.builtin))
              return { ...entry, enabled: true };
            return entry;
          },
        );
        const compiled = compiler.compilePlayCallChain(
          createMinimalFileNativePreviewInput({
            provider: "chat_completions",
            modelId: `b3b-${locale}-${targetId}`,
            contextWindowTokens: 128_000,
            maxOutputTokens: 4096,
            playerInput:
              locale === "zh-CN"
                ? "我推门看看院子。"
                : "I open the door to check the yard.",
            playerInputPlacement: "append",
            locale,
          }),
          binding,
        ).bootstrap;
        const block = compiled.logicalMessages
          .flatMap(({ blocks }) => blocks)
          .find(({ source }) => source === `runtime:ordered/${targetId}`);
        expect(block, `missing ${targetId} block`).toBeDefined();
        return block!.markdown;
      };

      const saveTiming = compileBlock("play.save-timing", [
        "play.ownership",
        "play.situation",
        "play.checkpoint-policy",
      ]);
      const checkpoint = compileBlock(
        "play.checkpoint-policy",
        ["play.save-timing", "play.stop-beat"],
        ["play.stop-scene"],
      );
      const output = compileBlock(
        "play.output",
        ["play.save-timing", "play.situation", "play.stop-beat"],
        ["play.stop-scene"],
      );
      const facts = compileBlock("play.facts", [
        "play.output",
        "play.ownership",
        "play.save-timing",
      ]);
      const ownership = compileBlock("play.ownership", [
        "play.save-timing",
        "play.situation",
        "play.agency-default",
        "play.agency-strict",
        "play.agency-open",
      ]);
      const prose = compileBlock("play.prose", ["play.output", "play.scene"]);
      const stopBeat = compileBlock("play.stop-beat", [
        "play.prose",
        "play.scene",
        "play.continue-stage",
      ]);

      const situation = compileBlock("play.situation", [
        "play.ownership",
        "play.save-timing",
      ]);

      expect(situation).toContain(
        locale === "zh-CN"
          ? "遵守作者定义的展示语义"
          : "respect the author-defined display semantics",
      );
      expect(situation).toContain(
        locale === "zh-CN"
          ? "不要把非公开事实或未公开角色认知写入标为公开的节点"
          : "do not put non-public facts or hidden character knowledge into nodes designated public",
      );
      expect(saveTiming).not.toContain("`背景`");
      expect(saveTiming).not.toContain("`background`");

      const policies =
        locale === "zh-CN"
          ? ([
              [
                saveTiming,
                [
                  "当轮必写（在写完本轮正文前完成）",
                  "玩家界面常驻显示的数值发生变化时",
                  "与本轮陈述或依据的已定事实直接冲突时，原地只改冲突字段",
                  "不另建新项绕开旧值，也不整组覆盖",
                  "当前情境已记录的时间、地点、在场者、进行中事项等与本轮终态不符时，不论字段名或是否绑定玩家视图，原地更新对应节点",
                  "故事正文和玩家原文里没写出来的必要信息",
                  "可以在事件收尾或合适的中间节点一起整理",
                  "只记玩家本轮明确传达且实际发生的言行或终态正文实际说出与展现的部分",
                  "上述未写入正文与玩家原文的必要信息仍须当轮按各自归属写回",
                  "随时可以在当轮直接整理进去",
                  "角色暂时离场不算退场",
                  "既没有新的长期变化，也没有需要纠正的旧记录时，不要写入",
                ],
              ],
              [
                checkpoint,
                [
                  "`world_checkpoint` 只用于事件之间的自然空档",
                  "自然收束且保存妥当时，可主动登记",
                  "追逐穿过两条街仍属于同一场活动",
                  "不要仅仅因为普通停笔或刚整理完文档就登记检查点",
                  "随时可以整理文档，但整理不等于检查点",
                ],
              ],
              [
                output,
                [
                  "世界内回复呈现故事内容",
                  "不限制该写部分的表达质量",
                  "界面数值不能代替场面的呈现",
                  "补录旧事、去重或整理文档时不要重演已经发生过的场景",
                  "故事里的用词和原话照常保留",
                  "简洁作答，不推进剧情或时间",
                ],
              ],
              [
                facts,
                [
                  "已确立的物件现状",
                  "也不要重演回退",
                  "缺少裁决所需事实时，先通过目录、搜索和读取核实",
                  "转述带旧时点的记录时，按当前世界时间换算",
                  "直接引语保留原话，在引号外说明原时点",
                  "角色的声称和猜测不等于事实",
                  "幕后读取失败或未查到材料不代表角色失忆",
                  "后台文档和工具读取不算“已经告诉玩家”",
                  "揭示范围由选定镜头决定",
                  "也不倒改已确立的现状与边界",
                ],
              ],
              [
                ownership,
                [
                  "当前状态归对应主体",
                  "优先写明稳定的世界日期或天数",
                  "未核实的声称或争议保留归属与待核状态，不写成已成立的客观事实",
                  "按“事情”建档而非按回合记流水账",
                  "当时的结果",
                  "不要在每份人物文档里重复抄一遍经过",
                  "`summary` 只用来在目录里快速识别",
                ],
              ],
              [
                prose,
                [
                  "细节要做事",
                  "仍在原样持续时让它留在背景",
                  "多人对话靠人自己分开",
                  "一句直接回应或普通走动衔接，可以只占几行",
                ],
              ],
              [
                stopBeat,
                [
                  "一拍以玩家本轮行动直接引发的一轮现场回应完成为界",
                  "谁回应、谁留白由各自性格与当下处境决定",
                  "等这一轮直接引出的回应落定",
                ],
              ],
              [
                situation,
                [
                  "现场已提出且尚未答复的问题或邀请，以及已成立但尚未完成的动作或约定",
                  "并保留前提条件与关键原话",
                  "已记在案且本轮答复或办完的事移出当前待办或标为过去",
                  "单一角色未公开的私下认知留在对应人物文档，不放进当前情境",
                ],
              ],
            ] as const)
          : ([
              [
                saveTiming,
                [
                  "Write before final prose (required this turn)",
                  "Any changed value displayed in player views",
                  "directly contradicted by settled facts this turn states or relies on—patch only that conflicting field in place",
                  "without adding a parallel entry around the stale value or overwriting the whole parent",
                  "If recorded current-situation values (time, place, presence, ongoing activity) differ from the ending state, update in place regardless of field names or player-view bindings",
                  "Necessary facts absent from the player's message and final prose",
                  "may be saved at scene closure or any natural pause",
                  "save only what the player clearly conveyed and carried out this turn or what the final prose actually states or shows",
                  "the necessary offstage or unspoken updates above are still written this turn to their natural owners",
                  "without waiting for the event to finish or recording unrealized outcomes early",
                  "Temporary absence is not retirement",
                  "Beyond these required updates, if nothing lasting changed and no existing record needs correcting, skip writing",
                ],
              ],
              [
                checkpoint,
                [
                  "Use `world_checkpoint` only at natural gaps between events",
                  "At a natural gap, consider registering proactively once this is saved.",
                  "a chase spilling into the next street is still one event",
                  "do not register a checkpoint just because you paused or finished tidying notes",
                  "Consolidation can happen anytime and is not a checkpoint",
                ],
              ],
              [
                output,
                [
                  "In-world replies present story content",
                  "Stopping rules limit how far you advance, not the care you give the moment",
                  "UI stats never replace a scene",
                  "Backfilling, deduplicating or tidying records never replays past events",
                  "Preserve in-world vocabulary and quotations",
                  "answer briefly without advancing time or story",
                ],
              ],
              [
                facts,
                [
                  "established state of objects at hand",
                  "nor gets replayed as if undone",
                  "When key facts are missing, look them up through catalogs, search, and reads",
                  "When summarizing a dated record, interpret relative timing against the current in-world time",
                  "preserve direct quotes verbatim and note their original time outside the quotes",
                  "a character's claim is not a fact",
                  "A failed backstage read or missing material does not make a character forget",
                  "Backend files and tool reads do not count as disclosure",
                  "The chosen viewpoint governs disclosure",
                  "retroactively alter established states or boundaries",
                ],
              ],
              [
                ownership,
                [
                  "Current state lives with its owner",
                  "Prefer stable in-world dates or day numbers",
                  "keeping unverified claims and disputes attributed and unconfirmed rather than recording them as settled facts",
                  "organized by what happened—not turn by turn",
                  "outcomes at that time",
                  "copying the account across every character sheet",
                  "Use `summary` only as a short catalog label",
                ],
              ],
              [
                prose,
                [
                  "Every detail should do real work",
                  "leave them in the background",
                  "let speakers separate themselves",
                  "A direct reply or a routine movement transition can take just a few lines",
                ],
              ],
              [
                stopBeat,
                [
                  "one beat finishes once the direct scene response triggered by this turn’s player move has landed",
                  "who speaks and who holds back follows each character's nature and present circumstances",
                  "Let that immediate round of response complete",
                ],
              ],
              [
                situation,
                [
                  "questions or invitations actually raised in the scene and still unanswered, or established actions and commitments not yet completed",
                  "Keep active conditions and consequential exact wording, and remove or mark past tracked items resolved this turn",
                  "Keep any character's private, undisclosed knowledge in their own document rather than in the current situation",
                ],
              ],
            ] as const);
      for (const [body, phrases] of policies) {
        for (const phrase of phrases) expect(body).toContain(phrase);
      }

      if (locale === "zh-CN") {
        expect(situation.split("\n\n")[2]?.split("\n")).toEqual([
          expect.stringMatching(/^- \*\*写什么\*\*：/u),
          expect.stringMatching(
            /^- \*\*改写时什么不能丢\*\*：.*就必须原意保留.*不要擅自改窄范围.*覆盖客观事实。$/u,
          ),
          expect.stringMatching(/^- \*\*移出什么\*\*：/u),
        ]);
      } else {
        expect(
          situation
            .split("\n\n")[1]
            ?.endsWith(
              "When updating the current situation, keep explicit negative facts and unmet conditions that still hold—never overwrite an established objective boundary just because a character makes a new claim.",
            ),
        ).toBe(true);
      }
    },
  );

  test.each(["zh-CN", "en"] as const)(
    "%s disabling a policy block removes its owned rules from the entire compiled request (ADR-0029)",
    (locale) => {
      const compiler = new FileNativePromptCompiler({ locale });
      const compileWithout = (disabledId: string) => {
        const binding = orderedDefaultPlayPresetBinding(locale);
        binding.definition.playPrompts = binding.definition.playPrompts!.map(
          (entry) =>
            entry.kind === "builtin" && entry.builtin === disabledId
              ? { ...entry, enabled: false }
              : entry,
        );
        const compiled = compiler.compilePlayCallChain(
          createMinimalFileNativePreviewInput({
            provider: "chat_completions",
            modelId: `adr29-${locale}-${disabledId}`,
            contextWindowTokens: 128_000,
            maxOutputTokens: 4096,
            playerInput:
              locale === "zh-CN"
                ? "我推门看看院子。"
                : "I open the door to check the yard.",
            playerInputPlacement: "append",
            locale,
          }),
          binding,
        ).bootstrap;
        return [
          ...compiled.logicalMessages.map(({ markdown }) => markdown),
          compiled.turnGuide?.text ?? "",
        ].join("\n");
      };

      const ownedRules =
        locale === "zh-CN"
          ? ([
              [
                "play.ownership",
                [
                  /未核实的声称.*待核状态|保持同等确定度/u,
                  /稳定的世界日期或天数/u,
                ],
              ],
              [
                "play.save-timing",
                [
                  /原地只改冲突字段/u,
                  /既没有新的长期变化.*不要写入|无长期变化.*无需调用写工具/u,
                  /已披露细节、现场待回应与已呈现证物/u,
                  /写入披露或待办时须与本轮实际言行一致/u,
                ],
              ],
              [
                "play.facts",
                [
                  /转述带旧时点的记录时，按当前世界时间换算/u,
                  /幕后读取失败或未查到材料不代表角色失忆/u,
                  /直接引语保留原话，在引号外说明原时点/u,
                  /不倒改已确立的现状与边界/u,
                ],
              ],
              [
                "play.situation",
                [
                  /现场已提出且尚未答复的问题或邀请，以及已成立但尚未完成的动作或约定/u,
                  /单一角色未公开的私下认知留在对应人物文档，不放进当前情境/u,
                ],
              ],
            ] as const)
          : ([
              [
                "play.ownership",
                [
                  /unverified claims.*unconfirmed|same level of certainty/iu,
                  /stable in-world dates or day numbers/iu,
                ],
              ],
              [
                "play.save-timing",
                [
                  /patch only that conflicting field in place/iu,
                  /nothing lasting changed.*skip (?:calling write tools|writing)/iu,
                  /disclosed details, open scene requests, or presented evidence/iu,
                  /written open\/disclosed match this turn/iu,
                ],
              ],
              [
                "play.facts",
                [
                  /When summarizing a dated record, interpret relative timing/iu,
                  /A failed backstage read or missing material does not make a character forget/iu,
                  /preserve direct quotes verbatim and note their original time/iu,
                  /retroactively alter established states or boundaries/iu,
                ],
              ],
              [
                "play.situation",
                [
                  /questions or invitations actually raised in the scene and still unanswered/iu,
                  /private, undisclosed knowledge in their own document rather than in the current situation/iu,
                ],
              ],
            ] as const);

      for (const [blockId, patterns] of ownedRules) {
        const compiled = compileWithout(blockId);
        for (const pattern of patterns) {
          expect(compiled, `${blockId} leaked ${pattern}`).not.toMatch(pattern);
        }
      }
    },
  );
});
