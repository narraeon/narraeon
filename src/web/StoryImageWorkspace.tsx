import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ImageConnectionLibraryView } from "../protocol/imageConnections.ts";
import type { MediaAssetView } from "../protocol/media.ts";
import {
  storyImageKey,
  type StoryImageRequest,
  type StoryImageTarget,
  type StoryImageView,
} from "../protocol/storyImages.ts";
import { browserUUID } from "./browser-uuid.ts";
import { uiText } from "./i18n.ts";
import { useMediaLightbox } from "./MediaLightbox.tsx";
import { useMediaLibrary, useMediaWorkspace } from "./MediaWorkspace.tsx";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import {
  StoryDialogue,
  type StoryAvatars,
  type StorySkin,
} from "./StoryDialogue.tsx";
import {
  StoryInlineImage,
  type StoryVisualEnvironment,
} from "./StoryVisualBlocks.tsx";
import type { V1NarrativeTextFormat } from "../protocol/v1.ts";
import { useReadTarget } from "./useReadTarget.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import { requestRuntime, type WorldPageClient } from "./WorldPlayStore.ts";
import styles from "./StoryVisualBlocks.module.css";

interface StoryImageWorkspace {
  client: WorldPageClient;
  worldId: string;
  ready: boolean;
  records: ReadonlyMap<string, StoryImageView>;
  assets: ReadonlyMap<string, MediaAssetView>;
  visualStyle: string;
  mediaReady: boolean;
  readMedia: (() => Promise<void>) | undefined;
  resolveImage: StoryVisualEnvironment["resolveImage"];
  onImage: StoryVisualEnvironment["onImage"];
  manual: string | undefined;
  setManual: (messageId: string | undefined) => void;
  command: (request: StoryImageRequest) => Promise<void>;
}
const Workspace = createContext<StoryImageWorkspace | undefined>(undefined);

export function StoryImageProvider({
  client,
  worldId,
  revision,
  children,
}: {
  client?: WorldPageClient | undefined;
  worldId?: string | undefined;
  revision: string;
  children: ReactNode;
}) {
  // Shared metadata view; even retired references remain resolvable in history.
  const media = useMediaWorkspace();
  const notifyMediaChanged = media?.notifyChanged;
  const openImage = useMediaLightbox();
  const [records, setRecords] = useState<StoryImageView[]>([]);
  const [ready, setReady] = useState(false);
  const [manual, setManual] = useState<string>();
  const library = useMediaLibrary(manual !== undefined || records.length > 0);
  const load = useCallback(
    () =>
      client && worldId
        ? requestRuntime<StoryImageView[]>(client, {
            type: "story-image.list",
            worldId,
          })
        : Promise.resolve([]),
    [client, worldId],
  );
  const apply = useCallback((result: StoryImageView[]) => {
    setRecords(result);
    setReady(true);
  }, []);
  const { target, syncFailed, syncError } = useReadTarget(load, apply);
  useEffect(() => {
    void target.refresh();
  }, [target, revision]);
  const command = useCallback(
    async (request: StoryImageRequest) => {
      if (!client) return;
      try {
        const view = await requestRuntime<StoryImageView>(client, request);
        target.accept({ complete: false });
        setRecords((existing) => [
          ...existing.filter(
            (entry) =>
              storyImageKey(entry.target) !== storyImageKey(view.target),
          ),
          view,
        ]);
        if ("assetId" in view) notifyMediaChanged?.();
      } catch (error) {
        await target.recover();
        throw error;
      }
    },
    [client, target, notifyMediaChanged],
  );
  const running = records.some(
    (entry) => "status" in entry && entry.status === "running",
  );
  useEffect(() => {
    if (!running || syncFailed) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      timer = setTimeout(async () => {
        await target.refresh();
        if (alive) schedule();
      }, 1000);
    }
    schedule();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [target, running, syncFailed]);
  const attempted = useRef(new Set<string>());
  useEffect(() => {
    if (!worldId || syncFailed) return;
    // Only finish an already-paid local result; a read or restart never starts
    // or resumes a provider job. A local failure leaves an explicit retry.
    for (const entry of records) {
      if (
        !("status" in entry) ||
        entry.status !== "succeeded" ||
        entry.attachmentError ||
        attempted.current.has(entry.operationId)
      )
        continue;
      attempted.current.add(entry.operationId);
      void command({
        type: "story-image.finish",
        worldId,
        target: entry.target,
        operationId: entry.operationId,
      }).catch(() => undefined);
    }
  }, [records, worldId, command, syncFailed]);

  const maps = useMemo(
    () => ({
      refs: new Map(library?.assets.map((a) => [a.ref, a])),
      ids: new Map(library?.assets.map((a) => [a.id, a])),
    }),
    [library],
  );
  const resolveImage = useCallback((ref: string) => maps.refs.get(ref), [maps]);
  const onImage = useCallback<StoryVisualEnvironment["onImage"]>(
    (asset, alt, opener) => {
      // Reading the picture does not expose its private catalog description/title.
      openImage(
        {
          id: asset.id,
          assetUrl: asset.assetUrl,
          title: alt || uiText("图片"),
        },
        opener,
      );
    },
    [openImage],
  );
  if (client === undefined || worldId === undefined) return <>{children}</>;
  return (
    <Workspace.Provider
      value={{
        client,
        worldId,
        ready: ready && !syncFailed,
        records: new Map(
          records.map((entry) => [storyImageKey(entry.target), entry]),
        ),
        assets: maps.ids,
        visualStyle: library?.visualStyle ?? "",
        mediaReady: media === undefined || library !== undefined,
        readMedia: media?.readLibrary,
        resolveImage,
        onImage,
        manual,
        setManual,
        command,
      }}
    >
      {syncFailed && (
        <SyncNotice
          failed={syncFailed}
          reason={syncError}
          onRead={() => target.recover()}
        />
      )}
      {children}
    </Workspace.Provider>
  );
}

export function StoryIllustrateMenuItem({
  messageId,
}: {
  messageId?: string | undefined;
}) {
  const workspace = useContext(Workspace);
  if (!workspace || !messageId) return null;
  if (workspace.records.has(storyImageKey({ messageId }))) return null;
  return (
    <button
      type="button"
      data-close-message-menu
      disabled={!workspace.ready}
      onClick={() => workspace.setManual(messageId)}
    >
      {uiText("为此段配图")}
    </button>
  );
}

/** All committed and streamed story branches share this visual presentation. */
export function StoryWithImages({
  messageId,
  text,
  textFormat,
  skin,
  avatars,
  streaming,
  incomplete,
}: {
  messageId?: string | undefined;
  text: string;
  textFormat?: V1NarrativeTextFormat | undefined;
  skin?: StorySkin | undefined;
  avatars?: StoryAvatars | undefined;
  streaming?: boolean | undefined;
  incomplete?: boolean | undefined;
}) {
  const workspace = useContext(Workspace);
  const visuals: StoryVisualEnvironment | undefined = workspace && {
    resolveImage: workspace.resolveImage,
    onImage: workspace.onImage,
    ...(messageId
      ? {
          renderProposal: (
            start: number,
            description: string,
            aspect?: string,
          ) => (
            <StoryImageCard
              key={storyImageKey({ messageId, blockStart: start })}
              target={{ messageId, blockStart: start }}
              description={description}
              aspect={aspect}
            />
          ),
        }
      : {}),
  };
  const manualTarget = messageId ? { messageId } : undefined;
  const manualRecord =
    manualTarget && workspace?.records.get(storyImageKey(manualTarget));
  return (
    <>
      <StoryDialogue
        text={text}
        textFormat={textFormat}
        skin={skin}
        avatars={avatars}
        streaming={streaming}
        incomplete={incomplete}
        visuals={visuals}
      />
      {manualTarget &&
        (manualRecord !== undefined || workspace?.manual === messageId) && (
          <StoryImageCard
            key={storyImageKey(manualTarget)}
            target={manualTarget}
            description={text}
            manual
          />
        )}
    </>
  );
}

const statusText = {
  running: "正在生成图片…",
  failed: "本次生图失败。",
  unknown: "服务商可能已接收请求。重新生成可能再次计费。",
  recoverable: "可以继续查询原任务或下载原图。",
  succeeded: "图片已生成，等待保存。",
  not_recorded: "还没读到上次的生图记录。",
} as const;

function StoryImageCard({
  target,
  description,
  aspect,
  manual = false,
}: {
  target: StoryImageTarget;
  description: string;
  aspect?: string | undefined;
  manual?: boolean;
}) {
  const workspace = useContext(Workspace)!;
  const [expanded, setExpanded] = useState(manual);
  const detail = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (manual && workspace.manual === target.messageId)
      detail.current?.scrollIntoView({ block: "nearest" });
  }, [manual, workspace.manual, target.messageId]);
  const entry = workspace.records.get(storyImageKey(target));
  const saved = entry && "assetId" in entry;
  const pending = entry && "status" in entry ? entry : undefined;
  // Once expanded this form remains user-editable; a refreshed operation is
  // displayed from Runtime and never creates a fresh request by itself.
  return saved ? (
    workspace.assets.has(entry.assetId) ? (
      <StoryInlineImage
        asset={workspace.assets.get(entry.assetId)!}
        alt={uiText("本段配图")}
        onImage={workspace.onImage}
      />
    ) : (
      <p className={styles.pending}>{uiText("本段配图")}</p>
    )
  ) : (
    <details
      ref={detail}
      className={styles.proposal}
      data-story-image-proposal={storyImageKey(target)}
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary>
        {manual ? uiText("为此段配图") : uiText("配图建议")}
        {pending ? " · " + uiText(statusText[pending.status]) : ""}
      </summary>
      {expanded && (
        <StoryImageForm
          target={target}
          description={description}
          aspect={aspect}
          pending={pending}
          manual={manual}
        />
      )}
    </details>
  );
}

type PendingView = Extract<StoryImageView, { operationId: string }>;

function StoryImageForm({
  target,
  description,
  aspect,
  pending,
  manual,
}: {
  target: StoryImageTarget;
  description: string;
  aspect?: string | undefined;
  pending?: PendingView | undefined;
  manual: boolean;
}) {
  const workspace = useContext(Workspace)!;
  const { client, worldId, visualStyle, command } = workspace;
  const [connectionLibrary, setConnectionLibrary] =
    useState<ImageConnectionLibraryView>();
  const [connectionId, setConnectionId] = useState(pending?.connectionId ?? "");
  const [prompt, setPrompt] = useState(
    () =>
      pending?.prompt ??
      [
        manual
          ? uiText("为以下已提交的场面配图：") + "\n" + description
          : description,
        aspect ? uiText("建议画幅") + ": " + aspect : "",
        visualStyle ? uiText("视觉画风") + ": " + visualStyle : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const sending = useRef(false);
  useEffect(() => {
    let active = true;
    void requestRuntime<ImageConnectionLibraryView>(client, {
      type: "image.connections.read",
    })
      .then((library) => {
        if (!active) return;
        setConnectionLibrary(library);
        setConnectionId((previous) =>
          previous &&
          library.connections.some((item) => item.connectionId === previous)
            ? previous
            : (library.selectedConnectionId ??
              library.connections[0]?.connectionId ??
              ""),
        );
      })
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error
              ? runtimeErrorText(reason.message)
              : uiText("读取失败"),
          );
      });
    return () => {
      active = false;
    };
  }, [client]);

  async function write(request: StoryImageRequest) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await command(request);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? runtimeErrorText(reason.message)
          : uiText("生图请求失败。"),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function suggest() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      // Runtime resolves this exact committed message and its frozen public
      // background; user edits are optional additional direction, not a read
      // of the current world or a replacement for the historic source.
      const originalPrompt =
        uiText("为以下已提交的场面配图：") + "\n" + description;
      const result = await requestRuntime<{ prompt: string }>(client, {
        type: "media.suggest",
        owner: { kind: "world", id: worldId },
        storyMessageId: target.messageId,
        ...(prompt === originalPrompt ? {} : { intent: prompt }),
      });
      setPrompt(result.prompt);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? runtimeErrorText(reason.message)
          : uiText("拟写图片描述失败。"),
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const running = pending?.status === "running";
  const succeeded = pending?.status === "succeeded";
  const recoverable =
    pending?.status === "recoverable" || pending?.status === "not_recorded";
  const canStart = !pending || (!running && !succeeded);
  const disabled = busy || !workspace.ready;
  const effectivePrompt =
    visualStyle.trim() && !prompt.includes(visualStyle.trim())
      ? prompt.trim() +
        "\n\n" +
        uiText("视觉画风说明") +
        ": " +
        visualStyle.trim()
      : prompt.trim();
  return (
    <div className={styles.proposalForm}>
      {manual && (
        <p className="field-note">
          {uiText(
            "拟词参考这段正文和已记录的历史背景；也可补充当时的场景细节。",
          )}
        </p>
      )}
      {canStart && (
        <>
          <label>
            {uiText("图片描述")}
            <textarea
              rows={3}
              value={prompt}
              disabled={busy}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </label>
          {manual && (
            <button
              type="button"
              disabled={disabled || !prompt.trim()}
              onClick={() => void suggest()}
            >
              {uiText("用文字模型拟写描述")}
            </button>
          )}
          {connectionLibrary?.connections.length ? (
            <label>
              {uiText("生图连接")}
              <select
                value={connectionId}
                disabled={busy}
                onChange={(event) => setConnectionId(event.target.value)}
              >
                {connectionLibrary.connections.map((item) => (
                  <option key={item.connectionId} value={item.connectionId}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            connectionLibrary && (
              <a href="#/models/images">{uiText("配置生图连接")}</a>
            )
          )}
        </>
      )}
      {canStart && !workspace.mediaReady && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void workspace
              .readMedia?.()
              .catch((reason: unknown) =>
                setError(
                  reason instanceof Error
                    ? runtimeErrorText(reason.message)
                    : uiText("读取失败"),
                ),
              )
          }
        >
          {uiText("读取图片库")}
        </button>
      )}
      {canStart && visualStyle.trim() && (
        <p className="field-note">{uiText("生图时也会带入视觉画风说明。")}</p>
      )}
      {pending && connectionLibrary && !canStart && (
        <p className="field-note">
          {uiText("生图连接：{name}", {
            name:
              connectionLibrary.connections.find(
                (item) => item.connectionId === pending.connectionId,
              )?.name ?? uiText("原生图连接不可用"),
          })}
        </p>
      )}
      {pending && <p role="status">{uiText(statusText[pending.status])}</p>}
      {pending?.error && <p role="status">{runtimeErrorText(pending.error)}</p>}
      {pending?.attachmentError && (
        <p role="alert">{runtimeErrorText(pending.attachmentError)}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        {recoverable && pending && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              void write({
                type: "story-image.resume",
                worldId,
                target,
                operationId: pending.operationId,
              })
            }
          >
            {uiText("恢复原生图任务")}
          </button>
        )}
        {succeeded && pending && (
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              void write({
                type: "story-image.finish",
                worldId,
                target,
                operationId: pending.operationId,
              })
            }
          >
            {uiText("重试本地保存")}
          </button>
        )}
        {canStart && (
          <button
            type="button"
            disabled={
              disabled ||
              !workspace.mediaReady ||
              !connectionId ||
              !prompt.trim() ||
              effectivePrompt.length > 65_536
            }
            onClick={() =>
              void write({
                type: "story-image.start",
                worldId,
                target,
                operationId: browserUUID(),
                connectionId,
                prompt: effectivePrompt,
                ...(pending ? { replaceOperationId: pending.operationId } : {}),
              })
            }
          >
            {uiText(
              pending ? "重新生成（可能再次计费）" : "确认生图（可能计费）",
            )}
          </button>
        )}
        {manual && !pending && (
          <button type="button" onClick={() => workspace.setManual(undefined)}>
            {uiText("取消")}
          </button>
        )}
      </div>
    </div>
  );
}
