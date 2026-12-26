import {
  previewLocalPlayerViews,
  projectWorldPlayerViewPanels,
} from "../../src/runtime/extension/PlayerViewPanelProjector.ts";
import { describe, expect, test } from "vitest";
import { stringify } from "yaml";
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
