import type {
  ConversationState,
  ConversationTarget,
} from "../../src/protocol/conversationObservation.ts";
import {
  playWorkspaceActions,
  type PlayWorkspaceCore,
  type PlayCommandResult,
} from "../../src/protocol/playWorkspace.ts";
import type {
  V1PlayCallChainEvent,
  V1PlayCallChainView,
  V1PlayTimelineEventSummary,
  V1PlayTimelineItem,
  V1PlayTimelinePage,
  V1Request,
  V1WorldRevisionOverview,
  V1WorldRevisionView,
  V1WorldRevisionStatus,
} from "../../src/protocol/v1.ts";
import { projectPlayToolResult } from "../../src/shared/play-tool-result-projection.ts";
import type { WorldReadView } from "../../src/web/WorldPlayStore.ts";
import type { ObserveConversation } from "../../src/web/ConversationObserver.ts";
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
      items: world.committedMessages.map((message, index) => ({
        kind: "genesis",
        messageId: message.messageId ?? `fixture-message-${index + 1}`,
        role: message.role,
        exactText: message.exactText,
      })),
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
    contexts[0]?.baselineHistoryLength ??
    (inferredBaseline >= 0 && firstPlayerHead !== undefined
      ? inferredBaseline
      : world.committedMessages.findLastIndex(
          (message) => message.head === contexts[0]?.baselineHead,
        ) + 1);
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
    activeInvocationExchangeId: chain.activeInvocation?.exchangeId ?? null,
    supersededEvents: contexts.flatMap((context) =>
      context.supersededEventIds?.length
        ? [{ chainId: context.chainId, eventIds: context.supersededEventIds }]
        : [],
    ),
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

interface FixtureClient {
  request(input: V1Request): Promise<unknown>;
  observeConversation?: ObserveConversation;
}

interface FixtureOptions {
  autoPublishCommands?: boolean;
  modelConfigured?: boolean;
  activeModelProtocol?: V1PlayCallChainView["modelProtocol"];
}

/** A fake Runtime behind the real production client boundary. Legacy fixture
 * builders express their committed world and chain independently; only this
 * test-side adapter turns those into a coherent published core plus live view.
 */
function fixtureCore(
  world: WorldReadView,
  options: FixtureOptions = {},
  command?: PlayCommandResult,
): PlayWorkspaceCore {
  const chain = world.playCallChain;
  const timeline = world.playTimeline ?? legacyTimelinePage(world);
  const freshContextReason =
    chain?.freshContextReason ??
    timeline.activeFreshContextReason ??
    (world.archiveNeedsFreshContext ||
    (timeline.activeParentHead !== undefined &&
      timeline.activeParentHead !== world.head &&
      timeline.activeStatus !== "running")
      ? "world_changed"
      : undefined);
  const usage = chain && {
    chainId: chain.chainId,
    worldId: chain.worldId,
    ...(chain.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: chain.contextWindowTokens }),
    ...(chain.latestCompletedResponse === undefined
      ? {}
      : { latestCompletedResponse: chain.latestCompletedResponse }),
  };
  const core: Omit<PlayWorkspaceCore, "actions"> = {
    worldId: world.worldId,
    head: world.head,
    playerViews: world.playerViews,
    worldRevision: world.worldRevision ?? null,
    archiveNeedsFreshContext: world.archiveNeedsFreshContext ?? false,
    extensionControls: world.extensionControls ?? { revision: 0, items: [] },
    suppressedPlayerViewIds: world.suppressedPlayerViewIds ?? [],
    playTimeline: timeline,
    usage: usage && { ...usage },
    model: {
      configured: options.modelConfigured ?? true,
      ...(options.activeModelProtocol === undefined
        ? {}
        : { protocol: options.activeModelProtocol }),
      protocolMismatch:
        options.activeModelProtocol !== undefined &&
        timeline.activeModelProtocol !== undefined &&
        timeline.activeModelProtocol !== options.activeModelProtocol,
      usingChatGptPlan: false,
    },
    ...(freshContextReason ? { freshContextReason } : {}),
    ...(command === undefined ? {} : { recentCommand: command }),
  };
  return {
    ...core,
    actions: playWorkspaceActions(
      core,
      timeline.activeRetryUsesSavedConnection === true,
      chain?.activeInvocation !== undefined && chain.status === "running",
    ),
  };
}

export function fixturePlayState(
  world: WorldReadView,
  revision: number,
  options: FixtureOptions = {},
): Extract<ConversationState, { kind: "play" }> {
  return {
    kind: "play",
    value: structuredClone(world.playCallChain),
    workspace: {
      stamp: {
        instance: "fixture-runtime",
        version: revision,
        coreRevision: revision,
      },
      core: fixtureCore(world, options),
    },
  };
}

export function withPlayWorkspace<T extends FixtureClient>(
  client: T,
  options: FixtureOptions = {},
) {
  const worlds = new Map<string, WorldReadView>();
  const revisions = new Map<
    string,
    { revision: number; fingerprint: string }
  >();
  const recent = new Map<string, PlayCommandResult>();
  const observers = new Map<string, Parameters<ObserveConversation>[1]>();
  const readVersion = new Map<string, number>();
  let clock = 0;
  function snapshot(world: WorldReadView, version = ++clock) {
    const chain = world.playCallChain;
    const core = fixtureCore(world, options, recent.get(world.worldId));
    const fingerprint = JSON.stringify({
      ...core,
      playTimeline: {
        ...core.playTimeline,
        items: core.playTimeline.items.map((item) =>
          item.kind === "event" &&
          item.event.kind === "assistant" &&
          item.event.status === "streaming"
            ? { ...item, event: { ...item.event, text: "" } }
            : item,
        ),
      },
    });
    const prior = revisions.get(world.worldId);
    const revision =
      prior?.fingerprint === fingerprint ? prior.revision : version;
    if (prior === undefined || revision >= prior.revision) {
      revisions.set(world.worldId, { revision, fingerprint });
    }
    return {
      kind: "play" as const,
      value: chain === null ? null : structuredClone(chain),
      workspace: {
        stamp: { instance: "fixture-runtime", version, coreRevision: revision },
        core: structuredClone(core),
      },
    };
  }
  function publishChain(worldId: string, chain: V1PlayCallChainView | null) {
    const base = worlds.get(worldId);
    if (base === undefined) return undefined;
    if (chain === null) return snapshot(base);
    const updated: WorldReadView = {
      ...base,
      head: chain.parentHead,
      playCallChain: chain,
    };
    delete updated.playTimeline;
    if (base.playTimeline?.activeChainId === chain.chainId) {
      const derived = legacyTimelinePage(updated);
      // Keep the fixture's explicit committed page identity, but publish the
      // newly observed chain's durable events in that page.
      const hasBoundary = base.playTimeline.items.some(
        (item) => item.kind === "context_boundary",
      );
      updated.playTimeline = {
        ...derived,
        generation: base.playTimeline.generation,
        items: hasBoundary
          ? derived.items
          : derived.items.filter((item) => item.kind !== "context_boundary"),
      };
    }
    worlds.set(worldId, updated);
    readVersion.set(worldId, ++clock);
    return snapshot(updated);
  }
  async function readRevision(
    target: ConversationTarget,
  ): Promise<Extract<ConversationState, { kind: "revision" }>> {
    if (target.kind !== "revision") throw new Error("Not a revision fixture");
    const version = ++clock;
    const overview = (await client.request({
      type: "world.revision.overview",
      worldId: target.id,
    })) as V1WorldRevisionOverview;
    let selected = overview.latest;
    if (
      target.sessionId !== undefined &&
      selected?.sessionId !== target.sessionId
    )
      selected = (await client.request({
        type: "world.revision.session.read",
        worldId: target.id,
        sessionId: target.sessionId,
      })) as V1WorldRevisionView;
    const worldHead =
      worlds.get(target.id)?.head ?? overview.epoch?.baseHead ?? "commit:1";
    const epoch = overview.epoch;
    const { files: _files, ...metadata } = epoch ?? { files: [] };
    void _files;
    const value: V1WorldRevisionStatus = {
      revision: String(version),
      selected:
        selected === null
          ? null
          : {
              sessionId: selected.sessionId,
              runStatus: selected.runStatus,
              progress: selected.progress,
            },
      workspace: {
        stamp: { instance: "fixture-runtime", version, coreRevision: version },
        configured: options.modelConfigured ?? true,
        compatible: true,
        selectedView:
          selected === null
            ? null
            : {
                ...selected,
                progress: { ...selected.progress, streaming: null },
              },
        latestSessionId: overview.latest?.sessionId ?? null,
        history: overview.history,
        epoch:
          epoch === null
            ? null
            : (metadata as Omit<
                NonNullable<V1WorldRevisionOverview["epoch"]>,
                "files"
              >),
        sealedEpochs: overview.sealedEpochs,
        treeRevision: epoch?.locked
          ? `epoch:${epoch.epochId}:${epoch.revision}`
          : `head:${worldHead}`,
        worldHead,
      },
    };
    return { kind: "revision", value };
  }

  const readConversation = async (
    target: ConversationTarget,
  ): Promise<ConversationState> => {
    if (target.kind === "revision") return readRevision(target);
    if (target.kind !== "play")
      throw new Error("No fixture for this workspace");
    const version = ++clock;
    const world = (await client.request({
      type: "world.read",
      worldId: target.id,
    })) as WorldReadView;
    if (world?.worldId === undefined) throw new Error("Fixture world missing");
    const next = { ...world, worldId: target.id };
    if ((readVersion.get(target.id) ?? 0) <= version) {
      worlds.set(target.id, next);
      readVersion.set(target.id, version);
    }
    return snapshot(next, version);
  };
  const observeConversation: ObserveConversation = (
    target,
    receive,
    connection,
  ) => {
    if (target.kind !== "play")
      return (
        client.observeConversation?.(
          target,
          async (state, changed, current) => {
            if (
              state.kind === "revision" &&
              state.value.workspace === undefined
            ) {
              const projected = await readRevision(target);
              if (current?.() !== false)
                await receive(projected, changed, current);
            } else await receive(state, changed, current);
          },
          connection,
        ) ?? (() => undefined)
      );
    observers.set(target.id, receive);
    const stop = client.observeConversation?.(
      target,
      (state, changed, current) => {
        if (state.kind !== "play" || state.workspace !== undefined)
          return receive(state, changed, current);
        const updated = publishChain(target.id, state.value);
        if (updated !== undefined) return receive(updated, changed, current);
      },
      connection,
    );
    return () => {
      if (observers.get(target.id) === receive) observers.delete(target.id);
      stop?.();
    };
  };
  const request = async (input: V1Request): Promise<unknown> => {
    if (input.type === "story-image.list") return [];
    if (input.type === "media.list") return { assets: [], visualStyle: "" };
    const base = "worldId" in input ? worlds.get(input.worldId) : undefined;
    if (input.type === "world.surface.read" && base !== undefined) {
      let result: unknown;
      try {
        result = await client.request(input);
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !/(unexpected|surface\.read)/i.test(error.message)
        )
          throw error;
      }
      if (input.surface === "control" && input.controlDraft === true) {
        if (result && typeof result === "object" && "baseFingerprint" in result)
          return result;
        return {
          files: Array.isArray(result) && result.length ? result : base.control,
          baseFingerprint: "fixture-control-base",
          candidate: null,
        };
      }
      if (Array.isArray(result) && result.length > 0) return result;
      if (input.surface === "runtime") return result ?? base.runtime;
      if (input.surface === "revision")
        return (
          base.worldRevision?.files ?? [
            ...base.state.map((file) => ({
              ...file,
              path: `state/${file.path}`,
            })),
            ...base.control.map((file) => ({
              ...file,
              path: `control/${file.path}`,
            })),
          ]
        );
      return base[input.surface];
    }
    if (input.type === "world.play-decorations.read" && base !== undefined) {
      try {
        const result = (await client.request(input)) as Partial<WorldReadView>;
        if (result?.head !== undefined) return result;
        return { ...base, ...result, head: base.head };
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !/(unexpected|play-decorations)/i.test(error.message)
        )
          throw error;
        return base;
      }
    }
    const result = await client.request(input);
    if (
      "worldId" in input &&
      input.type.startsWith("play.chain.") &&
      result &&
      typeof result === "object"
    ) {
      const value = (
        "playCallChain" in result ? result.playCallChain : result
      ) as V1PlayCallChainView;
      if (
        value &&
        typeof value.chainId === "string" &&
        Array.isArray(value.events) &&
        input.type !== "play.chain.inspect"
      ) {
        const id =
          "exchangeId" in input
            ? input.exchangeId
            : "operationId" in input
              ? input.operationId
              : undefined;
        if (typeof id === "string")
          recent.set(input.worldId, {
            id,
            chainId: value.chainId,
            status: value.status,
            lastFailure: value.lastFailure,
            canRetry: value.canRetry,
            ...(value.lastFailureKind
              ? { lastFailureKind: value.lastFailureKind }
              : {}),
            ...(value.canContinuePartial === undefined
              ? {}
              : { canContinuePartial: value.canContinuePartial }),
            ...(value.freshContextReason
              ? { freshContextReason: value.freshContextReason }
              : {}),
            ...(value.lastCancelled ? { lastCancelled: true } : {}),
          });
        const published = publishChain(input.worldId, value);
        // The fake command updates its Runtime publication. Delivery still
        // takes place on the test stream, not via the production command receipt.
        if (
          published &&
          (options.autoPublishCommands ??
            client.observeConversation === undefined)
        )
          void observers.get(input.worldId)?.(published, true);
      }
    }
    return result;
  };
  return { ...client, request, readConversation, observeConversation };
}
