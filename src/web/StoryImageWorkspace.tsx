import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { MediaAssetView } from "../protocol/media.ts";
import type { StoryImageView } from "../protocol/storyImages.ts";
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

interface StoryImageWorkspace {
  ready: boolean;
  records: ReadonlyMap<string, StoryImageView>;
  assets: ReadonlyMap<string, MediaAssetView>;
  visuals: StoryVisualEnvironment;
  openPicker?: ((messageId: string, opener: HTMLElement) => void) | undefined;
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
  const media = useMediaWorkspace();
  const openGallery = media?.open;
  const openImage = useMediaLightbox();
  const [records, setRecords] = useState<StoryImageView[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string>();
  const library = useMediaLibrary(records.length > 0);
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
    // An unchanged metadata refresh must not invalidate committed story readers.
    setRecords((previous) =>
      previous.length === result.length &&
      previous.every(
        (entry, index) =>
          entry.messageId === result[index]?.messageId &&
          entry.assetId === result[index]?.assetId,
      )
        ? previous
        : result,
    );
    setReady(true);
  }, []);
  const { target, syncFailed, syncError } = useReadTarget(load, apply);
  useEffect(() => {
    void target.refresh();
  }, [target, revision]);
  const maps = useMemo(
    () => ({
      refs: new Map(library?.assets.map((asset) => [asset.ref, asset])),
      ids: new Map(library?.assets.map((asset) => [asset.id, asset])),
    }),
    [library],
  );
  const resolveImage = useCallback((ref: string) => maps.refs.get(ref), [maps]);
  const onImage = useCallback<StoryVisualEnvironment["onImage"]>(
    (asset, alt, opener) => {
      if (asset.state === "planned") {
        openGallery?.({ assetId: asset.id }, opener);
        return;
      }
      // Open only the public caption with the local picture; never expose the
      // catalog's private description/title in the inline narrative.
      openImage(
        {
          id: asset.id,
          assetUrl: asset.assetUrl,
          title: alt || uiText("图片"),
        },
        opener,
      );
    },
    [openGallery, openImage],
  );
  const attach = useCallback(
    async (messageId: string, asset: MediaAssetView) => {
      if (!client || !worldId) return;
      setError(undefined);
      try {
        const entry = await requestRuntime<StoryImageView>(client, {
          type: "story-image.attach",
          worldId,
          messageId,
          assetId: asset.id,
        });
        target.accept({ complete: false });
        setRecords((existing) => [
          ...existing.filter((record) => record.messageId !== messageId),
          entry,
        ]);
      } catch (reason) {
        await target.recover();
        setError(
          reason instanceof Error
            ? runtimeErrorText(reason.message)
            : uiText("读取失败"),
        );
      }
    },
    [client, worldId, target],
  );
  const openPicker = useCallback(
    (messageId: string, opener: HTMLElement) => {
      openGallery?.(
        {
          storyMessageId: messageId,
          onPick: (asset) => {
            void attach(messageId, asset);
          },
        },
        opener,
      );
    },
    [openGallery, attach],
  );
  const recordMap = useMemo(
    () => new Map(records.map((entry) => [entry.messageId, entry])),
    [records],
  );
  const visuals = useMemo(
    () => ({ resolveImage, onImage }),
    [resolveImage, onImage],
  );
  const isReady = ready && !syncFailed;
  const picker = openGallery ? openPicker : undefined;
  const value = useMemo<StoryImageWorkspace>(
    () => ({
      ready: isReady,
      records: recordMap,
      assets: maps.ids,
      visuals,
      ...(picker ? { openPicker: picker } : {}),
    }),
    [isReady, recordMap, maps.ids, visuals, picker],
  );
  if (client === undefined || worldId === undefined) return <>{children}</>;
  return (
    <Workspace.Provider value={value}>
      {syncFailed && (
        <SyncNotice
          failed={syncFailed}
          reason={syncError}
          onRead={() => target.recover()}
        />
      )}
      {error && <p role="alert">{error}</p>}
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
  if (!messageId || !workspace?.openPicker || workspace.records.has(messageId))
    return null;
  return (
    <button
      type="button"
      data-close-message-menu
      disabled={!workspace.ready}
      onClick={(event) => {
        const trigger =
          event.currentTarget.parentElement?.parentElement?.querySelector<HTMLButtonElement>(
            "button[aria-expanded]",
          );
        workspace.openPicker?.(messageId, trigger ?? event.currentTarget);
      }}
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
  const record = messageId && workspace?.records.get(messageId);
  const asset = record ? workspace?.assets.get(record.assetId) : undefined;
  return (
    <>
      <StoryDialogue
        text={text}
        textFormat={textFormat}
        skin={skin}
        avatars={avatars}
        streaming={streaming}
        incomplete={incomplete}
        visuals={workspace?.visuals}
      />
      {asset && workspace && (
        <StoryInlineImage
          asset={asset}
          alt={uiText("本段配图")}
          onImage={workspace.visuals.onImage}
        />
      )}
    </>
  );
}
