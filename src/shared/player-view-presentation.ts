import { parseRestrictedYamlDocument } from "./restricted-yaml.ts";

export const playerViewsControlPath = "control/player-views.yaml";
export type PlayerViewMount =
  | "story"
  | "sidebar"
  | "composer_above"
  | "composer_below"
  | "overlay"
  | "debug";

export const playerViewMounts: readonly PlayerViewMount[] = [
  "story",
  "sidebar",
  "composer_above",
  "composer_below",
  "overlay",
  "debug",
];

export interface PlayerViewPresentation {
  mount: PlayerViewMount;
  rendererMode: "document" | "app";
  renderer?: string;
  regex?: string;
  scripts?: string[];
  assets?: string[];
  config: {
    title?: string;
    layout: "stack" | "grid";
    theme: string;
    empty: "hide" | "message" | "show";
    emptyMessage: string;
    groups: { id: string; label: string; itemIds: string[] }[];
  };
}

interface ControlFile {
  path: string;
  contents: string;
  encoding?: string;
}

export function playerViewResources(files: readonly ControlFile[]) {
  return Object.fromEntries(
    files.flatMap(({ path, contents, encoding }) =>
      path.startsWith("control/") && encoding === undefined
        ? [[path.slice("control/".length), contents]]
        : [],
    ),
  );
}

export function presentationResourceClosure(
  presentation: PlayerViewPresentation,
  resources: Record<string, string>,
): Record<string, string> {
  const paths = [
    presentation.renderer,
    presentation.regex,
    ...(presentation.scripts ?? []),
    ...(presentation.assets ?? []),
  ].filter((path): path is string => path !== undefined);
  return Object.fromEntries(
    paths.map((path) => {
      if (!Object.hasOwn(resources, path))
        throw new Error(`Missing player-view resource: ${path}`);
      return [path, resources[path]!];
    }),
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      throw new Error(`Unknown presentation field: ${key}`);
}

const resourcePatterns = {
  renderer: /^renderers\/[A-Za-z0-9][A-Za-z0-9._-]*\.html$/u,
  regex: /^regex\/[A-Za-z0-9][A-Za-z0-9._-]*\.yaml$/u,
  script: /^scripts\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u,
  asset: /^assets\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u,
};
type PlayerViewResourceKind = keyof typeof resourcePatterns;

/** Classify a resource path relative to control/. The declaration and editors
 * accept exactly these paths, not arbitrary files or world/state documents. */
export function playerViewResourceKind(
  path: string,
): PlayerViewResourceKind | undefined {
  if (
    path.split("/").some((part) => part === "." || part === ".." || part === "")
  )
    return undefined;
  return (Object.keys(resourcePatterns) as PlayerViewResourceKind[]).find(
    (kind) => resourcePatterns[kind].test(path),
  );
}

function pathValue(
  value: unknown,
  name: PlayerViewResourceKind,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || playerViewResourceKind(value) !== name)
    throw new Error(`Invalid player-view ${name} resource`);
  return value;
}

function pathList(value: unknown, name: PlayerViewResourceKind, max: number) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > max)
    throw new Error(`Invalid player-view ${name} resource list`);
  const paths = value.map((entry: unknown) => {
    const path = pathValue(entry, name);
    if (path === undefined)
      throw new Error(`Invalid player-view ${name} resource`);
    return path;
  });
  if (new Set(paths).size !== paths.length)
    throw new Error(`Duplicate player-view ${name} resource`);
  return paths;
}

/** Optional local declaration. Data selectors remain exclusively on the view. */
export function parsePlayerViewPresentation(
  value: unknown,
  itemIds: readonly string[],
): PlayerViewPresentation | undefined {
  if (value === undefined) return undefined;
  if (!record(value)) throw new Error("Player-view presentation must be a map");
  keys(value, [
    "mount",
    "rendererMode",
    "renderer",
    "regex",
    "scripts",
    "assets",
    "config",
  ]);
  const mount = value.mount ?? "sidebar";
  if (!playerViewMounts.includes(mount as PlayerViewMount))
    throw new Error("Invalid player-view mount");
  const renderer = pathValue(value.renderer, "renderer");
  const regex = pathValue(value.regex, "regex");
  const rendererMode = value.rendererMode ?? "document";
  if (rendererMode !== "document" && rendererMode !== "app")
    throw new Error("Invalid player-view renderer mode");
  if (rendererMode === "app" && renderer === undefined)
    throw new Error("An app player view must declare a renderer");
  const scripts = pathList(value.scripts, "script", 16);
  const assets = pathList(value.assets, "asset", 64);
  const config = value.config ?? {};
  if (!record(config))
    throw new Error("Player-view presentation config must be a map");
  keys(config, ["title", "layout", "theme", "empty", "emptyMessage", "groups"]);
  const title = config.title;
  if (
    title !== undefined &&
    (typeof title !== "string" || !title.trim() || title.length > 256)
  )
    throw new Error("Invalid player-view presentation title");
  const layout = config.layout ?? "stack";
  if (layout !== "stack" && layout !== "grid")
    throw new Error("Invalid player-view layout");
  const theme = config.theme ?? "default";
  if (typeof theme !== "string" || !/^[a-z][a-z0-9._/-]{0,63}$/u.test(theme))
    throw new Error("Invalid player-view theme");
  const empty = config.empty ?? "message";
  if (empty !== "hide" && empty !== "message" && empty !== "show")
    throw new Error("Invalid player-view empty display");
  const emptyMessage = config.emptyMessage ?? "";
  if (typeof emptyMessage !== "string" || emptyMessage.length > 256)
    throw new Error("Invalid player-view empty message");
  const rawGroups = config.groups ?? [];
  if (!Array.isArray(rawGroups))
    throw new Error("Player-view groups must be a list");
  const groups = rawGroups.map((group: unknown) => {
    if (!record(group)) throw new Error("Player-view group must be a map");
    keys(group, ["id", "label", "itemIds"]);
    const { id, label } = group;
    if (typeof id !== "string" || !id.trim() || typeof label !== "string")
      throw new Error("Invalid player-view group identity");
    const ids: unknown = group.itemIds ?? [];
    if (
      !Array.isArray(ids) ||
      !ids.every(
        (item: unknown): item is string =>
          typeof item === "string" && itemIds.includes(item),
      ) ||
      new Set(ids).size !== ids.length
    )
      throw new Error("Player-view group must reference items of this view");
    return { id, label, itemIds: ids };
  });
  if (new Set(groups.map(({ id }) => id)).size !== groups.length)
    throw new Error("Duplicate player-view group");
  return {
    mount: mount as PlayerViewMount,
    rendererMode,
    ...(renderer === undefined ? {} : { renderer }),
    ...(regex === undefined ? {} : { regex }),
    ...(scripts === undefined ? {} : { scripts }),
    ...(assets === undefined ? {} : { assets }),
    config: {
      ...(title === undefined ? {} : { title }),
      layout,
      theme,
      empty,
      emptyMessage,
      groups,
    },
  };
}

/** Parse only authored presentation declarations; invalid views stay ordinary. */
export function readPlayerViewPresentations(files: readonly ControlFile[]): {
  presentations: Map<string, PlayerViewPresentation>;
  errors: Map<string, string>;
  resources: Record<string, string>;
} {
  const resources = playerViewResources(files);
  const presentations = new Map<string, PlayerViewPresentation>();
  const errors = new Map<string, string>();
  const source = files.find(({ path }) => path === playerViewsControlPath);
  if (!source || source.encoding !== undefined)
    return { presentations, errors, resources };
  const { document } = parseRestrictedYamlDocument(source.contents, {
    rejectRawControlCharacters: true,
  });
  const control: unknown = document?.toJS({ maxAliasCount: 0 });
  if (
    !record(control) ||
    control.format !== "narraeon.player-views/v1" ||
    !Array.isArray(control.views)
  )
    return { presentations, errors, resources };
  const counts = new Map<string, number>();
  for (const view of control.views)
    if (record(view) && typeof view.id === "string")
      counts.set(view.id, (counts.get(view.id) ?? 0) + 1);
  for (const view of control.views) {
    if (
      !record(view) ||
      typeof view.id !== "string" ||
      !Array.isArray(view.items) ||
      view.presentation === undefined
    )
      continue;
    const id = view.id;
    if (counts.get(id)! > 1) {
      presentations.delete(id);
      errors.set(id, "Duplicate player-view presentation identity");
      continue;
    }
    try {
      const presentation = parsePlayerViewPresentation(
        view.presentation,
        view.items.flatMap((item: unknown) =>
          record(item) && typeof item.id === "string" ? [item.id] : [],
        ),
      )!;
      presentationResourceClosure(presentation, resources);
      presentations.set(id, presentation);
    } catch (error) {
      errors.set(id, error instanceof Error ? error.message : String(error));
    }
  }
  return { presentations, errors, resources };
}
