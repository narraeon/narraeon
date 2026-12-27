import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { fictionGameplay, type Gameplay } from "../../src/protocol/gameplay.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import { builtinPlayPrompts } from "../../src/shared/ordered-play-prompts.ts";
import { actionSourceGuide } from "../../src/shared/action-identity.ts";
import { FileNativePlayPresetStore } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { previewInputWithGameplay } from "../support/tabletopFixtures.ts";

const gameplays: Gameplay[] = [
  fictionGameplay,
  { mode: "tabletop", scheme: "d20" },
  { mode: "tabletop", scheme: "d100" },
  { mode: "tabletop", scheme: "bag" },
];

test.each(["zh-CN", "en"] as const)(
  "%s director viewpoint, strict agency, presentation and stacked style responsibilities stay separate in actual compiled requests",
  async (locale) => {
    const root = await mkdtemp(
      join(tmpdir(), "narraeon-598-responsibilities-"),
    );
    try {
      const presets = new FileNativePlayPresetStore(root, {
        locale: () => locale,
      });
      await presets.initialize();
      const compiler = new FileNativePromptCompiler({ locale });
      const catalog = builtinPlayPrompts(locale);
      const zh = locale === "zh-CN";
      for (const gameplay of gameplays) {
        const input = previewInputWithGameplay(gameplay, { locale });
        const director = await presets.bindApplied(
          builtinOrchestrationId("director-sandbox"),
        );
        const baseline = compiler.compilePlayCallChain(
          input,
          director,
        ).bootstrap;
        const limitedWithNoir = {
          ...director,
          definition: {
            ...director.definition,
            playPrompts: director.definition.playPrompts!.map((entry) =>
              entry.kind === "builtin" &&
              [
                "play.viewpoint-limited",
                "play.viewpoint-omniscient",
                "play.style-noir",
              ].includes(entry.builtin)
                ? {
                    ...entry,
                    enabled: entry.builtin !== "play.viewpoint-omniscient",
                  }
                : entry,
            ),
          },
        };
        const limited = compiler.compilePlayCallChain(
          input,
          limitedWithNoir,
        ).bootstrap;
        const body = (compiled: typeof baseline, id: string) =>
          compiled.logicalMessages
            .flatMap(({ blocks }) => blocks)
            .find(({ source }) => source === "runtime:ordered/" + id)?.markdown;
        expect(body(limited, "play.agency-director")).toBeDefined();
        expect(body(limited, "play.viewpoint-limited")).toContain(
          zh
            ? "没有明确角色焦点的群像场面只写现场可观察的变化"
            : "in an ensemble scene without an explicit character focus, show only observable changes",
        );
        expect(body(limited, "play.viewpoint-limited")).toContain(
          zh
            ? "明确焦点时，只写该角色能感知或已知的事"
            : "With a clear character focus, show what that character can perceive or already knows",
        );
        expect(body(limited, "play.viewpoint-omniscient")).toBeUndefined();
        const noir = body(limited, "play.style-noir");
        expect(noir).toContain(
          zh
            ? "在当前镜头可展示的范围内"
            : "Within the chosen viewpoint’s information range",
        );
        const omniscient = compiler.compilePlayCallChain(input, {
          ...limitedWithNoir,
          definition: {
            ...limitedWithNoir.definition,
            playPrompts: limitedWithNoir.definition.playPrompts.map((entry) =>
              entry.kind === "builtin" &&
              ["play.viewpoint-limited", "play.viewpoint-omniscient"].includes(
                entry.builtin,
              )
                ? {
                    ...entry,
                    enabled: entry.builtin === "play.viewpoint-omniscient",
                  }
                : entry,
            ),
          },
        }).bootstrap;
        expect(body(omniscient, "play.viewpoint-omniscient")).toBeDefined();
        expect(body(omniscient, "play.style-noir")).toBe(noir);
        expect(omniscient.tools).toEqual(baseline.tools);
        expect(limited.tools).toEqual(baseline.tools);

        const tabletop = catalog.find(({ id }) => id === "play.tabletop")!;
        expect(tabletop.body).toContain(
          zh
            ? "成败不确定且后果有意义"
            : "outcomes are uncertain and consequential",
        );
        expect(tabletop.turnGuide).toContain(
          zh ? "成败不确定且后果有意义" : "uncertain, consequential attempts",
        );
        expect(tabletop.authorSummary).toContain(
          zh ? "成败不确定且有意义后果" : "uncertain, consequential actions",
        );
        expect(body(limited, "play.tabletop") !== undefined).toBe(
          gameplay.mode === "tabletop",
        );

        // The actual dialogue preset combines direct presentation and strict agency. Swapping
        // the stopping option must not grant additional player decisions or change the statement
        // that the world may respond under strict control.
        const dialogue = await presets.bindApplied(
          builtinOrchestrationId("dialogue-roleplay"),
        );
        const dialog = compiler.compilePlayCallChain(input, dialogue).bootstrap;
        const strictScene = compiler.compilePlayCallChain(input, {
          ...dialogue,
          definition: {
            ...dialogue.definition,
            playPrompts: dialogue.definition.playPrompts!.map((entry) =>
              entry.kind === "builtin" &&
              ["play.stop-scene", "play.stop-dialogue"].includes(entry.builtin)
                ? { ...entry, enabled: entry.builtin === "play.stop-scene" }
                : entry,
            ),
          },
        }).bootstrap;
        expect(body(strictScene, "play.agency-strict")).toBe(
          body(dialog, "play.agency-strict"),
        );
        expect(body(strictScene, "play.agency-strict")).toContain(
          zh ? "环境也可以跟着变化" : "the environment may react",
        );
        expect(body(strictScene, "play.continue-advance")).toContain(
          zh
            ? "没有新行动或台词时从局面变化起笔"
            : "When there is no new action or dialogue, open with a change in the situation",
        );
        expect(body(strictScene, "play.format-dialogue")).toBe(
          body(dialog, "play.format-dialogue"),
        );
        expect(body(strictScene, "play.stop-scene")).toContain(
          zh ? "止点是上限" : "stopping point is an upper bound",
        );
        expect(body(strictScene, "play.stop-dialogue")).toBeUndefined();
        expect(strictScene.tools).toEqual(baseline.tools);
      }

      const source = actionSourceGuide({
        version: 1,
        locale,
        intent: "observe",
        presentation: "direct",
      });
      expect(source).toContain(
        zh ? "不是角色言行" : "not character speech or action",
      );
      expect(source).toContain(
        zh ? "输入中指定的停笔位置是上限" : "stopping point is an upper bound",
      );
      expect(source).not.toMatch(
        /保存形成|persist resulting|必须到达|stop at a natural boundary/u,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
