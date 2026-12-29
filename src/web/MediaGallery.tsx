import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  MediaAssetView,
  MediaCreateInput,
  MediaLibraryView,
  MediaOwner,
  MediaUpdateInput,
} from "../protocol/media.ts";
import type { ImageConnectionLibraryView } from "../protocol/imageConnections.ts";
import { maxImageBytes } from "../protocol/imageConnections.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { LocalImage } from "./MediaLocalPreview.tsx";
import { MediaImage } from "./MediaLightbox.tsx";
import { ImageGenerationPreview } from "./ImageGenerationPreview.tsx";
import { useModalDialog } from "./useModalDialog.ts";
import { uiText } from "./i18n.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import styles from "./MediaGallery.module.css";

export function MediaGallery({
  owner,
  client,
  modelConfigured,
  documentRef,
  opener,
  onClose,
  onConfigureImages,
  onChanged,
  onPick,
}: {
  owner: MediaOwner;
  client: RuntimeClient;
  modelConfigured: boolean;
  documentRef?: string | undefined;
  opener: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConfigureImages: () => void;
  onChanged: () => void;
  onPick?: (asset: MediaAssetView) => void;
}) {
  const id = useId();
  const close = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [library, setLibrary] = useState<MediaLibraryView>();
  const [connections, setConnections] = useState<ImageConnectionLibraryView>();
  const [query, setQuery] = useState("");
  const [retired, setRetired] = useState(false);
  const [edited, setEdited] = useState<string>();
  const draftKey =
    "narraeon.media." +
    owner.kind +
    ":" +
    owner.id +
    ":" +
    (documentRef ?? "gallery");
  const [source, setSource] = useState<"upload" | "generate" | undefined>(
    () => {
      try {
        return sessionStorage.getItem(draftKey) ? "generate" : undefined;
      } catch {
        return undefined;
      }
    },
  );
  const [visualStyle, setVisualStyle] = useState("");
  const [editingStyle, setEditingStyle] = useState(false);
  const report = (reason: unknown) =>
    setError(
      reason instanceof Error
        ? runtimeErrorText(reason.message)
        : uiText("图片操作失败，请重试。"),
    );
  const read = useCallback(async () => {
    const view = await client.request<MediaLibraryView>({
      type: "media.list",
      owner,
    });
    setLibrary(view);
    setVisualStyle(view.visualStyle);
  }, [client, owner]);
  useEffect(() => {
    let active = true;
    void client.request<MediaLibraryView>({ type: "media.list", owner }).then(
      (view) => {
        if (active) {
          setLibrary(view);
          setVisualStyle(view.visualStyle);
        }
      },
      (reason) => {
        if (active) report(reason);
      },
    );
    return () => {
      active = false;
    };
  }, [client, owner]);
  useEffect(() => {
    if (source !== "generate") return;
    let active = true;
    void client
      .request<ImageConnectionLibraryView>({ type: "image.connections.read" })
      .then(
        (view) => {
          if (active) setConnections(view);
        },
        (reason) => {
          if (active) report(reason);
        },
      );
    return () => {
      active = false;
    };
  }, [client, source]);
  const modal = useModalDialog({
    open: true,
    busy,
    opener,
    initialFocus: close,
    busyFocus: title,
    onDismiss: onClose,
  });
  function accept(asset: MediaAssetView) {
    setLibrary((current) =>
      current
        ? {
            ...current,
            assets: current.assets.some(({ id }) => id === asset.id)
              ? current.assets.map((value) =>
                  value.id === asset.id ? asset : value,
                )
              : [...current.assets, asset],
          }
        : current,
    );
    onChanged();
  }
  async function write(action: () => Promise<void>): Promise<boolean> {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      return true;
    } catch (reason) {
      report(reason);
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function add(input: MediaCreateInput) {
    return write(async () => {
      const asset = await client.request<MediaAssetView>({
        type: "media.add",
        owner,
        ...input,
      });
      accept(asset);
      setNotice(uiText("图片已加入图库。"));
      setSource(undefined);
      if (input.source.kind === "generated") {
        try {
          sessionStorage.removeItem(draftKey);
        } catch {
          /* unavailable store */
        }
      }
      if (onPick) onPick(asset);
    });
  }
  function update(asset: MediaAssetView, input: MediaUpdateInput) {
    return write(async () => {
      const next = await client.request<MediaAssetView>({
        type: "media.update",
        owner,
        id: asset.id,
        ...input,
      });
      accept(next);
      setEdited(undefined);
      setNotice(uiText("图片已更新。"));
    });
  }
  const needle = query.trim().toLocaleLowerCase();
  const visible =
    library?.assets.filter(
      (asset) =>
        (retired || !asset.retired) &&
        (!needle ||
          [asset.title, asset.description, asset.ref].some((text) =>
            text.toLocaleLowerCase().includes(needle),
          )),
    ) ?? [];
  const selected = connections?.connections.find(
    (connection) =>
      connection.connectionId === connections.selectedConnectionId,
  );
  return (
    <dialog {...modal} className={styles.dialog} aria-labelledby={id}>
      <header>
        <h2 id={id} ref={title} tabIndex={-1}>
          {onPick ? uiText("选择图片") : uiText("图片库")}
        </h2>
        <button ref={close} type="button" disabled={busy} onClick={onClose}>
          {uiText("关闭")}
        </button>
      </header>
      <div className={styles.body}>
        <div className={styles.actions}>
          <button
            type="button"
            disabled={busy || !library}
            aria-pressed={source === "upload"}
            onClick={() =>
              setSource(source === "upload" ? undefined : "upload")
            }
          >
            {uiText("从本机上传图片")}
          </button>
          <button
            type="button"
            disabled={busy || !library}
            aria-pressed={source === "generate"}
            onClick={() =>
              setSource(source === "generate" ? undefined : "generate")
            }
          >
            {uiText("生成图片")}
          </button>
          <button
            type="button"
            disabled={busy || !library}
            aria-pressed={editingStyle}
            onClick={() => setEditingStyle(!editingStyle)}
          >
            {uiText("视觉画风")}
          </button>
        </div>
        {editingStyle && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void write(async () => {
                const result = await client.request<MediaLibraryView>({
                  type: "media.visual-style.set",
                  owner,
                  visualStyle,
                });
                setLibrary(result);
                setVisualStyle(result.visualStyle);
                setEditingStyle(false);
                setNotice(uiText("视觉画风已保存。"));
                onChanged();
              });
            }}
          >
            <label>
              {uiText("视觉画风说明")}
              <textarea
                value={visualStyle}
                rows={3}
                onChange={(event) => setVisualStyle(event.currentTarget.value)}
                disabled={busy}
              />
            </label>
            <p className="field-note">
              {uiText("用于图片拟词和生图，不改变世界事实。")}
            </p>
            <button type="submit" disabled={busy}>
              {uiText("保存")}
            </button>
          </form>
        )}
        {source === "upload" && <UploadImage busy={busy} onAdd={add} />}
        {source === "generate" && (
          <section>
            {selected ? (
              <p>{uiText("生图连接：{name}", { name: selected.name })}</p>
            ) : (
              connections && (
                <div>
                  <p>{uiText("还未选择生图连接。")}</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={onConfigureImages}
                  >
                    {uiText("打开生图设置")}
                  </button>
                </div>
              )
            )}
            <ImageGenerationPreview
              client={client}
              connectionId={selected?.connectionId ?? null}
              disabled={busy}
              draftKey={draftKey}
              heading={uiText("生成图片")}
              {...(library?.visualStyle
                ? { visualStyle: library.visualStyle }
                : {})}
              suggestion={{
                enabled: modelConfigured,
                description: uiText(
                  modelConfigured
                    ? "文字模型会参考选中的文档、当前画风和已填写的意图。"
                    : "未配置文字模型，仍可手填提示词。",
                ),
                request: async (intent) =>
                  (
                    await client.request<{ prompt: string }>({
                      type: "media.suggest",
                      owner,
                      ...(documentRef ? { documentRef } : {}),
                      ...(intent ? { intent } : {}),
                    })
                  ).prompt,
              }}
            >
              {(result) => (
                <ImageDetailsForm
                  key={result.operationId}
                  image={<img src={result.assetUrl} alt={uiText("生成图片")} />}
                  initialTitle={uiText("生成图片")}
                  busy={busy}
                  onSubmit={(name, description) =>
                    add({
                      title: name,
                      description,
                      source: {
                        kind: "generated",
                        operationId: result.operationId,
                      },
                    })
                  }
                />
              )}
            </ImageGenerationPreview>
          </section>
        )}
        {error && (
          <div role="alert">
            <p>{error}</p>
            {!library && (
              <button type="button" onClick={() => void read().catch(report)}>
                {uiText("重新加载")}
              </button>
            )}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {library ? (
          <>
            <div className={styles.actions}>
              <label>
                {uiText("搜索图片")}
                <input
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={retired}
                  onChange={(event) => setRetired(event.currentTarget.checked)}
                />
                {uiText("含退役图片")}
              </label>
            </div>
            {visible.length === 0 ? (
              <p className="field-note">{uiText("没有符合条件的图片。")}</p>
            ) : (
              <ul className={styles.gallery}>
                {visible.map((asset) => (
                  <li key={asset.id}>
                    <MediaImage image={asset} cropped showError />
                    <strong>{asset.title}</strong>
                    <code>@{asset.ref}</code>
                    {asset.retired && <small>{uiText("已退役")}</small>}
                    <div className={styles.actions}>
                      {onPick && (
                        <button
                          type="button"
                          className="primary-button"
                          disabled={asset.retired || busy}
                          onClick={() => onPick(asset)}
                        >
                          {uiText("选用")}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setEdited(edited === asset.id ? undefined : asset.id)
                        }
                      >
                        {uiText("编辑")}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void update(asset, { retired: !asset.retired })
                        }
                      >
                        {uiText(asset.retired ? "重新启用" : "退役")}
                      </button>
                    </div>
                    {edited === asset.id && (
                      <EditAsset
                        key={asset.id}
                        asset={asset}
                        busy={busy}
                        onSubmit={(input) => update(asset, input)}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p role="status">{uiText("正在读取图片库…")}</p>
        )}
      </div>
    </dialog>
  );
}

function ImageDetailsForm({
  image,
  initialTitle,
  busy,
  onSubmit,
}: {
  image: React.ReactNode;
  initialTitle: string;
  busy: boolean;
  onSubmit: (title: string, description: string) => Promise<boolean>;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState("");
  return (
    <div className={styles.candidate}>
      {image}
      <label>
        {uiText("图片名称")}
        <input
          value={title}
          disabled={busy}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
      </label>
      <label>
        {uiText("画面说明（可选）")}
        <textarea
          value={description}
          disabled={busy}
          rows={2}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
      </label>
      <button
        type="button"
        className="primary-button"
        disabled={busy || !title.trim()}
        onClick={() => void onSubmit(title.trim(), description)}
      >
        {uiText("加入图片库")}
      </button>
    </div>
  );
}
function EditAsset({
  asset,
  busy,
  onSubmit,
}: {
  asset: MediaAssetView;
  busy: boolean;
  onSubmit: (input: MediaUpdateInput) => Promise<boolean>;
}) {
  const [name, setName] = useState(asset.title);
  const [description, setDescription] = useState(asset.description);
  const [point, setPoint] = useState(asset.focalPoint);
  return (
    <div className={styles.candidate}>
      <label>
        {uiText("图片名称")}
        <input
          disabled={busy}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      <label>
        {uiText("画面说明（可选）")}
        <textarea
          disabled={busy}
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
      </label>
      <label>
        {uiText("构图焦点：水平")}
        <input
          type="range"
          min={0}
          max={100}
          disabled={busy}
          value={Math.round((point?.x ?? 0.5) * 100)}
          onChange={(event) =>
            setPoint({
              x: Number(event.currentTarget.value) / 100,
              y: point?.y ?? 0.5,
            })
          }
        />
      </label>
      <label>
        {uiText("构图焦点：垂直")}
        <input
          type="range"
          min={0}
          max={100}
          disabled={busy}
          value={Math.round((point?.y ?? 0.5) * 100)}
          onChange={(event) =>
            setPoint({
              x: point?.x ?? 0.5,
              y: Number(event.currentTarget.value) / 100,
            })
          }
        />
      </label>
      <button
        type="button"
        disabled={busy || !name.trim()}
        onClick={() =>
          void onSubmit({
            title: name.trim(),
            description,
            focalPoint: point ?? null,
          })
        }
      >
        {uiText("保存")}
      </button>
    </div>
  );
}

function UploadImage({
  busy,
  onAdd,
}: {
  busy: boolean;
  onAdd: (input: MediaCreateInput) => Promise<boolean>;
}) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [convert, setConvert] = useState(false);
  const [converting, setConverting] = useState(false);
  async function upload(name: string, description: string) {
    if (!file || converting) return false;
    setConverting(true);
    setError("");
    try {
      const blob = convert ? await optionalWebp(file) : file;
      const base64 = await encodeBlob(blob);
      return await onAdd({
        title: name,
        description,
        source: { kind: "upload", base64 },
      });
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : uiText("无法读取这张图片，请重新选择。"),
      );
      return false;
    } finally {
      setConverting(false);
    }
  }
  return (
    <section className={styles.candidate}>
      <label>
        {uiText("从本机上传图片")}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={busy || converting}
          onChange={(event) => {
            const next = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            setFile(undefined);
            setError("");
            setConvert(false);
            if (!next) return;
            if (next.size > maxImageBytes || !next.size) {
              setError(uiText("图片超过 32 MiB 上限。"));
              return;
            }
            if (
              next.type &&
              next.type !== "application/octet-stream" &&
              !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(
                next.type,
              )
            ) {
              setError(uiText("请选择 PNG、JPEG、WebP 或 GIF 图片。"));
              return;
            }
            setFile(next);
          }}
        />
      </label>
      {file && (
        <>
          {(file.type === "image/png" || file.type === "image/jpeg") && (
            <label>
              <input
                type="checkbox"
                checked={convert}
                disabled={busy || converting}
                onChange={(event) => setConvert(event.currentTarget.checked)}
              />
              {uiText("可选：高画质 WebP（保留分辨率和动图原格式）")}
            </label>
          )}
          <ImageDetailsForm
            key={file.name + ":" + file.lastModified}
            image={<LocalImage file={file} />}
            initialTitle={file.name.replace(/\.[^.]*$/u, "")}
            busy={busy || converting}
            onSubmit={upload}
          />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
async function encodeBlob(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (
        typeof reader.result === "string" &&
        reader.result.includes(";base64,")
      )
        resolve(reader.result.split(";base64,")[1]!);
      else reject(new Error(uiText("无法读取这张图片，请重新选择。")));
    };
    reader.onerror = () =>
      reject(new Error(uiText("无法读取这张图片，请重新选择。")));
    reader.readAsDataURL(file);
  });
}
async function optionalWebp(file: File): Promise<Blob> {
  // GIF/animated WebP never enter the encoder. APNG has an acTL chunk; do not
  // turn an animation into the first frame simply because its MIME is PNG.
  if (file.type === "image/png") {
    const bytes = new DataView(await file.arrayBuffer());
    for (let index = 8; index + 12 <= bytes.byteLength;) {
      const count = bytes.getUint32(index);
      const type = bytes.getUint32(index + 4);
      if (type === 0x6163544c) return file;
      if (count > bytes.byteLength - index - 12) return file;
      index += count + 12;
    }
  } else if (file.type !== "image/jpeg") return file;
  const bitmap = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.95),
    );
    return blob?.type === "image/webp" && blob.size < file.size ? blob : file;
  } finally {
    bitmap.close();
  }
}
