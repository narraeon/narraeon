import { renderPlayerImages } from "../../shared/PlayerImageRenderer.ts";
import { mediaAssetView, type MediaAsset } from "../../protocol/media.ts";
import {
  readPlayerViewPresentations,
  presentationResourceClosure,
  type PlayerViewPresentation,
} from "../../shared/player-view-presentation.ts";
import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import { PackageScriptPermissions } from "./PackageScriptPermissions.ts";
import { PlayerViewRenderer } from "../../shared/PlayerViewRenderer.ts";
import { WorldDocumentStore } from "../world/WorldDocumentStore.ts";
import type { ObjectTarget } from "../../protocol/objectPreferences.ts";
import type { ArtifactPayload } from "../artifact/FileNativeArtifactStore.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import {
  builtinStatusPanel,
  builtinStatusPanelView,
} from "./BuiltinExtensions.ts";
import type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "../../protocol/playerViews.ts";
import {
  projectPlayerViewPanelForFrontend,
  projectWorldViewPanelForFrontend,
  type FrontendExtensionBundle,
} from "./FrontendExtensionBundle.ts";
import type {
  PlayPresetBinding,
  PlayPresetPlayerViewPanel,
} from "../play/FileNativePlayPresetStore.ts";

export interface FrontendPlayerViewPanelProjection {
  panelId: string;
  worldId: string;
  preset?: { id: string; revision: string };
  lifecycle: "current_preset" | "current_view";
  source: { kind: "player_view"; viewId: string; itemIds?: string[] };
  authority: "committed_player_view_projection";
  head: string;
  channel: string;
  key: string;
  contentType: "application/json";
  payload: ArtifactPayload;
  projection: "upsert";
  diagnostics: PlayerViewDiagnostic[];
  frontend: FrontendExtensionBundle;
}

export interface PlayerViewPanelProjectionInput {
  worldId: string;
  head: string;
  playerViews: {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
  };
  binding: PlayPresetBinding;
}

/**
 * Deep projection seam for author-declared panels backed by committed player
 * views.  The projector only receives the already-safe view result; it never
 * opens world files or guesses a selector.  The selected preset is explicit
 * current-preset state, unlike operation-frozen artifact bundles.
 */
export function projectPlayerViewPanels(
  input: PlayerViewPanelProjectionInput,
  statusStyle?: {
    locale: AppLocale;
    hiddenViewIds?: ReadonlySet<string>;
    coveredViewIds?: ReadonlySet<string>;
  },
): FrontendPlayerViewPanelProjection[] {
  const panels: FrontendPlayerViewPanelProjection[] = [];
  if (statusStyle !== undefined) {
    const view = builtinStatusPanelView(
      input.playerViews.views.filter(
        ({ id }) =>
          !statusStyle.hiddenViewIds?.has(id) &&
          !statusStyle.coveredViewIds?.has(id),
      ),
    );
    if (view !== undefined && !statusStyle.hiddenViewIds?.has(view.id)) {
      const { panel, binding } = builtinStatusPanel(
        input.binding,
        view.id,
        statusStyle.locale,
      );
      panels.push(projectPanel(panel, { ...input, binding }));
    }
  }
  return panels;
}

/** A view's presentation uses only its own already resolved fields and resources.
 * Neither the shared preset nor a model request selects its data. */
export function projectWorldPlayerViewPanels(
  input: Omit<PlayerViewPanelProjectionInput, "binding">,
  controlFiles: readonly ContentTreeFile[],
  grants: readonly string[],
  hiddenViewIds: ReadonlySet<string> = new Set(),
): FrontendPlayerViewPanelProjection[] {
  const { presentations, resources } =
    readPlayerViewPresentations(controlFiles);
  const panels: FrontendPlayerViewPanelProjection[] = [];
  for (const view of input.playerViews.views) {
    const presentation = presentations.get(view.id);
    if (!presentation || hiddenViewIds.has(view.id)) continue;
    const closure = presentationResourceClosure(presentation, resources);
    const fingerprint = PackageScriptPermissions.fingerprint(closure);
    const panel = viewPanel(view.id, presentation, fingerprint);
    const authorized =
      presentation.rendererMode === "app" && grants.includes(fingerprint);
    const frontend = projectWorldViewPanelForFrontend(
      panel,
      closure,
      authorized,
    );
    panels.push(projectPanel(panel, input, frontend));
  }
  return panels;
}

/** Same view renderer/host projection, with caller-supplied draft content and
 * the saved local owner's exact grants. Never persists or dispatches anything. */
export function previewLocalPlayerViews(
  target: ObjectTarget,
  files: readonly ContentTreeFile[],
  grants: readonly string[],
  mediaAssets: readonly MediaAsset[] = [],
) {
  const snapshot = WorldDocumentStore.open({
    layout: target.kind === "package" ? "content_package" : "world_revision",
    files,
    mediaAssets,
  });
  const source = files.find(({ path }) => path === "control/player-views.yaml");
  const images = new Map(mediaAssets.map((asset) => [asset.ref, asset]));
  const playerViews = new PlayerViewRenderer().render({
    snapshot,
    control: source?.contents ?? "",
    image(ref) {
      const asset = images.get(ref);
      if (!asset) return undefined;
      const { id, assetUrl, focalPoint } = mediaAssetView(asset, target);
      return { id, assetUrl, title: "", ...(focalPoint ? { focalPoint } : {}) };
    },
  });
  // Invalid custom declarations are ordinary views, not failed read requests.
  // Preserve their view-specific diagnostics for the authoring preview.
  for (const [viewId, message] of readPlayerViewPresentations(files).errors)
    playerViews.diagnostics.push({ code: "invalid_control", viewId, message });
  const worldId = target.id;
  const head = "draft";
  return {
    worldId,
    playerViews: {
      ...playerViews,
      images: renderPlayerImages({
        snapshot,
        assets: mediaAssets,
        owner: target,
        control: source?.contents ?? "",
        frame:
          files.find(({ path }) => path === "control/frame.yaml")?.contents ??
          "",
      }),
    },
    panels: projectWorldPlayerViewPanels(
      { worldId, head, playerViews },
      files,
      grants,
    ),
  };
}

function viewPanel(
  viewId: string,
  presentation: PlayerViewPresentation,
  fingerprint: string,
): PlayPresetPlayerViewPanel {
  return {
    id: viewId,
    source: { kind: "player_view", view: viewId },
    channel: `view:${viewId}`,
    key: viewId,
    ...presentation,
    ...(presentation.renderer === undefined
      ? {}
      : { rendererRevision: fingerprint }),
  };
}

function projectPanel(
  panel: PlayPresetPlayerViewPanel,
  input: Omit<PlayerViewPanelProjectionInput, "binding"> & {
    binding?: PlayPresetBinding;
  },
  frontend = projectPlayerViewPanelForFrontend(panel, input.binding ?? null),
): FrontendPlayerViewPanelProjection {
  const view = input.playerViews.views.find(
    (candidate) => candidate.id === panel.source.view,
  );
  const diagnostics = input.playerViews.diagnostics
    .filter(
      (diagnostic) =>
        diagnostic.viewId === undefined ||
        diagnostic.viewId === panel.source.view,
    )
    .map((diagnostic) => ({ ...diagnostic }));
  const items = selectItems(view, panel);
  const addUnresolved = (itemId: string | undefined, message: string) => {
    if (
      diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "unresolved_selector" &&
          diagnostic.viewId === panel.source.view &&
          diagnostic.itemId === itemId,
      )
    )
      return;
    diagnostics.push({
      code: "unresolved_selector",
      viewId: panel.source.view,
      ...(itemId === undefined ? {} : { itemId }),
      message,
    });
  };
  if (view === undefined)
    addUnresolved(
      undefined,
      `The exact player view cannot currently be resolved: ${panel.source.view}`,
    );
  const selectedItemIds = new Set(items.map(({ id }) => id));
  for (const itemId of panel.source.itemIds ?? [])
    if (!selectedItemIds.has(itemId))
      addUnresolved(
        itemId,
        `The exact selector cannot currently be resolved: ${panel.source.view}/${itemId}`,
      );
  for (const group of panel.config.groups)
    for (const itemId of group.itemIds)
      if (!selectedItemIds.has(itemId))
        addUnresolved(
          itemId,
          `An item referenced by the player-view group cannot currently be resolved: ${panel.source.view}/${itemId}`,
        );

  const payload: ArtifactPayload = {
    panelId: panel.id,
    title: panel.config.title ?? view?.title ?? panel.source.view,
    viewId: panel.source.view,
    items: items.map(({ id, label, value }) => ({
      id,
      label,
      value: toArtifactPayload(value),
    })),
    config: {
      layout: panel.config.layout,
      theme: panel.config.theme,
      empty: panel.config.empty,
      emptyMessage: panel.config.emptyMessage,
      groups: panel.config.groups.map((group) => ({
        id: group.id,
        label: group.label,
        itemIds: [...group.itemIds],
      })),
    },
    diagnostics: diagnostics.map((diagnostic) => ({ ...diagnostic })),
    provenance: {
      kind: "committed_player_view_projection",
      lifecycle: frontend.lifecycle ?? "current_preset",
      head: input.head,
    },
  };
  return {
    panelId: panel.id,
    worldId: input.worldId,
    ...(frontend.preset === undefined ? {} : { preset: frontend.preset }),
    lifecycle:
      frontend.lifecycle === "current_view" ? "current_view" : "current_preset",
    source: {
      kind: "player_view",
      viewId: panel.source.view,
      ...(panel.source.itemIds === undefined
        ? {}
        : { itemIds: [...panel.source.itemIds] }),
    },
    authority: "committed_player_view_projection",
    head: input.head,
    channel: panel.channel,
    key: panel.key,
    contentType: "application/json",
    payload,
    projection: "upsert",
    diagnostics,
    frontend,
  };
}

function selectItems(
  view: RenderedPlayerView | undefined,
  panel: PlayPresetPlayerViewPanel,
): RenderedPlayerView["items"] {
  if (view === undefined) return [];
  if (panel.source.itemIds === undefined) return view.items;
  const byId = new Map(view.items.map((item) => [item.id, item]));
  return panel.source.itemIds.flatMap((id) => {
    const item = byId.get(id);
    return item === undefined ? [] : [item];
  });
}

function toArtifactPayload(value: unknown, depth = 0): ArtifactPayload {
  if (depth > 16) return "[UI depth limit reached]";
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value;
  if (Array.isArray(value))
    return value.map((entry) => toArtifactPayload(entry, depth + 1));
  if (isRecord(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        toArtifactPayload(child, depth + 1),
      ]),
    );
  return "[Unable to display]";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
