import {
  mediaAssetView,
  type MediaAsset,
  type MediaOwner,
} from "../protocol/media.ts";
import {
  publicDisplayImage,
  type DisplayImage,
  type PlayerImages,
} from "../protocol/playerImages.ts";
import {
  parseRestrictedYamlDocument,
  exceedsRestrictedYamlShape,
} from "./restricted-yaml.ts";
import type {
  WorldDocumentQueryResult,
  WorldDocumentSelectNodeQuery,
  WorldDocumentSelector,
} from "./world-documents/WorldDocumentTypes.ts";

interface NodeReader {
  query(request: WorldDocumentSelectNodeQuery): WorldDocumentQueryResult;
}
export interface ImageSelection {
  /** Rooted at the actual frame currentSituation binding. Exact YAML paths. */
  path: string[];
  /** With a path to a reference or list of references, take one entity hop. */
  image?: string[];
  /** Optional explicitly selected public text for a portrait. */
  label?: string[];
}

interface ImageControl {
  background?: {
    scene?: ImageSelection;
    location?: ImageSelection;
    fallback?: string;
  };
  portraits?: ImageSelection;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function control(source: string): unknown {
  const { document } = parseRestrictedYamlDocument(source, {
    rejectRawControlCharacters: true,
  });
  if (document === undefined) return undefined;
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  return exceedsRestrictedYamlShape(value) ? undefined : value;
}
function path(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((part) => typeof part === "string" && part.length > 0)
  );
}
function readSelection(value: unknown): ImageSelection | undefined {
  if (
    !record(value) ||
    !path(value.path) ||
    Object.keys(value).some(
      (key) => !["path", "image", "label"].includes(key),
    ) ||
    (value.image !== undefined && !path(value.image)) ||
    (value.label !== undefined && (!value.image || !path(value.label)))
  )
    return undefined;
  return {
    path: value.path,
    ...(value.image ? { image: value.image } : {}),
    ...(value.label ? { label: value.label } : {}),
  };
}

export function readPlayerImageControl(source: string): {
  configuration: ImageControl;
  problems: string[];
} {
  const parsed = control(source);
  if (!record(parsed) || parsed.images === undefined)
    return { configuration: {}, problems: [] };
  const images = parsed.images;
  if (
    !record(images) ||
    Object.keys(images).some(
      (key) => !["background", "portraits"].includes(key),
    )
  )
    return { configuration: {}, problems: ["Invalid images declaration"] };
  const configuration: ImageControl = {};
  const problems: string[] = [];
  for (const key of ["portraits"] as const) {
    if (images[key] === undefined) continue;
    const selection = readSelection(images[key]);
    if (selection === undefined)
      problems.push("Invalid images.portraits selector");
    else configuration[key] = selection;
  }
  if (images.background !== undefined) {
    if (
      !record(images.background) ||
      Object.keys(images.background).some(
        (key) => !["scene", "location", "fallback"].includes(key),
      )
    )
      problems.push("Invalid images.background declaration");
    else {
      configuration.background = {};
      for (const key of ["scene", "location"] as const) {
        if (images.background[key] === undefined) continue;
        const selection = readSelection(images.background[key]);
        if (
          !selection ||
          selection.label !== undefined ||
          (key === "scene"
            ? selection.image !== undefined
            : selection.image === undefined)
        )
          problems.push("Invalid images.background." + key + " selector");
        else configuration.background[key] = selection;
      }
      const fallback = images.background.fallback;
      if (fallback !== undefined) {
        if (
          typeof fallback !== "string" ||
          !/^@[a-z][a-z0-9-]*$/u.test(fallback)
        )
          problems.push("Invalid images.background.fallback reference");
        else configuration.background.fallback = fallback;
      }
    }
  }
  return { configuration, problems };
}

function reference(value: unknown): string | undefined {
  // select_node returns a structured reference with its resolved target.
  if (
    !record(value) ||
    typeof value.$ref !== "string" ||
    !record(value.target) ||
    typeof value.target.shortRef !== "string"
  )
    return undefined;
  return value.target.shortRef;
}

export function renderPlayerImages(input: {
  snapshot: NodeReader;
  control: string;
  frame: string;
  owner: MediaOwner;
  assets: readonly MediaAsset[];
}): PlayerImages {
  const { configuration, problems } = readPlayerImageControl(input.control);
  const diagnostics = [...problems];
  const portraits: DisplayImage[] = [];
  const avatars = new Map<string, string>();
  const assets = new Map(input.assets.map((asset) => [asset.ref, asset]));
  // Legacy compatibility uses explicit migration metadata; no file-name guess.
  for (const asset of input.assets) {
    if (
      asset.state === "ready" &&
      asset.legacyAvatarName &&
      !asset.retired &&
      !avatars.has(asset.legacyAvatarName)
    )
      avatars.set(
        asset.legacyAvatarName,
        mediaAssetView(asset, input.owner).assetUrl!,
      );
  }
  function display(
    ref: string | undefined,
    title: string,
  ): DisplayImage | undefined {
    const asset = ref === undefined ? undefined : assets.get(ref);
    if (!asset) return undefined;
    return publicDisplayImage(mediaAssetView(asset, input.owner), title);
  }
  const frame = control(input.frame);
  const current =
    record(frame) && record(frame.bindings)
      ? frame.bindings.currentSituation
      : undefined;
  function selector(handle: string): WorldDocumentSelector {
    return handle.startsWith("@")
      ? { shortRef: handle.slice(1) }
      : { documentId: handle };
  }
  function select(
    document: WorldDocumentSelector,
    path: string[],
    report: boolean,
  ): unknown {
    const result = input.snapshot.query({
      kind: "select_node",
      document,
      locator: { yaml: path },
    });
    if (result.kind === "select_node" && result.node.codec === "yaml")
      return result.node.value;
    // A character without a portrait is normal. A malformed selector or broken
    // asset reference remains an author-visible diagnostic, not a player error.
    if (
      report ||
      (result.kind === "error" &&
        result.diagnostics.some(({ code }) => code !== "locator_not_found"))
    )
      diagnostics.push("Image selector could not be read: " + path.join("."));
    return undefined;
  }
  function resolve(selection: ImageSelection): DisplayImage[] {
    if (typeof current !== "string") {
      const message =
        "Image selection requires the frame currentSituation binding";
      if (!diagnostics.includes(message)) diagnostics.push(message);
      return [];
    }
    const root = select(selector(current), selection.path, true);
    const entries = Array.isArray(root) ? root : [root];
    const results: DisplayImage[] = [];
    for (const entry of entries) {
      const ref = reference(entry);
      if (!ref) continue; // ordinary words, absent or null fields are not images
      if (!selection.image) {
        const image = display(ref, "");
        if (image) results.push(image);
        continue;
      }
      // At most one entity hop, and no implicit reads of its contents/title.
      if (assets.has(ref)) continue;
      const document = { shortRef: ref };
      const imageNode = select(document, selection.image, false);
      const refs = Array.isArray(imageNode) ? imageNode : [imageNode];
      const label = selection.label
        ? select(document, selection.label, false)
        : undefined;
      const name = typeof label === "string" ? label : "";
      for (const item of refs) {
        const image = display(reference(item), name);
        if (image) {
          results.push(image);
          if (name && image.state !== "planned")
            avatars.set(name, image.assetUrl);
        }
      }
    }
    return results;
  }
  const background = configuration.background;
  const scene = background?.scene ? resolve(background.scene)[0] : undefined;
  const location =
    !scene && background?.location
      ? resolve(background.location)[0]
      : undefined;
  const fallback =
    !scene && !location && background?.fallback
      ? display(background.fallback.slice(1), "")
      : undefined;
  if (background?.fallback && !scene && !location && !fallback)
    diagnostics.push("The fallback image is not available");
  const legacy = input.assets.find(
    (asset) =>
      asset.state === "ready" && asset.legacyBackgroundId && !asset.retired,
  );
  const legacyBackground = legacy && {
    id: legacy.id,
    assetUrl:
      "/api/runtime/v1/backgrounds/" +
      input.owner.kind +
      "/" +
      encodeURIComponent(input.owner.id) +
      "/" +
      legacy.legacyBackgroundId,
    title: "",
    legacyBackground: true,
    ...(legacy.focalPoint ? { focalPoint: legacy.focalPoint } : {}),
  };
  const selectedBackground = scene ?? location ?? fallback ?? legacyBackground;
  if (configuration.portraits) {
    const seen = new Set<string>();
    for (const image of resolve(configuration.portraits)) {
      const key = JSON.stringify([image.id, image.title]);
      if (seen.has(key)) continue;
      seen.add(key);
      portraits.push(image);
    }
  }
  return {
    ...(selectedBackground ? { background: selectedBackground } : {}),
    portraits,
    avatars: Array.from(avatars, ([name, assetUrl]) => ({ name, assetUrl })),
    diagnostics,
  };
}
