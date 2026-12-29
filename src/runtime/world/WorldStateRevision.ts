import type { MediaReference } from "../../shared/world-documents/MediaReference.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { FileNativeStateChange } from "./FileNativeWorldStore.ts";
import {
  WorldDocumentStore,
  formatWorldDocumentLocator,
  type WorldDocumentLocator,
  type WorldDocumentRevisionChange,
  type WorldDocumentRevisionRequest,
  type WorldDocumentRevisionResult,
} from "./WorldDocumentStore.ts";

export interface WorldStateRevision {
  snapshot: WorldDocumentStore;
  files: Record<string, string>;
  readonly changes: Map<string, WorldDocumentRevisionChange>;
}

export function beginWorldStateRevision(
  files: Readonly<Record<string, string>>,
  mediaAssets?: readonly MediaReference[],
): WorldStateRevision {
  const snapshot = WorldDocumentStore.open({
    layout: "world_state",
    mediaAssets,
    files: Object.entries(files).map(([path, contents]) => ({
      path,
      contents,
    })),
  });
  return {
    snapshot,
    files: revisionFileRecord(snapshot),
    changes: new Map(),
  };
}

export function reviseWorldState(
  candidate: WorldStateRevision,
  request: WorldDocumentRevisionRequest,
): WorldDocumentRevisionResult {
  const revised = candidate.snapshot.revise(request);
  return acceptWorldStateRevision(candidate, revised);
}

export function acceptWorldStateRevision(
  candidate: WorldStateRevision,
  revised: WorldDocumentRevisionResult,
): WorldDocumentRevisionResult {
  if (!revised.ok || revised.snapshotStatus !== "usable") return revised;
  if (revised.sourceSnapshotId !== candidate.snapshot.id)
    throw new Error(
      "The revision result does not belong to the current candidate snapshot",
    );

  candidate.snapshot = revised.snapshot;
  candidate.files = revisionFileRecord(revised.snapshot);
  for (const change of revised.changes) {
    const previous = candidate.changes.get(change.documentId);
    const accumulated: WorldDocumentRevisionChange = {
      ...change,
      before: previous === undefined ? change.before : previous.before,
    };
    if (
      accumulated.before !== null &&
      accumulated.before.logicalPath === accumulated.after.logicalPath &&
      accumulated.before.mechanicalHash === accumulated.after.mechanicalHash &&
      accumulated.before.contents === accumulated.after.contents
    )
      candidate.changes.delete(change.documentId);
    else candidate.changes.set(change.documentId, Object.freeze(accumulated));
  }
  return revised;
}

export function worldStateRevisionChanges(
  candidate: WorldStateRevision,
): readonly WorldDocumentRevisionChange[] {
  return [...candidate.changes.values()].sort((left, right) =>
    left.after.logicalPath.localeCompare(right.after.logicalPath),
  );
}

export function fileNativeStateChanges(
  candidate: WorldStateRevision,
): FileNativeStateChange[] {
  if (candidate.snapshot.status !== "usable")
    throw new Error(
      "Only a usable world-state revision can produce a commit payload",
    );
  return worldStateRevisionChanges(candidate).map((change) => {
    const prefix = "state/";
    if (!change.after.logicalPath.startsWith(prefix))
      throw new Error(
        "The world-state revision returned a path outside the layout",
      );
    return {
      kind: change.before === null ? "create" : "replace",
      documentId: change.documentId,
      stableShortRef: change.shortRef,
      relativePath: change.after.logicalPath.slice(prefix.length),
      codec: change.codec,
      expectedPreviousHash: change.before?.mechanicalHash ?? null,
      nextHash: change.after.mechanicalHash,
      canonicalNextBytes: change.after.contents,
    };
  });
}

/** Keep the actual ref in localized receipts rather than parsing diagnostic prose. */
export function worldDocumentReferenceFailureMessage(
  diagnostic: { code: string; message: string; targetShortRef?: string },
  locale: AppLocale,
): string | undefined {
  const { code, message, targetShortRef } = diagnostic;
  if (targetShortRef === undefined) return undefined;
  if (code === "document_reference_invalid")
    return locale === "zh-CN"
      ? `本批图片登记 @${targetShortRef} 失败或重复声明，该引用未唯一指向新登记图片；请在后续使用回执中的明确实际引用。`
      : message;
  if (code === "document_not_found")
    return locale === "zh-CN"
      ? `引用的世界文档 @${targetShortRef} 不存在；请先创建它或核对引用。`
      : message;
  if (code === "document_short_ref_duplicate")
    return locale === "zh-CN"
      ? `ref @${targetShortRef} 已存在；请选择唯一的 ref。`
      : message;
  return undefined;
}

export function worldDocumentRevisionFailureMessage(
  diagnostics: readonly {
    readonly code: string;
    readonly message: string;
    readonly locator?: WorldDocumentLocator;
    readonly targetShortRef?: string;
  }[],
  locale: AppLocale = "en",
): string {
  return (
    diagnostics
      .map((diagnostic) => {
        const { locator } = diagnostic;
        const message =
          worldDocumentReferenceFailureMessage(diagnostic, locale) ??
          diagnostic.message;
        return locator === undefined
          ? message
          : `${message} (${formatWorldDocumentLocator(locator)})`;
      })
      .join("; ") || "The revision is invalid"
  );
}

function revisionFileRecord(
  snapshot: WorldDocumentStore,
): Record<string, string> {
  return Object.fromEntries(
    snapshot.files.map((file) => {
      if (file.encoding !== undefined)
        throw new Error(
          "World-state revisions do not accept binary candidate files",
        );
      return [file.path, file.contents];
    }),
  );
}
