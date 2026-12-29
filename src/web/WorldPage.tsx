import { MediaGalleryButton, useMediaWorkspace } from "./MediaWorkspace.tsx";
import { PlayerPortraits } from "./PlayerPortraits.tsx";
import { PlayerImageContext } from "./StoryAvatars.ts";
import type { LocalPlayerViewPreview } from "./PlayerViewEditor.tsx";
import { ChatGptUsageLink } from "./ChatGptConnectionFields.tsx";
import {
  ReplayGenerationDialog,
  type GenerationReplacement,
} from "./ReplayGenerationDialog.tsx";
import { DismissibleNotice } from "./DismissibleNotice.tsx";
import styles from "./PlayTimeline.module.css";
import {
  assistantResponseKind,
  hasInterruptedStoryText,
  requestRuntime,
  useWorldPlayStore,
  useWorldSurfaceRead,
  type PlayerRevisionContinuation,
  type WorldMessage,
  type WorldWorkspaceClient,
  type WorldReadView,
} from "./WorldPlayStore.ts";
import {
  PlayTimeline,
  Transcript,
  type ReplayableNarrative,
} from "./PlayTimeline.tsx";
import { PlayComposer } from "./PlayComposer.tsx";
import { StorySkinControl, useStorySkin } from "./StoryDialogue.tsx";
import { readStoryPresentation } from "./story-presentation.ts";
import { WorldPlaySurface } from "./WorldStoryBackground.tsx";
import { useWorldBackgrounds } from "./useWorldBackgrounds.ts";
import {
  WorldHeaderChrome,
  type WorldReadingRail,
} from "./WorldHeaderChrome.tsx";
import {
  idleWorkspaceNavigation,
  type WorkspaceNavigationProtection,
} from "./WorkspaceLocation.ts";
import {
  RuntimeRequestError,
  isResponseRecord,
  unreadableResponse,
} from "./RuntimeResponse.ts";
import { hasUnconfirmedOutcome, readAfterCommit } from "./RequestOutcome.ts";
import { useReadTarget } from "./useReadTarget.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import {
  recordedPlaySubmission,
  submitPlay,
  type PlayCommand,
} from "./PlaySubmission.ts";
import { playFailureDescription } from "./PlayFailureText.ts";
import { ModelRecoveryActions } from "./ModelRecoveryActions.tsx";
import {
  PlayFailureNotice,
  type PlayFailureRecovery,
} from "./PlayFailureNotice.tsx";
import { WorldBackupExportButton } from "./WorldArchiveControls.tsx";
import { WorldExtensionMenu } from "./WorldExtensionMenu.tsx";
import type { WorldExtensionsView } from "../protocol/worldExtensions.ts";
import { PackageScriptPermissionControl } from "./PackageScriptPermissionControl.tsx";
import { Entry } from "./PlayerViewValue.tsx";
import { FoldToggle } from "./PlayerViewFold.tsx";
import {
  PlayerViewFoldProvider,
  useFold,
  usePlayerViewFoldController,
} from "./PlayerViewFoldState.ts";
import { useConversationComposer } from "./useConversationComposer.ts";
import { useLocalInputDraft, useLocalPlayDraft } from "./useLocalInputDraft.ts";
import {
  actionRequestField,
  actorChoices,
  defaultPlayerAction,
} from "./player-action.ts";
import type { V1PlayerActionInput } from "../protocol/v1.ts";
import {
  defaultPlayBehavior,
  type PlayBehavior,
} from "../shared/ordered-play-prompts.ts";
import { useAutosizeTextarea } from "./useAutosizeTextarea.ts";
import {
  authoringConversationActions,
  useAuthoringWorkspace,
} from "./useAuthoringWorkspace.ts";
import { saveFile, useAndroidBack } from "./androidBridge.ts";
import { uiText } from "./i18n.ts";
import {
  hasHandledCheckpoint,
  rememberHandledCheckpoint,
} from "./CheckpointContextPreferences.ts";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import type {
  ContentTreeFile,
  V1ControlDraftView,
  V1PlayCallChainView,
  V1PlayCallChainEvent,
  V1PlayContextReadingView,
  V1PlayTimelinePage,
  V1Request,
  V1StoryExport,
  V1StoryExportFormat,
  V1WorldRevisionEpochView,
} from "../protocol/v1.ts";
import {
  defaultAppReadingPreferences,
  type AppPreferences,
  type AppReadingPreferences,
} from "../protocol/appPreferences.ts";
import {
  workspacePublicationPending,
  type WorkspacePublication,
} from "../protocol/playWorkspace.ts";
import { useWorkspaceConfigurationRecovery } from "./useWorkspaceConfigurationRecovery.ts";
import type { RenderedPlayerView } from "../protocol/playerViews.ts";
import { createClientId } from "./ClientId.ts";
import {
  AiReadingDialog,
  AiReadingRail,
  ReadingPreferencesPopover,
  WorldDocumentRail,
  WorldManagementDialog,
} from "./WorldPlayWorkspacePanels.tsx";
import {
  ArtifactExtensionHost,
  ArtifactExtensionMount,
  SidebarFoldActions,
} from "./ArtifactExtensionHost.tsx";
import { ArtifactDebugger } from "./ArtifactDebugger.tsx";
import { projectUncoveredPlayerViews } from "./PlayerViewFallback.ts";
import { describePlayContextUsage } from "./PlayContextUsageState.ts";
import { ProtagonistConfirmationCard } from "./ProtagonistConfirmationCard.tsx";
import {
  readProtagonistCustomization,
  saveProtagonistCustomization,
  type ProtagonistCustomization,
} from "./ProtagonistCustomization.ts";
import { PlayRunProgress } from "./PlayRunProgress.tsx";
import { SettingImprovementPanel } from "./SettingImprovementPanel.tsx";
import type { PromptRoleOrderTarget } from "../protocol/promptRoleOrder.ts";
import type { OrchestrationSurface } from "../protocol/orchestrationSession.ts";
import {
  modelSendRecovery,
  promptRoleOrderRule,
  type ModelSendRecovery,
} from "./ModelSendRecovery.ts";
import {
  createPlayRunProgress,
  progressFromCallChain,
} from "./PlayRunProgressState.ts";

const defaultActions: Record<
  V1PlayerActionInput["intent"],
  V1PlayerActionInput
> = {
  roleplay: defaultPlayerAction,
  observe: { intent: "observe" },
  director_event: { intent: "director_event" },
  ooc: { intent: "ooc" },
};

type WorldDialog = "revision" | "reading" | "manage" | null;
type PendingAction =
  | "play-fresh"
  | "play-append"
  | "accept-partial"
  | "control-preview"
  | "control-apply"
  | "control-discard"
  | "rename"
  | "story-export"
  | "revise"
  | "derive"
  | "archive-export";

function captureTimelineAnchor(
  reader: HTMLElement,
): { id: string; top: number } | null {
  const visibleTop = reader.getBoundingClientRect().top;
  let anchor: { id: string; top: number } | null = null;
  for (const item of reader.querySelectorAll<HTMLElement>(
    "[data-timeline-item]",
  )) {
    const bounds = item.getBoundingClientRect();
    if (bounds.height === 0) continue;
    anchor = { id: item.dataset.timelineItem!, top: bounds.top };
    if (bounds.bottom > visibleTop) break;
  }
  return anchor;
}

interface Feedback {
  kind: "status" | "error";
  text: string;
  technical?: boolean;
  submission?: string;
}

interface ControlPreviewAttempt {
  files: ContentTreeFile[];
  fingerprint?: string;
  previewFingerprint?: string;
}

export function WorldPage({
  client,
  worldId,
  worldTitle,
  modelConfigured: parentModelConfigured,
  objectSettings,
  revisionObjectSettings,
  playBehavior,
  objectConfigurationIssue,
  configurationKey,
  configurationPending = false,
  configurationPublication,
  onBack,
  showWorkspaceBack = true,
  onConfigureModel,
  onViewPromptOrder,
  onRenameWorld,
  onOpenWorld,
  onRecoverWorkspace,
  onNavigationProtectionChange,
  onPlayReaderChange,
  backgroundHost,
  onReadingPreferencesChange,
  initialReadingPreferences = defaultAppReadingPreferences,
  initialProtagonistCustomization,
  onProtagonistCustomizationFinished,
}: {
  client: WorldWorkspaceClient;
  worldId: string;
  worldTitle: string;
  modelConfigured: boolean;
  objectSettings?: React.ReactNode;
  revisionObjectSettings?: React.ReactNode;
  playBehavior?: PlayBehavior | undefined;
  objectConfigurationIssue?: string | undefined;
  configurationKey?: string | undefined;
  configurationPending?: boolean | undefined;
  configurationPublication?: WorkspacePublication | undefined;
  onBack: () => void;
  showWorkspaceBack?: boolean;
  onPlayReaderChange?: (reader: HTMLElement | null) => void;
  backgroundHost?: HTMLElement | null;
  onConfigureModel: () => void;
  onViewPromptOrder?:
    | ((surface: OrchestrationSurface, target?: PromptRoleOrderTarget) => void)
    | undefined;
  onRenameWorld: (name: string) => Promise<void>;
  onOpenWorld: (worldId: string) => Promise<void>;
  onRecoverWorkspace?: () => Promise<unknown>;
  onNavigationProtectionChange?: (
    protection: WorkspaceNavigationProtection,
  ) => void;
  onReadingPreferencesChange?: (value: AppReadingPreferences) => void;
  initialReadingPreferences?: AppReadingPreferences;
  initialProtagonistCustomization?: ProtagonistCustomization;
  onProtagonistCustomizationFinished?: () => void;
}): React.JSX.Element {
  const [leftRailOpen, setLeftRailOpen] = useState(false);
  const [leftRailWidth, setLeftRailWidth] = useState(320);
  const [visibleLeftRailWidth, setVisibleLeftRailWidth] = useState<number>();
  const leftRailRef = useRef<HTMLElement>(null);
  const nowButtonRef = useRef<HTMLButtonElement>(null);
  const leftRailCloseRef = useRef<HTMLButtonElement>(null);
  const playerViewFold = usePlayerViewFoldController();
  const leftRailDrag = useRef<{
    pointerId: number;
    x: number;
    width: number;
  } | null>(null);
  function resizeLeftRail(width: number): void {
    setLeftRailWidth(
      Math.max(240, Math.min(720, window.innerWidth - 24, width)),
    );
  }
  const [rightRailOpen, setRightRailOpen] = useState(false);
  const [rightRailTab, setRightRailTab] =
    useState<WorldReadingRail>("documents");
  const rightRailId = useId();
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const documentsButtonRef = useRef<HTMLButtonElement>(null);
  const aiReadingButtonRef = useRef<HTMLButtonElement>(null);
  const rightRailCloseRef = useRef<HTMLButtonElement>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const mediaWorkspace = useMediaWorkspace();
  const readingButtonRef = useRef<HTMLButtonElement>(null);
  const readingPanelId = useId();
  function closeReadingPreferences(): void {
    setReadingOpen(false);
    readingButtonRef.current?.focus({ preventScroll: true });
  }
  function closeLeftRail(): void {
    nowButtonRef.current?.focus({ preventScroll: true });
    setLeftRailOpen(false);
  }
  function closeRightRail(): void {
    const trigger =
      rightRailTab === "documents" ? documentsButtonRef : aiReadingButtonRef;
    const opener = moreButtonRef.current?.hasAttribute("aria-expanded")
      ? moreButtonRef
      : trigger;
    opener.current?.focus({ preventScroll: true });
    setRightRailOpen(false);
  }
  useLayoutEffect(() => {
    if (leftRailOpen) leftRailCloseRef.current?.focus({ preventScroll: true });
  }, [leftRailOpen]);
  useLayoutEffect(() => {
    if (rightRailOpen)
      rightRailCloseRef.current?.focus({ preventScroll: true });
  }, [rightRailOpen]);
  useLayoutEffect(() => {
    const rail = leftRailRef.current;
    if (!leftRailOpen || rail === null || typeof ResizeObserver === "undefined")
      return;
    const updateWidth = () => {
      const width = rail.offsetWidth;
      setVisibleLeftRailWidth(width > 0 ? width : undefined);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [leftRailOpen]);
  useAndroidBack(leftRailOpen, closeLeftRail);
  useAndroidBack(rightRailOpen, closeRightRail);
  const [dialog, setDialog] = useState<WorldDialog>(null);
  const [playerViewPermissionRevision, setPlayerViewPermissionRevision] =
    useState(0);
  const [protagonistCustomization, setProtagonistCustomization] = useState(
    () =>
      readProtagonistCustomization(worldId) ??
      initialProtagonistCustomization ??
      null,
  );
  const [protagonistBusy, setProtagonistBusy] = useState(false);
  const [readingPreferences, setReadingPreferences] = useState(
    initialReadingPreferences,
  );
  const [storySkin, setStorySkin] = useStorySkin(worldId);
  const storyItems = useRef<V1PlayTimelinePage["items"]>([]);
  const readExtensionStory = useCallback(
    () => readStoryPresentation(storyItems.current),
    [],
  );
  const [readingPreferencesSaving, setReadingPreferencesSaving] =
    useState(false);
  const defaultAction =
    defaultActions[
      playBehavior?.defaultIntent ?? defaultPlayBehavior.defaultIntent
    ];
  const showIdentitySelector =
    playBehavior?.showIdentitySelector ??
    defaultPlayBehavior.showIdentitySelector;
  const {
    text: playerText,
    action: playerAction,
    setText: setPlayerText,
    setAction: setPlayerAction,
    setDraft: setPlayerDraft,
    clearSubmitted: clearSubmittedPlayerText,
  } = useLocalPlayDraft(worldId, defaultAction);
  // One-turn request: owned by the ordinary composer, kept on interrupt or cancel.
  const [turnNote, setTurnNote, clearSubmittedTurnNote] = useLocalInputDraft(
    "play",
    worldId,
    "turn-note",
  );
  const [pendingAction, setPending] = useState<PendingAction | null>(null);
  const forkAttempt = useRef<{
    operationId: string;
    worldId: string;
    sourceHead: string;
  } | null>(null);
  const [earlierTimelineLoading, setEarlierTimelineLoading] = useState(false);
  const pending =
    pendingAction ?? (earlierTimelineLoading ? "timeline-page" : null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [playRequestRecovery, setPlayRequestRecovery] = useState<
    | ModelSendRecovery
    | { kind: "tool_protocol_changed"; chainId: string }
    | null
  >(null);
  const [supersededFailure, setSupersededFailure] = useState<{
    worldId: string;
    chainId: string;
    eventId: number;
  } | null>(null);
  const [retryRejection, setRetryRejection] = useState<string | null>(null);
  const regenerationTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreRegenerationFocus = useRef(false);
  const [generationReplay, setGenerationReplay] = useState<{
    worldId: string;
    chainId: string;
    event: ReplayableNarrative;
    expectedHead: string;
    opener: HTMLButtonElement | null;
  } | null>(null);
  const cancelledExchangeRef = useRef<string | null>(null);
  const playSubmissionInFlight = useRef(false);
  const unconfirmedSubmission = useRef<{
    request: PlayCommand;
    clearDraft: () => boolean;
  } | null>(null);
  const [worldNameDraft, setWorldNameDraft] = useState(worldTitle);
  const [lastWorldTitle, setLastWorldTitle] = useState(worldTitle);
  if (lastWorldTitle !== worldTitle) {
    setLastWorldTitle(worldTitle);
    setWorldNameDraft((current) =>
      current === lastWorldTitle ? worldTitle : current,
    );
  }
  const [manualFreshContext, setManualFreshContext] = useState(false);
  const [handledCheckpoint, setHandledCheckpoint] = useState<string | null>(
    null,
  );
  const [selectedDocument, setSelectedDocument] = useState("");
  const [controlEditorOpen, setControlEditorOpen] = useState(false);
  const [controlRead, setControlRead] = useState<
    (V1ControlDraftView & { head: string }) | null
  >(null);
  const [controlDraft, setControlDraft] = useState<{
    baseFingerprint: string;
    edited: ContentTreeFile[];
  } | null>(null);
  const controlFiles = controlDraft?.edited ?? controlRead?.files;
  const controlDirty = controlDraft !== null;
  const [authoringNavigation, setAuthoringNavigation] = useState(
    idleWorkspaceNavigation,
  );
  const controlPreviewAttempt = useRef<ControlPreviewAttempt | null>(null);
  const [previewedControl, setPreviewedControl] = useState<{
    attempt: ControlPreviewAttempt;
    payload: Record<string, unknown>;
  } | null>(null);
  const controlPreview =
    previewedControl?.attempt.files === controlFiles ? previewedControl : null;
  const {
    workspace: revisionWorkspace,
    state: authoring,
    conversation,
  } = useAuthoringWorkspace(
    client,
    "revision",
    worldId,
    dialog === "revision" || protagonistCustomization !== null,
  );
  const revisionOverview =
    dialog === "revision" || protagonistCustomization !== null
      ? (authoring.target?.revision ?? null)
      : null;
  const changeProtagonistCustomization = useCallback(
    (next: ProtagonistCustomization | null) => {
      saveProtagonistCustomization(worldId, next);
      setProtagonistCustomization(next);
      if (next === null) onProtagonistCustomizationFinished?.();
    },
    [worldId, onProtagonistCustomizationFinished],
  );
  const finishingProtagonistEpoch = protagonistCustomization?.epochId;
  useEffect(() => {
    if (finishingProtagonistEpoch === undefined) return;
    return revisionWorkspace.subscribe(() => {
      const overview = revisionWorkspace.getSnapshot().target?.revision;
      if (
        overview?.sealedEpochs.some(
          ({ epochId }) => epochId === finishingProtagonistEpoch,
        )
      )
        changeProtagonistCustomization(null);
    });
  }, [
    revisionWorkspace,
    finishingProtagonistEpoch,
    changeProtagonistCustomization,
  ]);
  const revisionFiles = authoring.files;
  const revisionDirty = dialog === "revision" && authoring.dirty;
  const [aiReading, setAiReading] = useState<V1PlayContextReadingView | null>(
    null,
  );
  const [aiReadingLoading, setAiReadingLoading] = useState(false);
  const [bridgeEvents, setBridgeEvents] = useState<Record<string, string[]>>(
    {},
  );
  const readerRef = useRef<HTMLElement>(null);
  const attachPlayReader = useCallback(
    (reader: HTMLElement | null) => {
      readerRef.current = reader;
      onPlayReaderChange?.(reader);
    },
    [onPlayReaderChange],
  );
  const historyEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLElement>(null);
  const { ref: composerTextareaAttach, textareaRef: composerTextareaRef } =
    useAutosizeTextarea(playerText);
  const turnNoteInputRef = useRef<HTMLInputElement>(null);
  const [turnNoteOpen, setTurnNoteOpen] = useState(() => turnNote !== "");
  const [composerHeight, setComposerHeight] = useState(72);
  useEffect(() => {
    if (turnNoteOpen) turnNoteInputRef.current?.focus();
  }, [turnNoteOpen]);
  const navigationDirty =
    revisionDirty || controlDirty || authoringNavigation.dirty;
  const navigationBusy =
    authoringNavigation.busy ||
    protagonistBusy ||
    (protagonistCustomization !== null &&
      authoring.view?.runStatus === "running") ||
    pending === "control-apply" ||
    pending === "control-discard";
  useLayoutEffect(() => {
    onNavigationProtectionChange?.({
      dirty: navigationDirty,
      busy: navigationBusy,
    });
    return () => onNavigationProtectionChange?.(idleWorkspaceNavigation);
  }, [onNavigationProtectionChange, navigationDirty, navigationBusy]);

  const onWorldRead = useCallback((next: WorldReadView) => {
    const submission = unconfirmedSubmission.current;
    if (
      submission?.request.worldId === next.worldId &&
      recordedPlaySubmission(
        submission.request,
        next.playCallChain,
        next.playTimeline,
      )
    ) {
      unconfirmedSubmission.current = null;
      submission.clearDraft();
      setFeedback((current) =>
        current?.submission === submission.request.exchangeId ? null : current,
      );
    }
    if (next.state.length > 0)
      setSelectedDocument((current) =>
        selectedStateDocument(next.state, current),
      );
  }, []);
  const onCancellationObserved = useCallback(() => {
    if (cancelledExchangeRef.current !== null)
      setFeedback({ kind: "status", text: uiText("模型生成已取消。") });
  }, []);
  const {
    world,
    setWorld,
    worldHead,
    openedWorldId,
    worldTarget,
    syncFailed,
    worldSyncError,
    observationStopped,
    observationError,
    refreshWorld,
    recoverPlay,
    confirmedObservation,
    synchronizing,
    workspace,
    stateHead,
    setStateHead,
    runtimeHead,
    setRuntimeHead,
    displayedDecorations,
    setDecorations,
    invalidateDecorations,
    decorationTarget,
    decorationFailed,
    decorationError,
    playCallChain,
    playContextUsage,
    playTimeline,
    setPlayTimeline,
    playProgress,
    setPlayProgress,
    playProgressNow,
    setPlayProgressNow,
  } = useWorldPlayStore({
    client,
    worldId,
    onWorldRead,
    onCancellationObserved,
  });

  const playerImages = world?.playerViews.images;
  const backgrounds = useWorldBackgrounds(
    client,
    worldId,
    playerImages?.background,
    mediaWorkspace?.revision,
  );
  const lastMediaRevision = useRef(mediaWorkspace?.revision);
  useEffect(() => {
    if (lastMediaRevision.current === mediaWorkspace?.revision) return;
    lastMediaRevision.current = mediaWorkspace?.revision;
    void refreshWorld();
  }, [mediaWorkspace?.revision, refreshWorld]);

  useLayoutEffect(() => {
    storyItems.current = playTimeline?.items ?? [];
  }, [playTimeline]);
  const modelConfigured =
    workspace?.core.model.configured ?? parentModelConfigured;
  const usingChatGptPlan = workspace?.core.model.usingChatGptPlan ?? false;
  const publicationInstance = configurationPublication?.instance;
  const publicationVersion = configurationPublication?.version;
  useWorkspaceConfigurationRecovery(
    configurationPublication,
    workspace?.stamp,
    onRecoverWorkspace,
  );
  const awaitingPublication = workspacePublicationPending(
    configurationPublication,
    workspace?.stamp,
  );
  const awaitingConfiguration = configurationPending || awaitingPublication;
  useEffect(() => {
    if (!configurationPending && awaitingPublication)
      void worldTarget.recover();
  }, [
    configurationPending,
    awaitingPublication,
    publicationInstance,
    publicationVersion,
    worldTarget,
  ]);

  const readingChange = useRef(onReadingPreferencesChange);
  useEffect(() => {
    readingChange.current = onReadingPreferencesChange;
  }, [onReadingPreferencesChange]);
  const applyReadingPreferences = useCallback(
    (reading: AppReadingPreferences) => {
      setReadingPreferences(reading);
    },
    [],
  );
  const {
    target: readingTarget,
    syncFailed: readingSyncFailed,
    syncError: readingSyncError,
  } = useReadTarget(
    useCallback(
      () =>
        requestRuntime<AppPreferences>(client, { type: "preferences.read" }),
      [client],
    ),
    useCallback(
      (preferences: AppPreferences) => {
        applyReadingPreferences(preferences.reading);
        readingChange.current?.(preferences.reading);
      },
      [applyReadingPreferences],
    ),
  );
  const observedReading = useRef(initialReadingPreferences);
  useEffect(() => {
    if (initialReadingPreferences === observedReading.current) return;
    observedReading.current = initialReadingPreferences;
    readingTarget.accept();
    applyReadingPreferences(initialReadingPreferences);
  }, [initialReadingPreferences, readingTarget, applyReadingPreferences]);
  useEffect(() => {
    if (openedWorldId === undefined) return;
    historyEndRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [openedWorldId]);

  const managementVisible = dialog === "manage";
  const controlEditorVisible = managementVisible && controlEditorOpen;
  const stateVisible =
    world !== null &&
    (rightRailOpen || dialog === "reading" || controlEditorVisible);
  const {
    target: stateTarget,
    syncFailed: stateFailed,
    syncError: stateError,
  } = useWorldSurfaceRead<ContentTreeFile[]>(
    client,
    worldId,
    "state",
    worldHead,
    stateVisible,
    useCallback(
      (state: ContentTreeFile[] | null) => {
        if (state === null) return;
        setWorld((current) =>
          current !== null && current.head === worldHead
            ? { ...current, state }
            : current,
        );
        setStateHead(worldHead ?? null);
        setSelectedDocument((current) => selectedStateDocument(state, current));
      },
      [worldHead, setStateHead, setWorld],
    ),
  );
  const {
    target: controlTarget,
    syncFailed: controlFailed,
    syncError: controlError,
  } = useReadTarget(
    useCallback(
      () =>
        controlEditorVisible && worldHead !== undefined
          ? requestRuntime<V1ControlDraftView>(client, {
              type: "world.surface.read",
              worldId,
              surface: "control",
              head: worldHead,
              controlDraft: true,
            })
          : Promise.resolve(null),
      [client, worldId, worldHead, controlEditorVisible],
    ),
    useCallback(
      (view: V1ControlDraftView | null) => {
        if (view !== null && worldHead !== undefined)
          setControlRead({ ...view, head: worldHead });
      },
      [worldHead],
    ),
  );
  const {
    target: runtimeTarget,
    syncFailed: runtimeFailed,
    syncError: runtimeError,
  } = useWorldSurfaceRead<unknown>(
    client,
    worldId,
    "runtime",
    worldHead,
    managementVisible,
    useCallback(
      (runtime: unknown) => {
        if (runtime === null) return;
        setWorld((current) =>
          current !== null && current.head === worldHead
            ? { ...current, runtime }
            : current,
        );
        setRuntimeHead(worldHead ?? null);
      },
      [worldHead, setRuntimeHead, setWorld],
    ),
  );
  useEffect(() => {
    if (stateVisible && stateHead !== worldHead) void stateTarget.read();
  }, [stateTarget, stateVisible, stateHead, worldHead]);
  useEffect(() => {
    if (controlEditorVisible) void controlTarget.read();
  }, [controlTarget, controlEditorVisible]);
  useEffect(() => {
    if (managementVisible && runtimeHead !== worldHead)
      void runtimeTarget.read();
  }, [runtimeTarget, managementVisible, runtimeHead, worldHead]);

  const aiReadingVisible =
    (rightRailOpen && rightRailTab === "ai-reading") || dialog === "reading";
  const {
    target: aiReadingTarget,
    syncFailed: aiReadingFailed,
    syncError: aiReadingError,
  } = useReadTarget(
    useCallback(
      () =>
        aiReadingVisible && worldHead !== undefined
          ? requestRuntime<V1PlayContextReadingView>(client, {
              type: "world.play-context.read",
              worldId,
            })
          : Promise.resolve(null),
      [client, worldId, worldHead, aiReadingVisible],
    ),
    useCallback((reading: V1PlayContextReadingView | null) => {
      if (reading !== null) setAiReading(reading);
    }, []),
  );
  useEffect(() => {
    if (!aiReadingVisible || worldHead === undefined) return;
    const timer = window.setTimeout(() => setAiReadingLoading(true), 0);
    void aiReadingTarget.read().finally(() => {
      window.clearTimeout(timer);
      setAiReadingLoading(false);
    });
    return () => window.clearTimeout(timer);
  }, [
    aiReadingTarget,
    aiReadingVisible,
    worldHead,
    workspace?.stamp.coreRevision,
  ]);

  useLayoutEffect(() => {
    const composer = composerRef.current;
    const reader = readerRef.current;
    if (composer === null || reader === null) return;
    let previousReaderHeight = reader.clientHeight;
    const publish = () => {
      // A panel or notice can resize the viewport. Keep the end in view only
      // when the player was already reading there.
      const readerHeight = reader.clientHeight;
      if (
        readerHeight !== previousReaderHeight &&
        reader.scrollHeight - reader.scrollTop - previousReaderHeight <= 2
      )
        reader.scrollTop = reader.scrollHeight;
      previousReaderHeight = readerHeight;
      setComposerHeight(composer.getBoundingClientRect().height);
    };
    publish();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(publish);
    observer.observe(composer);
    return () => observer.disconnect();
  }, [openedWorldId, dialog]);

  useEffect(() => {
    if (feedback?.kind !== "status") return;
    const timer = window.setTimeout(() => setFeedback(null), 3200);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const documents = world?.state ?? [];
  const readActorChoices = useCallback(async () => {
    if (worldHead === undefined) return [];
    const [state, control] = await Promise.all([
      requestRuntime<ContentTreeFile[]>(client, {
        type: "world.surface.read",
        worldId,
        head: worldHead,
        surface: "state",
      }),
      requestRuntime<ContentTreeFile[]>(client, {
        type: "world.surface.read",
        worldId,
        head: worldHead,
        surface: "control",
      }),
    ]);
    return actorChoices(state, control);
  }, [client, worldId, worldHead]);
  const playerViewFallback = projectUncoveredPlayerViews(
    displayedDecorations?.playerViews ??
      world?.playerViews ?? { views: [], diagnostics: [] },
    displayedDecorations?.playerViewPanels ?? world?.playerViewPanels ?? [],
    displayedDecorations?.suppressedPlayerViewIds ??
      world?.suppressedPlayerViewIds ??
      [],
  );
  const timelineCommittedMessages: WorldMessage[] =
    playTimeline?.items.flatMap((item) => {
      if (item.kind === "genesis")
        return [
          {
            messageId: item.messageId,
            role: item.role,
            exactText: item.exactText,
            head: "genesis",
          },
        ];
      if (
        item.kind !== "event" ||
        (item.event.kind !== "player" && item.event.kind !== "assistant") ||
        item.event.committedHead === undefined ||
        (item.event.kind === "assistant" &&
          (item.event.text.length === 0 ||
            assistantResponseKind(item.event) !== "narrative"))
      )
        return [];
      return [
        {
          messageId: `${item.chainId}:${item.event.id}`,
          role: item.event.kind === "player" ? "player" : "narrator",
          exactText: item.event.text,
          head: item.event.committedHead,
          ...(item.event.kind === "player" && item.event.action !== undefined
            ? { action: item.event.action }
            : {}),
          ...(item.event.textFormat === undefined
            ? {}
            : { textFormat: item.event.textFormat }),
        },
      ];
    }) ?? [];
  const committedMessages =
    (world?.committedMessages.length ?? 0) > 0
      ? world!.committedMessages
      : timelineCommittedMessages;
  const activeStatus = playTimeline?.activeStatus;
  const activeChainId = playTimeline?.activeChainId ?? null;
  const latestNarrative = playTimeline?.items.findLast(
    (item) =>
      item.kind === "event" &&
      item.event.kind === "assistant" &&
      item.event.status === "completed" &&
      item.event.committedHead !== undefined &&
      assistantResponseKind(item.event) === "narrative",
  );
  const checkpointHead =
    latestNarrative?.kind === "event" &&
    latestNarrative.event.kind === "assistant" &&
    latestNarrative.event.checkpoint === true
      ? latestNarrative.event.committedHead
      : undefined;
  const preferFreshContext =
    manualFreshContext ||
    (checkpointHead !== undefined &&
      checkpointHead !== handledCheckpoint &&
      !hasHandledCheckpoint(worldId, checkpointHead));
  const reportedCanRetry = playTimeline?.activeCanRetry ?? false;
  const lastActiveEvent = playTimeline?.items.findLast(
    (item) => item.kind === "event" && item.chainId === activeChainId,
  );
  const activeFailureKind =
    playTimeline?.activeLastFailureKind ??
    (lastActiveEvent?.kind === "event" &&
    lastActiveEvent.event.kind === "failure"
      ? lastActiveEvent.event.failureKind
      : undefined);
  const failureWasSuperseded =
    supersededFailure?.worldId === worldId &&
    supersededFailure.chainId === activeChainId &&
    lastActiveEvent?.kind === "event" &&
    lastActiveEvent.event.id <= supersededFailure.eventId;
  const currentPlayFailure =
    activeStatus === "interrupted" &&
    !(
      lastActiveEvent?.kind === "event" &&
      lastActiveEvent.event.kind === "cancellation"
    )
      ? (playTimeline?.activeLastFailure ?? null)
      : null;
  const visiblePlayFailure =
    activeStatus === "interrupted" && failureWasSuperseded
      ? retryRejection
      : currentPlayFailure;
  const liveRetryCall = playCallChain?.events.findLast(
    (event) =>
      (event.kind === "assistant" || event.kind === "followup") &&
      event.status === "streaming",
  );
  const liveRetryItem = playTimeline?.items.findLast(
    (item) =>
      item.kind === "event" &&
      item.chainId === activeChainId &&
      (item.event.kind === "assistant" || item.event.kind === "followup") &&
      item.event.status === "streaming",
  );
  const activeModelRetries =
    liveRetryCall?.kind === "assistant" || liveRetryCall?.kind === "followup"
      ? liveRetryCall.retries
      : liveRetryItem?.kind === "event" &&
          (liveRetryItem.event.kind === "assistant" ||
            liveRetryItem.event.kind === "followup")
        ? liveRetryItem.event.retries
        : undefined;
  const activeFailureVisible =
    !failureWasSuperseded &&
    activeStatus === "interrupted" &&
    lastActiveEvent?.kind === "event" &&
    lastActiveEvent.event.kind === "failure";
  // Only the revision workspace establishes a command target. The play page
  // lock summary is still useful to guard gameplay while that view loads.
  const confirmedRevisionEpoch =
    revisionOverview?.epoch?.locked === true ? revisionOverview.epoch : null;
  const reportedRevisionEpoch =
    revisionOverview === null ? world?.worldRevision : revisionOverview.epoch;
  const worldRevisionLocked = reportedRevisionEpoch?.locked === true;
  const reportedFreshContextReason = workspace?.core.freshContextReason;
  const toolProtocolChanged =
    reportedFreshContextReason === "play_tool_protocol_changed";
  const activeChainStale =
    reportedFreshContextReason !== undefined ||
    world?.archiveNeedsFreshContext === true;
  const freshContextReason =
    world?.archiveNeedsFreshContext === true
      ? "imported_world"
      : reportedFreshContextReason;
  const activeCanContinuePartial =
    freshContextReason === undefined &&
    (playTimeline?.activeCanContinuePartial ?? false);
  const acceptablePartialEventId = playTimeline?.activeAcceptablePartialEventId;
  const canAcceptPartial =
    activeStatus === "interrupted" &&
    freshContextReason === undefined &&
    acceptablePartialEventId !== undefined &&
    playTimeline?.items.some(
      (item) =>
        item.kind === "event" &&
        item.chainId === activeChainId &&
        item.event.id === acceptablePartialEventId &&
        item.event.kind === "assistant" &&
        hasInterruptedStoryText(item.event),
    );
  const activeCanRetry = freshContextReason === undefined && reportedCanRetry;
  const pendingReplay = playTimeline?.activePendingReplay === true;
  const modelProtocolMismatch =
    modelConfigured &&
    freshContextReason === undefined &&
    workspace?.core.model.protocolMismatch === true &&
    (activeStatus === "ready" || activeCanRetry || activeCanContinuePartial);
  const previousConfiguration = useRef(configurationKey);
  const refreshConfiguration = useEffectEvent(() => {
    invalidateDecorations();
    if (aiReadingVisible) void aiReadingTarget.recover();
  });
  useEffect(() => {
    if (previousConfiguration.current === configurationKey) return;
    previousConfiguration.current = configurationKey;
    setPlayRequestRecovery((current) =>
      current?.kind === "protocol_mismatch" ? null : current,
    );
    refreshConfiguration();
  }, [configurationKey]);
  const playProgressActive = playProgress !== null;
  const hasPlayerText = playerText.trim().length > 0;
  const playIdle =
    pending === null &&
    activeStatus !== "running" &&
    !worldRevisionLocked &&
    !synchronizing &&
    !syncFailed &&
    !awaitingConfiguration;
  useLayoutEffect(() => {
    if (!playIdle || !restoreRegenerationFocus.current) return;
    restoreRegenerationFocus.current = false;
    // Regeneration can replace the reply that owned the original focus.
    if (document.activeElement === document.body)
      regenerationTriggerRef.current?.focus({ preventScroll: true });
  }, [playIdle]);
  const actions = workspace?.core.actions;
  const isObserve = playerAction.intent === "observe";
  const canChooseObserve =
    defaultAction.intent === "roleplay" &&
    playerAction.intent === "roleplay" &&
    playerAction.actorRef === undefined &&
    playerAction.actorName === undefined &&
    !activeCanRetry &&
    !activeCanContinuePartial &&
    !canAcceptPartial &&
    !pendingReplay;
  const offerObserveShortcut =
    canChooseObserve && playBehavior?.offerObserveShortcut === true;
  const emptyObserveShortcut = offerObserveShortcut && !hasPlayerText;
  const canStartFresh =
    (hasPlayerText || isObserve || emptyObserveShortcut) &&
    playIdle &&
    actions?.start === true;
  const currentRecovery =
    activeStatus === "interrupted" && activeCanRetry
      ? activeFailureKind === "dispatch_budget"
        ? "resume"
        : "retry"
      : null;
  const hasNewAction =
    hasPlayerText ||
    emptyObserveShortcut ||
    (isObserve && currentRecovery === null);
  const canAppend =
    playIdle &&
    (activeChainId === null
      ? hasNewAction && actions?.start === true
      : hasNewAction
        ? actions?.append === true
        : (playerAction.intent === "roleplay" || currentRecovery !== null) &&
          (actions?.continueStory === true || actions?.retry === true));
  const defaultSubmitFresh =
    preferFreshContext || activeChainId === null || activeChainStale;
  const defaultSubmitEnabled = defaultSubmitFresh ? canStartFresh : canAppend;
  const canSubmitObserve =
    playIdle &&
    (defaultSubmitFresh ? actions?.start === true : actions?.append === true);
  const offerPlainContinuation =
    emptyObserveShortcut &&
    !activeChainStale &&
    activeStatus === "ready" &&
    actions?.continueStory === true;
  const primaryAction =
    emptyObserveShortcut || (isObserve && (defaultSubmitFresh || hasNewAction))
      ? "observe"
      : defaultSubmitFresh
        ? "fresh"
        : hasPlayerText
          ? "append"
          : (currentRecovery ??
            (activeStatus === "ready" ? "continue" : "append"));

  useEffect(() => {
    if (!playProgressActive) return;
    const timer = setInterval(() => setPlayProgressNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [playProgressActive, setPlayProgressNow]);

  function consumeCheckpointPreference(): void {
    setManualFreshContext(false);
    if (checkpointHead === undefined) return;
    rememberHandledCheckpoint(worldId, checkpointHead);
    setHandledCheckpoint(checkpointHead);
  }

  async function submitPlayChain(
    context: "fresh" | "append",
    explicitText?: string,
    recovery?: "continue_partial",
    explicitObserve = false,
  ): Promise<void> {
    let submittedText = explicitText ?? playerText;
    const fresh = context === "fresh" || activeChainId === null;
    const hasSubmittedText = submittedText.trim().length > 0;
    const temporaryObserve =
      explicitText === undefined &&
      canChooseObserve &&
      (explicitObserve || (offerObserveShortcut && !hasSubmittedText));
    if (explicitObserve && !temporaryObserve) return;
    // A blank observation sends no text even if the draft only held whitespace.
    if (temporaryObserve && !hasSubmittedText) submittedText = "";
    const submittedAction: V1PlayerActionInput = temporaryObserve
      ? {
          intent: "observe",
          ...(playerAction.channel === undefined
            ? {}
            : { channel: playerAction.channel }),
        }
      : playerAction;
    // An explicit blank observation is a new action, whereas an empty recovery
    // resumes the old immutable request even if the player selected another role.
    const newAction =
      explicitText === undefined &&
      (hasSubmittedText ||
        (submittedAction.intent === "observe" &&
          (fresh || currentRecovery === null)));
    const submittedDraft = newAction
      ? { text: playerText, action: playerAction }
      : undefined;
    const allowed = fresh
      ? newAction && actions?.start === true
      : newAction
        ? actions?.append === true
        : recovery === "continue_partial"
          ? actions?.continuePartial === true
          : (explicitText !== undefined ||
              playerAction.intent === "roleplay" ||
              currentRecovery !== null) &&
            (actions?.continueStory === true || actions?.retry === true);
    if (!playIdle || playSubmissionInFlight.current || !allowed) return;
    // A frozen recovery resumes the saved request, not the ordinary composer.
    // Its live draft may already be intended for a different, future turn.
    const recovering =
      !fresh &&
      !newAction &&
      !hasSubmittedText &&
      activeStatus === "interrupted";
    const submittedTurnNote = recovering ? undefined : turnNote;
    setGenerationReplay(null);
    setPlayRequestRecovery(null);
    playSubmissionInFlight.current = true;
    consumeCheckpointPreference();
    const chainId = fresh ? createClientId("play-chain") : activeChainId;
    const exchangeId = createClientId("play-exchange");
    const startedAt = Date.now();
    cancelledExchangeRef.current = null;
    setRetryRejection(null);
    if (activeChainId !== null && lastActiveEvent?.kind === "event")
      setSupersededFailure({
        worldId,
        chainId: activeChainId,
        eventId: lastActiveEvent.event.id,
      });
    setPlayProgressNow(startedAt);
    setPlayProgress(createPlayRunProgress(chainId, exchangeId, startedAt));
    setPending(context === "fresh" ? "play-fresh" : "play-append");
    setFeedback({
      kind: "status",
      technical: true,
      text: fresh
        ? uiText("正在从当前世界重新拼接上下文…")
        : newAction
          ? uiText("正在把玩家输入追加到现有上下文…")
          : activeStatus === "interrupted" &&
              activeFailureKind !== "dispatch_budget"
            ? recovery === "continue_partial"
              ? uiText("正在续写上次未完成的回复…")
              : uiText("正在用当前连接重试上次未完成的步骤…")
            : uiText("正在沿现有上下文继续生成…"),
    });
    try {
      const request = fresh
        ? ({
            type: "play.chain.start",
            worldId,
            chainId,
            exchangeId,
            playerText: submittedText,
            ...(newAction ? actionRequestField(submittedAction) : {}),
            ...turnNoteField(submittedTurnNote ?? ""),
          } satisfies Extract<V1Request, { type: "play.chain.start" }>)
        : ({
            type: "play.chain.append",
            ...(recovery === undefined ? {} : { recovery }),
            worldId,
            chainId,
            exchangeId,
            playerText: submittedText,
            ...(newAction ? actionRequestField(submittedAction) : {}),
            ...turnNoteField(submittedTurnNote ?? ""),
          } satisfies Extract<V1Request, { type: "play.chain.append" }>);
      // Keep the submission-time draft owner and original composer action:
      // a temporary observe action or a later default change cannot alter it.
      const clearDraft = () =>
        submittedDraft !== undefined &&
        clearSubmittedPlayerText(submittedDraft.text, submittedDraft.action);
      unconfirmedSubmission.current = { request, clearDraft };
      const { chain, outcome, playerAccepted } = await submitPlay(
        client,
        request,
        (recover) => (recover ? worldTarget.recover() : worldTarget.refresh()),
        confirmedObservation,
      );
      if (outcome.kind === "cancelled") {
        setFeedback({ kind: "status", text: uiText("模型生成已取消。") });
      } else if (outcome.kind === "unconfirmed") {
        const recovery = modelSendRecovery(outcome.error);
        const message = errorMessage(outcome.error);

        if (
          outcome.error instanceof RuntimeRequestError &&
          isResponseRecord(outcome.error.details) &&
          outcome.error.details.reason === "play_tool_protocol_changed"
        ) {
          setPlayRequestRecovery({ kind: "tool_protocol_changed", chainId });
          setFeedback(null);
        } else if (recovery !== null) {
          setPlayRequestRecovery(recovery);
          setFeedback(null);
        } else if (outcome.retryRejected) {
          setRetryRejection(message);
          setFeedback(null);
        } else {
          setFeedback({
            kind: "error",
            text: message,
            ...(outcome.error instanceof RuntimeRequestError &&
            outcome.error.kind === "runtime"
              ? {}
              : { submission: exchangeId }),
          });
        }
      } else if (outcome.kind === "interrupted") {
        const { lastFailure, lastFailureKind, canRetry } = outcome.failure;
        const description = playFailureDescription(
          lastFailureKind,
          canRetry,
          outcome.failure.canContinuePartial,
        );
        setRetryRejection(lastFailure ?? description);

        setFeedback(null);
      } else if (outcome.kind === "running") {
        setFeedback(null);
      } else {
        setFeedback({
          kind: "status",
          technical: true,
          text:
            !fresh && !newAction
              ? uiText("AI 已沿现有上下文继续生成，没有追加玩家指令。")
              : uiText("调用链已返回；模型完成的叙事和世界变化已经分别提交。"),
        });
      }
      if (
        submittedDraft !== undefined &&
        playerAccepted &&
        unconfirmedSubmission.current?.request === request
      ) {
        unconfirmedSubmission.current = null;
        clearDraft();
      }
      if (
        outcome.kind === "ready" &&
        submittedTurnNote !== undefined &&
        clearSubmittedTurnNote(submittedTurnNote)
      )
        setTurnNoteOpen(false);
      if (outcome.kind === "running") {
        setPlayProgress((current) =>
          progressFromCallChain(
            chainId,
            exchangeId,
            chain?.status === "running" ? chain : null,
            current,
          ),
        );
      } else {
        setPlayProgress((current) =>
          current?.exchangeId === exchangeId ? null : current,
        );
      }
    } finally {
      if (cancelledExchangeRef.current === exchangeId)
        cancelledExchangeRef.current = null;
      playSubmissionInFlight.current = false;
      setPending(null);
    }
  }

  async function acceptPartial(): Promise<void> {
    if (
      !playIdle ||
      playSubmissionInFlight.current ||
      world === null ||
      activeChainId === null ||
      !canAcceptPartial ||
      actions?.acceptPartial !== true
    )
      return;
    playSubmissionInFlight.current = true;
    setPending("accept-partial");
    setFeedback(null);
    try {
      await worldTarget.command(() =>
        requestRuntime<V1PlayCallChainView>(client, {
          type: "play.chain.accept-partial",
          worldId,
          chainId: activeChainId,
          eventId: acceptablePartialEventId,
          expectedHead: world.head,
        }),
      );
      acceptWorldChange();
      setPlayRequestRecovery(null);
      setRetryRejection(null);
      await readAfterCommit(() => refreshWorld());
      setFeedback({ kind: "status", text: uiText("已采用这段正文。") });
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      playSubmissionInFlight.current = false;
      setPending(null);
    }
  }

  async function cancelPlayGeneration(): Promise<void> {
    if (playProgress === null || playProgress.phase === "cancelling") return;
    const { chainId, exchangeId } = playProgress;
    cancelledExchangeRef.current = exchangeId;
    setPlayProgress((current) =>
      current?.chainId === chainId && current.exchangeId === exchangeId
        ? { ...current, phase: "cancelling" }
        : current,
    );
    setFeedback({ kind: "status", text: uiText("正在取消模型生成…") });
    try {
      const result = await worldTarget.command(() =>
        requestRuntime<{
          outcome: "cancellation_requested" | "not_running";
        }>(client, {
          type: "play.chain.cancel",
          worldId,
          chainId,
          exchangeId,
        }),
      );
      worldTarget.accept({ complete: false });
      if (result.outcome === "not_running") {
        if (cancelledExchangeRef.current === exchangeId)
          cancelledExchangeRef.current = null;
        setFeedback({
          kind: "status",
          text: uiText("模型调用已经结束，正在刷新结果…"),
        });
        setPlayProgress(null);
        await refreshWorld().catch((error: unknown) =>
          setFeedback({ kind: "error", text: errorMessage(error) }),
        );
      }
    } catch (reason: unknown) {
      if (cancelledExchangeRef.current === exchangeId)
        cancelledExchangeRef.current = null;
      setPlayProgress((current) =>
        current?.chainId === chainId && current.exchangeId === exchangeId
          ? { ...current, phase: "waiting" }
          : current,
      );
      setFeedback({ kind: "error", text: errorMessage(reason) });
    }
  }

  const timelineCursor = playTimeline?.nextCursor ?? null;
  const timelineSupersession = JSON.stringify(
    playTimeline?.supersededEvents ?? [],
  );
  const displayedTimeline = useRef(playTimeline);
  useLayoutEffect(() => {
    displayedTimeline.current = playTimeline;
  }, [playTimeline]);
  const earlierTimelineDisabled =
    earlierTimelineLoading ||
    (pendingAction !== null &&
      pendingAction !== "play-fresh" &&
      pendingAction !== "play-append");
  const {
    target: earlierTimelineTarget,
    syncFailed: earlierTimelineFailed,
    syncError: earlierTimelineError,
  } = useReadTarget(
    useCallback(
      () =>
        timelineCursor === null
          ? Promise.resolve(null)
          : requestRuntime<V1PlayTimelinePage>(client, {
              type: "play.timeline.page",
              worldId,
              limit: 40,
              cursor: timelineCursor,
            }),
      [client, worldId, timelineCursor],
    ),
    useCallback(
      (earlier: V1PlayTimelinePage | null) => {
        if (earlier?.worldId !== worldId) return;
        const canPrepend = (
          current: V1PlayTimelinePage | null,
        ): current is V1PlayTimelinePage =>
          current?.worldId === worldId &&
          current.generation === earlier.generation &&
          current.nextCursor === timelineCursor &&
          JSON.stringify(current.supersededEvents ?? []) ===
            timelineSupersession;
        if (!canPrepend(displayedTimeline.current)) return;

        // Capture just before inserting the page so scrolling while it loads
        // sets the new reading position.
        const reader = readerRef.current;
        const anchor = reader === null ? null : captureTimelineAnchor(reader);
        flushSync(() =>
          setPlayTimeline((current) =>
            canPrepend(current)
              ? {
                  ...current,
                  items: [...earlier.items, ...current.items],
                  nextCursor: earlier.nextCursor,
                }
              : current,
          ),
        );
        const updated = displayedTimeline.current;
        if (
          reader === null ||
          anchor === null ||
          updated?.generation !== earlier.generation ||
          updated.nextCursor !== earlier.nextCursor
        )
          return;

        const item = reader.querySelector<HTMLElement>(
          `[data-timeline-item="${CSS.escape(anchor.id)}"]`,
        );
        if (item === null) return;
        // Measuring the remaining drift accounts for any browser anchoring.
        const drift = item.getBoundingClientRect().top - anchor.top;
        if (Math.abs(drift) >= 0.5)
          reader.scrollBy({ top: drift, behavior: "instant" });
      },
      [setPlayTimeline, timelineCursor, timelineSupersession, worldId],
    ),
  );
  async function loadEarlierTimeline(recover = false): Promise<void> {
    if (timelineCursor === null || earlierTimelineDisabled) return;
    setEarlierTimelineLoading(true);
    try {
      await (recover
        ? earlierTimelineTarget.recover()
        : earlierTimelineTarget.read());
    } finally {
      setEarlierTimelineLoading(false);
    }
  }

  const {
    target: controlPreviewTarget,
    syncFailed: controlPreviewFailed,
    syncError: controlPreviewError,
  } = useReadTarget(
    useCallback(async () => {
      const attempt = controlPreviewAttempt.current;
      const expectedFingerprint = attempt?.fingerprint;
      if (
        !managementVisible ||
        attempt === null ||
        expectedFingerprint === undefined
      )
        return null;
      try {
        const preview = await client.request({
          type: "world.control-draft.preview",
          worldId,
          expectedFingerprint,
        });
        return {
          attempt,
          preview:
            isResponseRecord(preview) &&
            isResponseRecord(preview.diagnosticBinding) &&
            preview.diagnosticBinding.controlFingerprint ===
              expectedFingerprint &&
            typeof preview.previewFingerprint === "string"
              ? preview
              : null,
        };
      } catch (reason: unknown) {
        if (isControlDraftConflict(reason)) return { attempt, preview: null };
        throw reason;
      }
    }, [client, worldId, managementVisible]),
    useCallback(
      (
        result: {
          attempt: ControlPreviewAttempt;
          preview: Record<string, unknown> | null;
        } | null,
      ) => {
        if (result?.attempt !== controlPreviewAttempt.current) return;
        if (result.preview === null) {
          controlPreviewAttempt.current = null;
          setPreviewedControl(null);
          setFeedback({
            kind: "error",
            text: uiText(
              "这份控制草稿已被其他操作替换或移除。你的修改仍在，请重新预览。",
            ),
          });
          return;
        }
        if (typeof result.preview.previewFingerprint !== "string") return;
        result.attempt.previewFingerprint = result.preview.previewFingerprint;
        setPreviewedControl({
          attempt: result.attempt,
          payload: result.preview,
        });
        setFeedback({
          kind: "status",
          text: uiText("世界控制修改已预览，可以一次性应用。"),
        });
      },
      [],
    ),
  );
  useEffect(() => {
    if (controlPreviewAttempt.current?.files !== controlFiles) {
      controlPreviewAttempt.current = null;
      controlPreviewTarget.accept();
    }
  }, [controlPreviewTarget, controlFiles]);

  function invalidateControlPreview(): void {
    controlPreviewAttempt.current = null;
    setPreviewedControl(null);
    controlPreviewTarget.accept();
  }

  function acceptWorldChange(): void {
    worldTarget.accept({ complete: false });
    stateTarget.accept({ complete: false });
    controlTarget.accept({ complete: false });
    runtimeTarget.accept({ complete: false });
    aiReadingTarget.accept({ complete: false });
    decorationTarget.accept({ complete: false });
    // Old timeline cursors and previews no longer describe the committed world.
    earlierTimelineTarget.accept();
    controlPreviewTarget.accept();
  }

  async function previewControl(): Promise<void> {
    const baseFingerprint =
      controlDraft?.baseFingerprint ?? controlRead?.baseFingerprint;
    if (controlFiles === undefined || baseFingerprint === undefined) return;
    if (controlDraft === null)
      setControlDraft({ baseFingerprint, edited: controlFiles });
    invalidateControlPreview();
    const attempt: ControlPreviewAttempt = { files: controlFiles };
    controlPreviewAttempt.current = attempt;
    setFeedback(null);
    setPending("control-preview");
    try {
      const receipt = await worldTarget.command(() =>
        client.request({
          type: "world.control-draft.save",
          worldId,
          files: attempt.files,
          baseFingerprint,
        }),
      );
      if (controlPreviewAttempt.current !== attempt) return;
      if (!isResponseRecord(receipt) || typeof receipt.fingerprint !== "string")
        throw unreadableResponse(200);
      const fingerprint = receipt.fingerprint;
      attempt.fingerprint = fingerprint;
      setControlRead((current) =>
        current === null
          ? current
          : {
              ...current,
              candidate: { files: attempt.files, fingerprint, baseFingerprint },
            },
      );
      controlPreviewTarget.accept({ complete: false });
      await controlPreviewTarget.read();
    } catch (reason: unknown) {
      if (controlPreviewAttempt.current === attempt) {
        invalidateControlPreview();
        setFeedback({ kind: "error", text: errorMessage(reason) });
      }
    } finally {
      setPending(null);
    }
  }

  async function applyControl(): Promise<void> {
    const attempt = controlPreview?.attempt;
    const expectedFingerprint = attempt?.fingerprint;
    if (
      attempt === undefined ||
      expectedFingerprint === undefined ||
      controlPreviewAttempt.current !== attempt ||
      activeStatus === "running"
    )
      return;
    setPending("control-apply");
    try {
      try {
        await worldTarget.command(() =>
          client.request({
            type: "world.control-draft.apply",
            worldId,
            expectedFingerprint,
            ...(attempt.previewFingerprint === undefined
              ? {}
              : { expectedPreviewFingerprint: attempt.previewFingerprint }),
          }),
        );
      } catch (reason: unknown) {
        if (!hasUnconfirmedOutcome(reason)) throw reason;
        // The current, unpinned tree is the authority when the apply receipt
        // was lost. Confirm the exact submitted contents and that Runtime
        // removed the candidate, without sending apply again.
        const current = await requestRuntime<V1ControlDraftView>(client, {
          type: "world.surface.read",
          worldId,
          surface: "control",
          controlDraft: true,
        }).catch(() => null);
        if (
          controlPreviewAttempt.current !== attempt ||
          current?.candidate !== null ||
          current.baseFingerprint !== expectedFingerprint ||
          !sameControlFiles(current.files, attempt.files)
        )
          throw reason;
      }
      acceptWorldChange();
      if (controlPreviewAttempt.current === attempt) {
        invalidateControlPreview();
        setControlDraft(null);
        setControlRead(null);
      }
      await readAfterCommit(() => refreshWorld());
      void controlTarget.recover();
      setFeedback({ kind: "status", text: uiText("世界控制已整批应用。") });
    } catch (reason: unknown) {
      if (
        isControlDraftConflict(reason) &&
        controlPreviewAttempt.current === attempt
      )
        invalidateControlPreview();
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  async function discardControl(): Promise<void> {
    const candidate = controlRead?.candidate;
    setPending("control-discard");
    try {
      if (candidate !== null && candidate !== undefined)
        await client.request({
          type: "world.control-draft.discard",
          worldId,
          expectedFingerprint: candidate.fingerprint,
        });
      invalidateControlPreview();
      setControlDraft(null);
      setControlRead((current) =>
        current === null ? null : { ...current, candidate: null },
      );
      setFeedback(null);
      void controlTarget.recover();
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  function openRevision(path?: string): void {
    if (controlDraft !== null) {
      // Keep the active editor until the user applies or explicitly discards.
      setDialog("manage");
      setControlEditorOpen(true);
      setFeedback({
        kind: "error",
        text: uiText("请先应用或放弃高级控制修改，再进入世界修订。"),
      });
      return;
    }
    if (path !== undefined) setSelectedDocument(path);
    setDialog("revision");
    setRightRailOpen(false);
    setReadingOpen(false);
  }

  function openPlayDialog(
    next: "reading" | "manage",
    opener: HTMLButtonElement,
  ): void {
    // showModal restores its previous focus. Some browsers leave pointer-clicked
    // buttons unfocused, so use the actual opener consistently.
    opener.focus({ preventScroll: true });
    setReadingOpen(false);
    if (next === "manage") setControlEditorOpen(false);
    setDialog(next);
  }

  function rememberProtagonistFinish(epochId: string): void {
    if (protagonistCustomization !== null)
      changeProtagonistCustomization({ ...protagonistCustomization, epochId });
  }

  async function applyRevision(): Promise<void> {
    if (confirmedRevisionEpoch === null || authoring.syncFailed) return;
    rememberProtagonistFinish(confirmedRevisionEpoch.epochId);
    const result = await revisionWorkspace.finish(
      "apply",
      confirmedRevisionEpoch,
    );
    if (result === null) return;
    acceptWorldChange();
    revisionWorkspace.close();
    if (protagonistCustomization !== null) changeProtagonistCustomization(null);
    setDialog(null);
    try {
      await refreshWorld(false);
      setFeedback({
        kind: "status",
        text: uiText(
          "世界修订已应用并解锁。再次继续原对话时，AI 会先重新读取当前世界。",
        ),
      });
    } catch (reason: unknown) {
      setFeedback({
        kind: "error",
        text: uiText(
          "世界修订已应用并解锁，但刷新世界失败。请重新打开世界：{message}",
          { message: errorMessage(reason) },
        ),
      });
    }
  }

  async function discardRevision(
    epoch: Pick<V1WorldRevisionEpochView, "epochId" | "revision">,
  ): Promise<void> {
    if (
      confirmedRevisionEpoch === null ||
      authoring.syncFailed ||
      confirmedRevisionEpoch.epochId !== epoch.epochId ||
      confirmedRevisionEpoch.revision !== epoch.revision
    )
      return;
    rememberProtagonistFinish(epoch.epochId);
    const result = await revisionWorkspace.finish("discard", epoch);
    if (result === null) return;
    worldTarget.accept({ complete: false });
    revisionWorkspace.close();
    if (protagonistCustomization !== null) changeProtagonistCustomization(null);
    setDialog(null);
    try {
      await refreshWorld(false);
      setFeedback({
        kind: "status",
        text: uiText("这次世界修订已放弃，原世界保持不变并已解锁。"),
      });
    } catch (reason: unknown) {
      setFeedback({
        kind: "error",
        text: uiText(
          "这次世界修订已放弃，原世界保持不变并已解锁，但刷新世界失败。请重新打开世界：{message}",
          { message: errorMessage(reason) },
        ),
      });
    }
  }
  async function deriveWorld(sourceHead = world?.head): Promise<void> {
    if (world === null || sourceHead === undefined || pending !== null) return;
    const previous = forkAttempt.current;
    const operationId =
      previous?.worldId === world.worldId && previous.sourceHead === sourceHead
        ? previous.operationId
        : createClientId("derive");
    forkAttempt.current = { operationId, worldId: world.worldId, sourceHead };
    setFeedback(null);
    setPending("derive");
    try {
      const derived = await worldTarget.command(() =>
        requestRuntime<{ world: { worldId: string } }>(client, {
          type: "world.derive",
          operationId,
          sourceWorldId: world.worldId,
          sourceHead,
        }),
      );
      forkAttempt.current = null;
      await readAfterCommit(() => onOpenWorld(derived.world.worldId));
    } catch (reason: unknown) {
      if (!hasUnconfirmedOutcome(reason)) forkAttempt.current = null;
      await onRecoverWorkspace?.();
      setFeedback({ kind: "error", text: errorMessage(reason) });
      setPending(null);
    }
  }

  async function refreshRevisedTimeline(): Promise<void> {
    acceptWorldChange();
    await readAfterCommit(() => refreshWorld());
  }

  async function regenerateNarrative(
    chainId: string,
    eventId: number,
  ): Promise<void> {
    if (
      world === null ||
      pending !== null ||
      activeStatus === "running" ||
      worldRevisionLocked
    )
      return;
    if (toolProtocolChanged) return;
    setPending("play-append");
    setFeedback({ kind: "status", text: uiText("正在重新生成叙事…") });
    try {
      const result = await worldTarget.command(() =>
        requestRuntime<V1PlayCallChainView>(client, {
          type: "play.chain.regenerate-narrative",
          operationId: createClientId("regenerate-narrative"),
          worldId: world.worldId,
          chainId,
          eventId,
        }),
      );
      await refreshRevisedTimeline();
      setFeedback({
        kind: result.status === "interrupted" ? "error" : "status",
        text:
          result.status === "interrupted"
            ? playFailureDescription(
                result.lastFailureKind,
                result.canRetry,
                result.canContinuePartial,
              )
            : uiText("已重新生成叙事。"),
      });
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  async function abandonPendingReplay(): Promise<void> {
    if (
      world === null ||
      activeChainId === null ||
      !playIdle ||
      actions?.abandonReplay !== true
    )
      return;
    setPending("revise");
    try {
      await worldTarget.command(() =>
        requestRuntime<V1PlayCallChainView>(client, {
          type: "play.chain.abandon-replay",
          worldId,
          chainId: activeChainId,
          expectedHead: world.head,
        }),
      );
      await refreshRevisedTimeline();
      setFeedback({
        kind: "status",
        text: uiText("已放弃待生成，可开始新的推演。"),
      });
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  async function replayGeneration(
    target: NonNullable<typeof generationReplay>,
    replacement: GenerationReplacement,
  ): Promise<void> {
    if (
      world === null ||
      target.worldId !== worldId ||
      target.expectedHead !== world.head ||
      !playIdle ||
      !modelConfigured
    )
      return;
    setGenerationReplay(null);
    setPlayRequestRecovery(null);
    restoreRegenerationFocus.current = true;
    setPending("revise");
    setFeedback({ kind: "status", text: uiText("正在重推…") });
    const operationId = createClientId("replay-generation");
    consumeCheckpointPreference();
    try {
      const revised = await worldTarget.command(() =>
        requestRuntime<{
          outcome: "revised";
          worldId: string;
          playCallChain: V1PlayCallChainView;
          sentAfterRevision: true;
          continuation: Exclude<PlayerRevisionContinuation, "auto">;
        }>(client, {
          type: "play.chain.replay-generation",
          operationId,
          worldId,
          chainId: target.chainId,
          eventId: target.event.id,
          expectedHead: target.expectedHead,
          ...replacement,
        }),
      );
      const continued = revised.playCallChain;
      await refreshRevisedTimeline();
      const message =
        continued.status === "interrupted"
          ? playFailureDescription(
              continued.lastFailureKind,
              continued.canRetry,
              continued.canContinuePartial,
            )
          : uiText("已重推；原剧情及后续进展已离开当前时间线。");
      setFeedback({
        kind:
          continued.status === "interrupted" &&
          !continued.canRetry &&
          !continued.canContinuePartial
            ? "error"
            : "status",
        text:
          revised.continuation === "fresh_context"
            ? uiText("原对话无法继续，已开启新对话。{message}", { message })
            : message,
      });
    } catch (reason: unknown) {
      const confirmed = confirmedObservation()?.workspace?.core.recentCommand;
      if (hasUnconfirmedOutcome(reason) && confirmed?.id === operationId) {
        setFeedback({
          kind: confirmed.status === "interrupted" ? "error" : "status",
          text:
            confirmed.status === "interrupted"
              ? playFailureDescription(
                  confirmed.lastFailureKind,
                  confirmed.canRetry,
                  confirmed.canContinuePartial,
                )
              : uiText("已重推；原剧情及后续进展已离开当前时间线。"),
        });
      } else setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  async function reviseEditedPlayer(
    chainId: string,
    eventId: number,
    editedText: string,
    continuation: PlayerRevisionContinuation,
    revisionTurnNote: string,
    action?: V1PlayerActionInput,
  ): Promise<void> {
    if (
      world === null ||
      pending !== null ||
      activeStatus === "running" ||
      worldRevisionLocked
    )
      return;
    if (editedText.trim().length === 0 && action?.intent !== "observe") {
      setFeedback({
        kind: "error",
        text: uiText("修改后的玩家提交不能为空。"),
      });
      return;
    }
    const replacementExchangeId = createClientId("play-exchange");
    setPending("revise");
    setFeedback({
      kind: "status",
      text: uiText("正在当前世界中保存修改，并舍弃这条消息之后的当前时间线…"),
    });
    try {
      const revised = await worldTarget.command(() =>
        requestRuntime<{
          outcome: "revised";
          worldId: string;
          playCallChain: V1PlayCallChainView;
          sentAfterRevision?: boolean;
          continuation: Exclude<PlayerRevisionContinuation, "auto">;
        }>(client, {
          type: "play.chain.revise-player",
          operationId: createClientId("revise-player"),
          worldId: world.worldId,
          chainId,
          eventId,
          replacementExchangeId,
          replacementText: editedText,
          ...(action === undefined ? {} : { action }),
          ...turnNoteField(revisionTurnNote),
          continuation,
          requireCompatible:
            modelConfigured && continuation === "continue_context",
          sendAfterRevision: modelConfigured,
        }),
      );
      // The revised chain is bound to the revision's own head.
      if (revised.continuation === "fresh_context")
        consumeCheckpointPreference();
      if (revised.sentAfterRevision !== true) {
        await refreshRevisedTimeline();
        setFeedback({
          kind: "status",
          text: uiText(
            "修改已保存。配置模型后，将输入框留空，在「{menu}」中选择「{action}」即可继续生成。",
            {
              menu: uiText("更多"),
              action: uiText("接着当前对话继续"),
            },
          ),
        });
        return;
      }

      const continued = revised.playCallChain;
      await refreshRevisedTimeline();
      const openedNewConversation =
        continuation === "auto" && revised.continuation === "fresh_context";
      const message =
        continued.status === "interrupted"
          ? continued.canRetry
            ? uiText("修改已保存；模型请求中断，可以重新发送已保存的请求。")
            : continued.canContinuePartial
              ? uiText("修改已保存，可以续写中断的回复。")
              : uiText("修改已保存，但模型请求失败。")
          : revised.continuation === "fresh_context"
            ? uiText("修改已保存在当前世界，并已用新对话继续。")
            : uiText("修改已保存在当前世界，并已从修改稿继续。");
      setFeedback({
        kind:
          continued.status === "interrupted" &&
          !continued.canRetry &&
          !continued.canContinuePartial
            ? "error"
            : "status",
        text: openedNewConversation
          ? uiText("原对话无法继续，已开启新对话。{message}", {
              message: continued.status === "interrupted" ? ` ${message}` : "",
            })
          : message,
      });
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  function submitCurrentMode(): Promise<void> {
    return submitPlayChain(defaultSubmitFresh ? "fresh" : "append");
  }

  async function saveReadingPreferences(
    next: AppReadingPreferences,
  ): Promise<void> {
    setReadingPreferences(next);
    setReadingPreferencesSaving(true);
    try {
      const preferences = await readingTarget.command(() =>
        requestRuntime<AppPreferences>(client, {
          type: "preferences.save",
          reading: next,
        }),
      );
      readingTarget.accept();
      setReadingPreferences(preferences.reading);
      onReadingPreferencesChange?.(preferences.reading);
    } catch (reason: unknown) {
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setReadingPreferencesSaving(false);
    }
  }

  async function downloadStory(format: V1StoryExportFormat): Promise<void> {
    if (pending !== null) return;
    setPending("story-export");
    setFeedback(null);
    try {
      const exported = (await client.request({
        type: "world.story.export",
        worldId,
        format,
      })) as V1StoryExport;
      const outcome = await saveFile(exported.fileName, {
        blob: new Blob([exported.content], {
          type:
            format === "markdown"
              ? "text/markdown;charset=utf-8"
              : "text/plain;charset=utf-8",
        }),
      });
      if (outcome !== "cancelled")
        setFeedback({ kind: "status", text: uiText("故事已导出。") });
    } catch (reason: unknown) {
      await worldTarget.recover();
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  async function renameCurrentWorld(): Promise<void> {
    const name = worldNameDraft.trim();
    if (name === "" || name === worldTitle) return;
    setPending("rename");
    setFeedback(null);
    try {
      await onRenameWorld(name);
      setFeedback({ kind: "status", text: uiText("世界名称已保存。") });
    } catch (reason: unknown) {
      await worldTarget.recover();
      setFeedback({ kind: "error", text: errorMessage(reason) });
    } finally {
      setPending(null);
    }
  }

  function openFreshComposer(): void {
    if (playRequestRecovery?.kind === "protocol_mismatch")
      setPlayRequestRecovery(null);
    setManualFreshContext(true);
    composerTextareaRef.current?.focus();
  }

  const failureRecovery: PlayFailureRecovery = {
    freshContextReason,
    onFreshContext: openFreshComposer,
    canRetry: activeCanRetry,
    canContinuePartial: activeCanContinuePartial,
    onContinuePartial: () =>
      void submitPlayChain("append", "", "continue_partial"),
    acceptPartial: canAcceptPartial
      ? { disabled: !playIdle, onClick: () => void acceptPartial() }
      : undefined,
    playDisabled:
      !playIdle ||
      (freshContextReason === undefined
        ? actions?.retry !== true
        : actions?.start !== true),
    continueDisabled: !playIdle || actions?.continuePartial !== true,
    configureDisabled: !playIdle || navigationBusy,
    onRetry: () => void submitPlayChain("append", ""),
    onConfigureModel,
  };

  const composer = useConversationComposer(
    defaultSubmitEnabled,
    submitCurrentMode,
  );

  const openingWorld = world?.worldId !== worldId;
  const showPlayRecovery = openingWorld || dialog === null;
  const playSyncFailed = syncFailed || observationStopped;
  const playSyncNotice = (
    <>
      {openingWorld || synchronizing || awaitingConfiguration ? (
        <div className="model-required-callout" role="status">
          <p>
            {openingWorld ? uiText("正在打开世界…") : uiText("正在同步世界…")}
          </p>
          {synchronizing && showPlayRecovery && !playSyncFailed ? (
            <button type="button" onClick={() => void recoverPlay()}>
              {uiText("重新加载")}
            </button>
          ) : null}
        </div>
      ) : null}
      <SyncNotice
        reason={worldSyncError ?? observationError}
        failed={showPlayRecovery && playSyncFailed}
        onRead={recoverPlay}
      />
    </>
  );

  if (world?.worldId !== worldId)
    return (
      <main className="world-reader-page world-page-loading">
        {showWorkspaceBack && (
          <button
            className="world-back-button secondary-button"
            onClick={onBack}
          >
            {uiText("← 返回工作区")}
          </button>
        )}
        {playSyncNotice}
        {feedback?.kind === "error" ? (
          <DismissibleNotice
            className="world-feedback error"
            role="alert"
            text={feedback.text}
            onDismiss={() => setFeedback(null)}
          />
        ) : null}
      </main>
    );

  const previewPlayerViews = async (files: ContentTreeFile[]) =>
    (await client.request({
      type: "player-view.preview",
      target: { kind: "world", id: worldId },
      files,
    })) as LocalPlayerViewPreview;

  if (dialog === "revision") {
    const epoch = confirmedRevisionEpoch;
    return (
      <SettingImprovementPanel
        onNavigationProtectionChange={setAuthoringNavigation}
        key={worldId}
        target="world-revision"
        draftOwnerId={worldId}
        objectSettings={revisionObjectSettings ?? objectSettings}
        objectConfigurationIssue={objectConfigurationIssue}
        configurationKey={configurationKey}
        configurationPublication={configurationPublication}
        configurationPending={configurationPending}
        {...(protagonistCustomization === null
          ? {}
          : { backLabel: uiText("返回主角确认") })}
        packageName={worldTitle}
        modelConfigured={modelConfigured}
        hasUnsavedFileDraft={revisionDirty}
        loading={authoring.loading}
        conversation={conversation}
        conversationActions={authoringConversationActions(revisionWorkspace)}
        onViewPromptOrder={
          onViewPromptOrder &&
          ((target) => onViewPromptOrder("authorPrompts", target))
        }
        notice={authoring.notice}
        noticeTone="success"
        savedFiles={authoring.serverFiles}
        contentEditor={{
          previewPlayerViews,
          mode: "world-revision",
          permissionRevision: playerViewPermissionRevision,
          scriptPermission: (
            <PackageScriptPermissionControl
              key={worldId}
              client={client}
              kind="world"
              id={worldId}
              dirty={revisionDirty || epoch !== null}
              onChange={() =>
                setPlayerViewPermissionRevision((revision) => revision + 1)
              }
            />
          ),
          files: revisionFiles,
          revisionBase: epoch ?? { files: authoring.serverFiles },
          revisionLocked: epoch !== null,
          ...(selectedDocument === ""
            ? {}
            : {
                selectedPath: selectedDocument.startsWith("state/")
                  ? selectedDocument
                  : `state/${selectedDocument}`,
              }),
          status:
            (epoch?.diagnostics.length ?? 0) === 0 ? "usable" : "needs_repair",
          issues: epoch?.diagnostics ?? [],
          dirty: revisionDirty,
          saving: authoring.savingFiles,
          onFilesChange: (files) => revisionWorkspace.editFiles(files),
          onSave: () => void revisionWorkspace.saveFiles(),
          onReset: () => revisionWorkspace.resetFiles(),
          onCopy: () => undefined,
          onExport: () => undefined,
          onDelete: () => undefined,
          title: worldTitle,
          onRename: () => undefined,
        }}
        onConfigureModel={onConfigureModel}
        onBack={() => {
          if (protagonistCustomization !== null) {
            const latestSessionId =
              authoring.target?.latestSessionId ??
              revisionOverview?.latest?.sessionId;
            if (
              latestSessionId !== undefined &&
              latestSessionId !== authoring.view?.sessionId
            )
              void revisionWorkspace.selectSession(latestSessionId);
            setDialog(null);
            return;
          }
          revisionWorkspace.close();
          setDialog(null);
          void refreshWorld(false).catch((reason: unknown) =>
            setFeedback({ kind: "error", text: errorMessage(reason) }),
          );
        }}
        {...(revisionOverview === null
          ? {}
          : {
              revisionActions: {
                discardTarget:
                  epoch === null
                    ? null
                    : { epochId: epoch.epochId, revision: epoch.revision },
                ...(protagonistCustomization === null
                  ? {}
                  : { applyLabel: uiText("应用并开始游玩") }),
                changedFileCount: epoch?.diff.length ?? 0,
                canApply:
                  epoch !== null &&
                  (modelConfigured || protagonistCustomization !== null) &&
                  epoch.diagnostics.length === 0,
                applying: authoring.applying,
                changes: epoch?.changes ?? [],
                sealedEpochs: revisionOverview.sealedEpochs,
                onApply: applyRevision,
                onDiscard: discardRevision,
              },
            })}
      />
    );
  }

  if (protagonistCustomization !== null) {
    return (
      <ProtagonistConfirmationCard
        worldTitle={worldTitle}
        customization={protagonistCustomization}
        onChange={changeProtagonistCustomization}
        workspace={revisionWorkspace}
        authoring={authoring}
        modelConfigured={modelConfigured}
        onConfigureModel={onConfigureModel}
        onAdvanced={() => openRevision()}
        onApply={applyRevision}
        onDiscard={async () => {
          if (revisionOverview === null || authoring.syncFailed) return;
          if (confirmedRevisionEpoch !== null)
            await discardRevision(confirmedRevisionEpoch);
          else changeProtagonistCustomization(null);
        }}
        onBusyChange={setProtagonistBusy}
      />
    );
  }

  const feedbackNotice =
    feedback === null ||
    (feedback.technical === true &&
      !readingPreferences.showTechnicalInfo) ? null : feedback.kind ===
      "error" ? (
      <DismissibleNotice
        className="world-feedback error"
        role="alert"
        text={feedback.text}
        onDismiss={() => {
          setFeedback(null);
          if (dialog === null)
            composerTextareaRef.current?.focus({ preventScroll: true });
        }}
      />
    ) : (
      <p className="world-feedback status" role="status">
        {feedback.text}
      </p>
    );
  const compactPlayStatus = worldRevisionLocked
    ? uiText("继续修订")
    : !modelConfigured
      ? uiText("配置模型")
      : visiblePlayFailure !== null ||
          decorationFailed ||
          syncFailed ||
          modelProtocolMismatch ||
          playRequestRecovery !== null
        ? uiText("需要处理")
        : undefined;

  return (
    <main
      className={`world-reader-page ${readingPreferences.showTechnicalInfo ? "is-detailed-mode" : "is-story-mode"}`}
      style={
        {
          "--world-left-rail-width": leftRailWidth + "px",
          "--world-story-size": readingPreferences.fontSize + "px",
          "--world-story-leading": readingPreferences.lineHeight,
          "--world-story-tracking": readingPreferences.letterSpacing + "em",
          "--world-story-measure": readingPreferences.measure + "rem",
          "--world-composer-height": composerHeight + "px",
          "--world-story-paragraph-gap":
            readingPreferences.density === "compact"
              ? "0.5em"
              : readingPreferences.density === "standard"
                ? "0.8em"
                : "1.1em",
          "--world-story-block-gap":
            readingPreferences.density === "compact"
              ? "1.3em"
              : readingPreferences.density === "standard"
                ? "1.85em"
                : "2.4em",
        } as React.CSSProperties
      }
    >
      <ArtifactExtensionHost
        worldId={world.worldId}
        artifacts={displayedDecorations?.artifacts ?? []}
        playerViewPanels={
          displayedDecorations?.playerViewPanels ?? world.playerViewPanels ?? []
        }
        extensions={displayedDecorations?.extensions ?? []}
        playerViews={world.playerViews}
        showTechnicalInfo={readingPreferences.showTechnicalInfo}
        interactionDisabled={pending !== null || worldRevisionLocked}
        onSetComposerDraft={setPlayerDraft}
        readStory={readExtensionStory}
        onOpenScriptPermissions={(opener) => openPlayDialog("manage", opener)}
        onRefresh={async () => {
          await refreshWorld();
        }}
        onBridgeEvent={(recordId, event) =>
          setBridgeEvents((current) => ({
            ...current,
            [recordId]: [...(current[recordId] ?? []), event],
          }))
        }
      >
        <PlayerImageContext.Provider value={playerImages}>
          <WorldPlaySurface
            backgrounds={backgrounds}
            workspaceRoot={backgroundHost ?? null}
            leftRailOpen={leftRailOpen}
            rightRailOpen={rightRailOpen}
          >
            <WorldHeaderChrome
              worldTitle={worldTitle}
              leftRailOpen={leftRailOpen}
              nowButtonRef={nowButtonRef}
              rightRail={rightRailOpen ? rightRailTab : null}
              rightRailId={rightRailId}
              moreButtonRef={moreButtonRef}
              documentsButtonRef={documentsButtonRef}
              aiReadingButtonRef={aiReadingButtonRef}
              readingOpen={readingOpen}
              readingButtonRef={readingButtonRef}
              readingPanelId={readingPanelId}
              onBack={showWorkspaceBack ? onBack : undefined}
              onToggleNow={() => {
                if (leftRailOpen) closeLeftRail();
                else setLeftRailOpen(true);
              }}
              onToggleRail={(tab) => {
                if (rightRailOpen && rightRailTab === tab) {
                  closeRightRail();
                  return;
                }
                if (rightRailOpen)
                  rightRailCloseRef.current?.focus({ preventScroll: true });
                setRightRailTab(tab);
                setRightRailOpen(true);
                setReadingOpen(false);
              }}
              onToggleReading={() => {
                if (readingOpen) closeReadingPreferences();
                else setReadingOpen(true);
                setRightRailOpen(false);
              }}
              onManage={(opener) => openPlayDialog("manage", opener)}
            />

            <PlayerPortraits
              portraits={playerImages?.portraits ?? []}
              placement="narrow"
            />
            <section
              ref={attachPlayReader}
              className="world-reader-scroll"
              aria-label={uiText("世界游玩")}
            >
              <article
                className={`world-story-column ${styles.column}`}
                aria-busy={pending !== null || activeStatus === "running"}
                aria-label={uiText("故事时间线")}
              >
                <ArtifactExtensionMount
                  mount="story"
                  storyTimeline={playTimeline?.items}
                />
                {timelineCursor === null ? null : (
                  <>
                    <SyncNotice
                      failed={earlierTimelineFailed}
                      reason={earlierTimelineError}
                      onRead={() => loadEarlierTimeline(true)}
                    />
                    <button
                      type="button"
                      className="secondary-button timeline-load-earlier"
                      disabled={earlierTimelineDisabled}
                      onClick={() => void loadEarlierTimeline()}
                    >
                      {earlierTimelineLoading
                        ? uiText("正在加载…")
                        : uiText("加载更早的故事")}
                    </button>
                  </>
                )}
                {playTimeline !== null && playTimeline.items.length > 0 ? (
                  <PlayTimeline
                    skin={storySkin}
                    client={client}
                    worldId={worldId}
                    items={playTimeline.items}
                    liveChain={playCallChain}
                    activeFailure={
                      activeFailureVisible && lastActiveEvent?.kind === "event"
                        ? {
                            chainId: lastActiveEvent.chainId,
                            eventId: lastActiveEvent.event.id,
                          }
                        : undefined
                    }
                    failureRecovery={
                      activeFailureVisible && activeChainId !== null
                        ? { ...failureRecovery, chainId: activeChainId }
                        : undefined
                    }
                    restartDisabled={!playIdle}
                    freshContextDisabled={!modelConfigured}
                    showTechnicalInfo={readingPreferences.showTechnicalInfo}
                    regenerationTriggerRef={regenerationTriggerRef}
                    onRestartFrom={(head) => void deriveWorld(head)}
                    readActorChoices={readActorChoices}
                    onEditPlayer={(
                      chainId,
                      eventId,
                      editedText,
                      continuation,
                      revisionTurnNote,
                      action,
                    ) =>
                      void reviseEditedPlayer(
                        chainId,
                        eventId,
                        editedText,
                        continuation,
                        revisionTurnNote,
                        action,
                      )
                    }
                    hideRegeneration={
                      toolProtocolChanged && activeStatus === "interrupted"
                    }
                    onRegenerateNarrative={(chainId, eventId) =>
                      void regenerateNarrative(chainId, eventId)
                    }
                    onReplayGeneration={(chainId, event, opener) => {
                      if (world === null || !playIdle || !modelConfigured)
                        return;
                      setGenerationReplay({
                        worldId,
                        chainId,
                        event,
                        expectedHead: world.head,
                        opener,
                      });
                    }}
                  />
                ) : committedMessages.length === 0 ? (
                  <div className="story-empty-state">
                    <span aria-hidden="true">✦</span>
                    <h3>{uiText("故事还没有开始")}</h3>
                    <p>
                      {uiText(
                        defaultAction.intent === "observe"
                          ? "点击旁观推演，观察世界如何发展。"
                          : "写下你的第一个行动。",
                      )}
                    </p>
                  </div>
                ) : (
                  <Transcript
                    skin={storySkin}
                    client={client}
                    worldId={worldId}
                    messages={committedMessages.map((message) => ({
                      ...message,
                      pending: false,
                    }))}
                    restartDisabled={pending !== null || worldRevisionLocked}
                    onRestartFrom={(head) => void deriveWorld(head)}
                  />
                )}
                <div ref={historyEndRef} />
                {readingPreferences.showTechnicalInfo && (
                  <>
                    <ArtifactExtensionMount mount="debug" />
                    <ArtifactDebugger
                      records={displayedDecorations?.artifactDebug ?? []}
                      extensions={displayedDecorations?.extensions ?? []}
                      playerViewPanels={
                        displayedDecorations?.playerViewPanels ??
                        world.playerViewPanels ??
                        []
                      }
                      bridgeEvents={bridgeEvents}
                    />
                  </>
                )}
              </article>
            </section>

            <PlayComposer
              dockRef={composerRef}
              action={{
                text: playerText,
                onChange: setPlayerText,
                attach: composerTextareaAttach,
                ref: composerTextareaRef,
              }}
              identity={{
                action: playerAction,
                onChange: setPlayerAction,
                readChoices: readActorChoices,
                defaultAction,
                prominent: showIdentitySelector,
              }}
              note={{
                text: turnNote,
                setText: setTurnNote,
                open: turnNoteOpen,
                setOpen: setTurnNoteOpen,
                ref: turnNoteInputRef,
              }}
              submission={{
                composer,
                canAppend,
                canStartFresh,
                primaryAction,
                currentAction: toolProtocolChanged
                  ? null
                  : activeChainId === null
                    ? "first"
                    : offerPlainContinuation
                      ? "continue"
                      : (currentRecovery ?? "current"),
                defaultSubmitEnabled,
                submitting:
                  pending === "play-fresh" || pending === "play-append",
                onSubmitAlternate: (context) =>
                  submitPlayChain(
                    context,
                    context === "append" && offerPlainContinuation
                      ? ""
                      : undefined,
                  ),
                ...(canChooseObserve && !emptyObserveShortcut
                  ? {
                      canSubmitObserve,
                      onSubmitObserve: () =>
                        submitPlayChain(
                          defaultSubmitFresh ? "fresh" : "append",
                          undefined,
                          undefined,
                          true,
                        ),
                    }
                  : {}),
              }}
              disabled={
                pending !== null ||
                activeStatus === "running" ||
                worldRevisionLocked
              }
              showTechnicalInfo={readingPreferences.showTechnicalInfo}
              compactStatus={compactPlayStatus}
              contextUsage={{
                ...describePlayContextUsage({
                  chain:
                    playContextUsage?.worldId === worldId
                      ? playContextUsage
                      : null,
                  timeline: playTimeline,
                  freshContextSelected:
                    preferFreshContext ||
                    activeChainStale ||
                    pending === "play-fresh",
                }),
                freshContextDisabled: !playIdle || !modelConfigured,
                onUseFreshContext: openFreshComposer,
              }}
              runProgress={
                playProgress === null ? null : (
                  <PlayRunProgress
                    retries={activeModelRetries}
                    progress={playProgress}
                    now={playProgressNow}
                    onCancel={() => void cancelPlayGeneration()}
                  />
                )
              }
              tools={
                (displayedDecorations?.extensionControls ??
                  world.extensionControls) === undefined ? null : (
                  <WorldExtensionMenu
                    view={
                      (displayedDecorations?.extensionControls ??
                        world.extensionControls)!
                    }
                    onChange={async (key, value) => {
                      const receipt = await decorationTarget.command(() =>
                        requestRuntime<WorldExtensionsView>(client, {
                          type: "world.extensions.set",
                          worldId,
                          key,
                          value,
                        }),
                      );
                      decorationTarget.accept({ complete: false });
                      setDecorations((current) =>
                        current?.worldId === worldId
                          ? { ...current, extensionControls: receipt }
                          : current,
                      );
                      await decorationTarget.read();
                    }}
                  />
                )
              }
            >
              {usingChatGptPlan && (
                <div className="play-plan-note">
                  {uiText("正在使用 ChatGPT 套餐")} <ChatGptUsageLink />
                </div>
              )}
              <SyncNotice
                failed={decorationFailed}
                reason={decorationError}
                onRead={() => decorationTarget.recover()}
              />
              {worldRevisionLocked ? (
                <div className="model-required-callout" role="status">
                  <p>
                    {uiText(
                      "世界正在修订，游玩和其他世界修改已锁定；应用或放弃后会解锁。",
                    )}
                  </p>
                  <button type="button" onClick={() => void openRevision()}>
                    {uiText("继续修订")}
                  </button>
                </div>
              ) : null}
              {!modelConfigured && !synchronizing && !awaitingConfiguration ? (
                <div className="model-required-callout">
                  <p>
                    {objectConfigurationIssue ??
                      uiText("你可以先写下行动。配置模型连接后，再由你发送。")}
                  </p>
                  {objectConfigurationIssue ? (
                    <button
                      type="button"
                      onClick={(event) =>
                        openPlayDialog("manage", event.currentTarget)
                      }
                    >
                      {uiText("世界管理")}
                    </button>
                  ) : (
                    <button type="button" onClick={onConfigureModel}>
                      {uiText("配置模型")}
                    </button>
                  )}
                </div>
              ) : null}
              {playSyncNotice}
              {pendingReplay ? (
                <div className="play-retry-note" role="status">
                  <p>
                    {uiText(
                      "时间线已回退，新的推演尚未开始。可以重试，或放弃待生成后提交新行动或继续故事。",
                    )}
                  </p>
                  <button
                    type="button"
                    disabled={!playIdle}
                    onClick={() => void abandonPendingReplay()}
                  >
                    {uiText("放弃待生成")}
                  </button>
                </div>
              ) : null}
              {visiblePlayFailure === null || activeFailureVisible ? null : (
                <div
                  className={
                    activeFailureKind === "dispatch_budget"
                      ? "play-retry-note"
                      : "play-call-failure"
                  }
                  role={
                    activeFailureKind === "dispatch_budget" ? "status" : "alert"
                  }
                  aria-label={uiText(
                    activeFailureKind === "dispatch_budget"
                      ? "游玩生成已暂停"
                      : "模型调用失败",
                  )}
                >
                  <PlayFailureNotice
                    failureKind={activeFailureKind}
                    canRetry={failureRecovery.canRetry}
                    message={
                      failureWasSuperseded
                        ? visiblePlayFailure
                        : (playCallChain?.lastFailure ??
                          playTimeline?.activeLastFailure ??
                          visiblePlayFailure)
                    }
                    recovery={failureRecovery}
                  />
                </div>
              )}
              {toolProtocolChanged && activeStatus === "interrupted" && (
                <p className="play-retry-note" role="status">
                  {uiText(
                    "已提交的玩家行动和工具变更会保留。未完成的回复不会重发或续写。",
                  )}
                </p>
              )}
              {(!freshContextReason &&
                !activeCanRetry &&
                !activeCanContinuePartial &&
                !canAcceptPartial) ||
              !playIdle ||
              activeFailureVisible ||
              visiblePlayFailure !== null ||
              (failureWasSuperseded &&
                activeStatus === "interrupted") ? null : (
                <div className="play-retry-note" role="status">
                  {freshContextReason === undefined && (
                    <p>
                      {playFailureDescription(
                        activeFailureKind,
                        activeCanRetry,
                        activeCanContinuePartial,
                      )}
                    </p>
                  )}
                  <ModelRecoveryActions
                    disabled={failureRecovery.playDisabled}
                    acceptPartial={failureRecovery.acceptPartial}
                    freshContextReason={freshContextReason}
                    onFreshContext={
                      modelConfigured ? openFreshComposer : undefined
                    }
                    onContinue={
                      activeCanContinuePartial
                        ? failureRecovery.onContinuePartial
                        : undefined
                    }
                    onResend={
                      activeCanRetry ? failureRecovery.onRetry : undefined
                    }
                  />
                </div>
              )}
              {playRequestRecovery?.kind === "prompt_role_order" && playIdle ? (
                <div className="play-call-failure" role="alert">
                  <p>{promptRoleOrderRule()}</p>
                  {onViewPromptOrder && (
                    <button
                      type="button"
                      onClick={() =>
                        onViewPromptOrder(
                          "playPrompts",
                          playRequestRecovery.target,
                        )
                      }
                    >
                      {uiText("查看玩法")}
                    </button>
                  )}
                </div>
              ) : null}
              {modelProtocolMismatch && playIdle ? (
                <div className="play-retry-note" role="status">
                  <p>
                    {uiText(
                      "当前模型协议与此上下文不同。切回原协议即可继续；使用新协议请开启全新上下文。",
                    )}
                  </p>
                  {!preferFreshContext && (
                    <div>
                      <button type="button" onClick={openFreshComposer}>
                        {uiText("选择新对话（保留故事进度）")}
                      </button>
                    </div>
                  )}
                </div>
              ) : null}
              {preferFreshContext && !activeChainStale && playIdle ? (
                <div className="world-fresh-context-note" role="note">
                  <span>{uiText("下一条消息将开启全新上下文")}</span>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => {
                      consumeCheckpointPreference();
                      composerTextareaRef.current?.focus();
                    }}
                  >
                    {uiText("取消全新上下文")}
                  </button>
                </div>
              ) : null}
            </PlayComposer>

            {generationReplay?.worldId === worldId ? (
              <ReplayGenerationDialog
                event={generationReplay.event}
                opener={generationReplay.opener}
                disabled={
                  !playIdle ||
                  !modelConfigured ||
                  generationReplay.expectedHead !== world?.head
                }
                readActorChoices={readActorChoices}
                defaultAction={defaultAction}
                readOriginalPlayerText={async () => {
                  const original = await requestRuntime<V1PlayCallChainEvent>(
                    client,
                    {
                      type: "play.timeline.detail",
                      worldId,
                      chainId: generationReplay.chainId,
                      eventId: generationReplay.event.generationStart.eventId,
                    },
                  );
                  if (
                    original.kind !== "player" ||
                    original.id !==
                      generationReplay.event.generationStart.eventId
                  )
                    throw new Error("Missing original player event");
                  return original.text;
                }}
                onDismiss={() => setGenerationReplay(null)}
                onConfirm={(replacement) =>
                  void replayGeneration(generationReplay, replacement)
                }
              />
            ) : null}

            <button
              type="button"
              className={
                leftRailOpen || rightRailOpen
                  ? "world-panel-scrim is-visible"
                  : "world-panel-scrim"
              }
              aria-label={uiText("收起侧栏")}
              tabIndex={-1}
              onClick={() => {
                if (leftRailOpen) closeLeftRail();
                if (rightRailOpen) closeRightRail();
              }}
            />

            <aside
              ref={leftRailRef}
              className={
                leftRailOpen
                  ? "world-overlay-rail world-overlay-rail-left is-open"
                  : "world-overlay-rail world-overlay-rail-left"
              }
              aria-hidden={!leftRailOpen}
              inert={!leftRailOpen}
              aria-label={uiText("当前情景")}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                event.preventDefault();
                closeLeftRail();
              }}
            >
              <div
                className="world-rail-resize-handle"
                role="separator"
                aria-label={uiText("调整此刻面板宽度")}
                aria-orientation="vertical"
                aria-valuemin={240}
                aria-valuemax={720}
                aria-valuenow={visibleLeftRailWidth ?? leftRailWidth}
                tabIndex={0}
                title={uiText("拖拽调整宽度，双击恢复默认")}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.focus();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  leftRailDrag.current = {
                    pointerId: event.pointerId,
                    x: event.clientX,
                    width:
                      event.currentTarget.parentElement!.getBoundingClientRect()
                        .width,
                  };
                }}
                onPointerMove={(event) => {
                  const drag = leftRailDrag.current;
                  if (drag?.pointerId !== event.pointerId) return;
                  resizeLeftRail(drag.width + event.clientX - drag.x);
                }}
                onPointerUp={(event) => {
                  leftRailDrag.current = null;
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    event.currentTarget.releasePointerCapture(event.pointerId);
                }}
                onPointerCancel={() => {
                  leftRailDrag.current = null;
                }}
                onLostPointerCapture={() => {
                  leftRailDrag.current = null;
                }}
                onDoubleClick={() => setLeftRailWidth(320)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    const width =
                      event.currentTarget.parentElement!.offsetWidth;
                    resizeLeftRail(
                      (width > 0 ? width : leftRailWidth) +
                        (event.key === "ArrowRight" ? 20 : -20),
                    );
                  } else if (event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    resizeLeftRail(event.key === "Home" ? 240 : 720);
                  }
                }}
              />
              <header>
                <div>
                  <strong>{uiText("此刻")}</strong>
                </div>
                <div className="world-rail-header-actions">
                  <SidebarFoldActions
                    hasPlayerViews={playerViewFallback.views.length > 0}
                    onFoldPlayerViews={(open) => {
                      if (open) playerViewFold.expandAll();
                      else playerViewFold.collapseAll();
                    }}
                  />
                  <button
                    ref={leftRailCloseRef}
                    type="button"
                    aria-label={uiText("收起状态栏")}
                    onClick={closeLeftRail}
                  >
                    ×
                  </button>
                </div>
              </header>
              <PlayerViewFoldProvider value={playerViewFold.fold}>
                <div className="world-overlay-rail-body">
                  <ArtifactExtensionMount mount="sidebar" />
                  <PlayerPortraits
                    portraits={playerImages?.portraits ?? []}
                    placement="rail"
                  />
                  {playerViewFallback.views.length === 0 ? (
                    playerViewFallback.coveredViewIds.size > 0 ? null : (
                      <div className="player-view-empty">
                        <p>{uiText("这个世界还没有配置常驻玩家视图。")}</p>
                        <small>
                          {uiText("你仍然可以正常游玩；未显示不代表秘密。")}
                        </small>
                      </div>
                    )
                  ) : (
                    playerViewFallback.views.map((view) => (
                      <PlayerViewCard key={view.id} view={view} />
                    ))
                  )}
                  {playerViewFallback.diagnostics.length === 0 ? null : (
                    <details className="player-view-diagnostics">
                      <summary>
                        {playerViewFallback.diagnostics.length}{" "}
                        {uiText("项视图诊断")}
                      </summary>
                      <ul>
                        {playerViewFallback.diagnostics.map(
                          (diagnostic, index) => (
                            <li key={diagnostic.code + "-" + index}>
                              {diagnostic.message}
                            </li>
                          ),
                        )}
                      </ul>
                    </details>
                  )}
                </div>
              </PlayerViewFoldProvider>
            </aside>

            <aside
              id={rightRailId}
              className={
                rightRailOpen
                  ? "world-overlay-rail world-overlay-rail-right is-open"
                  : "world-overlay-rail world-overlay-rail-right"
              }
              aria-hidden={!rightRailOpen}
              inert={!rightRailOpen}
              aria-label={
                rightRailTab === "documents"
                  ? uiText("当前世界")
                  : uiText("AI 如何读取")
              }
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return;
                event.preventDefault();
                closeRightRail();
              }}
            >
              <header>
                <div>
                  <strong>
                    {rightRailTab === "documents"
                      ? uiText("当前世界")
                      : uiText("AI 如何读取")}
                  </strong>
                </div>
                <button
                  ref={rightRailCloseRef}
                  type="button"
                  aria-label={uiText("收起世界栏")}
                  onClick={closeRightRail}
                >
                  ×
                </button>
              </header>
              <nav aria-label={uiText("世界侧栏")}>
                <button
                  type="button"
                  className={rightRailTab === "documents" ? "is-current" : ""}
                  aria-pressed={rightRailTab === "documents"}
                  onClick={() => setRightRailTab("documents")}
                >
                  {uiText("世界")}
                </button>
                <button
                  type="button"
                  className={rightRailTab === "ai-reading" ? "is-current" : ""}
                  aria-pressed={rightRailTab === "ai-reading"}
                  onClick={() => setRightRailTab("ai-reading")}
                >
                  {uiText("AI 读取")}
                </button>
              </nav>
              <div className="world-overlay-rail-body">
                <SyncNotice
                  failed={
                    stateFailed ||
                    (rightRailTab === "ai-reading" && aiReadingFailed)
                  }
                  reason={aiReadingError ?? stateError}
                  onRead={() =>
                    Promise.all([
                      stateFailed ? stateTarget.recover() : undefined,
                      rightRailTab === "ai-reading" && aiReadingFailed
                        ? aiReadingTarget.recover()
                        : undefined,
                    ])
                  }
                />
                {rightRailTab === "documents" ? (
                  <WorldDocumentRail
                    documents={documents}
                    selectedPath={selectedDocument}
                    onSelect={setSelectedDocument}
                    onRevise={(path) => void openRevision(path)}
                    revisionDisabled={
                      pending !== null || activeStatus === "running"
                    }
                  />
                ) : (
                  <AiReadingRail
                    reading={aiReading}
                    loading={aiReadingLoading}
                    documents={documents}
                    onOpenFull={(event) =>
                      openPlayDialog("reading", event.currentTarget)
                    }
                  />
                )}
              </div>
              <footer>
                <button
                  type="button"
                  disabled={pending !== null || activeStatus === "running"}
                  onClick={() => void openRevision()}
                >
                  {uiText("修订当前世界")}
                </button>
                <button
                  type="button"
                  onClick={(event) =>
                    openPlayDialog("manage", event.currentTarget)
                  }
                >
                  {uiText("世界管理")}
                </button>
              </footer>
            </aside>

            {readingOpen ? (
              <ReadingPreferencesPopover
                id={readingPanelId}
                triggerRef={readingButtonRef}
                value={readingPreferences}
                saving={readingPreferencesSaving}
                backgrounds={backgrounds}
                storySkinControl={
                  <StorySkinControl skin={storySkin} onChange={setStorySkin} />
                }
                syncNotice={
                  <SyncNotice
                    failed={readingSyncFailed}
                    reason={readingSyncError}
                    onRead={() => readingTarget.recover()}
                  />
                }
                onChange={(next) => void saveReadingPreferences(next)}
                onClose={closeReadingPreferences}
                onDismissOutside={() => setReadingOpen(false)}
              />
            ) : null}

            {dialog === "reading" ? (
              <AiReadingDialog
                syncNotice={
                  <SyncNotice
                    failed={aiReadingFailed || stateFailed || syncFailed}
                    reason={aiReadingError ?? stateError ?? worldSyncError}
                    onRead={() =>
                      Promise.all([
                        aiReadingFailed ? aiReadingTarget.recover() : undefined,
                        stateFailed ? stateTarget.recover() : undefined,
                        syncFailed ? recoverPlay() : undefined,
                      ])
                    }
                  />
                }
                reading={aiReading}
                documents={documents}
                feedback={feedbackNotice}
                onClose={() => setDialog(null)}
              />
            ) : null}

            {dialog === "manage" ? (
              <WorldManagementDialog
                syncNotice={
                  <SyncNotice
                    failed={
                      controlFailed ||
                      (controlEditorVisible && stateFailed) ||
                      runtimeFailed ||
                      controlPreviewFailed ||
                      syncFailed
                    }
                    reason={
                      controlPreviewError ??
                      controlError ??
                      (controlEditorVisible ? stateError : undefined) ??
                      runtimeError ??
                      worldSyncError
                    }
                    onRead={() =>
                      Promise.all([
                        controlFailed ? controlTarget.recover() : undefined,
                        controlEditorVisible && stateFailed
                          ? stateTarget.recover()
                          : undefined,
                        runtimeFailed ? runtimeTarget.recover() : undefined,
                        controlPreviewFailed
                          ? controlPreviewTarget.recover()
                          : undefined,
                        syncFailed ? recoverPlay() : undefined,
                      ])
                    }
                  />
                }
                worldBackupExport={
                  <WorldBackupExportButton
                    client={client}
                    worldId={worldId}
                    onFailure={() => worldTarget.recover()}
                    disabled={
                      pending !== null ||
                      activeStatus === "running" ||
                      worldRevisionLocked
                    }
                    onBusyChange={(busy) =>
                      setPending(busy ? "archive-export" : null)
                    }
                  />
                }
                objectSettings={
                  <>
                    {objectSettings}
                    <MediaGalleryButton />
                    {!!playerImages?.diagnostics.length && (
                      <details>
                        <summary>{uiText("图片绑定诊断")}</summary>
                        <ul>
                          {playerImages.diagnostics.map((message, i) => (
                            <li key={i}>{message}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                }
                previewPlayerViews={previewPlayerViews}
                permissionRevision={playerViewPermissionRevision}
                packageScriptPermission={
                  <PackageScriptPermissionControl
                    key={worldId}
                    client={client}
                    kind="world"
                    id={worldId}
                    dirty={controlDirty}
                    onChange={() => {
                      invalidateDecorations();
                      setPlayerViewPermissionRevision(
                        (revision) => revision + 1,
                      );
                    }}
                  />
                }
                feedback={feedbackNotice}
                world={world}
                worldTitle={worldTitle}
                worldNameDraft={worldNameDraft}
                setWorldNameDraft={setWorldNameDraft}
                pending={pending}
                activeStatus={activeStatus}
                controlEditorOpen={controlEditorOpen}
                onControlEditorOpenChange={setControlEditorOpen}
                controlFiles={
                  controlDirty || controlRead?.head === worldHead
                    ? (controlFiles ?? null)
                    : null
                }
                controlCandidate={
                  controlDirty ? null : (controlRead?.candidate ?? null)
                }
                canRestoreControlCandidate={
                  controlRead?.candidate?.baseFingerprint ===
                  controlRead?.baseFingerprint
                }
                onRestoreControlCandidate={() => {
                  const candidate = controlRead?.candidate;
                  if (
                    candidate?.baseFingerprint !== null &&
                    candidate?.baseFingerprint ===
                      controlRead?.baseFingerprint &&
                    candidate !== undefined &&
                    candidate !== null
                  ) {
                    setControlDraft({
                      baseFingerprint: candidate.baseFingerprint,
                      edited: candidate.files,
                    });
                    invalidateControlPreview();
                  }
                }}
                onDiscardControlCandidate={() => void discardControl()}
                controlState={stateHead === worldHead ? world.state : null}
                controlDirty={controlDirty}
                controlPreview={controlPreview?.payload ?? null}
                onControlFiles={(value) => {
                  const baseFingerprint =
                    controlDraft?.baseFingerprint ??
                    controlRead?.baseFingerprint;
                  if (baseFingerprint === undefined) return;
                  if (
                    controlRead?.candidate === null &&
                    controlRead.baseFingerprint === baseFingerprint &&
                    sameControlFiles(controlRead.files, value)
                  )
                    setControlDraft(null);
                  else setControlDraft({ baseFingerprint, edited: value });
                  invalidateControlPreview();
                }}
                onResetControl={() => void discardControl()}
                onRename={() => void renameCurrentWorld()}
                onExportStory={(format) => void downloadStory(format)}
                onDerive={() => void deriveWorld(world.head)}
                onPreviewControl={() => void previewControl()}
                onApplyControl={() => void applyControl()}
                onClose={() => setDialog(null)}
                modelConfigured={modelConfigured}
                revisionLocked={worldRevisionLocked}
              />
            ) : null}

            {dialog === null ? feedbackNotice : null}
          </WorldPlaySurface>
        </PlayerImageContext.Provider>
      </ArtifactExtensionHost>
    </main>
  );
}

function PlayerViewCard({
  view,
}: {
  view: RenderedPlayerView;
}): React.JSX.Element {
  const { open, toggle } = useFold(view.id, true);
  return (
    <article className="player-view-card">
      <h3>
        <FoldToggle
          open={open}
          onToggle={toggle}
          label={view.title}
          hint={uiText("{count} 项", { count: view.items.length })}
        />
      </h3>
      {view.items.length === 0 ? (
        <p className="player-view-empty-value player-fold-body" hidden={!open}>
          {uiText("当前没有可显示项目。")}
        </p>
      ) : (
        <dl className="player-fold-body" hidden={!open}>
          {view.items.map((item) => (
            <Entry
              key={item.id}
              path={view.id + "/" + item.id}
              label={item.label}
              value={item.value}
              defaultOpen
            />
          ))}
        </dl>
      )}
    </article>
  );
}

function selectedStateDocument(
  state: readonly ContentTreeFile[],
  current: string,
): string {
  return state.some(({ path }) => path === current)
    ? current
    : (state[0]?.path ?? "");
}

/** The one-turn request as a request field; a blank box sends none. */
function turnNoteField(turnNote: string): { turnNote?: string } {
  const trimmed = turnNote.trim();
  return trimmed === "" ? {} : { turnNote: trimmed };
}

function sameControlFiles(
  previous: readonly ContentTreeFile[],
  next: readonly ContentTreeFile[],
): boolean {
  if (previous.length !== next.length) return false;
  const byPath = new Map(next.map((file) => [file.path, file]));
  return previous.every((file) => {
    const other = byPath.get(file.path);
    return (
      file.contents === other?.contents && file.encoding === other.encoding
    );
  });
}

function isControlDraftConflict(reason: unknown): boolean {
  return (
    reason instanceof RuntimeRequestError &&
    reason.protocolCode === "operation_conflict" &&
    isResponseRecord(reason.details) &&
    ["control_draft_changed", "control_base_changed"].includes(
      String(reason.details.reason),
    )
  );
}

function errorMessage(reason: unknown): string {
  if (
    reason instanceof RuntimeRequestError &&
    reason.protocolCode === "model_protocol_mismatch"
  )
    return uiText(
      "当前模型协议与此上下文不同。切回原协议即可继续；使用新协议请开启全新上下文。",
    );
  return reason instanceof Error ? reason.message : uiText("操作失败");
}
