import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  type BackgroundImageSource,
  type BackgroundImageView,
  type BackgroundRequest,
} from "../protocol/backgrounds.ts";
import type { ImageConnectionLibraryView } from "../protocol/imageConnections.ts";
import {
  ConfirmationDialog,
  type ConfirmationRequest,
} from "./ConfirmationDialog.tsx";
import { ImageGenerationPreview } from "./ImageGenerationPreview.tsx";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import {
  BackgroundCandidate,
  UploadBackground,
} from "./BackgroundImageCandidate.tsx";
import { SyncNotice } from "./SyncNotice.tsx";
import { uiText } from "./i18n.ts";
import { RuntimeRequestError, type RuntimeClient } from "./runtimeClient.ts";
import { useModalDialog } from "./useModalDialog.ts";
import { useReadTarget } from "./useReadTarget.ts";
import styles from "./PackageBackgrounds.module.css";

interface BackgroundProps {
  client: RuntimeClient;
  packageId: string;
  opening: string;
  modelConfigured: boolean;
}

const backgroundFailures: Record<string, string> = {
  background_title: "请填写单行背景名称，最多 96 个 UTF-8 字节。",
  background_image: "请选择 32 MiB 以内的完整 PNG、JPEG、WebP 或 GIF 图片。",
  background_generated_missing: "生成的图片尚不可用，请查询原任务。",
  background_capacity:
    "加入这张图会超过内容包的大小或文件数量上限。请移除旧图或选择较小的图片。",
  background_id: "找不到这张背景图，请重新打开背景列表。",
};

function changeError(reason: unknown): string {
  const details = reason instanceof RuntimeRequestError ? reason.details : null;
  if (
    details &&
    typeof details === "object" &&
    "reason" in details &&
    typeof details.reason === "string"
  ) {
    const message = Object.hasOwn(backgroundFailures, details.reason)
      ? backgroundFailures[details.reason]
      : undefined;
    if (message) return uiText(message);
  }
  return reason instanceof Error
    ? runtimeErrorText(reason.message)
    : uiText("更新内容包背景失败。");
}

export function PackageBackgrounds(props: BackgroundProps): React.JSX.Element {
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        ref={opener}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {uiText("游玩背景")}
      </button>
      {open &&
        createPortal(
          <BackgroundDialog
            {...props}
            key={props.packageId}
            opener={opener}
            onClose={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

function BackgroundDialog({
  client,
  packageId,
  opening,
  modelConfigured,
  opener,
  onClose,
}: BackgroundProps & {
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deletion, setDeletion] =
    useState<ConfirmationRequest<BackgroundImageView> | null>(null);
  const [images, setImages] = useState<BackgroundImageView[] | null>(null);
  const [library, setLibrary] = useState<ImageConnectionLibraryView | null>(
    null,
  );
  const list = useReadTarget(
    useCallback(
      () =>
        client.request<BackgroundImageView[]>({
          type: "content.backgrounds.list",
          packageId,
        }),
      [client, packageId],
    ),
    setImages,
  );
  const connections = useReadTarget(
    useCallback(
      () =>
        client.request<ImageConnectionLibraryView>({
          type: "image.connections.read",
        }),
      [client],
    ),
    setLibrary,
  );
  const { target: listTarget } = list;
  const { target: connectionTarget } = connections;
  useEffect(() => {
    void listTarget.read();
    void connectionTarget.read();
  }, [listTarget, connectionTarget]);
  const selected = library?.connections.find(
    (connection) => connection.connectionId === library.selectedConnectionId,
  );

  const dialog = useModalDialog({
    open: true,
    busy,
    opener,
    initialFocus: close,
    busyFocus: title,
    onDismiss: onClose,
  });

  async function change(
    request: Extract<
      BackgroundRequest,
      { type: "content.backgrounds.add" | "content.backgrounds.remove" }
    >,
  ) {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await listTarget.command(() =>
        client.request<BackgroundImageView[]>(request),
      );
      listTarget.accept();
      setImages(result);
      setNotice(
        uiText(
          request.type === "content.backgrounds.add"
            ? "背景已加入内容包。"
            : "背景已移除。",
        ),
      );
      return true;
    } catch (reason) {
      setError(changeError(reason));
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  function add(name: string, source: BackgroundImageSource) {
    return change({
      type: "content.backgrounds.add",
      packageId,
      title: name,
      source,
    });
  }

  return (
    <dialog {...dialog} className={styles.dialog} aria-labelledby={id}>
      <header className={styles.header}>
        <h2 id={id} ref={title} tabIndex={-1}>
          {uiText("游玩背景")}
        </h2>
        <button
          type="button"
          ref={close}
          className="secondary-button"
          disabled={busy}
          onClick={onClose}
        >
          {uiText("关闭")}
        </button>
      </header>
      <div className={styles.body}>
        <section className={styles.library} aria-labelledby={id + "-images"}>
          <h3 id={id + "-images"}>{uiText("包里的背景")}</h3>
          <SyncNotice
            failed={list.syncFailed}
            reason={list.syncError}
            onRead={() => listTarget.recover()}
          />
          {images?.length === 0 && (
            <p className="field-note">{uiText("这个内容包还没有背景图。")}</p>
          )}
          {images !== null && images.length > 0 && (
            <ul className={styles.gallery}>
              {images.map((item) => (
                <li key={item.id}>
                  <img src={item.assetUrl} alt={item.title} loading="lazy" />
                  <div>
                    <span>{item.title}</span>
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      aria-label={uiText("移除背景 {title}", {
                        title: item.title,
                      })}
                      onClick={(event) =>
                        setDeletion({
                          action: item,
                          opener: event.currentTarget,
                          fallback: close.current,
                          message: uiText("从内容包移除「{title}」？", {
                            title: item.title,
                          }),
                          confirmLabel: uiText("移除"),
                        })
                      }
                    >
                      {uiText("移除")}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <UploadBackground opening={opening} disabled={busy} onAdd={add} />
        </section>
        {notice && (
          <p role="status" className={styles.notice}>
            {notice}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className={styles.generator}>
          {selected && (
            <p className={styles.connection}>
              {uiText("生图连接：{name}", { name: selected.name })}
            </p>
          )}
          {library && !selected && (
            <p className="field-note">
              {uiText("请在模型设置中选择生图连接，或从本机上传图片。")}
            </p>
          )}
          <SyncNotice
            failed={connections.syncFailed}
            reason={connections.syncError}
            onRead={() => connectionTarget.recover()}
          />
          <ImageGenerationPreview
            client={client}
            connectionId={selected?.connectionId ?? null}
            disabled={busy}
            draftKey={`narraeon.background-image.${packageId}`}
            heading={uiText("生成背景图")}
            suggestion={{
              enabled: modelConfigured,
              request: async () =>
                (
                  await client.request<{ prompt: string }>({
                    type: "content.backgrounds.suggest",
                    packageId,
                  })
                ).prompt,
            }}
          >
            {(result) => (
              <BackgroundCandidate
                key={result.operationId}
                image={<img src={result.assetUrl} alt={result.prompt} />}
                opening={opening}
                initialName={result.prompt}
                disabled={busy}
                onAdd={(name) =>
                  add(name, {
                    kind: "generated",
                    operationId: result.operationId,
                  })
                }
              />
            )}
          </ImageGenerationPreview>
        </div>
      </div>
      {deletion && (
        <ConfirmationDialog
          request={deletion}
          onDecision={(confirmed) => {
            setDeletion(null);
            if (confirmed)
              void change({
                type: "content.backgrounds.remove",
                packageId,
                id: deletion.action.id,
              });
          }}
        />
      )}
    </dialog>
  );
}
