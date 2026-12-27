import { expect, test } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  builtinPlayPrompts,
  defaultPlayBehavior,
  orderedPromptBehavior,
  resolvePlayBehavior,
  type OrderedPlayPrompt,
} from "../../src/shared/ordered-play-prompts.ts";
import {
  applyPlayPresetStructuredEditor,
  FileNativePlayPresetStore,
  builtinDefaultPlayPresetBinding,
  parsePlayPresetFiles,
  toPlayPresetStructuredEditor,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { parseOrderedPlayPrompts } from "../../src/runtime/play/OrderedPlayPrompts.ts";
import {
  applyEditOperation,
  parseEditOperation,
  editorEntry,
} from "../../src/runtime/orchestration/EditorOperations.ts";
import { compileOrchestrationPreview } from "../../src/runtime/play/OrchestrationPreview.ts";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";

const catalog = builtinPlayPrompts("en");
const base = builtinDefaultPlayPresetBinding("en");
const structure = toPlayPresetStructuredEditor(base.definition);
const user = (
  id: string,
  fields: Partial<Extract<OrderedPlayPrompt, { kind: "user" }>>,
): OrderedPlayPrompt => ({
  id,
  name: id,
  kind: "user",
  body: "Custom text",
  enabled: false,
  ...fields,
});

test("v2 play member attributes round-trip and only their group can own them", () => {
  const original = structure.playPrompts!;
  const play = original.map((entry) =>
    entry.kind === "builtin" && entry.builtin === "play.agency-default"
      ? {
          ...entry,
          defaultIntent: "observe" as const,
          showIdentitySelector: true,
        }
      : entry,
  );
  play.push(
    user("custom-format", { group: "format", textFormat: "dialogue-v1" }),
  );
  const files = applyPlayPresetStructuredEditor(base.files, {
    ...structure,
    playPrompts: play,
  });
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind === "invalid") throw parsed.error;
  expect(parsed.definition.playPrompts).toEqual(play);
  const preview = compileOrchestrationPreview({
    binding: { ...base, files, definition: parsed.definition },
    locale: "en",
    surface: "play",
    gameplay: fictionGameplay,
  });
  expect(preview.playBehavior).toMatchObject({
    defaultIntent: "observe",
    showIdentitySelector: true,
  });
  expect(
    preview.entries.find(({ id }) => id === "custom-format"),
  ).toMatchObject({
    group: "format",
    behavior: { textFormat: "dialogue-v1" },
    enabled: false,
  });

  for (const invalid of [
    user("wrong-group", { group: "continue", textFormat: "dialogue-v1" }),
    user("no-group", { playerPresentation: "direct" }),
    {
      id: "tail",
      kind: "tail",
      name: "Tail",
      body: "Tail",
      enabled: true,
      group: "format",
    },
    { id: "world2", kind: "world", showIdentitySelector: true },
  ])
    expect(() => parseOrderedPlayPrompts([...original, invalid])).toThrow();

  const invalidBuiltin = original.map((entry) =>
    entry.kind === "builtin" && entry.builtin === "play.agency-default"
      ? { ...entry, group: "format" }
      : entry,
  );
  expect(() => parseOrderedPlayPrompts(invalidBuiltin)).toThrow();
  expect(() =>
    applyPlayPresetStructuredEditor(base.files, {
      ...structure,
      authorPrompts: [
        ...structure.authorPrompts!,
        user("author-behavior", { group: "agency", defaultIntent: "observe" }),
      ],
    }),
  ).toThrow();

  const activeGroupDuplicate = [
    ...original,
    user("duplicate", {
      group: "agency",
      enabled: true,
      gameplay: "tabletop",
    }),
  ];
  // Explicit v2 validates the whole group even if a candidate would be
  // out-of-scope in an individual world. It cannot create precedence.
  expect(
    parsePlayPresetFiles(
      applyPlayPresetStructuredEditor(base.files, {
        ...structure,
        playPrompts: activeGroupDuplicate,
      }),
    ),
  ).toMatchObject({ kind: "invalid" });
});

test("AI replacement and edits preserve effective grouped attributes, and restore overrides individually", () => {
  const entries = structuredClone(structure.playPrompts!);
  const edit = (
    op: object,
    surface: "playPrompts" | "authorPrompts" = "playPrompts",
  ) =>
    applyEditOperation({
      entries,
      operation: parseEditOperation({ operationId: "test", ...op }),
      catalog,
      surface,
      wasRead: () => true,
    });
  edit({
    op: "update",
    entryId: "play.agency-default",
    defaultIntent: "observe",
    showIdentitySelector: true,
  });
  expect(resolvePlayBehavior(entries, catalog)).toMatchObject({
    defaultIntent: "observe",
    showIdentitySelector: true,
  });
  edit({ op: "update", entryId: "play.agency-default", defaultIntent: null });
  expect(resolvePlayBehavior(entries, catalog)).toMatchObject({
    defaultIntent: "roleplay",
    showIdentitySelector: true,
  });
  edit({
    op: "replace_builtin",
    entryId: "play.agency-default",
    newEntryId: "my-agency",
    name: "Custom agency",
    body: "New agency text.",
  });
  const clone = entries.find(({ id }) => id === "my-agency")!;
  expect(clone).toMatchObject({
    group: "agency",
    enabled: true,
    defaultIntent: "roleplay",
    showIdentitySelector: true,
    offerObserveShortcut: false,
  });
  expect(entries.find(({ id }) => id === "play.agency-default")).toMatchObject({
    enabled: false,
  });
  expect(editorEntry(clone, 0, catalog, "World")).toMatchObject({
    group: "agency",
    behavior: { defaultIntent: "roleplay", showIdentitySelector: true },
  });
  edit({ op: "update", entryId: "play.agency-open", enabled: true });
  expect(entries.find(({ id }) => id === "my-agency")).toMatchObject({
    enabled: false,
  });
  edit({
    op: "update",
    entryId: "my-agency",
    group: "continue",
    playerPresentation: "direct",
    enabled: true,
  });
  expect(entries.find(({ id }) => id === "my-agency")).toMatchObject({
    group: "continue",
    playerPresentation: "direct",
    enabled: true,
  });
  expect(entries.find(({ id }) => id === "my-agency")).not.toHaveProperty(
    "showIdentitySelector",
  );
  expect(entries.find(({ id }) => id === "play.continue-stage")).toMatchObject({
    enabled: false,
  });
  expect(resolvePlayBehavior(entries, catalog)).toMatchObject({
    ...defaultPlayBehavior,
    playerPresentation: "direct",
    offerObserveShortcut: true,
  });
  edit({ op: "update", entryId: "my-agency", group: null });
  expect(entries.find(({ id }) => id === "my-agency")).not.toHaveProperty(
    "playerPresentation",
  );
  expect(resolvePlayBehavior(entries, catalog)).toEqual({
    ...defaultPlayBehavior,
    offerObserveShortcut: true,
  });
  expect(() =>
    edit({ op: "update", entryId: "play.agency-open", group: "format" }),
  ).toThrow();
  expect(() =>
    edit({
      op: "update",
      entryId: "play.agency-open",
      playerPresentation: "direct",
    }),
  ).toThrow();
  expect(() =>
    edit(
      { op: "update", entryId: "my-agency", group: "agency" },
      "authorPrompts",
    ),
  ).toThrow();
  expect(
    orderedPromptBehavior(
      {
        id: "director",
        kind: "builtin",
        builtin: "play.agency-director",
        enabled: true,
      },
      catalog,
    ),
  ).toMatchObject({
    defaultIntent: "observe",
    showIdentitySelector: true,
    offerObserveShortcut: false,
  });
});

test("co-play shortcut defaults to open agency and survives copying or restoring overrides", () => {
  const entries = structuredClone(structure.playPrompts!);
  const edit = (op: object) =>
    applyEditOperation({
      entries,
      operation: parseEditOperation({ operationId: "coplay", ...op }),
      catalog,
      surface: "playPrompts",
      wasRead: () => true,
    });
  expect(resolvePlayBehavior(entries, catalog).offerObserveShortcut).toBe(
    false,
  );
  edit({ op: "update", entryId: "play.agency-open", enabled: true });
  expect(resolvePlayBehavior(entries, catalog)).toMatchObject({
    defaultIntent: "roleplay",
    offerObserveShortcut: true,
  });
  edit({
    op: "update",
    entryId: "play.agency-open",
    offerObserveShortcut: false,
  });
  expect(resolvePlayBehavior(entries, catalog).offerObserveShortcut).toBe(
    false,
  );
  edit({
    op: "update",
    entryId: "play.agency-open",
    offerObserveShortcut: null,
  });
  expect(resolvePlayBehavior(entries, catalog).offerObserveShortcut).toBe(true);
  edit({
    op: "replace_builtin",
    entryId: "play.agency-open",
    newEntryId: "my-coplay-agency",
    name: "My co-play",
    body: "Everyday interaction stays faithful to the setting.",
  });
  expect(entries.find(({ id }) => id === "my-coplay-agency")).toMatchObject({
    kind: "user",
    group: "agency",
    enabled: true,
    offerObserveShortcut: true,
  });
  expect(entries.find(({ id }) => id === "play.agency-open")).toMatchObject({
    enabled: false,
  });
  expect(resolvePlayBehavior(entries, catalog).offerObserveShortcut).toBe(true);
  edit({
    op: "update",
    entryId: "my-coplay-agency",
    offerObserveShortcut: false,
  });
  expect(resolvePlayBehavior(entries, catalog).offerObserveShortcut).toBe(
    false,
  );
});

test("portable export and import preserve explicit grouped overrides and omit untouched attributes", async () => {
  const root = await mkdtemp(join(tmpdir(), "prompt-behavior-portable-"));
  try {
    const store = new FileNativePlayPresetStore(root);
    await store.initialize();
    const play = structure.playPrompts!.map((entry) =>
      entry.kind === "builtin" && entry.builtin === "play.continue-stage"
        ? { ...entry, playerPresentation: "direct" as const }
        : entry,
    );
    play.push(
      user("portable-group", { group: "agency", showIdentitySelector: true }),
    );
    const files = applyPlayPresetStructuredEditor(base.files, {
      ...structure,
      playPrompts: play,
    });
    const first = (
      await store.importPortable({ files, name: "Behavior first" })
    ).preset;
    const exported = await store.exportPortable(first.id);
    const restored = (
      await store.importPortable({
        files: Object.fromEntries(
          exported.map(({ path, contents }) => [path, contents]),
        ),
        name: "Behavior restored",
      })
    ).preset;
    expect(restored.structure?.playPrompts).toEqual(
      first.structure?.playPrompts,
    );
    expect(
      restored.structure?.playPrompts?.find(
        ({ id }) => id === "portable-group",
      ),
    ).toMatchObject({
      group: "agency",
      showIdentitySelector: true,
    });
    expect(
      restored.structure?.playPrompts?.find(
        ({ id }) => id === "play.continue-stage",
      ),
    ).toMatchObject({
      playerPresentation: "direct",
    });
    expect(
      restored.structure?.playPrompts?.find(
        ({ id }) => id === "play.agency-default",
      ),
    ).not.toHaveProperty("defaultIntent");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
