import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import type { ContentTreeFile } from "../../src/protocol/v1.ts";
import {
  ScriptedModelHost,
  type ScriptedModelHostStep,
} from "../../src/runtime/model/ModelHost.ts";
import {
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { PlayCallChain } from "../../src/runtime/play/PlayCallChain.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { worldRevisionToolDefinitions } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { archiveModelBinding } from "../support/worldArchiveFixture.ts";

const guidance = {
  "zh-CN": [
    "跨回合保存的短期计划和有效期写明稳定的世界日期或有明确参照的相对时点",
    "按需注入当前场景的相关材料及高频核心信息",
    "无需全文预载的不在场人物及长事件通过目录和引用按需读取",
  ],
  en: [
    "Anchor durable short-term plans and deadlines to a stable world date or a relative time with an explicit reference",
    "Preload relevant scene material and core information that play frequently needs",
    "For offstage characters whose records are not routinely needed in full and for long event accounts, provide catalogs and references for on-demand reading",
  ],
} as const;

test.each(["en", "zh-CN"] as const)(
  "%s content-package and running-world authoring share time and discovery guidance in actual compiled requests",
  (locale) => {
    const compiler = new FileNativePromptCompiler({ locale });
    const preset = builtinDefaultPlayPresetBinding(locale);
    const common = {
      gameplay: fictionGameplay,
      playPreset: preset,
      modelBinding: archiveModelBinding,
    };
    const author = compiler.compileSettingImprovement({
      ...common,
      contentPackageTitle: "Market plans",
      tools: settingImprovementToolDefinitions(locale, fictionGameplay),
    });
    const revision = compiler.compileWorldRevision({
      ...common,
      worldTitle: "Running market",
      epoch: { id: "time-epoch", baseHead: "time-head" },
      tools: worldRevisionToolDefinitions(locale, fictionGameplay),
    });
    for (const compilation of [author, revision]) {
      const blocks = compilation.logicalMessages.flatMap(
        ({ blocks }) => blocks,
      );
      const block = blocks.find(
        ({ source }) => source === "play-preset:author/author.guidance",
      )!;
      for (const phrase of guidance[locale]) {
        expect(block.markdown).toContain(phrase);
        expect(
          blocks.filter(({ markdown }) => markdown.includes(phrase)),
        ).toHaveLength(1);
      }
    }
  },
);

const packageFiles: ContentTreeFile[] = [
  { path: "opening.md", contents: "Day 1, morning. Nila opens the market.\n" },
  {
    path: "world/current-situation.yaml",
    contents: `$document:
  id: situation.current
  ref: current-situation
  title: The market
  summary: Current market scene.
  aliases: []
time: Day 1 morning
present:
  - $ref: character.nila
`,
  },
  {
    path: "world/characters/nila.yaml",
    contents: `$document:
  id: character.nila
  ref: nila
  title: Nila
  summary: Stall owner.
  aliases: []
activity: Opens the market stall
colleague: { $ref: character.mira }
`,
  },
  {
    path: "world/characters/mira.yaml",
    contents: `$document:
  id: character.mira
  ref: mira
  title: Mira
  summary: Offstage market bookkeeper.
  aliases: []
commitment:
  task: Return the wax-sealed ledger
  due: Day 1 evening
  status: pending
`,
  },
  {
    path: "control/frame.yaml",
    contents: `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world.md
context:
  - slot: { kind: catalog, directory: characters, maxEntries: 24 }
  - slot: { kind: current_situation }
  - slot:
      kind: reference_targets
      from:
        document: "@current-situation"
        locator: { yaml: [present] }
      maxEntries: 12
      required: false
  - slot: { kind: additional_materials }
`,
  },
  {
    path: "control/blocks/world.md",
    contents:
      "# Market\n\nThe opening date is Day 1; use that reference for dates.\n",
  },
  {
    path: "control/player-views.yaml",
    contents: "format: narraeon.player-views/v1\nviews: []\n",
  },
];

test("a catalog-only offstage character's anchored plan remains readable after a committed checkpoint and fresh context", async () => {
  // Scripted calls exercise discovery and state continuity, not a model's
  // judgment of whether the plan was actually fulfilled.
  const root = await mkdtemp(join(tmpdir(), "narraeon-619-discovery-"));
  try {
    const worlds = new FileNativeWorldStore(root);
    const preset = builtinDefaultPlayPresetBinding("en");
    const created = await worlds.createFromContentPackage({
      operationId: "create-plans",
      sourcePackageId: "plans-package",
      sourcePackageTitle: "Market plans",
      packageFiles,
      prompt: {
        hostBinding: presetHostBinding(preset),
        modelBinding: archiveModelBinding,
      },
    });
    if (created.outcome !== "created")
      throw new Error("Fixture creation failed");
    const start = async (
      chainId: string,
      playerText: string,
      steps: ScriptedModelHostStep[],
    ) => {
      const modelHost = new ScriptedModelHost({
        binding: archiveModelBinding,
        steps,
      });
      const view = await new PlayCallChain(
        new FileNativeWorldStore(root),
        new FileNativePromptCompiler({ locale: "en" }),
      ).start({
        worldId: created.world.worldId,
        chainId,
        exchangeId: chainId,
        playerText,
        playPreset: preset,
        hostBinding: presetHostBinding(preset),
        modelBinding: archiveModelBinding,
        modelHost,
      });
      expect(view.status).toBe("ready");
      expect(
        view.events
          .filter((event) => event.kind === "tool_result")
          .map(({ ok }) => ok),
      ).not.toContain(false);
      return modelHost.requests;
    };
    const before = await start(
      "day-one",
      "We close the stall and rest for the night.",
      [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "advance-day",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: [
                      { op: "set", path: ["time"], value: "Day 2 morning" },
                    ],
                  },
                ],
              },
            },
          ],
        },
        {
          outcome: "response",
          toolCalls: [
            { id: "checkpoint", name: "world_checkpoint", arguments: {} },
          ],
        },
        {
          outcome: "response",
          text: "The next morning, Nila opens the stall again.",
        },
      ],
    );
    expect(await worlds.recoverEndpoint(created.world.worldId)).toMatchObject({
      narrativeCheckpoint: { completedPlayerRounds: 1 },
    });
    const context = (request: (typeof before)[number]) =>
      request.bootstrap.logicalMessages
        .filter(({ role }) => role === "world_context")
        .map(({ markdown }) => markdown)
        .join("\n");
    expect(context(before[0]!)).toContain("Day 1 morning");
    expect(context(before[0]!)).toContain("Opens the market stall");
    expect(context(before[0]!)).toContain("Offstage market bookkeeper.");
    expect(context(before[0]!)).not.toContain("Return the wax-sealed ledger");

    const after = await start("day-two", "I ask about Mira's appointment.", [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "read-mira",
            name: "context_read",
            arguments: { documents: ["@mira"] },
          },
        ],
      },
      {
        outcome: "response",
        text: "The ledger was due on Day 1 evening, and its return is not established.",
      },
    ]);
    expect(context(after[0]!)).toContain("Day 2 morning");
    expect(context(after[0]!)).toContain("Offstage market bookkeeper.");
    expect(context(after[0]!)).not.toContain("Return the wax-sealed ledger");
    const receipt = after[1]!.appended.find(
      (item) => item.kind === "tool" && item.toolCallId === "read-mira",
    );
    if (receipt?.kind !== "tool") throw new Error("Missing document receipt");
    expect(receipt.markdown).toContain("Return the wax-sealed ledger");
    expect(receipt.markdown).toContain("due: Day 1 evening");
    expect(receipt.markdown).toContain("status: pending");
    expect(receipt.markdown).not.toContain("due: Day 2 evening");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
