import { describe, expect, test } from "vitest";

import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import type { AuthoringPreloadRecord } from "../../src/runtime/authoring/AuthoringRequestSnapshot.ts";
import { isAuthoringPreloadRecord } from "../../src/runtime/authoring/AuthoringRequestSnapshot.ts";
import { contentTreeFingerprint } from "../../src/runtime/content/ContentTreeFingerprint.ts";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
  type PromptPreview,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  defaultPlayPresetFilesForLocale,
  parsePlayPresetFiles,
  type PlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  authoringPreloadAuthorization,
  buildAuthoringPreload,
  contentPackageAuthoringSurface,
  SettingAuthoringTransaction,
  settingImprovementToolDefinitions,
  worldRevisionAuthoringSurface,
} from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { WorldRevisionAuthoringTransaction } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";
import { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";
import { rainyInnChinese } from "../../src/shared/sample-packages/rainy-inn-zh.ts";

const preview = {
  compilation: { coverage: [], logicalMessages: [] },
  leakage: { status: "clean", checkedFields: [] },
} as unknown as PromptPreview;

const nodePreview = {
  compilation: {
    coverage: [
      {
        status: "resolved",
        slot: "node",
        readAuthorization: {
          shortRef: "current-situation",
          locator: { yaml: ["地点"] },
        },
      },
    ],
    logicalMessages: [],
  },
} as unknown as PromptPreview;
const contentFiles = minimalFileNativeContentScaffold("zh-CN");
const contentRevision = contentTreeFingerprint(contentFiles);

function contentSnapshot() {
  return WorldDocumentStore.open({
    layout: "content_package",
    files: contentFiles,
  });
}

function preloadFor(revision = contentRevision) {
  return buildAuthoringPreload({
    snapshot: contentSnapshot(),
    surface: contentPackageAuthoringSurface,
    locale: "zh-CN",
    revision,
    sourcePrefix: "content-package:preload",
    preview: nodePreview,
  });
}

describe("authoring preload", () => {
  test("preloads directory, control documents, and injected documents with their sources", () => {
    const { blocks, record } = preloadFor();
    const sources = blocks.map(({ source }) => source);

    expect(sources).toEqual([
      "content-package:preload/directory",
      "content-package:preload/control/frame.yaml",
      "content-package:preload/control/player-views.yaml",
      "content-package:preload/control/blocks/world.md",
      "content-package:preload/world/current-situation.yaml",
      "content-package:preload/runtime",
    ]);
    const directory = blocks[0]!.markdown;
    expect(directory).toContain("@current-situation");
    expect(directory).toContain('创作：已读全文 · 游玩：仅节点注入 ["地点"]');
    expect(directory).toContain("- [special] opening.md");
    // The directory grants no read authority; only the preloaded bodies do.
    expect(record.opaquePaths).toEqual([
      "control/blocks/world.md",
      "control/frame.yaml",
      "control/player-views.yaml",
    ]);
    expect(record.worldDocumentIds).toEqual([expect.stringMatching(/./u)]);
    expect(record.revision).toBe(contentRevision);
  });

  test("directory preload lists documents inside every subdirectory, nested ones included", () => {
    const letter = rainyInnChinese.files.find(
      ({ path }) => path === "world/events/letter-entrusted.yaml",
    )!;
    const snapshot = WorldDocumentStore.open({
      layout: "content_package",
      files: [
        ...rainyInnChinese.files,
        {
          path: "world/events/chapter/night-note.yaml",
          contents: letter.contents
            .replace("event.letter-entrusted", "event.night-note")
            .replace("ref: letter-entrusted", "ref: night-note"),
        },
      ],
    });
    const { blocks } = buildAuthoringPreload({
      snapshot,
      surface: contentPackageAuthoringSurface,
      locale: "zh-CN",
      revision: "rev-rainy",
      sourcePrefix: "content-package:preload",
      preview,
    });
    const directory = blocks[0]!.markdown;
    expect(directory).toContain(
      "- @letter-entrusted · 柜台上的托付 · world/events/letter-entrusted.yaml",
    );
    expect(directory).toContain(
      "- @night-note · 柜台上的托付 · world/events/chapter/night-note.yaml",
    );
    // Non-empty subdirectories expand in place rather than appearing as [dir].
    expect(directory).not.toContain("[dir]");
  });

  test("injected document text matches the model's exact read byte for byte", () => {
    const { blocks } = preloadFor();
    const injected = blocks.find(({ source }) =>
      source.endsWith("world/current-situation.yaml"),
    )!;
    const transaction = new SettingAuthoringTransaction({
      baseFiles: contentFiles,
      locale: "zh-CN",
      preview: () => preview,
    });
    const [read] = transaction.execute([
      {
        id: "read",
        name: "setting_read",
        arguments: { documents: ["world/current-situation.yaml"] },
      },
    ]);
    expect(read!.markdown).toBeDefined();
    const header = "## 文档 1 · world/current-situation.yaml — 已接受\n\n";
    expect(read!.markdown.startsWith(header)).toBe(true);
    expect(
      injected.markdown.endsWith(read!.markdown.slice(header.length)),
    ).toBe(true);
  });

  test("preloaded bodies are writable without a read; listed-only files are not", () => {
    const { record } = preloadFor();
    const transaction = new SettingAuthoringTransaction({
      baseFiles: contentFiles,
      locale: "zh-CN",
      preview: () => preview,
      revision: contentRevision,
      authorization: authoringPreloadAuthorization(null, record),
    });
    const [written, refused] = transaction.execute([
      {
        id: "write-preloaded",
        name: "setting_write_file",
        arguments: {
          documents: [
            {
              path: "control/blocks/world.md",
              contents: "# 本世界\n\n更新后的说明。",
            },
          ],
        },
      },
      {
        id: "write-listed-only",
        name: "setting_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "新的开场。" }],
        },
      },
    ]);
    expect(written!.isError).toBe(false);
    expect(refused!.isError).toBe(true);
  });

  test("a revision mismatch drops the preload authority", () => {
    const { record } = preloadFor("stale-revision");
    const transaction = new SettingAuthoringTransaction({
      baseFiles: contentFiles,
      locale: "zh-CN",
      preview: () => preview,
      revision: contentRevision,
      authorization: authoringPreloadAuthorization(null, record),
    });
    const [refused] = transaction.execute([
      {
        id: "write-stale",
        name: "setting_write_file",
        arguments: {
          documents: [
            {
              path: "control/blocks/world.md",
              contents: "不能写入。",
            },
          ],
        },
      },
    ]);
    expect(refused!.isError).toBe(true);
  });

  test("merging a new revision preload replaces read authority from an older revision", () => {
    const older = {
      revision: "old",
      readWorldDocumentIds: ["doc-a"],
      readableDamagedWorldPaths: [],
      readOpaquePaths: ["control/frame.yaml"],
    };
    const preload: AuthoringPreloadRecord = {
      revision: "new",
      worldDocumentIds: ["doc-b"],
      opaquePaths: ["control/blocks/world.md"],
    };
    expect(authoringPreloadAuthorization(older, preload)).toEqual({
      revision: "new",
      readWorldDocumentIds: ["doc-b"],
      readableDamagedWorldPaths: [],
      readOpaquePaths: ["control/blocks/world.md"],
    });
    expect(
      authoringPreloadAuthorization({ ...older, revision: "new" }, preload)
        .readWorldDocumentIds,
    ).toEqual(["doc-a", "doc-b"]);
  });

  test("the request snapshot validator accepts only well-formed preload records", () => {
    expect(
      isAuthoringPreloadRecord({
        revision: "r",
        worldDocumentIds: [],
        opaquePaths: ["control/frame.yaml"],
      }),
    ).toBe(true);
    expect(
      isAuthoringPreloadRecord({ revision: "r", worldDocumentIds: [] }),
    ).toBe(false);
  });

  test("world-revision preload serves the world-revision surface the same way", () => {
    // A playing world keeps its documents under state/ and its controls under control/.
    const files = contentFiles
      .filter(({ path }) => path !== "opening.md")
      .map(({ path, contents }) => ({
        path: path.replace(/^world\//u, "state/"),
        contents,
      }));
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files,
    });
    const { blocks, record } = buildAuthoringPreload({
      snapshot,
      surface: worldRevisionAuthoringSurface,
      locale: "zh-CN",
      revision: "rev-world",
      sourcePrefix: "world-revision:preload",
      preview: nodePreview,
    });
    expect(blocks[0]!.source).toBe("world-revision:preload/directory");
    expect(blocks[0]!.markdown).toContain(
      '创作：已读全文 · 游玩：仅节点注入 ["地点"]',
    );
    expect(blocks.map(({ source }) => source)).toContain(
      "world-revision:preload/state/current-situation.yaml",
    );
    expect(blocks[0]!.markdown).toContain(
      "- [special] control/blocks/world.md",
    );
    expect(record.opaquePaths).toEqual([
      "control/blocks/world.md",
      "control/frame.yaml",
      "control/player-views.yaml",
    ]);
    const transaction = new WorldRevisionAuthoringTransaction({
      history: { scope: "world", entries: [] },
      baseFiles: files,
      immutableBaseFiles: files,
      locale: "zh-CN",
      revision: "rev-world",
      authorization: authoringPreloadAuthorization(null, record),
      preview: () => preview,
    });
    const [written, patched, refused] = transaction.execute([
      {
        id: "write",
        name: "world_revision_write_file",
        arguments: {
          documents: [
            {
              path: "control/blocks/world.md",
              contents: "# 世界\n\n修订。",
            },
          ],
        },
      },
      {
        id: "patch-preloaded-document",
        name: "world_revision_patch",
        arguments: {
          documents: [
            {
              target: "@current-situation",
              edits: [{ op: "replace", locator: ["地点"], value: "新的地点" }],
            },
          ],
        },
      },
      {
        id: "write-listed-document",
        name: "world_revision_write_file",
        arguments: {
          documents: [{ path: "opening.md", contents: "不能写入。" }],
        },
      },
    ]);
    expect(written!.isError).toBe(false);
    expect(patched!.isError).toBe(false);
    expect(refused!.isError).toBe(true);
  });
});

describe("authoring preload in the compiled request", () => {
  const playPreset: PlayPresetBinding = (() => {
    const files = defaultPlayPresetFilesForLocale("zh-CN");
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    return {
      id: "preload",
      name: "preload",
      revision: "rev-preload",
      definition: parsed.definition,
      files,
      scriptsEnabled: true,
    };
  })();
  const modelBinding = createMinimalFileNativePreviewInput({
    provider: "anthropic_messages",
    modelId: "preload-model",
    contextWindowTokens: 200_000,
    maxOutputTokens: 4096,
    playerInput: "",
    playerInputPlacement: "bootstrap",
    locale: "zh-CN",
  }).modelBinding;

  function compileSetting(preload?: { source: string; markdown: string }[]) {
    return new FileNativePromptCompiler().compileSettingImprovement({
      gameplay: fictionGameplay,
      contentPackageTitle: "Preload",
      playPreset,
      modelBinding,
      tools: settingImprovementToolDefinitions("zh-CN", fictionGameplay),
      ...(preload === undefined ? {} : { preload }),
    });
  }

  test("preload lands as one world_context message after every author prompt", () => {
    const { blocks } = preloadFor();
    const compiled = compileSetting(blocks);
    const last = compiled.logicalMessages.at(-1)!;
    expect(last.role).toBe("world_context");
    expect(last.promptId).toBe("runtime.preload");
    expect(last.blocks.map(({ source }) => source)).toEqual(
      blocks.map(({ source }) => source),
    );
    expect(last.markdown).toContain("@current-situation");
  });

  test("the stable prefix bytes are unchanged by the preload", () => {
    const without = compileSetting();
    const withPreload = compileSetting(preloadFor().blocks);
    const stable = (messages: typeof without.logicalMessages) =>
      messages
        .filter(
          ({ role }) =>
            role === "runtime_system" || role === "author_instruction",
        )
        .map(({ markdown }) => markdown);
    expect(stable(withPreload.logicalMessages)).toEqual(
      stable(without.logicalMessages),
    );
    expect(withPreload.logicalMessages.length).toBe(
      without.logicalMessages.length + 1,
    );
  });
});

for (const locale of ["en", "zh-CN"] as const)
  for (const prefix of ["setting", "world_revision"] as const) {
    test(`${prefix} in ${locale} rejects legacy envelopes and invalid locators while settling authorized sibling patches in order`, () => {
      const files = minimalFileNativeContentScaffold(locale);
      const state = files
        .filter((f) => f.path !== "opening.md")
        .map((f) => ({ ...f, path: f.path.replace(/^world\//u, "state/") }));
      const options = { locale, preview: () => preview };
      const tx =
        prefix === "setting"
          ? new SettingAuthoringTransaction({ ...options, baseFiles: files })
          : new WorldRevisionAuthoringTransaction({
              ...options,
              baseFiles: state,
              immutableBaseFiles: state,
              history: { scope: "world", entries: [] },
            });
      const document = "@current-situation";
      const patch = (id: string, args: Record<string, unknown>) => ({
        id,
        name: prefix + "_patch",
        arguments: { documents: [{ target: document, edits: [args] }] },
      });
      const edit = { op: "add", locator: ["first"], value: false };
      expect(tx.execute([patch("unread", edit)])[0]?.isError).toBe(true);
      const read = {
        id: "read",
        name: prefix + "_read",
        arguments: { documents: [document] },
      };
      expect(tx.execute([read])[0]?.isError).toBe(false);
      const results = tx.execute([
        patch("first", edit),
        patch("wrapped", { ...edit, locator: { yaml: ["bad"] } }),
        {
          id: "old-envelope",
          name: prefix + "_patch",
          arguments: { document, ...edit },
        },
        patch("second", { op: "add", locator: ["second"], value: 42 }),
        read,
      ]);
      expect(results.map((r) => r.isError)).toEqual([
        false,
        true,
        true,
        false,
        false,
      ]);
      expect(results[1]?.markdown).toContain(
        locale === "en"
          ? "Pass locator as an array directly, without a yaml wrapper."
          : "locator 直接传数组，不用 yaml 包装。",
      );
      expect(results[2]?.markdown).toContain(prefix + "_patch");
      expect(results[2]?.markdown).toContain("documents");
      expect(results[4]?.markdown).toContain("first: false");
      expect(results[4]?.markdown).toContain("second: 42");
      expect(results[4]?.markdown).not.toContain("bad:");
    });
  }
