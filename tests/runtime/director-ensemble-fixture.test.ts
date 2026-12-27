import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import {
  FileNativePlayPresetStore,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  ScriptedModelHost,
  type ScriptedModelHostStep,
} from "../../src/runtime/model/ModelHost.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { PlayCallChain } from "../../src/runtime/play/PlayCallChain.ts";
import { archiveModelBinding } from "../support/worldArchiveFixture.ts";
import { gameplayFile } from "../../src/protocol/gameplay.ts";
import { continuationNotice } from "../../src/runtime/play/PlayContinuity.ts";
import type { ContentTreeFile } from "../../src/protocol/v1.ts";

const packageFiles: ContentTreeFile[] = [
  {
    path: "opening.md",
    contents:
      "At the riverside market, Aya is opening the tea stall while Bo checks the bridge. Neither is the protagonist.\n",
  },
  {
    path: "world/current-situation.yaml",
    contents: `$document:
  id: situation.current
  ref: current-situation
  title: Market
  summary: Morning at the bridge.
  aliases: []
background: morning
weather: clear
`,
  },
  {
    path: "world/characters/aya.yaml",
    contents: `$document:
  id: character.aya
  ref: aya
  title: Aya
  summary: Teastall owner.
  aliases: []
goal: Open the stall
progress: not started
knowledge:
  private: The red key is behind the jar.
`,
  },
  {
    path: "world/characters/bo.yaml",
    contents: `$document:
  id: character.bo
  ref: bo
  title: Bo
  summary: Bridge keeper.
  aliases: []
goal: Inspect the bridge
progress: not started
knowledge:
  private: The north plank is cracked.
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
  - slot: {kind: current_situation}
  - slot: {kind: document, document: "@aya"}
  - slot: {kind: document, document: "@bo"}
  - slot: {kind: additional_materials}
`,
  },
  {
    path: "control/blocks/world.md",
    contents:
      "# Market rules\n\nAya and Bo have independent goals and private facts; private facts are unshared until a reveal is established.\n",
  },
  {
    path: "control/player-views.yaml",
    contents: "format: narraeon.player-views/v1\nviews: []\n",
  },
];

function set(id: string, target: string, path: string[], value: string) {
  return {
    id,
    name: "world_patch",
    arguments: { documents: [{ target, edits: [{ op: "set", path, value }] }] },
  };
}

test.each(["en", "zh-CN"] as const)(
  "%s real play chain carries a director template and keeps separate fixture state through fresh context",
  async (locale) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-557-ensemble-"));
    try {
      const worlds = new FileNativeWorldStore(root);
      const library = new FileNativePlayPresetStore(
        join(root, "configuration"),
        { locale: () => locale },
      );
      await library.initialize();
      const preset = await library.bindApplied(
        builtinOrchestrationId("director-sandbox"),
      );
      const makeChain = () =>
        new PlayCallChain(worlds, new FileNativePromptCompiler({ locale }));
      const created = await worlds.createFromContentPackage({
        operationId: "create-ensemble",
        sourcePackageId: "ensemble-package",
        sourcePackageTitle: "The market",
        packageFiles,
      });
      if (created.outcome !== "created") throw new Error("fixture not created");
      const worldId = created.world.worldId;
      const hostFor = (steps: ScriptedModelHostStep[]) =>
        new ScriptedModelHost({ binding: archiveModelBinding, steps });
      const firstHost = hostFor([
        {
          outcome: "response",
          toolCalls: [
            set("a-open", "@aya", ["progress"], "stall opened"),
            set("b-inspect", "@bo", ["progress"], "inspection started"),
          ],
        },
        {
          outcome: "response",
          text: "Aya opens the stall. Bo begins the inspection.",
        },
      ]);
      const firstInput =
        locale === "zh-CN" ? "旁观推演一拍。" : "Observe for one beat.";
      const common = {
        worldId,
        hostBinding: presetHostBinding(preset),
        playPreset: preset,
        modelBinding: archiveModelBinding,
      };
      const chains = makeChain();
      const story = await chains.start({
        ...common,
        chainId: "ensemble",
        exchangeId: "observe",
        playerText: firstInput,
        modelHost: firstHost,
      });
      expect(story.status).toBe("ready");
      expect(
        story.events.filter((e) => e.kind === "tool_result").map((e) => e.ok),
      ).toEqual([true, true]);
      expect(
        JSON.stringify(firstHost.requests[0]!.bootstrap.logicalMessages),
      ).toContain("runtime:ordered/play.agency-director");
      expect(
        JSON.stringify(firstHost.requests[0]!.bootstrap.logicalMessages),
      ).toContain("runtime:ordered/play.viewpoint-omniscient");
      expect(
        JSON.stringify(firstHost.requests[0]!.bootstrap.logicalMessages),
      ).not.toContain("runtime:ordered/play.agency-default");
      expect(
        JSON.stringify(firstHost.requests[0]!.bootstrap.logicalMessages),
      ).not.toContain("runtime:ordered/play.viewpoint-limited");
      const continuationHost = hostFor([
        { outcome: "response", text: "The market grows busier." },
      ]);
      const continued = await chains.append({
        worldId,
        chainId: story.chainId,
        exchangeId: "observe-next",
        playerText: "",
        modelHost: continuationHost,
        resolvePrompt: () =>
          Promise.resolve({
            hostBinding: presetHostBinding(preset),
            playPreset: preset,
          }),
      });
      expect(continued.status).toBe("ready");
      expect(continuationHost.requests[0]!.appended).toContainEqual(
        continuationNotice(locale),
      );
      const eventHost = hostFor([
        {
          outcome: "response",
          toolCalls: [
            set("weather", "@current-situation", ["weather"], "rain"),
          ],
        },
        { outcome: "response", text: "A sudden rain falls over the market." },
      ]);
      expect(
        (
          await chains.append({
            worldId,
            chainId: story.chainId,
            exchangeId: "event",
            playerText:
              locale === "zh-CN"
                ? "投放事件：开始下雨。"
                : "Introduce event: rain begins.",
            modelHost: eventHost,
            resolvePrompt: () =>
              Promise.resolve({
                hostBinding: presetHostBinding(preset),
                playPreset: preset,
              }),
          })
        ).status,
      ).toBe("ready");
      for (const [exchangeId, playerText, ref, progress, narrative] of [
        [
          "act-a",
          locale === "zh-CN"
            ? "暂时扮演 Aya：收好茶具。"
            : "Temporarily act as Aya: pack the tea cups.",
          "@aya",
          "cups packed",
          "Aya packs the cups.",
        ],
        [
          "act-b",
          locale === "zh-CN"
            ? "切换扮演 Bo：检查完桥。"
            : "Switch to Bo: finish inspecting the bridge.",
          "@bo",
          "inspection finished",
          "Bo finishes the inspection.",
        ],
      ] as const) {
        const actionHost = hostFor([
          {
            outcome: "response",
            toolCalls: [set(exchangeId, ref, ["progress"], progress)],
          },
          { outcome: "response", text: narrative },
        ]);
        const next = await chains.append({
          worldId,
          chainId: story.chainId,
          exchangeId,
          playerText,
          modelHost: actionHost,
          resolvePrompt: () =>
            Promise.resolve({
              hostBinding: presetHostBinding(preset),
              playPreset: preset,
            }),
        });
        expect(next.status).toBe("ready");
        expect(
          next.events.find(
            (e) => e.kind === "tool_result" && e.callId === exchangeId,
          ),
        ).toMatchObject({ ok: true });
      }
      // These are scripted outcomes testing Runtime persistence, not evidence that a real host respects secret boundaries.
      const state = await worlds.readSurface(worldId, "state");
      const aya = state.find((f) => f.path.endsWith("/aya.yaml"))!.contents;
      const bo = state.find((f) => f.path.endsWith("/bo.yaml"))!.contents;
      expect(aya).toContain("cups packed");
      expect(aya).toContain("The red key is behind the jar.");
      expect(aya).not.toContain("The north plank is cracked.");
      expect(bo).toContain("inspection finished");
      expect(bo).toContain("The north plank is cracked.");
      expect(bo).not.toContain("The red key is behind the jar.");
      const reloaded = makeChain();
      const resumedHost = hostFor([
        { outcome: "response", text: "The rain continues." },
      ]);
      const resumed = await reloaded.start({
        ...common,
        chainId: "ensemble-resumed",
        exchangeId: "resume-observe",
        playerText:
          locale === "zh-CN"
            ? "恢复旁观，推演一拍。"
            : "Release direct control; observe for another beat.",
        modelHost: resumedHost,
      });
      expect(resumed.status).toBe("ready");
      const bootstrap = JSON.stringify(
        resumedHost.requests[0]!.bootstrap.logicalMessages,
      );
      expect(bootstrap).toContain("cups packed");
      expect(bootstrap).toContain("inspection finished");
      expect(bootstrap).toContain("The red key is behind the jar.");
      expect(bootstrap).toContain("The north plank is cracked.");
      expect(bootstrap).toContain("rain");
      const history = (await worlds.recoverEndpoint(worldId)).history;
      const visible = history.map(({ exactText }) => exactText).join("\n");
      expect(visible).toContain("Aya packs the cups.");
      expect(visible).toContain("Bo finishes the inspection.");
      expect(visible).not.toContain("The red key is behind the jar.");
      expect(visible).not.toContain("The north plank is cracked.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test("recommending a director template for d20 play leaves hidden receipt and mechanic contract intact when changing prompts", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-557-hidden-"));
  try {
    const worlds = new FileNativeWorldStore(root);
    const library = new FileNativePlayPresetStore(join(root, "configuration"), {
      locale: () => "en",
    });
    await library.initialize();
    const preset = await library.bindApplied(
      builtinOrchestrationId("director-sandbox"),
    );
    const nextPreset = await library.bindApplied(
      builtinOrchestrationId("dialogue-roleplay"),
    );
    const created = await worlds.createFromContentPackage({
      operationId: "create-hidden",
      sourcePackageId: "hidden-package",
      sourcePackageTitle: "The market",
      packageFiles: [
        ...packageFiles,
        gameplayFile({ mode: "tabletop", scheme: "d20" }),
      ],
    });
    if (created.outcome !== "created") throw new Error("fixture not created");
    const worldId = created.world.worldId;
    const goal = "Determine whether the north plank cracks offstage";
    const firstHost = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [
        {
          outcome: "response",
          toolCalls: [
            {
              id: "hidden",
              name: "d20_check",
              arguments: {
                goal,
                modifier: 3,
                difficulty: 15,
                visibility: "hidden",
              },
            },
          ],
        },
        { outcome: "response", text: "A board creaks in the wind." },
      ],
    });
    const chains = new PlayCallChain(
      worlds,
      new FileNativePromptCompiler({ locale: "en" }),
    );
    const story = await chains.start({
      worldId,
      chainId: "director",
      exchangeId: "observe",
      playerText: "Observe for one beat.",
      modelHost: firstHost,
      modelBinding: archiveModelBinding,
      hostBinding: presetHostBinding(preset),
      playPreset: preset,
    });
    expect(story.status).toBe("ready");
    const settled = story.events.find(
      (e) => e.kind === "tool_result" && e.callId === "hidden",
    )!;
    expect(settled).toMatchObject({ ok: true, hiddenResolution: true });
    expect(settled).not.toHaveProperty("resolution");
    const detail = await worlds.playTimeline.readDetail(
      worldId,
      story.chainId,
      settled.id,
    );
    expect(detail).toMatchObject({
      kind: "tool_result",
      resolution: { goal, visibility: "hidden" },
    });
    const freshHost = new ScriptedModelHost({
      binding: archiveModelBinding,
      steps: [{ outcome: "response", text: "Bo: The wind is picking up." }],
    });
    const fresh = await chains.start({
      worldId,
      chainId: "roleplay",
      exchangeId: "fresh",
      playerText: "I ask Bo about the wind.",
      modelHost: freshHost,
      modelBinding: archiveModelBinding,
      hostBinding: presetHostBinding(nextPreset),
      playPreset: nextPreset,
    });
    expect(fresh.status).toBe("ready");
    expect(freshHost.requests[0]!.tools).toEqual(firstHost.requests[0]!.tools);
    expect(
      JSON.stringify(freshHost.requests[0]!.bootstrap.logicalMessages),
    ).toContain("runtime:ordered/play.format-dialogue");
    expect(JSON.stringify(freshHost.requests[0]!)).not.toContain(goal);
    expect(
      await worlds.playTimeline.readDetail(worldId, story.chainId, settled.id),
    ).toEqual(detail);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
