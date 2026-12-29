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
import { createPortal } from "react-dom";
import type {
  MediaAssetView,
  MediaLibraryView,
  MediaOwner,
} from "../protocol/media.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { MediaLightboxProvider } from "./MediaLightbox.tsx";
import { MediaGallery } from "./MediaGallery.tsx";
import { uiText } from "./i18n.ts";

interface PickerOptions {
  documentRef?: string;
  storyMessageId?: string;
  assetId?: string;
  onPick?: (asset: MediaAssetView) => void;
}
interface MediaWorkspaceState {
  owner: MediaOwner;
  client: RuntimeClient;
  revision: number;
  localRevision: number;
  invalidateLibrary: (force?: boolean) => void;
  library?: MediaLibraryView;
  readLibrary: () => Promise<void>;
  notifyChanged: () => void;
  open: (options?: PickerOptions, opener?: HTMLElement) => void;
}
const WorkspaceContext = createContext<MediaWorkspaceState | undefined>(
  undefined,
);
export function useMediaWorkspace() {
  return useContext(WorkspaceContext);
}
export function MediaWorkspaceProvider({
  owner,
  client,
  modelConfigured,
  observationStamp,
  onConfigureImages,
  children,
}: {
  owner: MediaOwner;
  client: RuntimeClient;
  modelConfigured: boolean;
  observationStamp?: string | undefined;
  onConfigureImages: () => void;
  children: ReactNode;
}) {
  const stableOwner = useMemo(
    () => ({ kind: owner.kind, id: owner.id }),
    [owner.kind, owner.id],
  );
  const [options, setOptions] = useState<PickerOptions>();
  const [{ revision, localRevision }, setRevisions] = useState({
    revision: 0,
    localRevision: 0,
  });
  const [library, setLibrary] = useState<MediaLibraryView>();
  const requestedLibrary = useRef(false);
  const loadedRevision = useRef(-1);
  const inFlight = useRef<
    { revision: number; request: Promise<void> } | undefined
  >(undefined);
  const readLibrary = useCallback(() => {
    requestedLibrary.current = true;
    if (loadedRevision.current === revision) return Promise.resolve();
    if (inFlight.current?.revision === revision)
      return inFlight.current.request;
    const request = client
      .request<MediaLibraryView>({ type: "media.list", owner: stableOwner })
      .then((view) => {
        if (inFlight.current?.request !== request) return;
        loadedRevision.current = revision;
        setLibrary(view);
      })
      .finally(() => {
        if (inFlight.current?.request === request) inFlight.current = undefined;
      });
    inFlight.current = { revision, request };
    return request;
  }, [client, stableOwner, revision]);
  const invalidateLibrary = useCallback((force = false) => {
    if (!force && !requestedLibrary.current) return;
    inFlight.current = undefined;
    setRevisions((previous) => ({
      ...previous,
      revision: previous.revision + 1,
    }));
  }, []);
  const notifyChanged = useCallback(() => {
    inFlight.current = undefined;
    setRevisions((previous) => ({
      revision: previous.revision + 1,
      localRevision: previous.localRevision + 1,
    }));
  }, []);
  useObservedChange(observationStamp, invalidateLibrary);

  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback(
    (next: PickerOptions = {}, trigger?: HTMLElement) => {
      opener.current =
        trigger ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      setOptions(next);
    },
    [],
  );
  return (
    <WorkspaceContext.Provider
      value={{
        owner: stableOwner,
        client,
        revision,
        localRevision,
        invalidateLibrary,
        open,
        readLibrary,
        notifyChanged,
        ...(library ? { library } : {}),
      }}
    >
      <MediaLightboxProvider>
        {children}
        {options &&
          createPortal(
            <MediaGallery
              key={owner.kind + ":" + owner.id}
              owner={stableOwner}
              client={client}
              modelConfigured={modelConfigured}
              opener={opener}
              documentRef={options.documentRef}
              storyMessageId={options.storyMessageId}
              assetId={options.assetId}
              onChanged={notifyChanged}
              onConfigureImages={() => {
                setOptions(undefined);
                onConfigureImages();
              }}
              onClose={() => setOptions(undefined)}
              {...(options.onPick
                ? {
                    onPick: (asset) => {
                      options.onPick?.(asset);
                      setOptions(undefined);
                    },
                  }
                : {})}
            />,
            document.body,
          )}
      </MediaLightboxProvider>
    </WorkspaceContext.Provider>
  );
}
/** Lazy, shared metadata only. A caller that has no images to resolve passes
 * false; a gallery mutation invalidates this single view for all consumers. */
export function useMediaLibrary(enabled = true): MediaLibraryView | undefined {
  const workspace = useMediaWorkspace();
  const read = workspace?.readLibrary;
  useEffect(() => {
    if (enabled && read) void read().catch(() => undefined);
  }, [enabled, read]);
  return workspace?.library;
}
export function MediaGalleryButton({
  label,
  disabled = false,
}: {
  label?: string;
  disabled?: boolean;
}) {
  const workspace = useMediaWorkspace();
  return (
    workspace && (
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={(event) => workspace.open({}, event.currentTarget)}
      >
        {label ?? uiText("图片库")}
      </button>
    )
  );
}

/** Durable world/authoring observations already report media mutations. Only
 * invalidate a requested gallery, not every automatic background or
 * each story image separately. Local writes still refresh the world itself. */
function useObservedChange(
  stamp: string | undefined,
  invalidate: (() => void) | undefined,
) {
  const previous = useRef(stamp);
  useEffect(() => {
    if (stamp === undefined || previous.current === stamp) return;
    const prior = previous.current;
    previous.current = stamp;
    if (prior !== undefined) invalidate?.();
  }, [stamp, invalidate]);
}
export function useMediaObservation(
  stamp: string | undefined,
  hasLockedGallery = false,
) {
  const invalidateLibrary = useMediaWorkspace()?.invalidateLibrary;
  const invalidate = useCallback(
    () => invalidateLibrary?.(hasLockedGallery),
    [invalidateLibrary, hasLockedGallery],
  );
  useObservedChange(stamp, invalidate);
}
