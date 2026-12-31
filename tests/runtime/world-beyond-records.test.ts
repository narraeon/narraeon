import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { parse, stringify } from "yaml";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import type { ContentTreeFile } from "../../src/protocol/v1.ts";
import {
  builtinOrchestrationKeys,
  builtinOrchestrationTemplates,
} from "../../src/shared/builtin-orchestration-templates.ts";
import {
  builtinPlayPrompts,
  defaultEnabledBuiltin,
} from "../../src/shared/ordered-play-prompts.ts";
import {
  applyEditOperation,
  parseEditOperation,
} from "../../src/runtime/orchestration/EditorOperations.ts";
import {
  builtinDefaultPlayPresetBinding,
  parsePlayPresetFiles,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { PlayCallChain } from "../../src/runtime/play/PlayCallChain.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  ScriptedModelHost,
  type ScriptedModelHostStep,
} from "../../src/runtime/model/ModelHost.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { archiveModelBinding } from "../support/worldArchiveFixture.ts";

const id = "play.world-beyond-records";

test.each(["en", "zh-CN"] as const)(
  "%s optional world policy is selectable but inactive by default and only adds its own content when enabled",
  (locale) => {
    const catalog = builtinPlayPrompts(locale);
    const policy = catalog.find((entry) => entry.id === id)!;
    const catalogIndex = catalog.indexOf(policy);
    expect(policy.category).toBe("policy");
    expect(policy.required).toBe(false);
    expect(policy.group).toBeUndefined();
    expect(defaultEnabledBuiltin(policy, catalog)).toBe(false);
    expect(catalog[catalogIndex - 1]?.id).toBe("play.facts");
    expect(catalog[catalogIndex + 1]?.id).toBe("play.npc");

    for (const key of builtinOrchestrationKeys) {
      const parsed = parsePlayPresetFiles(
        builtinOrchestrationTemplates[key].files(locale),
      );
      if (parsed.kind !== "valid") throw parsed.error;
      const entries = parsed.definition.playPrompts!;
      const index = entries.findIndex((entry) => entry.id === id);
      expect(entries[index]).toMatchObject({ enabled: false });
      expect(entries[index - 1]?.id).toBe("play.facts");
      expect(entries[index + 1]?.id).toBe("play.npc");
    }

    const compiler = new FileNativePromptCompiler({ locale });
    const input = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      locale,
      modelId: "optional-policy-fixture",
      contextWindowTokens: 128_000,
      maxOutputTokens: 4096,
      playerInput: "A quiet moment passes.",
      playerInputPlacement: "append",
    });
    const preset = builtinDefaultPlayPresetBinding(locale);
    const absent = structuredClone(preset);
    absent.definition.playPrompts = absent.definition.playPrompts!.filter(
      (entry) => entry.id !== id,
    );
    const enabled = structuredClone(preset);
    const entries = enabled.definition.playPrompts!;
    const index = entries.findIndex((entry) => entry.id === id);
    const entry = entries[index];
    if (entry?.kind !== "builtin") throw new Error("Missing policy member");
    entries[index] = { ...entry, enabled: true };

    const compile = (binding: typeof preset) =>
      compiler.preview(input, binding).compilation;
    const reference = (binding: typeof preset) =>
      compiler
        .compileSettingImprovement({
          gameplay: fictionGameplay,
          contentPackageTitle: "A quiet world",
          playPreset: binding,
          modelBinding: input.modelBinding,
          tools: [],
        })
        .logicalMessages.flatMap(({ blocks }) => blocks)
        .find(({ source }) => source === "play-preset:author-reference")!
        .markdown;

    const disabled = compile(preset);
    const batching =
      locale === "zh-CN"
        ? "相互独立的读取与已授权写入可在同一响应发出；后续调用依赖读取或结算结果时，先等回执。"
        : "Batch independent reads and already-authorized writes in one response; wait for any read or settlement result a later call needs.";
    const blocksWithBatching = disabled.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .filter(({ markdown }) => markdown.includes(batching));
    expect(blocksWithBatching.map(({ source }) => source)).toEqual([
      "runtime:ordered/play.mechanics",
    ]);
    expect(disabled.turnGuide?.text).not.toContain(batching);
    expect(reference(preset)).not.toContain(batching);
    expect(
      catalog.find(({ id }) => id === "play.checkpoint-policy")?.turnGuide,
    ).toBeUndefined();
    const old = compile(absent);
    expect(disabled.provider).toEqual(old.provider);
    expect(disabled.turnGuide).toEqual(old.turnGuide);
    expect(reference(preset)).toBe(reference(absent));
    expect(reference(preset)).not.toContain(policy.authorSummary);

    const active = compile(enabled);
    const blocks = active.logicalMessages.flatMap(({ blocks }) => blocks);
    const sources = blocks.map(({ source }) => source);
    const at = sources.indexOf("runtime:ordered/" + id);
    expect(at).toBeGreaterThan(0);
    expect(sources[at - 1]).toBe("runtime:ordered/play.facts");
    expect(sources[at + 1]).toBe("runtime:ordered/play.npc");
    expect(blocks[at]!.markdown).toContain(policy.body.trim());
    expect(blocks[at]!.markdown).toContain(
      locale === "zh-CN"
        ? "越是足以改变对既有经历、人物关系或当前局势的理解，就越需要充分依据"
        : "The more a development changes the understanding of established experiences, relationships, or the current situation, the stronger its basis needs to be",
    );
    expect(blocks[at]!.markdown).toContain(
      locale === "zh-CN"
        ? "初次出现便影响深远"
        : "lasting significance on first appearance",
    );
    expect(
      blocks.filter(({ source }) => source !== "runtime:ordered/" + id),
    ).toEqual(disabled.logicalMessages.flatMap(({ blocks }) => blocks));
    expect(
      active.turnGuide?.lines.filter(
        ({ source }) => source !== "preset:builtin/" + id,
      ),
    ).toEqual(disabled.turnGuide?.lines);
    expect(active.turnGuide?.lines).toContainEqual({
      source: "preset:builtin/" + id,
      text: policy.turnGuide,
    });
    expect(active.playBehavior).toEqual(disabled.playBehavior);
    expect(active.tools).toEqual(disabled.tools);
    const ref = reference(enabled);
    expect(ref).toContain(policy.authorSummary);
    expect(ref).not.toContain(policy.body.trim());
    expect(
      ref.indexOf(
        catalog.find(({ id }) => id === "play.facts")!.authorSummary!,
      ),
    ).toBeLessThan(ref.indexOf(policy.authorSummary!));
    expect(ref.indexOf(policy.authorSummary!)).toBeLessThan(
      ref.indexOf(catalog.find(({ id }) => id === "play.npc")!.authorSummary!),
    );

    // A customized clone is independent and occupies the same effective position.
    const customBody = policy.body + "\nA custom world policy note.";
    applyEditOperation({
      entries,
      operation: parseEditOperation({
        operationId: "clone-world-policy",
        op: "replace_builtin",
        entryId: id,
        newEntryId: "world-policy-clone",
        name: "World policy clone",
        body: customBody,
      }),
      catalog,
      surface: "playPrompts",
      wasRead: () => true,
    });
    const cloned = compile(enabled);
    const cloneBlocks = cloned.logicalMessages.flatMap(({ blocks }) => blocks);
    expect(
      cloneBlocks.find(
        ({ source }) => source === "preset:prompt/world-policy-clone",
      )?.markdown,
    ).toContain(customBody.trim());
    expect(
      cloneBlocks.some(({ source }) => source === "runtime:ordered/" + id),
    ).toBe(false);
    expect(cloned.turnGuide?.lines).toContainEqual({
      source: "preset:prompt/world-policy-clone",
      text: policy.turnGuide,
    });
    expect(reference(enabled)).toContain(customBody.trim());
  },
);

test.each([
  ["zh-CN", "局面", "时刻", "所在", "在场", "正事"],
  ["en", "", "when", "where", "company", "activity"],
] as const)(
  "%s current situation updates existing nodes through ordinary play and fresh context without requiring a view or background field",
  async (locale, container, when, where, present, activity) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-617-situation-"));
    try {
      const header = {
        id: "situation.current",
        ref: "current-situation",
        title: "Current situation",
        summary: "The active scene.",
        aliases: [],
      };
      const scene = {
        [when]: "Day 1, evening",
        [where]: "Hall",
        [present]: ["Alex"],
        [activity]: "Waiting",
        unchanged: "Door unlocked",
      };
      const initial = container ? { [container]: scene } : scene;
      const files: ContentTreeFile[] = [
        { path: "opening.md", contents: "Alex waits in the hall.\n" },
        {
          path: "world/current-situation.yaml",
          contents: stringify({ $document: header, ...initial }),
        },
        {
          path: "world/characters/alex.yaml",
          contents: stringify({
            $document: {
              id: "character.alex",
              ref: "alex",
              title: "Alex",
              summary: "Waiting in the hall",
              aliases: [],
            },
            secret: "The key is under the cup.",
          }),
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
  - slot: {kind: document, document: "@alex"}
  - slot: {kind: additional_materials}
`,
        },
        {
          path: "control/blocks/world.md",
          contents: "Keep Alex's undisclosed information private.",
        },
        {
          path: "control/player-views.yaml",
          contents: "format: narraeon.player-views/v1\nviews: []\n",
        },
      ];
      const worlds = new FileNativeWorldStore(root);
      const created = await worlds.createFromContentPackage({
        operationId: "situation-fixture",
        sourcePackageId: "fixture-package",
        sourcePackageTitle: "Scene fixture",
        packageFiles: files,
      });
      if (created.outcome !== "created") throw new Error("Fixture not created");
      const worldId = created.world.worldId;
      const preset = builtinDefaultPlayPresetBinding(locale);
      const common = {
        worldId,
        chainId: "initial",
        hostBinding: presetHostBinding(preset),
        playPreset: preset,
        modelBinding: archiveModelBinding,
      };
      const host = (steps: ScriptedModelHostStep[]) =>
        new ScriptedModelHost({ binding: archiveModelBinding, steps });
      const compiler = new FileNativePromptCompiler({ locale });
      const chain = new PlayCallChain(worlds, compiler);
      const readState = async () =>
        (await worlds.readSurface(worldId, "state")).find(
          ({ path }) => path === "current-situation.yaml",
        )!.contents;
      const before = await readState();
      // This is a scripted model: the test checks the sent prompt and Authority's
      // actual behavior, not whether an LLM chooses to obey the policy.
      const idle = host([{ outcome: "response", text: "Alex waits quietly." }]);
      const first = await chain.start({
        ...common,
        exchangeId: "idle",
        playerText: "Wait a moment.",
        modelHost: idle,
      });
      expect(first.status).toBe("ready");
      expect(await readState()).toBe(before);
      expect(
        first.events.filter((event) => event.kind === "tool_result"),
      ).toEqual([]);
      const initialRequest = idle.requests[0]!.bootstrap;
      const save = initialRequest.logicalMessages
        .flatMap(({ blocks }) => blocks)
        .find(({ source }) => source === "runtime:ordered/play.save-timing")!;
      expect(save.markdown).toContain(
        locale === "zh-CN"
          ? "不论字段名或是否绑定玩家视图"
          : "regardless of field names or player-view bindings",
      );
      expect(
        initialRequest.turnGuide?.lines.find(
          ({ source }) => source === "preset:builtin/play.save-timing",
        )?.text,
      ).toContain(locale === "zh-CN" ? "当前情境" : "situation/view");
      expect(initialRequest.provider.preload?.markdown).toContain(
        locale === "zh-CN"
          ? "整份正文可直接写入"
          : "write anywhere in its body",
      );
      const changes = {
        [when]: "Day 2, morning",
        [where]: "Bridge",
        [present]: [],
        [activity]: "Walking",
      };
      const advance = host([
        {
          outcome: "response",
          toolCalls: [
            {
              id: "scene-update",
              name: "world_patch",
              arguments: {
                documents: [
                  {
                    target: "@current-situation",
                    edits: Object.entries(changes).map(([name, value]) => ({
                      op: "set",
                      path: container ? [container, name] : [name],
                      value,
                    })),
                  },
                ],
              },
            },
          ],
        },
        {
          outcome: "response",
          text: "You leave the hall and reach the bridge next morning.",
        },
      ]);
      const next = await chain.append({
        worldId,
        chainId: "initial",
        exchangeId: "advance",
        playerText: "Walk to the bridge the next morning, leaving Alex behind.",
        modelHost: advance,
        resolvePrompt: () =>
          Promise.resolve({
            hostBinding: common.hostBinding,
            playPreset: preset,
          }),
      });
      expect(next.status).toBe("ready");
      expect(next.events).toContainEqual(
        expect.objectContaining({
          kind: "tool_result",
          callId: "scene-update",
          ok: true,
        }),
      );
      const updated = await readState();
      const endScene = { ...scene, ...changes };
      expect(parse(updated)).toEqual({
        $document: header,
        ...(container ? { [container]: endScene } : endScene),
      });
      const fresh = host([
        { outcome: "response", text: "The bridge stands quietly." },
      ]);
      const restarted = await new PlayCallChain(worlds, compiler).start({
        ...common,
        chainId: "fresh",
        exchangeId: "fresh",
        playerText: "Pause here.",
        modelHost: fresh,
      });
      expect(restarted.status).toBe("ready");
      const freshPreload =
        fresh.requests[0]!.bootstrap.provider.preload?.markdown;
      expect(freshPreload).toContain("Day 2, morning");
      expect(freshPreload).toContain("Bridge");
      expect(freshPreload).not.toContain("Day 1, evening");
      expect(await readState()).toBe(updated);
      expect(
        (await worlds.recoverEndpoint(worldId)).history
          .map(({ exactText }) => exactText)
          .join("\n"),
      ).not.toContain("The key is under the cup.");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
