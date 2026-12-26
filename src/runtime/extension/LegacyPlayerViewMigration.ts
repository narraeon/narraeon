import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import type { PlayPresetPlayerViewPanel } from "../play/FileNativePlayPresetStore.ts";
import {
  playerViewResources,
  parsePlayerViewPresentation,
  presentationResourceClosure,
} from "../../shared/player-view-presentation.ts";
import { parseRestrictedYamlDocument } from "../../shared/restricted-yaml.ts";

interface LegacyPanel {
  panel: PlayPresetPlayerViewPanel;
  enabled: boolean;
}

/** Only exact, unambiguous declarations can move. The caller retains the old
 * preset archive even for successful moves; no grant follows the declaration. */
export function migrateLegacyPlayerViews(
  files: readonly ContentTreeFile[],
  legacy: readonly LegacyPanel[],
  presetFiles: Record<string, string>,
): { files: ContentTreeFile[]; visibility: Map<string, boolean> } {
  const result = files.map((file) => ({ ...file }));
  const visibility = new Map<string, boolean>();
  const source = result.find(
    ({ path }) => path === "control/player-views.yaml",
  );
  if (!source || source.encoding !== undefined)
    return { files: result, visibility };
  const { document } = parseRestrictedYamlDocument(source.contents, {
    rejectRawControlCharacters: true,
  });
  const control: unknown = document?.toJS({ maxAliasCount: 0 });
  if (!document || !record(control) || !Array.isArray(control.views))
    return { files: result, visibility };
  const resources = playerViewResources(result);
  let changed = false;
  for (const [index, view] of control.views.entries()) {
    if (
      !record(view) ||
      typeof view.id !== "string" ||
      !Array.isArray(view.items)
    )
      continue;
    if (
      control.views.filter(
        (entry: unknown) => record(entry) && entry.id === view.id,
      ).length !== 1
    )
      continue;
    const candidates = legacy.filter(
      ({ panel }) => panel.source.view === view.id,
    );
    if (candidates.length === 0) continue;
    // Existing view visibility is superseded only by the old actually shown
    // panel(s); a hidden old view must remain hidden even if conversion fails.
    visibility.set(
      view.id,
      candidates.some(({ enabled }) => enabled),
    );
    if (candidates.length !== 1 || view.presentation !== undefined) continue;
    const panel = candidates[0]!.panel;
    const byId = new Map<string, Record<string, unknown>>();
    for (const item of view.items) {
      if (record(item) && typeof item.id === "string") byId.set(item.id, item);
    }
    if (byId.size !== view.items.length) continue;
    const itemIds = panel.source.itemIds ?? [...byId.keys()];
    if (
      new Set(itemIds).size !== itemIds.length ||
      itemIds.some((id) => !byId.has(id))
    )
      continue;
    if (itemIds.length === 0) continue;
    try {
      const presentation = parsePlayerViewPresentation(
        {
          mount: panel.mount,
          rendererMode: panel.rendererMode,
          ...(panel.renderer === undefined ? {} : { renderer: panel.renderer }),
          ...(panel.regex === undefined ? {} : { regex: panel.regex }),
          ...(panel.scripts === undefined ? {} : { scripts: panel.scripts }),
          ...(panel.assets === undefined ? {} : { assets: panel.assets }),
          config: panel.config,
        },
        itemIds,
      );
      if (!presentation) continue;
      const closure = presentationResourceClosure(presentation, presetFiles);
      if (
        Object.entries(closure).some(([path, contents]) =>
          result.some(
            (file) =>
              file.path === `control/${path}` &&
              (file.encoding !== undefined || file.contents !== contents),
          ),
        )
      )
        continue;
      // Recreate the old exact selector scope and item order on the view itself.
      document.setIn(
        ["views", index, "items"],
        itemIds.map((id) => byId.get(id)!),
      );
      document.setIn(["views", index, "presentation"], presentation);
      changed = true;
      for (const [path, contents] of Object.entries(closure)) {
        if (!Object.hasOwn(resources, path)) {
          result.push({ path: `control/${path}`, contents });
          resources[path] = contents;
        }
      }
    } catch {
      // Invalid or missing target/resource: ordinary card, archived original.
    }
  }
  if (changed) source.contents = document.toString();
  return { files: result, visibility };
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
