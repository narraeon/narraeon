import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import {
  FileNativePromptCompiler,
  createMinimalFileNativePreviewInput,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { FileNativePlayPresetStore } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  builtinPlayPrompts,
  defaultOrderedPlayPrompts,
} from "../../src/shared/ordered-play-prompts.ts";
import { defaultNarrationPromptForLocale } from "../../src/shared/default-play-prompts.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("continuation blocks", () => {
  test("the catalog offers staging and direct advancement after the viewpoint group, staging on by default", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      const catalog = builtinPlayPrompts(locale);
      const ids = catalog.map(({ id }) => id);
      const previousOrder = [
        "play.person-third",
        "play.viewpoint-limited",
        "play.continue-stage",
        "play.continue-advance",
      ];
      // Adding opt-in alternatives may insert entries in each group, but
      // the previously supported choices retain order and group ownership.
      expect(ids.filter((id) => previousOrder.includes(id))).toEqual(
        previousOrder,
      );
      expect(
        catalog.filter(({ group }) => group === "continue").map(({ id }) => id),
      ).toEqual([
        "play.continue-stage",
        "play.continue-advance",
        "play.continue-director",
      ]);
      // The legacy v1 narration prompt carries the default staging choice as
      // its own block text instead of a reference to it.
      const narration = defaultNarrationPromptForLocale(locale);
      expect(narration).not.toContain(
        locale === "zh-CN"
          ? "自然接入场景"
          : "naturally stage its explicit action",
      );
      expect(narration).toContain(
        locale === "zh-CN"
          ? "承接：先演玩家行动"
          : "Continuation: stage the player's action first",
      );
      expect(narration).not.toContain(
        locale === "zh-CN"
          ? "承接：直接推进"
          : "Continuation: advance directly",
      );
    }
    const enabled = Object.fromEntries(
      defaultOrderedPlayPrompts().flatMap((entry) =>
        entry.kind === "builtin" ? [[entry.builtin, entry.enabled]] : [],
      ),
    );
    expect(enabled["play.continue-stage"]).toBe(true);
    expect(enabled["play.continue-advance"]).toBe(false);
    for (const id of [
      "play.person-ensemble",
      "play.viewpoint-omniscient",
      "play.continue-director",
      "play.agency-director",
      "play.stop-ensemble",
      "play.stop-dialogue",
      "play.format-dialogue",
      "play.host-tabletop",
    ]) {
      expect(enabled[id], id).toBe(false);
    }
  });

  test("only the enabled continuation block reaches a fiction request, and swapping them swaps the prose rule", async () => {
    const root = await mkdtemp(join(tmpdir(), "continuation-prompts-"));
    roots.push(root);
    const store = new FileNativePlayPresetStore(root);
    await store.initialize();
    const compiler = new FileNativePromptCompiler({ locale: "en" });
    const input = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "migration-model",
      contextWindowTokens: 200_000,
      maxOutputTokens: 4096,
      playerInput: "I push the door.",
      playerInputPlacement: "append",
    });
    const sources = (files: Awaited<ReturnType<typeof store.bindApplied>>) =>
      compiler
        .compilePlayCallChain(input, files)
        .bootstrap.logicalMessages.flatMap(({ blocks }) =>
          blocks.map(({ source }) => source),
        );
    const staged = sources(
      await store.bindApplied((await store.list()).presets[0]!.id),
    );
    expect(staged).toContain("runtime:ordered/play.continue-stage");
    expect(staged).not.toContain("runtime:ordered/play.continue-advance");
    expect(staged).not.toContain("runtime:ordered/play.continue-director");

    const preset = (await store.list()).presets[0]!;
    const structure = preset.structure!;
    for (const entry of structure.playPrompts!) {
      if (entry.kind !== "builtin") continue;
      if (entry.builtin === "play.continue-stage") entry.enabled = false;
      if (entry.builtin === "play.continue-advance") entry.enabled = true;
    }
    await store.save({
      presetId: preset.id,
      name: preset.name,
      files: preset.files,
      structure,
    });
    await store.apply(preset.id);

    const advanced = sources(await store.bindApplied(preset.id));
    expect(advanced).toContain("runtime:ordered/play.continue-advance");
    expect(advanced).not.toContain("runtime:ordered/play.continue-stage");
    expect(advanced).not.toContain("runtime:ordered/play.continue-director");
  });
});
