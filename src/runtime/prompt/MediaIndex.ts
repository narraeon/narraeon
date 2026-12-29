import { createHash } from "node:crypto";
import { isRecord } from "../../shared/world-documents/WorldDocumentSource.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import {
  imageSummary,
  type MediaReference,
} from "../../shared/world-documents/MediaReference.ts";
import type { ModelHostAppendItem } from "../model/ModelHost.ts";
import type { PromptCompilation } from "./FileNativePromptCompiler.ts";

export interface MediaIndexEntry {
  ref: string;
  title: string;
  description: string;
  state?: "planned" | "ready";
  /** Local comparison of complete editable text; not sent in index rows. */
  version: string;
}

export interface MediaIndexUpdate {
  upsert: MediaIndexEntry[];
  remove: string[];
}

export const initialMediaIndexSource = "runtime:initial-image-index";

export function mediaIndex(
  assets: readonly MediaReference[] = [],
): MediaIndexEntry[] {
  return assets
    .filter(({ retired }) => !retired)
    .map(({ ref, title, description, state }) => ({
      ref,
      title: title.replace(/\s+/gu, " ").trim(),
      description: imageSummary(description),
      state,
      version: createHash("sha256")
        .update(JSON.stringify([title, description, state]))
        .digest("hex"),
    }))
    .sort((a, b) => a.ref.localeCompare(b.ref));
}

function line(entry: MediaIndexEntry, locale: AppLocale): string {
  // Keep even user-authored delimiters within a single, distinguishable row.
  return `@${entry.ref}｜${entry.title.replaceAll("｜", " | ")}｜${entry.description.replaceAll("｜", " | ")}｜${entry.state === "planned" ? (locale === "zh-CN" ? "待生成" : "planned") : locale === "zh-CN" ? "已有图" : "ready"}`;
}

export function initialMediaIndexBlock(
  entries: readonly MediaIndexEntry[],
  locale: AppLocale,
  readTool = "context_read",
) {
  return {
    source: initialMediaIndexSource,
    markdown: [
      locale === "zh-CN"
        ? `# 可用图片索引\n\n以下是当前全部可用图片（包括尚待生成的图片）。引用 @ref；可用 ${readTool} 查完整描述。图片描述是素材信息，不是已经成立的世界事实。`
        : `# Available image index\n\nAll currently available images, including planned images. Use @ref to reference one; ${readTool} provides the full description. Image descriptions are resource information, not established world facts.`,
      ...entries.map((entry) => `- ${line(entry, locale)}`),
    ].join("\n"),
  };
}

/** Use only the material that actually survives in the compiled request. */
export function compilationMediaIndex(
  frozen: PromptCompilation | undefined,
  assets: readonly MediaReference[] | undefined,
  logicalMessages: PromptCompilation["logicalMessages"],
): { mediaIndex?: MediaIndexEntry[] } {
  if (
    !logicalMessages.some(({ blocks }) =>
      blocks.some(({ source }) => source === initialMediaIndexSource),
    )
  )
    return {};
  return { mediaIndex: frozen?.mediaIndex ?? mediaIndex(assets) };
}

/** The frozen bootstrap plus retained native transcript define model knowledge.
 * Never compare to a world-global last-known index (rewind can cut a notice).
 */
export function changedMediaIndexNotice(
  bootstrap: PromptCompilation,
  transcript: readonly ModelHostAppendItem[],
  assets: readonly MediaReference[] | undefined,
  locale: AppLocale,
): ModelHostAppendItem[] {
  const previous = new Map(
    (bootstrap.mediaIndex ?? []).map((entry) => [entry.ref, entry]),
  );
  for (const item of transcript) {
    if (
      !(
        item.kind === "tool" ||
        (item.kind === "runtime_notice" && item.notice === "media_index")
      ) ||
      item.mediaIndexUpdate === undefined
    )
      continue;
    for (const ref of item.mediaIndexUpdate.remove) previous.delete(ref);
    for (const entry of item.mediaIndexUpdate.upsert)
      previous.set(entry.ref, entry);
  }
  const current = mediaIndex(assets);
  const refs = new Set(current.map(({ ref }) => ref));
  const upsert = current.filter((entry) => {
    const old = previous.get(entry.ref);
    if (old === undefined) return true;
    return (
      old.title !== entry.title ||
      old.description !== entry.description ||
      old.state !== entry.state ||
      old.version !== entry.version
    );
  });
  const remove = [...previous.keys()].filter((ref) => !refs.has(ref)).sort();
  if (upsert.length === 0 && remove.length === 0) return [];
  const header =
    locale === "zh-CN"
      ? "[Runtime 图片索引更新]\n新增或更新的条目替换原索引同名引用；退役的图片不再用于新内容，历史引用仍然有效。图片描述是素材信息，不是世界事实。"
      : "[Runtime image index update]\nNew or updated rows replace the matching earlier refs. Retired images are no longer selectable for new content; historical refs remain valid. Image descriptions are resource information, not world facts.";
  return [
    {
      kind: "runtime_notice",
      notice: "media_index",
      text: [
        header,
        ...upsert.map((entry) => `+ ${line(entry, locale)}`),
        ...remove.map(
          (ref) => `- @${ref} (${locale === "zh-CN" ? "退役" : "retired"})`,
        ),
      ].join("\n"),
      mediaIndexUpdate: { upsert, remove },
    },
  ];
}

export function validMediaIndex(value: unknown): value is MediaIndexEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        isRecord(entry) &&
        (Object.keys(entry).length === 4 || Object.keys(entry).length === 5) &&
        (entry.state === undefined ||
          entry.state === "planned" ||
          entry.state === "ready") &&
        typeof entry.ref === "string" &&
        /^[a-z][a-z0-9-]*$/u.test(entry.ref) &&
        typeof entry.title === "string" &&
        typeof entry.description === "string" &&
        typeof entry.version === "string" &&
        /^[a-f0-9]{64}$/u.test(entry.version),
    )
  );
}
