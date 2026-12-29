import {
  useCallback,
  useEffect,
  useEffectEvent,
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
  MediaSuggestion,
  MediaSource,
} from "../protocol/media.ts";
import type { ImageConnectionLibraryView } from "../protocol/imageConnections.ts";
import { maxImageBytes } from "../protocol/imageConnections.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { LocalImage } from "./MediaLocalPreview.tsx";
import { MediaImage } from "./MediaLightbox.tsx";
import { MediaPlanForm, type MediaPlanDraft } from "./MediaPlanForm.tsx";
import { browserUUID } from "./browser-uuid.ts";
import { useModalDialog } from "./useModalDialog.ts";
import { uiText } from "./i18n.ts";
import { optionalWebp } from "./media-upload.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import styles from "./MediaGallery.module.css";

export function MediaGallery({
  owner,
  client,
  modelConfigured,
  documentRef,
  storyMessageId,
  assetId,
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
  storyMessageId?: string | undefined;
  assetId?: string | undefined;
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
  const [focused, setFocused] = useState(assetId);
  const [source, setSource] = useState<"upload" | "generate" | undefined>();
  const [fillUpload, setFillUpload] = useState<string>();
  const attemptedFinish = useRef(new Set<string>());
  const observedLibrary = useRef<MediaLibraryView | undefined>(undefined);
  const [visualStyle, setVisualStyle] = useState("");
  const [editingStyle, setEditingStyle] = useState(false);
  const report = (reason: unknown) =>
    setError(
      reason instanceof Error
        ? runtimeErrorText(reason.message)
        : uiText("图片操作失败，请重试。"),
    );
  const applyRead = useCallback(
    (view: MediaLibraryView) => {
      const before = observedLibrary.current;
      observedLibrary.current = view;
      // The server can complete an already confirmed generation while the
      // gallery is closed. Invalidate the other display projections when a read
      // observes that transition, including opening a visibly stale placeholder.
      if (
        view.assets.some(
          (asset) =>
            asset.state === "ready" &&
            (before?.assets.some(
              (previous) =>
                previous.id === asset.id && previous.state === "planned",
            ) ??
              asset.id === assetId),
        )
      )
        onChanged();
      setLibrary(view);
      setVisualStyle(view.visualStyle);
    },
    [assetId, onChanged],
  );
  const read = useCallback(async () => {
    const view = await client.request<MediaLibraryView>({
      type: "media.list",
      owner,
    });
    applyRead(view);
  }, [client, owner, applyRead]);
  useEffect(() => {
    let active = true;
    void client.request<MediaLibraryView>({ type: "media.list", owner }).then(
      (view) => {
        if (active) applyRead(view);
      },
      (reason) => {
        if (active) report(reason);
      },
    );
    return () => {
      active = false;
    };
  }, [client, owner, applyRead]);
  const hasPlanned =
    library?.assets.some((asset) => asset.state === "planned") ?? false;
  useEffect(() => {
    if (source !== "generate" && !hasPlanned) return;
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
  }, [client, source, hasPlanned]);
  const modal = useModalDialog({
    open: true,
    busy,
    opener,
    initialFocus: close,
    busyFocus: title,
    onDismiss: onClose,
  });
  function accept(asset: MediaAssetView) {
    const current = observedLibrary.current;
    if (current) {
      const next = {
        ...current,
        assets: current.assets.some(({ id }) => id === asset.id)
          ? current.assets.map((value) =>
              value.id === asset.id ? asset : value,
            )
          : [...current.assets, asset],
      };
      observedLibrary.current = next;
      setLibrary(next);
    }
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
    library?.assets.filter((asset) =>
      focused
        ? asset.id === focused
        : (retired || !asset.retired) &&
          (!needle ||
            [asset.title, asset.description, asset.ref].some((text) =>
              text.toLocaleLowerCase().includes(needle),
            )),
    ) ?? [];
  const selected = connections?.connections.find(
    (connection) =>
      connection.connectionId === connections.selectedConnectionId,
  );
  function generationPrompt(prompt: string, aspect?: string): string {
    return [
      prompt.trim(),
      ...(aspect ? [uiText("画幅") + ": " + aspect] : []),
      ...(library?.visualStyle.trim()
        ? [uiText("视觉画风说明") + ": " + library.visualStyle.trim()]
        : []),
    ].join("\n\n");
  }
  async function finish(asset: MediaAssetView) {
    if (asset.state !== "planned" || asset.generation?.status !== "succeeded")
      return asset;
    const next = await client.request<MediaAssetView>({
      type: "media.generate.finish",
      owner,
      id: asset.id,
      operationId: asset.generation.operationId,
    });
    accept(next);
    return next;
  }
  async function generate(
    asset: MediaAssetView,
    prompt: string,
    resume = false,
  ) {
    if (asset.state !== "planned") return asset;
    const generation = asset.generation;
    let next: MediaAssetView;
    if (resume && generation) {
      next = await client.request<MediaAssetView>({
        type: "media.generate.resume",
        owner,
        id: asset.id,
        operationId: generation.operationId,
      });
    } else {
      if (!selected) return asset;
      next = await client.request<MediaAssetView>({
        type: "media.generate.start",
        owner,
        id: asset.id,
        connectionId: selected.connectionId,
        operationId: browserUUID(),
        prompt,
        ...(generation ? { replaceOperationId: generation.operationId } : {}),
      });
    }
    accept(next);
    return finish(next);
  }
  async function propose(draft: MediaPlanDraft, draw: boolean) {
    const ok = await write(async () => {
      const asset = await client.request<MediaAssetView>({
        type: "media.propose",
        owner,
        title: draft.title.trim(),
        description: draft.description,
        prompt: draft.prompt.trim(),
      });
      accept(asset);
      setFocused(asset.id);
      setSource(undefined);
      if (draw) {
        const next = await generate(asset, generationPrompt(draft.prompt));
        if (onPick) onPick(next);
      } else if (onPick) onPick(asset);
    });
    if (!ok) await read().catch(report);
    return ok;
  }
  async function fill(asset: MediaAssetView, source: MediaSource) {
    return write(async () => {
      const next = await client.request<MediaAssetView>({
        type: "media.fill",
        owner,
        id: asset.id,
        source,
      });
      accept(next);
      setFillUpload(undefined);
      setNotice(uiText("图片已更新。"));
      if (onPick) onPick(next);
    });
  }
  const running =
    library?.assets.some(
      (asset) =>
        asset.state === "planned" && asset.generation?.status === "running",
    ) ?? false;
  useEffect(() => {
    if (!running || busy) return;
    const timer = window.setInterval(() => void read().catch(report), 1000);
    return () => window.clearInterval(timer);
  }, [running, busy, read]);
  const settleSucceeded = useEffectEvent((asset: MediaAssetView) => {
    void write(async () => {
      await finish(asset);
    });
  });
  useEffect(() => {
    if (!library || busy) return;
    const succeeded = library.assets.find(
      (asset) =>
        asset.state === "planned" &&
        asset.generation?.status === "succeeded" &&
        !attemptedFinish.current.has(asset.generation.operationId),
    );
    if (succeeded?.state !== "planned" || !succeeded.generation) return;
    attemptedFinish.current.add(succeeded.generation.operationId);
    settleSucceeded(succeeded);
  }, [library, busy]);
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
        {focused && (
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setFocused(undefined);
              setFillUpload(undefined);
            }}
          >
            {uiText("全部图片")}
          </button>
        )}
        {!focused && (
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
        )}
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
                observedLibrary.current = result;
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
          <>
            {selected && (
              <p>{uiText("生图连接：{name}", { name: selected.name })}</p>
            )}
            <MediaPlanForm
              busy={busy}
              modelConfigured={modelConfigured}
              generationAvailable={Boolean(selected)}
              selecting={Boolean(onPick)}
              onConfigureImages={onConfigureImages}
              suggest={(intent) =>
                client.request<MediaSuggestion>({
                  type: "media.suggest",
                  owner,
                  ...(documentRef ? { documentRef } : {}),
                  ...(storyMessageId ? { storyMessageId } : {}),
                  ...(intent ? { intent } : {}),
                })
              }
              onCreate={propose}
            />
          </>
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
            {!focused && (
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
                    onChange={(event) =>
                      setRetired(event.currentTarget.checked)
                    }
                  />
                  {uiText("含退役图片")}
                </label>
              </div>
            )}
            {visible.length === 0 ? (
              <p className="field-note">{uiText("没有符合条件的图片。")}</p>
            ) : (
              <ul
                className={styles.gallery}
                data-focused={Boolean(focused) || undefined}
              >
                {visible.map((asset) => (
                  <li key={asset.id}>
                    {asset.state === "ready" ? (
                      <MediaImage image={asset} cropped showError />
                    ) : (
                      <button
                        type="button"
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => setFocused(asset.id)}
                      >
                        {uiText("待生成")}
                      </button>
                    )}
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
                    {asset.state === "planned" &&
                      focused === asset.id &&
                      edited !== asset.id && (
                        <PlannedAssetControls
                          key={asset.id}
                          asset={asset}
                          busy={busy}
                          initialPrompt={generationPrompt(
                            asset.prompt,
                            asset.aspect,
                          )}
                          connectionName={selected?.name}
                          onConfigureImages={onConfigureImages}
                          onGenerate={(prompt, resume) =>
                            write(async () => {
                              await generate(asset, prompt, resume);
                            }).then(async (ok) => {
                              if (!ok) await read().catch(report);
                              return ok;
                            })
                          }
                          onFinish={() =>
                            write(async () => {
                              await finish(asset);
                            })
                          }
                          onRetryRead={() => void read().catch(report)}
                          onUpload={() =>
                            setFillUpload(
                              fillUpload === asset.id ? undefined : asset.id,
                            )
                          }
                        />
                      )}
                    {fillUpload === asset.id &&
                      asset.state === "planned" &&
                      edited !== asset.id && (
                        <UploadImage
                          busy={busy}
                          existing={asset.title}
                          onAdd={(input) => fill(asset, input.source)}
                        />
                      )}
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
  const [prompt, setPrompt] = useState(asset.prompt ?? "");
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
      {asset.state === "planned" && (
        <label>
          {uiText("图片描述")}
          <textarea
            value={prompt}
            disabled={busy}
            onChange={(event) => setPrompt(event.currentTarget.value)}
          />
        </label>
      )}
      {asset.state === "ready" && (
        <>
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
        </>
      )}

      <button
        type="button"
        disabled={busy || !name.trim()}
        onClick={() =>
          void onSubmit({
            title: name.trim(),
            description,
            ...(asset.state === "planned"
              ? { prompt }
              : { focalPoint: point ?? null }),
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
  existing,
}: {
  busy: boolean;
  existing?: string;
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
          {existing ? (
            <>
              <LocalImage file={file} />
              <button
                type="button"
                className="primary-button"
                disabled={busy || converting}
                onClick={() => void upload(existing, "")}
              >
                {uiText("补充图片")}
              </button>
            </>
          ) : (
            <ImageDetailsForm
              key={file.name + ":" + file.lastModified}
              image={<LocalImage file={file} />}
              initialTitle={file.name.replace(/\.[^.]*$/u, "")}
              busy={busy || converting}
              onSubmit={upload}
            />
          )}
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

function PlannedAssetControls({
  asset,
  busy,
  initialPrompt,
  connectionName,
  onConfigureImages,
  onGenerate,
  onFinish,
  onRetryRead,
  onUpload,
}: {
  asset: Extract<MediaAssetView, { state: "planned" }>;
  busy: boolean;
  initialPrompt: string;
  connectionName: string | undefined;
  onConfigureImages: () => void;
  onGenerate: (prompt: string, resume?: boolean) => Promise<boolean>;
  onFinish: () => Promise<boolean>;
  onRetryRead: () => void;
  onUpload: () => void;
}) {
  const [prompt, setPrompt] = useState(
    asset.generation?.prompt ?? initialPrompt,
  );
  const generation = asset.generation;
  const status = generation?.status;
  const canStart =
    status === undefined ||
    status === "not_recorded" ||
    status === "failed" ||
    status === "unknown";
  return (
    <section className={styles.candidate}>
      <label>
        {uiText("图片描述")}
        <textarea
          value={prompt}
          rows={4}
          disabled={!canStart || busy || asset.retired}
          onChange={(event) => setPrompt(event.currentTarget.value)}
        />
      </label>
      {connectionName && (
        <p>{uiText("生图连接：{name}", { name: connectionName })}</p>
      )}
      {status === "running" && <p role="status">{uiText("正在生成图片…")}</p>}
      {status === "recoverable" && (
        <p role="status">{uiText("可以继续查询原任务或下载原图。")}</p>
      )}
      {status === "unknown" && (
        <p role="status">
          {uiText("服务商可能已接收请求。重新生成可能再次计费。")}
        </p>
      )}
      {status === "failed" && <p role="alert">{uiText("本次生图失败。")}</p>}
      {status === "not_recorded" && (
        <p role="status">{uiText("上次生图尚未发出。现在生成可能计费。")}</p>
      )}
      {generation?.error && (
        <p role="alert">{runtimeErrorText(generation.error)}</p>
      )}
      <div className={styles.actions}>
        {canStart &&
          (connectionName ? (
            <button
              type="button"
              className="primary-button"
              disabled={busy || asset.retired || !prompt.trim()}
              onClick={() => void onGenerate(prompt.trim())}
            >
              {uiText(
                status === "failed" || status === "unknown"
                  ? "重新生成"
                  : "生成一张图",
              )}
            </button>
          ) : (
            <button type="button" onClick={onConfigureImages}>
              {uiText("打开生图设置")}
            </button>
          ))}
        {status === "recoverable" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onGenerate(prompt, true)}
          >
            {uiText("查询原任务")}
          </button>
        )}
        {status === "succeeded" && (
          <button type="button" disabled={busy} onClick={() => void onFinish()}>
            {uiText("完成入库")}
          </button>
        )}
        {status && (
          <button type="button" disabled={busy} onClick={onRetryRead}>
            {uiText("重新加载")}
          </button>
        )}
        {status !== "running" && status !== "succeeded" && (
          <button
            type="button"
            disabled={busy || asset.retired}
            onClick={onUpload}
          >
            {uiText("从本机上传图片")}
          </button>
        )}
      </div>
    </section>
  );
}
