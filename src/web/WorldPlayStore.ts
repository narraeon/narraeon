import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import type {
  ContentTreeFile,
  V1PlayCallChainEvent,
  V1PlayCallChainView,
  V1PlayTimelineEventSummary,
  V1PlayTimelineItem,
  V1PlayTimelinePage,
  V1Request,
  V1WorldRevisionEpochView,
} from "../protocol/v1.ts";
import type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "../protocol/playerViews.ts";
import type { WorldExtensionsView } from "../protocol/worldExtensions.ts";
import { projectPlayToolResult } from "../shared/play-tool-result-projection.ts";
import type {
  FrontendArtifactProjection,
  FrontendPlayerViewPanelProjection,
} from "./ArtifactExtensionHost.tsx";
import type {
  FrontendArtifactDebugRecord,
  FrontendArtifactExtensionSummary,
} from "./ArtifactDebugger.tsx";
import { RuntimeRequestError } from "./RuntimeResponse.ts";
import type { ObserveConversation } from "./ConversationObserver.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../protocol/conversationObservation.ts";
import type { PlayWorkspaceSnapshot } from "../protocol/playWorkspace.ts";
import { uiText } from "./i18n.ts";
import { type PlayRunProgressValue } from "./PlayRunProgressState.ts";
import { useReadTarget } from "./useReadTarget.ts";

type PlayContextUsageProjection = Pick<
  V1PlayCallChainView,
  "worldId" | "chainId" | "contextWindowTokens" | "latestCompletedResponse"
>;
export type PlayerRevisionContinuation = Extract<
  V1Request,
  { type: "play.chain.revise-player" }
>["continuation"];
export interface WorldMessage {
  role: "player" | "narrator";
  exactText: string;
  messageId?: string;
  head?: string;
}

export interface WorldReadView {
  archiveNeedsFreshContext?: boolean;
  extensionControls?: WorldExtensionsView;
  suppressedPlayerViewIds?: string[];
  worldId: string;
  head: string;
  state: ContentTreeFile[];
  control: ContentTreeFile[];
  history: ContentTreeFile[];
  runtime: unknown;
  playerViews: {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
  };
  artifacts?: FrontendArtifactProjection[];
  playerViewPanels?: FrontendPlayerViewPanelProjection[];
  artifactDebug?: FrontendArtifactDebugRecord[];
  extensions?: FrontendArtifactExtensionSummary[];
  committedMessages: WorldMessage[];
  playCallChain: V1PlayCallChainView | null;
  playTimeline?: V1PlayTimelinePage;
  worldRevision?: V1WorldRevisionEpochView | null;
}

interface WorldPlayDecorationsView {
  extensionControls?: WorldExtensionsView;
  suppressedPlayerViewIds?: string[];
  playerViewPanels?: FrontendPlayerViewPanelProjection[];
  playerViews?: WorldReadView["playerViews"];
  head: string;
  artifacts: FrontendArtifactProjection[];
  extensions: FrontendArtifactExtensionSummary[];
  artifactDebug: FrontendArtifactDebugRecord[];
}

export interface WorldPageClient {
  observeConversation?: ObserveConversation;
  request(request: V1Request): Promise<unknown>;
}

export interface WorldWorkspaceClient extends WorldPageClient {
  readConversation(target: ConversationTarget): Promise<ConversationState>;
}

type PlayObservation = Extract<ConversationState, { kind: "play" }>;
type WorkspacePage = {
  snapshot: PlayWorkspaceSnapshot;
  timeline: V1PlayTimelinePage;
};
function worldReadView(snapshot: PlayWorkspaceSnapshot): WorldReadView {
  const { core } = snapshot;
  return {
    worldId: core.worldId,
    head: core.head,
    state: [],
    control: [],
    history: [],
    runtime: { head: core.head, surfaces: "lazy" },
    playerViews: core.playerViews,
    extensionControls: core.extensionControls,
    suppressedPlayerViewIds: core.suppressedPlayerViewIds,
    committedMessages: [],
    playCallChain: null,
    playTimeline: core.playTimeline,
    worldRevision: core.worldRevision,
    archiveNeedsFreshContext: core.archiveNeedsFreshContext,
  };
}

/** Core publication and connection-local live delivery have separate owners.
 * A command/read cannot move the live append base; the observer reconstructs
 * deltas and only hands complete live values to this hook. */
export function useWorldPlayStore({
  client,
  worldId,
  onWorldRead,
  onCancellationObserved,
}: {
  client: WorldWorkspaceClient;
  worldId: string;
  onWorldRead: (view: WorldReadView, preserveControlDraft: boolean) => void;
  onCancellationObserved: () => void;
}) {
  const [world, setWorld] = useState<WorldReadView | null>(null);
  const [stateHead, setStateHead] = useState<string | null>(null);
  const [controlHead, setControlHead] = useState<string | null>(null);
  const [runtimeHead, setRuntimeHead] = useState<string | null>(null);
  const [decorations, setDecorations] = useState<
    (WorldPlayDecorationsView & { worldId: string }) | null
  >(null);
  const [decorationRevision, setDecorationRevision] = useState(0);
  const [page, setPage] = useState<WorkspacePage | null>(null);
  const accepted = useRef<PlayWorkspaceSnapshot | null>(null);
  const previousInstances = useRef(new Set<string>());
  const observationActive = useRef(false);
  const [observationStopped, setObservationStopped] = useState(false);
  const [observationError, setObservationError] =
    useState<RuntimeRequestError>();
  const [observationRevision, setObservationRevision] = useState(0);
  const [synchronizing, setSynchronizing] = useState(true);
  const [live, setLive] = useState<V1PlayCallChainView | null>(null);
  const latestObservation = useRef<PlayObservation | null>(null);
  const [localProgress, setPlayProgress] =
    useState<PlayRunProgressValue | null>(null);
  const [playProgressNow, setPlayProgressNow] = useState(0);
  const worldHead = world?.head;
  const openedWorldId = world?.worldId;

  const applyProjection = useCallback(
    (next: PlayObservation, source: "read" | "stream") => {
      const snapshot = next.workspace;
      const prior = accepted.current;
      if (snapshot == null) {
        if (source === "stream" || prior === null) setSynchronizing(true);
        return false;
      }
      if (
        snapshot.core.worldId !== worldId ||
        previousInstances.current.has(snapshot.stamp.instance)
      )
        return false;
      if (
        prior !== null &&
        snapshot.stamp.instance === prior.stamp.instance &&
        snapshot.stamp.coreRevision < prior.stamp.coreRevision
      )
        return false;

      const newInstance =
        prior !== null && prior.stamp.instance !== snapshot.stamp.instance;
      const changed =
        prior === null ||
        newInstance ||
        prior.stamp.coreRevision !== snapshot.stamp.coreRevision;
      if (newInstance) {
        previousInstances.current.add(prior.stamp.instance);
        setLive(null);
        if (source === "read" && observationActive.current)
          setObservationRevision((current) => current + 1);
      }
      if (changed) {
        accepted.current = snapshot;
        const view = worldReadView(snapshot);
        const {
          playTimeline: _timeline,
          playCallChain: _chain,
          ...worldFields
        } = view;
        void _timeline;
        void _chain;
        const surfaceView = { ...worldFields, playCallChain: null };
        // Surface values have their own read scope/head. They never update play core.
        setWorld((current) =>
          current?.worldId === view.worldId
            ? {
                ...surfaceView,
                state: current.state,
                control: current.control,
                runtime: current.runtime,
              }
            : surfaceView,
        );
        setPage((current) => ({
          snapshot,
          timeline: mergePlayTimelinePage(
            newInstance ? null : (current?.timeline ?? null),
            view.playTimeline!,
          ),
        }));
        const old = prior?.core;
        const core = snapshot.core;
        if (
          old?.head !== core.head ||
          old.extensionControls.revision !== core.extensionControls.revision ||
          JSON.stringify(
            old.playTimeline.items.filter(
              (item) => item.kind === "event" && item.event.kind === "followup",
            ),
          ) !==
            JSON.stringify(
              core.playTimeline.items.filter(
                (item) =>
                  item.kind === "event" && item.event.kind === "followup",
              ),
            )
        ) {
          setDecorationRevision((current) => current + 1);
        }
        onWorldRead({ ...view, playCallChain: next.value }, prior !== null);
      }
      setSynchronizing(false);
      const timeline = snapshot.core.playTimeline;
      if (source === "stream" || !observationActive.current) {
        latestObservation.current = next;
        // Store only the current live provider events; the paged timeline owns
        // durable events. A first-party HTTP read never appends to this base.
        const chain = next.value;
        const active =
          chain !== null &&
          chain.chainId === timeline.activeChainId &&
          timeline.activeStatus === "running";
        setLive(
          active
            ? {
                ...chain,
                previousContexts: [],
                events: chain.events.filter(
                  (event) =>
                    (event.kind === "assistant" || event.kind === "followup") &&
                    event.status === "streaming",
                ),
              }
            : null,
        );
        if (active) setPlayProgressNow(Date.now());
      } else {
        setLive((current) =>
          timeline.activeStatus === "running" &&
          current?.chainId === timeline.activeChainId &&
          current.activeInvocation?.exchangeId ===
            timeline.activeInvocationExchangeId
            ? current
            : null,
        );
      }
      if (timeline.activeStatus !== "running") {
        setPlayProgress(null);
        const last = timeline.items.at(-1);
        if (
          next.value?.lastCancelled === true ||
          (last?.kind === "event" && last.event.kind === "cancellation")
        )
          onCancellationObserved();
      }
      return changed;
    },
    [worldId, onWorldRead, onCancellationObserved],
  );

  const loadWorld = useCallback(async (): Promise<PlayObservation> => {
    const next = await client.readConversation({ kind: "play", id: worldId });
    if (next.kind !== "play") throw new Error("Unexpected workspace target");
    return next;
  }, [client, worldId]);
  const applyReadWorld = useCallback(
    (next: PlayObservation) => {
      applyProjection(next, "read");
    },
    [applyProjection],
  );
  const {
    target: worldTarget,
    syncFailed,
    syncError: worldSyncError,
  } = useReadTarget(loadWorld, applyReadWorld);
  useEffect(() => {
    void worldTarget.read();
  }, [worldTarget]);

  const {
    target: decorationTarget,
    syncFailed: decorationFailed,
    syncError: decorationError,
  } = useReadTarget(
    useCallback(
      () =>
        requestRuntime<WorldPlayDecorationsView>(client, {
          type: "world.play-decorations.read",
          worldId,
        }),
      [client, worldId],
    ),
    useCallback(
      (next: WorldPlayDecorationsView) => {
        if (next?.head === worldHead) setDecorations({ ...next, worldId });
      },
      [worldId, worldHead],
    ),
  );
  useEffect(() => {
    if (openedWorldId === worldId)
      void (decorationRevision > 0
        ? decorationTarget.refresh()
        : decorationTarget.read());
  }, [decorationTarget, openedWorldId, worldId, decorationRevision]);
  const displayedDecorations =
    decorations?.worldId === worldId && decorations.head === worldHead
      ? decorations
      : null;

  useEffect(() => {
    if (client.observeConversation === undefined) return;
    let active = true;
    let rebuilding = true;
    let outage = false;
    const unsubscribe = client.observeConversation(
      { kind: "play", id: worldId },
      (next, _changed, isCurrent) => {
        if (!active || isCurrent?.() === false || next.kind !== "play") return;
        observationActive.current = true;
        setObservationStopped(false);
        setObservationError(undefined);
        const changed = applyProjection(next, "stream");
        const valid =
          next.workspace != null &&
          accepted.current?.stamp.instance === next.workspace.stamp.instance &&
          accepted.current.stamp.coreRevision ===
            next.workspace.stamp.coreRevision;
        if (changed || (rebuilding && valid)) worldTarget.accept();
        if (valid) {
          rebuilding = false;
          outage = false;
        }

        // A transient core gap has no authority to replace the visible page.
        // The same observer publishes again when settlement finishes.
      },
      (connection, message) => {
        if (!active) return;
        if (connection === "connected" || connection === "synchronized") {
          rebuilding = true;
          return;
        }
        observationActive.current = false;
        latestObservation.current = null;
        if (connection === "failed") {
          setObservationStopped(true);
          setObservationError(
            new RuntimeRequestError(
              message?.trim() ||
                uiText(
                  "实时连接已停止。请重新加载以重新连接；模型生成不会重新发送。",
                ),
              { kind: "connection" },
            ),
          );
        }
        if (!outage) {
          outage = true;
          void worldTarget.refresh();
        }
      },
    );
    return () => {
      active = false;
      observationActive.current = false;
      latestObservation.current = null;
      unsubscribe();
    };
  }, [client, worldId, worldTarget, observationRevision, applyProjection]);

  async function refreshWorld(
    preserveControlDraft = true,
  ): Promise<WorldReadView> {
    const before = accepted.current;
    const next = await worldTarget.refresh();
    const snapshot =
      next?.workspace ??
      (accepted.current !== before ? accepted.current : null);
    if (snapshot == null) throw new Error(uiText("暂时无法同步"));
    const view = worldReadView(snapshot);
    if (!preserveControlDraft) onWorldRead(view, false);
    return view;
  }
  function recoverPlay(): Promise<PlayObservation | null> {
    if (observationStopped) setObservationRevision((current) => current + 1);
    if (decorationFailed) void decorationTarget.recover();
    return worldTarget.recover();
  }

  function confirmedObservation(): PlayObservation | null {
    const snapshot = accepted.current;
    if (snapshot === null) return null;
    const latest = latestObservation.current;
    if (
      latest?.workspace?.stamp.instance === snapshot.stamp.instance &&
      latest.workspace.stamp.coreRevision === snapshot.stamp.coreRevision
    )
      return latest;
    return { kind: "play", value: null, workspace: snapshot };
  }
  const setPlayTimeline = useCallback(
    (update: SetStateAction<V1PlayTimelinePage | null>) => {
      setPage((current) => {
        if (current === null) return null;
        const timeline =
          typeof update === "function" ? update(current.timeline) : update;
        return timeline === null ? current : { ...current, timeline };
      });
    },
    [],
  );
  const playTimeline = useMemo(() => {
    if (page === null) return null;
    if (live === null || live.chainId !== page.timeline.activeChainId)
      return page.timeline;
    const events = new Map(live.events.map((event) => [event.id, event]));
    return {
      ...page.timeline,
      items: page.timeline.items.map((item) => {
        if (
          item.kind !== "event" ||
          item.chainId !== live.chainId ||
          (item.event.kind !== "assistant" && item.event.kind !== "followup") ||
          item.event.status !== "streaming"
        )
          return item;
        const event = events.get(item.event.id);
        return event === undefined
          ? item
          : { ...item, event: summarizeTimelineEvent(event) };
      }),
    };
  }, [page, live]);
  const playProgress = live?.activeInvocation ?? localProgress;
  return {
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
    workspace: page?.snapshot,
    stateHead,
    setStateHead,
    controlHead,
    setControlHead,
    runtimeHead,
    setRuntimeHead,
    displayedDecorations,
    setDecorations,
    invalidateDecorations: () =>
      setDecorationRevision((current) => current + 1),
    decorationTarget,
    decorationFailed,
    decorationError,
    playCallChain: live,
    playContextUsage: page?.snapshot.core.usage ?? null,
    playTimeline,
    setPlayTimeline,
    playProgress,
    setPlayProgress,
    playProgressNow,
    setPlayProgressNow,
  };
}

export function requestRuntime<T>(
  client: WorldPageClient,
  request: V1Request,
): Promise<T> {
  return client.request(request) as Promise<T>;
}

function mergePlayTimelinePage(
  current: V1PlayTimelinePage | null,
  page: V1PlayTimelinePage,
): V1PlayTimelinePage {
  if (current?.generation !== page.generation) return page;
  const key = (item: V1PlayTimelineItem): string =>
    item.kind === "genesis"
      ? `genesis:${item.messageId}`
      : item.kind === "context_boundary"
        ? `context:${item.chainId}`
        : `event:${item.chainId}:${item.event.id}`;
  const incoming = new Map(page.items.map((item) => [key(item), item]));
  const items = current.items
    .filter(
      (item) =>
        item.kind !== "event" ||
        !page.supersededEvents?.some(
          (entry) =>
            entry.chainId === item.chainId &&
            entry.eventIds.includes(item.event.id),
        ),
    )
    .map((item) => {
      const replacement = incoming.get(key(item));
      incoming.delete(key(item));
      return (
        replacement ??
        (item.kind === "genesis"
          ? item
          : { ...item, current: item.chainId === page.activeChainId })
      );
    });
  return {
    ...page,
    items: [...items, ...incoming.values()],
    nextCursor: current.nextCursor,
  };
}

function summarizeTimelineEvent(
  event: V1PlayCallChainEvent,
): V1PlayTimelineEventSummary {
  if (
    event.kind === "player" ||
    event.kind === "failure" ||
    event.kind === "cancellation"
  )
    return structuredClone(event);
  if (event.kind === "assistant") {
    const { reasoning, toolFragment, ...summary } = event;
    const hasReasoning = event.reasoningRecorded === true || Boolean(reasoning);
    const hasToolFragment =
      event.toolFragmentRecorded === true || toolFragment !== undefined;
    return {
      ...summary,
      hasReasoning,
      hasToolFragment,
      hasUsage: event.usage !== undefined,
      detailsAvailable:
        hasReasoning ||
        hasToolFragment ||
        event.usage !== undefined ||
        event.stopReason !== undefined ||
        event.continuation !== undefined,
    };
  }
  if (event.kind === "tool_call") {
    const { arguments: _arguments, ...summary } = event;
    void _arguments;
    return { ...summary, detailsAvailable: true };
  }
  if (event.kind === "tool_result")
    return { ...projectPlayToolResult(event), detailsAvailable: true };
  return {
    id: event.id,
    kind: "followup",
    followupId: event.followupId,
    displayName: event.displayName,
    toolCallCount: event.toolCalls.length,
    hasReasoning: event.reasoningRecorded === true || Boolean(event.reasoning),
    ...(event.replyEventId === undefined
      ? {}
      : { replyEventId: event.replyEventId }),
    ...(event.status === undefined ? {} : { status: event.status }),
    failed: event.failure !== undefined,
    ...(event.usage === undefined
      ? {}
      : { usage: structuredClone(event.usage) }),
    detailsAvailable: true,
  };
}

export function legacyTimelinePage(world: WorldReadView): V1PlayTimelinePage {
  const chain = world.playCallChain;
  if (chain === null)
    return {
      worldId: world.worldId,
      generation: `legacy:${world.worldId}`,
      activeChainId: null,
      activeStatus: null,
      activeCanRetry: false,
      activeLastFailure: null,
      items: [],
      nextCursor: null,
    };
  const contexts = [...chain.previousContexts, chain];
  const firstPlayerHead = contexts[0]?.events.find(
    (
      event,
    ): event is Extract<V1PlayCallChainEvent, { kind: "player" }> & {
      committedHead: string;
    } => event.kind === "player" && event.committedHead !== undefined,
  )?.committedHead;
  const inferredBaseline =
    firstPlayerHead === undefined
      ? 0
      : world.committedMessages.findIndex(
          ({ head }) => head === firstPlayerHead,
        );
  const baselineHistoryLength =
    contexts[0]?.baselineHistoryLength ?? Math.max(0, inferredBaseline);
  const baseline: V1PlayTimelineItem[] = world.committedMessages
    .slice(0, baselineHistoryLength)
    .map((message, index) => ({
      kind: "genesis",
      messageId: message.messageId ?? `legacy-message-${index + 1}`,
      role: message.role,
      exactText: message.exactText,
    }));
  return {
    worldId: world.worldId,
    generation: `legacy:${world.worldId}:${chain.chainId}`,
    activeChainId: chain.chainId,
    activeStatus: chain.status,
    activeParentHead: chain.parentHead,
    activeModelProtocol: chain.modelProtocol,
    activeRetryUsesSavedConnection: chain.retryUsesSavedConnection,
    activeCanRetry: chain.canRetry,
    ...(chain.pendingReplay ? { activePendingReplay: true as const } : {}),
    activeCanContinuePartial: chain.canContinuePartial ?? false,
    activeAcceptablePartialEventId: chain.acceptablePartialEventId,
    activeFreshContextReason: chain.freshContextReason,
    activeLastFailure: chain.lastFailure,
    activeLastFailureKind: chain.lastFailureKind,
    items: [
      ...baseline,
      ...contexts.flatMap((context) => [
        {
          kind: "context_boundary" as const,
          chainId: context.chainId,
          playPreset: structuredClone(context.playPreset),
          changedDocuments: structuredClone(context.changedDocuments),
          current: context.chainId === chain.chainId,
        },
        ...context.events.map((event): V1PlayTimelineItem => ({
          kind: "event",
          chainId: context.chainId,
          current: context.chainId === chain.chainId,
          event: summarizeTimelineEvent(event),
          ...(context.requiresFreshContext
            ? { requiresFreshContext: true }
            : {}),
          ...(context.requiresFreshContext && context.freshContextReason
            ? { freshContextReason: context.freshContextReason }
            : {}),
        })),
      ]),
    ],
    nextCursor: null,
  };
}

export function assistantResponseKind(
  event: Extract<V1PlayTimelineEventSummary, { kind: "assistant" }>,
): NonNullable<
  Extract<V1PlayCallChainEvent, { kind: "assistant" }>["responseKind"]
> {
  if (event.responseKind !== undefined) return event.responseKind;
  if (event.status === "streaming" || event.status === "interrupted")
    return "pending";
  if (event.text.trim().length === 0) return "empty";
  return event.committedHead === undefined ? "tool_step" : "narrative";
}

export function hasInterruptedStoryText(
  event: Extract<V1PlayTimelineEventSummary, { kind: "assistant" }>,
): boolean {
  return (
    event.status === "interrupted" &&
    !event.hasToolFragment &&
    event.responseKind !== "tool_step" &&
    event.text.trim().length > 0
  );
}

export function useWorldSurfaceRead<Value>(
  client: WorldPageClient,
  worldId: string,
  surface: Extract<V1Request, { type: "world.surface.read" }>["surface"],
  head: string | undefined,
  visible: boolean,
  apply: (value: Value | null) => void,
) {
  return useReadTarget(
    useCallback(
      () =>
        visible && head !== undefined
          ? requestRuntime<Value>(client, {
              type: "world.surface.read",
              worldId,
              surface,
              head,
            })
          : Promise.resolve(null),
      [client, worldId, surface, head, visible],
    ),
    apply,
  );
}
