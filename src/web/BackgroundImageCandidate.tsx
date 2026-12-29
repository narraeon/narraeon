import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  maxBackgroundImageBytes,
  maxBackgroundTitleBytes,
  type BackgroundImageSource,
} from "../protocol/backgrounds.ts";
import { StoryMarkdown } from "./StoryMarkdown.tsx";
import { uiText } from "./i18n.ts";
import styles from "./PackageBackgrounds.module.css";

export function UploadBackground({
  opening,
  disabled,
  onAdd,
}: {
  opening: string;
  disabled: boolean;
  onAdd: (title: string, source: BackgroundImageSource) => Promise<boolean>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [dataUrl, setDataUrl] = useState("");
  useEffect(() => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (
        typeof reader.result === "string" &&
        reader.result.includes(";base64,")
      )
        setDataUrl(reader.result);
      else setError(uiText("无法读取这张图片，请重新选择。"));
    };
    reader.onerror = () => setError(uiText("无法读取这张图片，请重新选择。"));
    reader.readAsDataURL(file);
    return () => {
      reader.onload = reader.onerror = null;
      reader.abort();
    };
  }, [file]);
  return (
    <section className={styles.upload} aria-label={uiText("本机图片")}>
      <label className={styles.fileButton}>
        {uiText("从本机上传图片")}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={disabled}
          onChange={(event) => {
            const next = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!next) return;
            setDataUrl("");
            setFile(null);
            setError("");
            if (next.size > maxBackgroundImageBytes)
              setError(uiText("图片超过 32 MiB 上限。"));
            else if (
              !next.size ||
              (next.type &&
                next.type !== "application/octet-stream" &&
                !/^image\/(?:png|jpeg|webp|gif)$/iu.test(next.type))
            )
              setError(uiText("请选择 PNG、JPEG、WebP 或 GIF 图片。"));
            else setFile(next);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {file && dataUrl && (
        <BackgroundCandidate
          image={<LocalImage file={file} />}
          opening={opening}
          initialName={file.name.replace(/\.[^.]+$/u, "")}
          disabled={disabled}
          onAdd={async (name) => {
            const added = await onAdd(name, {
              kind: "upload",
              base64: dataUrl.slice(dataUrl.indexOf(",") + 1),
            });
            if (added) {
              setFile(null);
              setDataUrl("");
            }
          }}
        />
      )}
    </section>
  );
}

export function LocalImage({ file }: { file: File }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (typeof createImageBitmap !== "function") return;
    let current = true;
    // Decode the selected file locally. The host restricts image URLs to its own HTTP origin.
    void createImageBitmap(file)
      .then((image) => {
        try {
          if (!current || !canvas.current) return;
          const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
          const element = canvas.current;
          element.width = Math.max(1, Math.round(image.width * scale));
          element.height = Math.max(1, Math.round(image.height * scale));
          const context = element.getContext("2d");
          if (context)
            context.drawImage(image, 0, 0, element.width, element.height);
          else setUnavailable(true);
        } finally {
          image.close();
        }
      })
      .catch(() => {
        if (current) setUnavailable(true);
      });
    return () => {
      current = false;
    };
  }, [file]);
  if (unavailable || typeof createImageBitmap !== "function")
    return (
      <p className={styles.noPreview}>{uiText("无法预览这张本机图片。")}</p>
    );
  return <canvas ref={canvas} role="img" aria-label={file.name} />;
}

const encoder = new TextEncoder();
function suggestedName(description: string): string {
  const line = description.trim().split(/[\r\n]/u)[0] ?? "";
  // The package filename stores a UTF-8 title. Keep whole characters across scripts.
  let result = "";
  let length = 0;
  for (const character of line) {
    length += encoder.encode(character).length;
    if (length > maxBackgroundTitleBytes) break;
    result += character;
  }
  return result ? result.trimEnd() : uiText("游玩背景");
}

export function BackgroundCandidate({
  image,
  opening,
  initialName,
  disabled,
  onAdd,
}: {
  image: ReactNode;
  opening: string;
  initialName: string;
  disabled: boolean;
  onAdd: (name: string) => Promise<unknown>;
}) {
  const [name, setName] = useState(() => suggestedName(initialName));
  const tooLong = encoder.encode(name.trim()).length > maxBackgroundTitleBytes;
  const excerpt = opening.trim().slice(0, 320);
  return (
    <div className={styles.candidate}>
      <figure className={styles.preview}>
        {image}
        {excerpt && (
          <figcaption aria-label={uiText("开场白预览")}>
            <StoryMarkdown
              text={
                excerpt + (opening.trim().length > excerpt.length ? "…" : "")
              }
            />
          </figcaption>
        )}
      </figure>
      <div className={styles.addControls}>
        <label>
          {uiText("背景名称")}
          <input
            value={name}
            maxLength={maxBackgroundTitleBytes}
            onChange={(event) => setName(event.currentTarget.value)}
            aria-invalid={tooLong || undefined}
          />
        </label>
        <button
          type="button"
          className="primary-button"
          disabled={disabled || !name.trim() || tooLong}
          onClick={() => void onAdd(name.trim())}
        >
          {uiText("加入内容包")}
        </button>
      </div>
      {tooLong && (
        <p className="field-note">
          {uiText("名称最多 96 个 UTF-8 字节，约 32 个汉字。")}
        </p>
      )}
    </div>
  );
}
