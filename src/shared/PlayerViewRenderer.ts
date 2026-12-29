import type { DisplayImage } from "../protocol/playerImages.ts";
import { parseDocument } from "yaml";

import type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "../protocol/playerViews.ts";
import type {
  WorldDocumentLocator,
  WorldDocumentQueryFailure,
  WorldDocumentSelectNodeResult,
  WorldDocumentSelector,
  WorldDocumentQueryResult,
  WorldDocumentReadQuery,
  WorldDocumentSelectNodeQuery,
  WorldDocumentValue,
} from "./world-documents/WorldDocumentTypes.ts";

export type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "../protocol/playerViews.ts";

export interface PlayerViewRenderInput {
  snapshot: {
    query(
      request: WorldDocumentReadQuery | WorldDocumentSelectNodeQuery,
    ): WorldDocumentQueryResult;
  };
  control: string;
  image?: (ref: string) => DisplayImage | undefined;
}

export interface PlayerViewBinding {
  viewId: string;
  viewTitle: string;
  itemId: string;
  label: string;
  shortRef: string;
  locator: WorldDocumentLocator | null;
}

type RenderedItem = RenderedPlayerView["items"][number];

type ItemResolution =
  | {
      ok: true;
      item: RenderedItem;
      shortRef: string;
      locator: WorldDocumentLocator | null;
    }
  | {
      ok: false;
      code: PlayerViewDiagnostic["code"];
      itemId?: string;
      message: string;
    };

const encoder = new TextEncoder();

const maxItemsPerView = 128;
const maxRenderedBytesPerView = 64 * 1024;
const maxRenderedDepth = 16;

export class PlayerViewRenderer {
  render(input: PlayerViewRenderInput): {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
  } {
    const { views, diagnostics } = this.inspect(input);
    return { views, diagnostics };
  }

  /** Binding facts come from the exact successful UI selections. */
  inspect(input: PlayerViewRenderInput): {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
    bindings: PlayerViewBinding[];
  } {
    const diagnostics: PlayerViewDiagnostic[] = [];
    const bindings: PlayerViewBinding[] = [];
    const control = parseControlYaml(input.control);
    if (
      !isRecord(control) ||
      control.format !== "narraeon.player-views/v1" ||
      !Array.isArray(control.views)
    ) {
      return {
        views: [],
        bindings,
        diagnostics: [
          {
            code: "invalid_control",
            message: "The player-view control file has an invalid format",
          },
        ],
      };
    }

    const views: RenderedPlayerView[] = [];
    for (const candidate of control.views) {
      if (
        !isRecord(candidate) ||
        typeof candidate.id !== "string" ||
        typeof candidate.title !== "string" ||
        !Array.isArray(candidate.items)
      ) {
        diagnostics.push({
          code: "invalid_control",
          message: "The player-view declaration is invalid",
        });
        continue;
      }

      const view: RenderedPlayerView = {
        id: candidate.id,
        title: candidate.title,
        items: [],
      };
      let renderedBytes = 0;
      for (const [index, item] of candidate.items.entries()) {
        if (index >= maxItemsPerView) {
          diagnostics.push({
            code: "capacity_exceeded",
            viewId: view.id,
            message: `UI capacity reached: a view may contain at most ${maxItemsPerView} items`,
          });
          break;
        }

        const resolved = resolveItem(item, input.snapshot, input.image);
        if (!resolved.ok) {
          diagnostics.push({
            code: resolved.code,
            viewId: view.id,
            ...(resolved.itemId === undefined
              ? {}
              : { itemId: resolved.itemId }),
            message: resolved.message,
          });
          if (resolved.code === "capacity_exceeded") break;
          continue;
        }

        const itemBytes = encoder.encode(
          JSON.stringify(resolved.item),
        ).byteLength;
        if (renderedBytes + itemBytes > maxRenderedBytesPerView) {
          diagnostics.push({
            code: "capacity_exceeded",
            viewId: view.id,
            itemId: resolved.item.id,
            message:
              "UI capacity reached: rendering stopped at a complete node boundary",
          });
          break;
        }
        renderedBytes += itemBytes;
        view.items.push(resolved.item);
        bindings.push({
          viewId: view.id,
          viewTitle: view.title,
          itemId: resolved.item.id,
          label: resolved.item.label,
          shortRef: resolved.shortRef,
          locator: resolved.locator,
        });
      }
      views.push(view);
    }
    return { views, diagnostics, bindings };
  }
}

function resolveItem(
  item: unknown,
  snapshot: PlayerViewRenderInput["snapshot"],
  image: PlayerViewRenderInput["image"],
): ItemResolution {
  if (
    !isRecord(item) ||
    typeof item.id !== "string" ||
    typeof item.label !== "string" ||
    !isRecord(item.select) ||
    typeof item.select.document !== "string"
  )
    return {
      ok: false,
      code: "invalid_control",
      message: "The player-view item has an invalid format",
    };

  const itemId = item.id;
  const handle = item.select.document;
  const selector = playerViewDocumentSelector(handle);
  if (
    item.select.locator === undefined ||
    isWholeMarkdownLocator(item.select.locator)
  ) {
    const wholeDocument = resolveWholeDocument(
      snapshot,
      selector,
      handle,
      item.select.locator === undefined ? undefined : "markdown",
      image,
    );
    return wholeDocument.ok
      ? {
          ok: true,
          shortRef: wholeDocument.shortRef,
          locator: null,
          item: {
            id: itemId,
            label: item.label,
            value: wholeDocument.value,
          },
        }
      : { ...wholeDocument, itemId };
  }

  const locator = playerViewLocator(item.select.locator);
  if (locator === null)
    return {
      ok: false,
      code: "invalid_control",
      itemId,
      message: "The locator has an invalid format",
    };

  const selected = snapshot.query({
    kind: "select_node",
    document: selector,
    locator,
  });
  if (selected.kind === "error")
    return { ...selectionFailure(selected, handle), itemId };
  if (selected.kind !== "select_node")
    return {
      ok: false,
      code: "unresolved_selector",
      itemId,
      message: "The exact selector cannot currently be resolved",
    };
  return {
    ok: true,
    shortRef: selected.scope.document.shortRef,
    locator: selected.node.locator,
    item: {
      id: itemId,
      label: item.label,
      value: selectedNodeValue(selected, image),
    },
  };
}

/**
 * Control files address documents by the same handle the model sees. The
 * prompt compiler already resolves `@shortRef`; a view that silently rendered
 * nothing for it was the only place the two disagreed.
 */
export function playerViewDocumentSelector(
  handle: string,
): WorldDocumentSelector {
  return handle.startsWith("@")
    ? { shortRef: handle.slice(1) }
    : { documentId: handle };
}

function resolveWholeDocument(
  snapshot: PlayerViewRenderInput["snapshot"],
  selector: WorldDocumentSelector,
  handle: string,
  expectedCodec?: "markdown",
  image?: PlayerViewRenderInput["image"],
):
  | { ok: true; value: unknown; shortRef: string }
  | {
      ok: false;
      code: PlayerViewDiagnostic["code"];
      message: string;
    } {
  const read = snapshot.query({
    kind: "read_document",
    document: selector,
  });
  if (read.kind === "error") return selectionFailure(read, handle);
  if (read.kind !== "read_document")
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The exact selector cannot currently be resolved",
    };
  if (expectedCodec !== undefined && read.codec !== expectedCodec)
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The selector codec does not match the target document",
    };
  const selectedImage =
    read.document.mediaAsset === true
      ? image?.(read.document.shortRef)
      : undefined;
  if (selectedImage)
    return {
      ok: true,
      value: { $ref: "@" + read.document.shortRef, image: selectedImage },
      shortRef: read.document.shortRef,
    };
  if (read.codec === "markdown")
    return {
      ok: true,
      value: read.body.trim(),
      shortRef: read.document.shortRef,
    };
  const root = selectYamlRoot(snapshot, selector, handle, image);
  return root.ok ? { ...root, shortRef: read.document.shortRef } : root;
}

function selectYamlRoot(
  snapshot: PlayerViewRenderInput["snapshot"],
  selector: WorldDocumentSelector,
  handle: string,
  image?: PlayerViewRenderInput["image"],
):
  | { ok: true; value: unknown }
  | {
      ok: false;
      code: PlayerViewDiagnostic["code"];
      message: string;
    } {
  const selected = snapshot.query({
    kind: "select_node",
    document: selector,
    locator: { yaml: [] },
  });
  if (selected.kind === "error") return selectionFailure(selected, handle);
  if (selected.kind !== "select_node" || selected.node.codec !== "yaml")
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The exact selector cannot currently be resolved",
    };
  return { ok: true, value: selectedNodeValue(selected, image) };
}

function selectedNodeValue(
  selected: WorldDocumentSelectNodeResult,
  image?: PlayerViewRenderInput["image"],
): unknown {
  return selected.node.codec === "markdown"
    ? selected.node.markdown
    : projectPlayerValue(selected.node.value, image);
}

function selectionFailure(
  failure: WorldDocumentQueryFailure,
  handle: string,
): {
  ok: false;
  code: PlayerViewDiagnostic["code"];
  message: string;
} {
  const codes = new Set(failure.diagnostics.map(({ code }) => code));
  if (codes.has("capacity_exceeded"))
    return {
      ok: false,
      code: "capacity_exceeded",
      message: "UI capacity reached: selected nodes exceed query capacity",
    };
  if (codes.has("document_not_found"))
    return {
      ok: false,
      code: "unresolved_selector",
      message: `Document not found: ${handle}`,
    };
  if (codes.has("document_ambiguous"))
    return {
      ok: false,
      code: "unresolved_selector",
      message: `Document is ambiguous: ${handle}`,
    };
  if (codes.has("locator_ambiguous"))
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The Markdown heading path is ambiguous",
    };
  if (codes.has("document_reference_invalid"))
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The explicit document reference cannot currently be resolved",
    };
  if (codes.has("locator_invalid"))
    return {
      ok: false,
      code: "unresolved_selector",
      message: "The selector codec does not match the target document",
    };
  return {
    ok: false,
    code: "unresolved_selector",
    message: "The exact selector cannot currently be resolved",
  };
}

function playerViewLocator(value: unknown): WorldDocumentLocator | null {
  if (!isRecord(value) || Object.keys(value).length !== 1) return null;
  if (isStringArray(value.yaml)) return { yaml: [...value.yaml] };
  if (isNonEmptyStringArray(value.markdown))
    return { markdown: [...value.markdown] };
  return null;
}

function isWholeMarkdownLocator(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    isStringArray(value.markdown) &&
    value.markdown.length === 0
  );
}

function projectPlayerValue(
  value: WorldDocumentValue,
  image?: PlayerViewRenderInput["image"],
  depth = 0,
): unknown {
  if (depth > maxRenderedDepth) return "[UI depth limit reached]";
  if (isWorldDocumentValueArray(value))
    return value.map((entry) => projectPlayerValue(entry, image, depth + 1));
  if (!isRecord(value)) return value;
  if (isProjectedReference(value)) {
    const media = image?.(value.target.shortRef);
    if (media) return { $ref: value.$ref, image: media };
    return {
      $ref: value.$ref,
      title: value.target.title,
      ref: value.target.shortRef,
    };
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      projectPlayerValue(child, image, depth + 1),
    ]),
  );
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((part: unknown) => typeof part === "string")
  );
}

function isNonEmptyStringArray(value: unknown): value is string[] {
  return (
    isStringArray(value) &&
    value.length > 0 &&
    value.every((part) => part.length > 0)
  );
}

function isWorldDocumentValueArray(
  value: WorldDocumentValue,
): value is readonly WorldDocumentValue[] {
  return Array.isArray(value);
}

function isProjectedReference(value: Record<string, unknown>): value is {
  $ref: string;
  target: { documentId: string; shortRef: string; title: string };
} {
  return (
    Object.keys(value).length === 2 &&
    typeof value.$ref === "string" &&
    isRecord(value.target) &&
    typeof value.target.documentId === "string" &&
    typeof value.target.shortRef === "string" &&
    typeof value.target.title === "string"
  );
}

function parseControlYaml(source: string): unknown {
  const document = parseDocument(source, {
    schema: "core",
    uniqueKeys: true,
    strict: true,
  });
  if (document.errors.length > 0 || document.warnings.length > 0)
    return undefined;
  return document.toJS({ maxAliasCount: 0 });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
