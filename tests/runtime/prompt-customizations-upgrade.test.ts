import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import { parseDocument } from "yaml";
import { FileNativePlayPresetStore } from "../../src/runtime/play/FileNativePlayPresetStore.ts";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("explicit members exclude a new optional catalog entry until the author adds it", async () => {
  const { vi } = await import("vitest");
  const builtins = await import("../../src/shared/ordered-play-prompts.ts");
  const { FileNativePromptCompiler, createMinimalFileNativePreviewInput } =
    await import("../../src/runtime/prompt/FileNativePromptCompiler.ts");
  const { isPlayPresetBinding } =
    await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const root = await mkdtemp(join(tmpdir(), "prompt-dynamic-"));
  roots.push(root);
  const store = new FileNativePlayPresetStore(root);
  await store.initialize();
  const initial = (await store.list()).presets[0]!;
  const structure = initial.structure!;
  structure.playPrompts!.splice(2, 0, {
    id: "clone",
    kind: "user",
    name: "Clone",
    enabled: true,
    body: "Frozen clone",
  });
  const output = structure.playPrompts!.find(
    (e) => e.kind === "builtin" && e.builtin === "play.output",
  )!;
  if (output.kind !== "builtin") throw new Error("Missing output");
  output.enabled = false;
  output.messageRole = "assistant";
  output.turnGuide = "";
  await store.save({
    presetId: initial.id,
    name: initial.name,
    files: initial.files,
    structure,
  });
  await store.apply(initial.id);
  const frozen = await store.bindApplied(initial.id);
  const bytes = await readFile(
    join(root, "file-native-orchestrations.json"),
    "utf8",
  );
  const original = builtins.builtinPlayPrompts;
  const spy = vi
    .spyOn(builtins, "builtinPlayPrompts")
    .mockImplementation((locale) => {
      const catalog = original(locale);
      const at = catalog.findIndex((e) => e.id === "play.output");
      catalog.splice(at + 1, 0, {
        id: "play.future",
        name: "Future",
        body: "NEW APPLICATION BODY",
        required: false,
        category: "policy",
      });
      return catalog;
    });
  try {
    const cold = new FileNativePlayPresetStore(root);
    await cold.initialize();
    const binding = await cold.bindApplied(initial.id);
    expect(binding.revision).toBe(frozen.revision);
    expect(
      await readFile(join(root, "file-native-orchestrations.json"), "utf8"),
    ).toBe(bytes);
    const effective = (await cold.list()).presets[0]!.structure!.playPrompts!;
    expect(effective.find((e) => e.id === "play.future")).toBeUndefined();
    expect(effective).toEqual(structure.playPrompts);
    const compiler = new FileNativePromptCompiler();
    const input = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "fixture",
      contextWindowTokens: 100000,
      maxOutputTokens: 1000,
      playerInput: "Next",
      playerInputPlacement: "append",
    });
    const production = compiler.compilePlayCallChain(input, binding);
    expect(
      production.bootstrap.logicalMessages.map((m) => m.markdown).join("\n"),
    ).not.toContain("NEW APPLICATION BODY");
    expect(compiler.preview(input, binding).compilation).toEqual(
      production.bootstrap,
    );
    const imported = await cold.importPortable({
      name: "Imported",
      files: await cold.exportPortable(initial.id),
    });
    expect(imported.preset.structure!.playPrompts).toEqual(effective);
    expect((await cold.copy(initial.id)).preset.structure!.playPrompts).toEqual(
      effective,
    );
    expect(isPlayPresetBinding(frozen)).toBe(true);

    // Explicit admission creates a new revision; it does not alter the old binding.
    const added = structuredClone(
      (await cold.list()).presets.find(({ id }) => id === initial.id)!
        .structure!,
    );
    added.playPrompts!.splice(2, 0, {
      kind: "builtin",
      id: "play.future",
      builtin: "play.future",
      enabled: true,
    });
    await cold.save({
      presetId: initial.id,
      name: initial.name,
      files: binding.files,
      structure: added,
    });
    await cold.apply(initial.id);
    const next = await cold.bindApplied(initial.id);
    expect(next.revision).not.toBe(binding.revision);
    expect(
      compiler
        .compilePlayCallChain(input, next)
        .bootstrap.logicalMessages.map((m) => m.markdown)
        .join("\n"),
    ).toContain("NEW APPLICATION BODY");
    expect(
      (await cold.bindRevision(initial.id, frozen.revision)).files,
    ).toEqual(frozen.files);
  } finally {
    spy.mockRestore();
  }
});

test.each(["play.mechanics", "author.mechanics", "author.target", "world"])(
  "removing required member %s cannot replace a valid applied scheme",
  async (required) => {
    const root = await mkdtemp(join(tmpdir(), "prompt-required-member-"));
    roots.push(root);
    const store = new FileNativePlayPresetStore(root);
    await store.initialize();
    const initial = (await store.list()).presets[0]!;
    const savedBefore = await store.bindApplied(initial.id);
    const document = parseDocument(initial.files["orchestration.yaml"]!);
    const surface = required.startsWith("author.")
      ? "authorPrompts"
      : "playPrompts";
    const structure = initial.structure![surface]!;
    document.set(
      surface,
      structure.filter(({ id }) => id !== required),
    );
    await store.save({
      presetId: initial.id,
      name: initial.name,
      files: { ...initial.files, "orchestration.yaml": document.toString() },
    });
    const candidate = (await store.list()).presets.find(
      ({ id }) => id === initial.id,
    )!;
    expect(candidate.draft?.validation.status).toBe("invalid");
    await expect(store.apply(initial.id)).rejects.toMatchObject({
      code: "invalid_play_preset",
    });
    expect(await store.bindApplied(initial.id)).toEqual(savedBefore);
  },
);

test("a frozen v3 binding survives default status/order changes and retired identities", async () => {
  const { vi } = await import("vitest");
  const builtins = await import("../../src/shared/ordered-play-prompts.ts");
  const {
    builtinDefaultPlayPresetBinding,
    isPlayPresetBinding,
    revisionForPlayPresetFiles,
    parsePlayPresetFiles,
  } = await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const frozen = builtinDefaultPlayPresetBinding("en");
  frozen.id = "historical";
  frozen.files["preset.yaml"] = frozen.files["orchestration.yaml"]!.replace(
    "narraeon.orchestration/v2",
    "narraeon.play-preset/v3",
  );
  delete frozen.files["orchestration.yaml"];
  frozen.definition.format = "narraeon.play-preset/v3";
  const entries = frozen.definition.playPrompts!.filter(
    (e) =>
      !(
        e.kind === "builtin" && ["play.prose", "play.scene"].includes(e.builtin)
      ),
  );
  entries.splice(1, 0, {
    id: "play.style",
    kind: "builtin",
    builtin: "play.style",
    enabled: false,
    messageRole: "assistant",
    turnGuide: "",
  });
  const raw = parseDocument(frozen.files["preset.yaml"]);
  raw.set("playPrompts", {
    overrides: [
      {
        builtin: "play.style",
        enabled: false,
        messageRole: "assistant",
        turnGuide: "",
      },
    ],
    order: entries.map((e) =>
      e.kind === "builtin" ? `builtin:${e.builtin}` : `entry:${e.id}`,
    ),
  });
  raw.delete("authorPrompts");
  frozen.files["preset.yaml"] = raw.toString();
  const historical = parsePlayPresetFiles(frozen.files);
  if (historical.kind !== "valid") throw historical.error;
  frozen.definition = historical.definition;
  // Retain the actual released composite identity in the frozen definition;
  // the current validator must normalize it without modifying its bytes.
  const frozenMembers = frozen.definition.playPrompts!;
  const styleIndex = frozenMembers.findIndex(
    (e) => e.kind === "builtin" && e.builtin === "play.prose",
  );
  expect(frozenMembers[styleIndex + 1]).toMatchObject({
    builtin: "play.scene",
    enabled: false,
  });
  frozenMembers.splice(styleIndex, 2, {
    id: "play.style",
    kind: "builtin",
    builtin: "play.style",
    enabled: false,
    messageRole: "assistant",
    turnGuide: "",
  });
  frozen.revision = revisionForPlayPresetFiles(frozen.files);
  expect(isPlayPresetBinding(frozen)).toBe(true);
  const original = builtins.builtinPlayPrompts;
  const spy = vi
    .spyOn(builtins, "builtinPlayPrompts")
    .mockImplementation((locale) =>
      original(locale)
        .reverse()
        .map((item) =>
          item.id === "play.output" ? { ...item, defaultEnabled: false } : item,
        )
        .concat([
          {
            id: "play.new-required",
            name: "New required",
            body: "new",
            required: true,
            category: "mechanics",
          },
        ]),
    );
  try {
    expect(isPlayPresetBinding(frozen)).toBe(true);
  } finally {
    spy.mockRestore();
  }
});

test("setting and world-revision use explicit author membership and the same persistent arrangement", async () => {
  const { vi } = await import("vitest");
  const authors = await import("../../src/shared/ordered-author-prompts.ts");
  const { FileNativePromptCompiler, createMinimalFileNativePreviewInput } =
    await import("../../src/runtime/prompt/FileNativePromptCompiler.ts");
  const root = await mkdtemp(join(tmpdir(), "author-catalog-"));
  roots.push(root);
  const store = new FileNativePlayPresetStore(root);
  await store.initialize();
  const initial = (await store.list()).presets[0]!;
  const before = await store.bindApplied(initial.id);
  const bytes = await readFile(
    join(root, "file-native-orchestrations.json"),
    "utf8",
  );
  const original = authors.builtinAuthorPrompts;
  const spy = vi
    .spyOn(authors, "builtinAuthorPrompts")
    .mockImplementation((locale, target) => {
      const catalog = original(locale, target);
      catalog.splice(2, 0, {
        id: "author.future",
        name: "New author block",
        body: `NEW AUTHOR ${target ?? "setting"}`,
        required: false,
        category: "policy",
      });
      return catalog;
    });
  try {
    const binding = await store.bindApplied(initial.id);
    expect(binding.revision).toBe(before.revision);
    const compiler = new FileNativePromptCompiler();
    const input = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "fixture",
      contextWindowTokens: 100000,
      maxOutputTokens: 1000,
      playerInput: "Next",
      playerInputPlacement: "append",
    });
    const common = {
      playPreset: binding,
      modelBinding: input.modelBinding,
      tools: [],
      gameplay: { mode: "interactive-fiction" as const },
    };
    const setting = compiler.compileSettingImprovement({
      ...common,
      contentPackageTitle: "Package",
    });
    const revision = compiler.compileWorldRevision({
      ...common,
      worldTitle: "World",
      epoch: { id: "epoch", baseHead: "head" },
    });
    expect(
      setting.logicalMessages.map((m) => m.markdown).join("\n"),
    ).not.toContain("NEW AUTHOR setting");
    expect(
      revision.logicalMessages.map((m) => m.markdown).join("\n"),
    ).not.toContain("NEW AUTHOR world-revision");
    expect(
      setting.logicalMessages.map((m) => m.markdown).join("\n"),
    ).not.toContain("World-revision tools");
    expect(
      revision.logicalMessages.map((m) => m.markdown).join("\n"),
    ).toContain("World-revision tools");
    expect(
      (await store.list()).presets[0]!.structure!.authorPrompts!.some(
        (e) => e.id === "author.future",
      ),
    ).toBe(false);
    expect(
      await readFile(join(root, "file-native-orchestrations.json"), "utf8"),
    ).toBe(bytes);
    const structure = structuredClone(initial.structure!);
    structure.authorPrompts!.splice(2, 0, {
      id: "author.future",
      kind: "builtin",
      builtin: "author.future",
      enabled: true,
    });
    await store.save({
      presetId: initial.id,
      name: initial.name,
      files: binding.files,
      structure,
    });
    await store.apply(initial.id);
    const next = await store.bindApplied(initial.id);
    expect(next.revision).not.toBe(before.revision);
    expect(
      compiler
        .compileSettingImprovement({
          ...common,
          playPreset: next,
          contentPackageTitle: "Package",
        })
        .logicalMessages.map((m) => m.markdown)
        .join("\n"),
    ).toContain("NEW AUTHOR setting");
    expect(
      compiler
        .compileWorldRevision({
          ...common,
          playPreset: next,
          worldTitle: "World",
          epoch: { id: "epoch", baseHead: "head" },
        })
        .logicalMessages.map((m) => m.markdown)
        .join("\n"),
    ).toContain("NEW AUTHOR world-revision");
  } finally {
    spy.mockRestore();
  }
});

test("the historical builtin-default sentinel validates released v2 bytes independently of current seed files", async () => {
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL("../fixtures/play-presets-v0710.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as { library: string };
  const library = JSON.parse(fixture.library) as {
    presets: {
      name: string;
      currentRevision: string;
      revisions: Record<string, Record<string, string>>;
    }[];
  };
  const seed = library.presets.find((p) => p.name === "default")!;
  const files = seed.revisions[seed.currentRevision]!;
  const { parsePlayPresetFiles, isPlayPresetBinding } =
    await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  expect(
    isPlayPresetBinding({
      id: "builtin-default",
      name: "default",
      revision: "builtin-default-v1",
      definition: parsed.definition,
      files,
      scriptsEnabled: true,
    }),
  ).toBe(true);
});

test.each(["playPrompts", "authorPrompts"] as const)(
  "structured saves preserve an omitted %s list",
  async (omitted) => {
    const root = await mkdtemp(join(tmpdir(), "partial-structure-"));
    roots.push(root);
    const store = new FileNativePlayPresetStore(root);
    await store.initialize();
    const initial = (await store.list()).presets[0]!;
    const structure = structuredClone(initial.structure!);
    delete structure[omitted];
    const edited = omitted === "playPrompts" ? "authorPrompts" : "playPrompts";
    structure[edited]!.push({
      id: "partial-edit",
      kind: "user",
      name: "Partial edit",
      body: "Keep this edit",
      enabled: true,
    });
    await store.save({
      presetId: initial.id,
      name: initial.name,
      files: initial.files,
      structure,
    });
    await store.apply(initial.id);
    const saved = (await store.list()).presets[0]!;
    expect(saved.structure![omitted]).toEqual(initial.structure![omitted]);
    expect(saved.structure![edited]).toEqual(structure[edited]);
  },
);

test("a future catalog identity cannot quarantine a preset with an existing builtin alias", async () => {
  const { vi } = await import("vitest");
  const play = await import("../../src/shared/ordered-play-prompts.ts");
  const { defaultPlayPresetFilesForLocale } =
    await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const root = await mkdtemp(join(tmpdir(), "catalog-alias-"));
  roots.push(root);
  const store = new FileNativePlayPresetStore(root);
  await store.initialize();
  const files = defaultPlayPresetFilesForLocale("en");
  const document = parseDocument(files["orchestration.yaml"]!);
  const members = (
    document.toJS() as {
      playPrompts: {
        id: string;
        builtin?: string;
        enabled?: boolean;
      }[];
    }
  ).playPrompts;
  const alias = members.find((entry) => entry.builtin === "play.prose")!;
  alias.id = "play.future";
  alias.enabled = false;
  document.set("playPrompts", members);
  files["orchestration.yaml"] = document.toString();
  const imported = await store.importPortable({ name: "Aliased", files });
  await store.apply(imported.preset.id);
  const bytes = await readFile(
    join(root, "file-native-orchestrations.json"),
    "utf8",
  );
  const original = play.builtinPlayPrompts;
  const spy = vi
    .spyOn(play, "builtinPlayPrompts")
    .mockImplementation((locale) => [
      {
        id: "play.future",
        name: "Future",
        body: "New body",
        required: false,
        category: "policy",
      },
      ...original(locale),
    ]);
  try {
    const cold = new FileNativePlayPresetStore(root);
    await cold.initialize();
    expect(cold.recovery).toBeNull();
    const binding = await cold.bindApplied(imported.preset.id);
    expect(binding.revision).toBe(imported.preset.revision);
    expect(
      binding.definition.playPrompts!.find(
        (e) => e.kind === "builtin" && e.builtin === "play.prose",
      ),
    ).toMatchObject({ id: "play.future", enabled: false });
    expect(
      binding.definition.playPrompts!.find(
        (e) => e.kind === "builtin" && e.builtin === "play.future",
      ),
    ).toBeUndefined();
    expect(
      await readFile(join(root, "file-native-orchestrations.json"), "utf8"),
    ).toBe(bytes);
  } finally {
    spy.mockRestore();
  }
});

test("a frozen released v2 binding normalizes retired author identities as well as play identities", async () => {
  const { vi } = await import("vitest");
  const authors = await import("../../src/shared/ordered-author-prompts.ts");
  const { retiredBuiltinReplacements } =
    await import("../../src/shared/prompt-arrangement.ts");
  const { parsePlayPresetFiles, isPlayPresetBinding } =
    await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL("../fixtures/play-presets-v0710.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as { library: string; presetId: string; currentRevision: string };
  const library = JSON.parse(fixture.library) as {
    presets: {
      id: string;
      revisions: Record<string, Record<string, string>>;
    }[];
  };
  const files = library.presets.find((p) => p.id === fixture.presetId)!
    .revisions[fixture.currentRevision]!;
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  const frozen = {
    id: fixture.presetId,
    name: "Released frozen preset",
    revision: fixture.currentRevision,
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
  expect(isPlayPresetBinding(frozen)).toBe(true);
  const before = JSON.stringify(frozen);
  const original = authors.builtinAuthorPrompts;
  retiredBuiltinReplacements["author.guidance"] = [
    { builtin: "author.guidance-v2" },
  ];
  const spy = vi
    .spyOn(authors, "builtinAuthorPrompts")
    .mockImplementation((locale, target) =>
      original(locale, target).map((item) =>
        item.id === "author.guidance"
          ? { ...item, id: "author.guidance-v2" }
          : item,
      ),
    );
  try {
    expect(isPlayPresetBinding(frozen)).toBe(true);
    expect(JSON.stringify(frozen)).toBe(before);
  } finally {
    spy.mockRestore();
    delete retiredBuiltinReplacements["author.guidance"];
  }
});
