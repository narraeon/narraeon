import { readFile } from "node:fs/promises";

import { describe, expect, test } from "vitest";

import { projectPlayerViewPanels } from "../../src/runtime/extension/PlayerViewPanelProjector.ts";
import {
  defaultPlayPresetFiles,
  parsePlayPresetFiles,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";

function binding() {
  const files = structuredClone(defaultPlayPresetFiles);
  files["orchestration.yaml"] = `format: narraeon.orchestration/v1
playPrompts: {}
name: player-view-panel
callChain: call-chain.yaml
mounts: []
playerViewPanels:
  - id: current
    source:
      kind: player_view
      view: status
      itemIds: [clothes, stats]
    channel: panel.current
    key: current
    mount: sidebar
    config:
      title: 当前信息
      layout: grid
      theme: calm
      empty: message
      emptyMessage: 暂无信息
      groups:
        - id: primary
          label: 主要
          itemIds: [clothes]
    renderer: renderers/panel.html
    rendererRevision: v1
    rendererMode: app
    scripts: [scripts/panel.js]
    assets: [assets/panel.css]
extensions:
  - renderers/panel.html
  - scripts/panel.js
  - assets/panel.css
`;
  files["renderers/panel.html"] = "<!doctype html><main></main>";
  files["scripts/panel.js"] = "window.panelReady = true;";
  files["assets/panel.css"] = "body { color: red; }";
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind === "invalid") throw parsed.error;
  return {
    id: "preset-1",
    name: "panel",
    revision: "rev-1",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

describe("player-view-backed panel projector", () => {
  test("历史编排世界专用绑定仅可解码，不能用于当前投影", () => {
    const panelBinding = binding();
    expect(panelBinding.definition.playerViewPanels).toHaveLength(1);
    const projected = projectPlayerViewPanels({
      worldId: "world-1",
      head: "head-2",
      binding: panelBinding,
      playerViews: {
        views: [{ id: "status", title: "Status", items: [] }],
        diagnostics: [],
      },
    });
    expect(projected).toEqual([]);
  });
  test("缺少 playerViewPanels 时不生成空面板，资源声明错误静态拒绝", () => {
    const base = structuredClone(defaultPlayPresetFiles);
    const parsed = parsePlayPresetFiles(base);
    expect(parsed.kind).toBe("valid");
    base["orchestration.yaml"] = `format: narraeon.orchestration/v1
playPrompts: {}
name: invalid-panel
callChain: call-chain.yaml
playerViewPanels:
  - id: panel
    source: { kind: player_view, view: status }
    channel: panel
    key: current
    mount: sidebar
    renderer: renderers/panel.html
    rendererMode: app
    config: {}
extensions: []
`;
    expect(parsePlayPresetFiles(base)).toMatchObject({
      kind: "invalid",
      error: { code: "player_view_panel_renderer_missing" },
    });
  });

  test("移除第一方状态／通用模板后，Runtime 仍走无面板公共路径", async () => {
    const parsed = parsePlayPresetFiles(defaultPlayPresetFiles);
    expect(parsed.kind).toBe("valid");
    if (parsed.kind === "valid")
      expect(parsed.definition.playerViewPanels).toEqual([]);
    const sources = await Promise.all(
      [
        "src/runtime/V1Runtime.ts",
        "src/runtime/extension/FrontendExtensionBundle.ts",
        "src/runtime/extension/PlayerViewPanelProjector.ts",
        "src/web/ArtifactExtensionHost.tsx",
      ].map((path) => readFile(path, "utf8")),
    );
    expect(sources.join("\n")).not.toMatch(
      /first-party-(?:player-view|generic-panels)/u,
    );
  });
});
