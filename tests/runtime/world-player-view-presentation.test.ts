import { join } from "node:path";
import { migrateLegacyPlayerViews } from "../../src/runtime/extension/LegacyPlayerViewMigration.ts";
import type { PlayPresetPlayerViewPanel } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  previewLocalPlayerViews,
  projectWorldPlayerViewPanels,
} from "../../src/runtime/extension/PlayerViewPanelProjector.ts";
import { describe, expect, test } from "vitest";
import { parse, stringify } from "yaml";
import {
  presentationResourceClosure,
  readPlayerViewPresentations,
} from "../../src/shared/player-view-presentation.ts";
import { PackageScriptPermissions } from "../../src/runtime/extension/PackageScriptPermissions.ts";

function fixture(
  presentation: unknown,
  extra: { path: string; contents: string }[] = [],
) {
  return [
    {
      path: "control/player-views.yaml",
      contents: stringify({
        format: "narraeon.player-views/v1",
        views: [
          {
            id: "status",
            title: "Status",
            items: [{ id: "hp", label: "HP", select: { document: "@hero" } }],
            presentation,
          },
        ],
      }),
    },
    { path: "control/renderers/status.html", contents: "<div id='hp'></div>" },
    {
      path: "control/scripts/status.js",
      contents: 'document.querySelector("#hp").textContent = "HP";',
    },
    { path: "control/assets/style.css", contents: "div {color: red}" },
    ...extra,
  ];
}
const custom = {
  rendererMode: "app",
  renderer: "renderers/status.html",
  scripts: ["scripts/status.js"],
  assets: ["assets/style.css"],
  config: {
    layout: "grid",
    groups: [{ id: "health", label: "Health", itemIds: ["hp"] }],
  },
};
describe("world-owned view presentation declarations", () => {
  test("default ordinary views specify no separate panel or grant", () => {
    const files = fixture(undefined);
    expect(readPlayerViewPresentations(files).presentations.size).toBe(0);
    expect(PackageScriptPermissions.currentGrants(files)).toEqual([]);
  });
  test("exact closure and source-mode determine current grants", () => {
    const files = fixture(custom);
    const read = readPlayerViewPresentations(files);
    expect(read.errors.size).toBe(0);
    expect(read.presentations.get("status")).toMatchObject({
      mount: "sidebar",
      rendererMode: "app",
      config: { layout: "grid" },
    });
    expect(
      Object.keys(
        presentationResourceClosure(
          read.presentations.get("status")!,
          read.resources,
        ),
      ),
    ).toEqual([
      "renderers/status.html",
      "scripts/status.js",
      "assets/style.css",
    ]);
    const grants = PackageScriptPermissions.currentGrants(files);
    expect(grants).toHaveLength(1);
    expect(PackageScriptPermissions.status(files, grants).enabled).toBe(true);
    expect(
      PackageScriptPermissions.currentGrants([
        ...files,
        { path: "state/hero.yaml", contents: "hp: 25" },
        { path: "control/assets/unused.css", contents: "body {}" },
      ]),
    ).toEqual(grants);
    expect(
      PackageScriptPermissions.status(
        files.map((file) =>
          file.path.endsWith("style.css")
            ? { ...file, contents: "div {color: blue}" }
            : file,
        ),
        grants,
      ).enabled,
    ).toBe(false);
    const documentFiles = fixture({ ...custom, rendererMode: "document" });
    expect(PackageScriptPermissions.currentGrants(documentFiles)).toEqual([]);
  });
  test("local preview and committed projection share exact values, visibility and authorization", () => {
    const files = fixture(custom, [
      {
        path: "world/hero.yaml",
        contents:
          "$document:\n  id: character.hero\n  ref: hero\n  title: Hero\n  summary: hero\n  aliases: []\nhp: 25\n",
      },
    ]);
    const grants = PackageScriptPermissions.currentGrants(files);
    const preview = previewLocalPlayerViews(
      { kind: "package", id: "package-test" },
      files,
      [],
    );
    expect(preview.playerViews.diagnostics).toEqual([]);
    expect(preview.panels).toHaveLength(1);
    expect(preview.panels[0]).toMatchObject({
      lifecycle: "current_view",
      head: "draft",
      source: { viewId: "status" },
      payload: { items: [{ id: "hp", value: { hp: 25 } }] },
      frontend: { trustedLocalCode: false },
    });
    const input = {
      worldId: "world-test",
      head: "test-head",
      playerViews: preview.playerViews,
    };
    const [panel] = projectWorldPlayerViewPanels(input, files, grants);
    expect(panel).toMatchObject({
      head: "test-head",
      worldId: "world-test",
      frontend: { trustedLocalCode: true },
    });
    expect(panel?.preset).toBeUndefined();
    expect(
      projectWorldPlayerViewPanels(input, files, grants, new Set(["status"])),
    ).toEqual([]);
    const changed = files.map((file) =>
      file.path.endsWith("style.css")
        ? { ...file, contents: "div {color: blue}" }
        : file,
    );
    expect(
      projectWorldPlayerViewPanels(input, changed, grants)[0]?.frontend
        .trustedLocalCode,
    ).toBe(false);
  });
  test("draft preview retains invalid presentation diagnostics and ordinary view data", () => {
    const files = fixture({ ...custom, assets: ["assets/data.json"] }, [
      {
        path: "world/hero.yaml",
        contents:
          "$document:\n  id: character.hero\n  ref: hero\n  title: Hero\n  summary: hero\n  aliases: []\nhp: 25\n",
      },
    ]);
    const preview = previewLocalPlayerViews(
      { kind: "package", id: "package-test" },
      files,
      [],
    );
    expect(preview.panels).toEqual([]);
    expect(preview.playerViews.views[0]?.items).toMatchObject([
      { id: "hp", value: { hp: 25 } },
    ]);
    expect(preview.playerViews.diagnostics).toContainEqual({
      code: "invalid_control",
      viewId: "status",
      message: "Missing player-view resource: assets/data.json",
    });
  });
  test("JSON assets are accepted by package and revision inspection, not arbitrary JSON", async () => {
    const { inspectContentPackageCurrentTree } =
      await import("../../src/runtime/content/FileNativeContentTree.ts");
    const { minimalFileNativeContentScaffold } =
      await import("../../src/runtime/content/ContentWorkspace.ts");
    const { WorldDocumentStore } =
      await import("../../src/runtime/world/WorldDocumentStore.ts");
    const assets = [
      { path: "control/assets/data.json", contents: '{"x":42}' },
      { path: "control/assets/nested/data.json", contents: '{"x":42}' },
    ];
    const invalid = [
      "control/other.json",
      "control/renderers/nested/data.json",
      "world/data.json",
      "state/data.json",
    ];
    const scaffold = minimalFileNativeContentScaffold();
    const files = [...scaffold, ...assets];
    expect(inspectContentPackageCurrentTree(files).issues).toEqual([]);
    for (const layout of ["content_package", "world_revision"] as const) {
      const snapshot = WorldDocumentStore.open({
        layout,
        files: [
          ...files.map((file) =>
            layout === "world_revision" && file.path.startsWith("world/")
              ? { ...file, path: file.path.replace(/^world\//u, "state/") }
              : file,
          ),
          ...invalid.map((path) => ({ path, contents: "{}" })),
        ],
      });
      const inspection = inspectContentPackageCurrentTree(snapshot.files, {
        worldDocumentSnapshot: snapshot,
      });
      expect(
        inspection.issues
          .filter(({ code }) => code === "unsupported_content_file")
          .map(({ path }) => path),
      ).toEqual(expect.arrayContaining(invalid));
      expect(
        inspection.issues.some(({ path }) =>
          assets.some((asset) => asset.path === path),
        ),
      ).toBe(false);
    }
  });
  test("duplicate view identity cannot create two custom projections", () => {
    const files = fixture(custom);
    const source = files[0]!;
    const value = parse(source.contents) as {
      views: Record<string, unknown>[];
    };
    value.views.push({ id: "status", title: "Duplicate", items: [] });
    source.contents = stringify(value);
    const result = readPlayerViewPresentations(files);
    expect(result.presentations.size).toBe(0);
    expect(result.errors.get("status")).toMatch(/Duplicate/u);
    expect(PackageScriptPermissions.currentGrants(files)).toEqual([]);
  });
  test("references outside selected view and missing resources do not render/authorize", () => {
    for (const bad of [
      {
        ...custom,
        config: {
          groups: [{ id: "group", label: "Group", itemIds: ["unselected"] }],
        },
      },
      { ...custom, renderer: "renderers/nope.html" },
      { ...custom, assets: ["assets/../x"] },
      { ...custom, source: { view: "another-world-view" } },
    ]) {
      const files = fixture(bad);
      const read = readPlayerViewPresentations(files);
      expect(read.presentations.size).toBe(0);
      expect(read.errors.get("status")).toBeTypeOf("string");
      expect(PackageScriptPermissions.currentGrants(files)).toEqual([]);
    }
  });
});

test("legacy migration moves only a complete exact declaration and preserves old visibility without grants", () => {
  const files = fixture(undefined).filter(
    ({ path }) => path === "control/player-views.yaml",
  );
  const panel: PlayPresetPlayerViewPanel = {
    id: "old-panel",
    channel: "old",
    key: "old",
    source: { kind: "player_view", view: "status", itemIds: ["hp"] },
    ...custom,
    mount: "sidebar",
    rendererMode: "app",
    config: {
      layout: "grid",
      theme: "default",
      empty: "show",
      emptyMessage: "",
      groups: [],
    },
  };
  const resources = Object.fromEntries(
    fixture(undefined)
      .slice(1)
      .map(({ path, contents }) => [path.slice(8), contents]),
  );
  const migrated = migrateLegacyPlayerViews(
    files,
    [{ panel, enabled: false }],
    resources,
  );
  expect(migrated.visibility.get("status")).toBe(false);
  expect(
    readPlayerViewPresentations(migrated.files).presentations.has("status"),
  ).toBe(true);
  expect(PackageScriptPermissions.status(migrated.files, []).enabled).toBe(
    false,
  );
  const second = migrateLegacyPlayerViews(
    migrated.files,
    [{ panel, enabled: false }],
    resources,
  );
  expect(second.files).toEqual(migrated.files);
  for (const legacy of [
    [
      {
        panel: { ...panel, source: { ...panel.source, itemIds: ["unknown"] } },
        enabled: false,
      },
    ],
    [
      { panel, enabled: false },
      { panel: { ...panel, id: "other-panel" }, enabled: false },
    ],
    [
      {
        panel: { ...panel, renderer: "renderers/unknown.html" },
        enabled: false,
      },
    ],
  ]) {
    const notMigrated = migrateLegacyPlayerViews(files, legacy, resources);
    expect(notMigrated.files).toEqual(files);
    expect(notMigrated.visibility.get("status")).toBe(false);
  }
  const conflict = [
    ...files,
    {
      path: "control/renderers/status.html",
      contents: "different local renderer",
    },
  ];
  expect(
    migrateLegacyPlayerViews(conflict, [{ panel, enabled: true }], resources)
      .files,
  ).toEqual(conflict);
});

test.each([
  { label: "unrestricted", itemIds: undefined, exact: true },
  { label: "full same-order", itemIds: ["current", "other"], exact: true },
  { label: "partial", itemIds: ["current"], exact: false },
  { label: "reordered", itemIds: ["other", "current"], exact: false },
])(
  "startup migrates $label legacy panel without changing view scope, archives originals, preserves visibility and grants",
  ({ itemIds, exact }) => assertLegacyMigration(itemIds, exact),
);

async function assertLegacyMigration(
  itemIds: string[] | undefined,
  exact: boolean,
): Promise<void> {
  const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { V1Runtime } = await import("../../src/runtime/V1Runtime.ts");
  const { FileNativeWorldStore } =
    await import("../../src/runtime/world/FileNativeWorldStore.ts");
  const { FileNativePlayPresetStore, revisionForPlayPresetFiles } =
    await import("../../src/runtime/play/FileNativePlayPresetStore.ts");
  const { WorldExtensionControls } =
    await import("../../src/runtime/extension/WorldExtensionControls.ts");
  const { minimalFileNativeContentScaffold } =
    await import("../../src/runtime/content/ContentWorkspace.ts");
  const { createMinimalFileNativePreviewInput } =
    await import("../../src/runtime/prompt/FileNativePromptCompiler.ts");
  const { firstPartyStatusPanelPresetFilesForLocale } =
    await import("../support/legacyStatusPanelFiles.ts");
  const root = await mkdtemp(join(tmpdir(), "narraeon-panel-migration-"));
  const options = { dataRoot: root, configRoot: join(root, "config") };
  try {
    const runtime = new V1Runtime(options);
    await runtime.initialize();
    const files = minimalFileNativeContentScaffold().map((file) =>
      file.path === "control/player-views.yaml"
        ? {
            ...file,
            contents: stringify({
              format: "narraeon.player-views/v1",
              views: [
                {
                  id: "status",
                  title: "Status",
                  items: [
                    {
                      id: "current",
                      label: "Situation",
                      select: { document: "@current-situation" },
                    },
                    {
                      id: "other",
                      label: "Other",
                      select: { document: "@current-situation" },
                    },
                  ],
                },
              ],
            }),
          }
        : file,
    );
    const preview = createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "fixture",
      contextWindowTokens: 64000,
      maxOutputTokens: 8192,
      playerInput: "hello",
      playerInputPlacement: "append",
    });
    const worlds = new FileNativeWorldStore(root);
    const created = await worlds.createFromContentPackage({
      operationId: "create-legacy",
      sourcePackageId: "source",
      sourcePackageTitle: "Legacy world",
      packageFiles: files,
      prompt: {
        hostBinding: preview.hostBinding,
        modelBinding: {
          ...preview.modelBinding,
          endpointFingerprint: "fixture",
        },
      },
    });
    const worldId = created.world.worldId;
    const oldHead = await worlds.currentHead(worldId);
    const oldViews = await worlds.renderPlayerViewsAtHead(worldId, oldHead);
    expect(oldViews.views[0]?.items.map(({ id }) => id)).toEqual([
      "current",
      "other",
    ]);
    const legacyFiles = firstPartyStatusPanelPresetFilesForLocale("en");
    if (itemIds !== undefined) {
      const manifest = parse(legacyFiles["orchestration.yaml"]!) as {
        playerViewPanels: PlayPresetPlayerViewPanel[];
      };
      manifest.playerViewPanels[0]!.source.itemIds = itemIds;
      legacyFiles["orchestration.yaml"] = stringify(manifest);
    }
    const presetId = "legacy-view-preset";
    const revision = revisionForPlayPresetFiles(legacyFiles);
    const libraryPath = join(
      options.configRoot,
      "file-native-orchestrations.json",
    );
    const raw = JSON.parse(await readFile(libraryPath, "utf8")) as {
      schemaVersion: number;
      orchestrations: unknown[];
    };
    raw.schemaVersion = 2;
    raw.orchestrations.push({
      id: presetId,
      name: "Legacy",
      currentRevision: revision,
      revisions: { [revision]: legacyFiles },
      scriptsEnabled: true,
    });
    await writeFile(libraryPath, JSON.stringify(raw));
    await worlds.updatePreferences(worldId, (previous) =>
      Promise.resolve({
        ...previous,
        presetId,
      }),
    );
    await WorldExtensionControls.write(
      join(root, "worlds-file-native", worldId),
      {
        schemaVersion: 1,
        revision: 1,
        entries: {
          [`preset:${presetId}:panel:current_view`]: {
            generation: 1,
            enabled: false,
            override: false,
          },
        },
      },
    );
    const cold = new V1Runtime(options);
    await cold.initialize();
    const afterHead = await worlds.currentHead(worldId);
    expect(await worlds.renderPlayerViewsAtHead(worldId, afterHead)).toEqual(
      oldViews,
    );
    if (exact) expect(afterHead).not.toBe(oldHead);
    else expect(afterHead).toBe(oldHead);
    const read = async (rt: InstanceType<typeof V1Runtime>) => {
      const answer = await rt.handle({
        type: "world.play-decorations.read",
        worldId,
      });
      return answer.result as {
        head: string;
        playerViewPanels: ReturnType<typeof projectWorldPlayerViewPanels>;
        suppressedPlayerViewIds: string[];
        extensionControls: { items: { key: string; enabled: boolean }[] };
      };
    };
    const hidden = await read(cold);
    expect(hidden.playerViewPanels).toHaveLength(0);
    expect(hidden.suppressedPlayerViewIds).toContain("status");
    expect(
      hidden.extensionControls.items.some(({ key }) =>
        key.includes("panel:current_view"),
      ),
    ).toBe(false);
    const updatedStore = new FileNativePlayPresetStore(options.configRoot);
    expect(
      (await updatedStore.bindApplied(presetId)).files["orchestration.yaml"],
    ).not.toContain("playerViewPanels:");
    expect((await updatedStore.readRevision(presetId, revision)).files).toEqual(
      legacyFiles,
    );
    const backup = JSON.parse(
      await readFile(
        join(
          options.configRoot,
          "migration-backups",
          "player-view-panels",
          presetId,
          revision + ".json",
        ),
        "utf8",
      ),
    ) as { path: string; contents: string }[];
    expect(
      Object.fromEntries(
        backup.map(({ path, contents }: { path: string; contents: string }) => [
          path,
          contents,
        ]),
      ),
    ).toEqual(legacyFiles);
    const restarted = new V1Runtime(options);
    await restarted.initialize();
    const stillHidden = await read(restarted);
    expect(stillHidden.head).toBe(afterHead);
    expect(stillHidden.suppressedPlayerViewIds).toContain("status");
    await restarted.handle({
      type: "world.extensions.set",
      worldId,
      key: "view:status",
      value: "on",
    });
    expect(await worlds.renderPlayerViewsAtHead(worldId, afterHead)).toEqual(
      oldViews,
    );
    const shown = await read(restarted);
    expect(shown).toMatchObject({ playerViews: oldViews });
    expect(
      (await restarted.handle({ type: "world.read", worldId })).result,
    ).toMatchObject({ playerViews: oldViews });
    if (!exact) {
      expect(shown.playerViewPanels).toEqual([]);
      expect(shown.suppressedPlayerViewIds).not.toContain("status");
      expect(shown.head).toBe(oldHead);
      const latest = new V1Runtime(options);
      await latest.initialize();
      const ordinary = await read(latest);
      expect(ordinary.head).toBe(oldHead);
      expect(ordinary.playerViewPanels).toEqual([]);
      expect(ordinary.suppressedPlayerViewIds).not.toContain("status");
      expect(await worlds.renderPlayerViewsAtHead(worldId, oldHead)).toEqual(
        oldViews,
      );
      return;
    }
    expect(shown.playerViewPanels[0]).toMatchObject({
      lifecycle: "current_view",
      head: afterHead,
      frontend: { trustedLocalCode: false },
    });
    await restarted.handle({
      type: "world.package-scripts.set",
      worldId,
      enabled: true,
    });
    await worlds.updatePreferences(worldId, (previous) =>
      Promise.resolve({
        ...previous,
        presetId: "missing-preset",
      }),
    );
    expect(
      (await read(restarted)).playerViewPanels[0]?.frontend.trustedLocalCode,
    ).toBe(true);
    expect(
      (await restarted.handle({ type: "world.read", worldId })).result,
    ).toMatchObject({
      playerViewPanels: [{ frontend: { trustedLocalCode: true } }],
    });
    // The old immutable endpoint was never edited and no startup/ordinary read remigrates it.
    await worlds.rewindPlayerRevision(worldId, oldHead);
    const rewound = await read(restarted);
    expect(rewound.head).toBe(oldHead);
    expect(rewound.playerViewPanels).toHaveLength(0);
    expect(rewound.suppressedPlayerViewIds).not.toContain("status");
    const final = new V1Runtime(options);
    await final.initialize();
    expect((await read(final)).head).toBe(oldHead);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
