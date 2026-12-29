import { useId, useState } from "react";
import { isMap, isScalar, visit } from "yaml";
import type { MediaAssetView } from "../protocol/media.ts";
import type { ContentTreeFile } from "../protocol/v1.ts";
import { parseRestrictedYamlDocument } from "../shared/restricted-yaml.ts";
import { documentCodec } from "../shared/world-document-format.ts";
import { MediaImage } from "./MediaLightbox.tsx";
import { useMediaLibrary, useMediaWorkspace } from "./MediaWorkspace.tsx";
import { uiText } from "./i18n.ts";
import { readWorldDocumentHeader } from "./worldDocumentPresentation.ts";
import styles from "./MediaPresentation.module.css";

export function DocumentImageBinding({
  file,
  onChange,
  disabled,
}: {
  file: ContentTreeFile;
  onChange: (contents: string) => void;
  disabled: boolean;
}) {
  const workspace = useMediaWorkspace();
  const [field, setField] = useState("");
  const id = useId();
  const [error, setError] = useState("");
  if (!workspace || file.encoding !== undefined) return null;
  const codec = documentCodec(file.path);
  if (codec === null) return null;
  const parsed =
    codec === "yaml"
      ? parseRestrictedYamlDocument(file.contents, {
          rejectRawControlCharacters: true,
        }).document
      : undefined;
  const fields = isMap(parsed?.contents)
    ? parsed.contents.items.flatMap((pair) =>
        isScalar(pair.key) &&
        typeof pair.key.value === "string" &&
        pair.key.value !== "$document"
          ? [pair.key.value]
          : [],
      )
    : [];
  function bind(asset: MediaAssetView) {
    setError("");
    if (codec === "markdown") {
      const caption = asset.title.replace(/[[\]\\\n\r]/gu, " ");
      onChange(
        file.contents.trimEnd() +
          "\n\n![" +
          caption +
          "](@" +
          asset.ref +
          ")\n",
      );
      return;
    }
    if (
      !parsed ||
      !isMap(parsed.contents) ||
      !field.trim() ||
      field.trim() === "$document"
    ) {
      setError(uiText("请选择有效的 YAML 图片字段。"));
      return;
    }
    parsed.set(field.trim(), { $ref: asset.id });
    onChange(parsed.toString({ lineWidth: 0 }));
  }
  const ref = readWorldDocumentHeader(file).ref;
  return (
    <details className={styles.binding}>
      <summary>{uiText("绑定图片")}</summary>
      {codec === "yaml" && (
        <>
          <label>
            {uiText("图片字段（已有或新建）")}
            <input
              list={id}
              value={field}
              disabled={disabled}
              onChange={(event) => setField(event.currentTarget.value)}
              placeholder={uiText("例如：场景图、肖像")}
            />
          </label>
          <datalist id={id}>
            {fields.map((key) => (
              <option key={key} value={key} />
            ))}
          </datalist>
          <p className="field-note">
            {uiText("将所选字段设置为图片引用，仍需按原流程保存文档。")}
          </p>
        </>
      )}
      <button
        type="button"
        disabled={
          disabled ||
          (codec === "yaml" &&
            (!parsed ||
              !isMap(parsed.contents) ||
              !field.trim() ||
              field.trim() === "$document"))
        }
        onClick={(event) =>
          workspace.open(
            { ...(ref ? { documentRef: "@" + ref } : {}), onPick: bind },
            event.currentTarget,
          )
        }
      >
        {uiText("选择或添加图片")}
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

/** An explicitly opened document may display its own media references, including
 * retired assets and their descriptions. No other document is read or expanded. */
export function DocumentImages({ file }: { file: ContentTreeFile }) {
  const references = documentImageReferences(file);
  const library = useMediaLibrary(references.length > 0);
  if (!library || references.length === 0) return null;
  const images = new Map(
    library.assets.flatMap(
      (asset) =>
        [
          ["@" + asset.ref, asset],
          [asset.id, asset],
        ] as const,
    ),
  );
  const selected = Array.from(
    new Set(
      references
        .map((ref) => images.get(ref))
        .filter((asset): asset is MediaAssetView => asset !== undefined),
    ),
  );
  if (!selected.length) return null;
  return (
    <section className={styles.documentImages} aria-label={uiText("文档图片")}>
      {selected.map((asset) => (
        <MediaImage
          key={asset.id}
          image={asset}
          caption={asset.title}
          showError
        />
      ))}
    </section>
  );
}

export function documentImageReferences(file: ContentTreeFile): string[] {
  if (file.encoding !== undefined) return [];
  const codec = documentCodec(file.path);
  if (codec === "markdown") {
    // Standard Markdown image nodes (not naked @refs); do not scan fenced code.
    const refs: string[] = [];
    let fence = "";
    for (const line of file.contents.split("\n")) {
      const match = /^\s{0,3}(`{3,}|~{3,})/u.exec(line);
      if (match) {
        if (!fence) fence = match[1]!;
        else if (
          match[1]!.startsWith(fence[0]!) &&
          match[1]!.length >= fence.length
        )
          fence = "";
        continue;
      }
      if (fence) continue;
      for (const match of line.matchAll(
        /!\[[^\]\n]*\]\((@[a-z][a-z0-9-]*)\)/gu,
      ))
        refs.push(match[1]!);
    }
    return refs;
  }
  if (codec !== "yaml") return [];
  const { document } = parseRestrictedYamlDocument(file.contents, {
    rejectRawControlCharacters: true,
  });
  if (!document) return [];
  const refs: string[] = [];
  visit(document, {
    Map(_key, node) {
      const entry = node.items[0];
      if (
        node.items.length === 1 &&
        isScalar(entry?.key) &&
        entry.key.value === "$ref" &&
        isScalar(entry.value) &&
        typeof entry.value.value === "string"
      )
        refs.push(entry.value.value);
    },
  });
  return refs;
}
