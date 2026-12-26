import { stringify, parse } from "yaml";
import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import {
  applicationPresetFilesForLocale,
  orchestrationManifest,
} from "../../src/shared/application-preset-files.ts";
import { firstPartyStatusPanelAssetsForLocale } from "../../src/shared/first-party-player-view.ts";

export function firstPartyStatusPanelPresetFilesForLocale(locale: AppLocale) {
  const files = {
    ...applicationPresetFilesForLocale(locale),
    ...firstPartyStatusPanelAssetsForLocale(locale),
  };
  const manifest = parse(files[orchestrationManifest]!) as Record<
    string,
    unknown
  >;
  manifest.playerViewPanels = [
    {
      id: "current_view",
      source: { kind: "player_view", view: "status" },
      channel: "player.view.current",
      key: "current",
      mount: "sidebar",
      rendererMode: "app",
      renderer: "renderers/player-view-status.html",
      rendererRevision: "v1",
      scripts: ["scripts/player-view-status.js"],
      assets: ["assets/player-view-status.css"],
      config: {
        title: locale === "zh-CN" ? "当前状态" : "Current status",
        layout: "stack",
        theme: "parchment",
        empty: "message",
        emptyMessage: "Nothing to display yet.",
        groups: [],
      },
    },
  ];
  manifest.extensions = [
    ...Object.keys(firstPartyStatusPanelAssetsForLocale(locale)),
  ];
  files[orchestrationManifest] = stringify(manifest);
  return files;
}
export const firstPartyStatusPanelPresetFiles =
  firstPartyStatusPanelPresetFilesForLocale("en");
