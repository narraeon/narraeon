import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import { ChatGptAuthError } from "../model/ChatGptAuth.ts";
import {
  playWorkspaceActions,
  type PlayWorkspaceCore,
  type PlayCommandResult,
  type PlayWorkspaceSnapshot,
} from "../../protocol/playWorkspace.ts";
import type { V1PlayCallChainView } from "../../protocol/v1.ts";
import type { ConversationChanges } from "../ConversationChanges.ts";
import type { WorldCommands } from "../commands/WorldCommands.ts";
import type { ObjectConfiguration } from "../config/ObjectConfiguration.ts";
import { FileNativeModelHost } from "../model/FileNativeModelAdapters.ts";
import type { ModelConnectionStore } from "../model/ModelConnectionStore.ts";
import type { FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import type { PlayCallChain } from "./PlayCallChain.ts";

/** Core is materialized at durable publication boundaries, never for a token.
 * The browser/CLI credential scope is part of this cache key. */
export class PlayWorkspaceProjection {
  readonly #cache = new Map<
    string,
    { revision: number; result: Promise<PlayWorkspaceSnapshot | null> }
  >();
  readonly #recent = new Map<string, PlayCommandResult>();
  readonly services: {
    changes: ConversationChanges;
    worlds: FileNativeWorldStore;
    worldCommands: WorldCommands;
    objectConfiguration: ObjectConfiguration;
    models: ModelConnectionStore;
    chains: PlayCallChain;
  };
  constructor(services: PlayWorkspaceProjection["services"]) {
    this.services = services;
  }

  commandStarted(worldId: string): void {
    this.#recent.delete(worldId);
  }

  commandCompleted(
    worldId: string,
    id: string,
    chain: V1PlayCallChainView,
  ): void {
    this.#recent.set(worldId, {
      id,
      chainId: chain.chainId,
      status: chain.status,
      lastFailure: chain.lastFailure,
      ...(chain.lastFailureKind === undefined
        ? {}
        : { lastFailureKind: chain.lastFailureKind }),
      canRetry: chain.canRetry,
      ...(chain.canContinuePartial === undefined
        ? {}
        : { canContinuePartial: chain.canContinuePartial }),
      ...(chain.lastCancelled === undefined
        ? {}
        : { lastCancelled: chain.lastCancelled }),
      ...(chain.freshContextReason === undefined
        ? {}
        : { freshContextReason: chain.freshContextReason }),
    });
  }

  async read(
    worldId: string,
    chatGptAccess: boolean,
  ): Promise<PlayWorkspaceSnapshot | null> {
    const key = JSON.stringify([worldId, chatGptAccess]);
    const scope = `play:${worldId}`;
    for (let attempt = 0; attempt < 3; attempt++) {
      const stamp = this.services.changes.stamp(scope);
      let entry = this.#cache.get(key);
      if (entry?.revision !== stamp.coreRevision) {
        const result = this.#materialize(worldId, stamp);
        entry = { revision: stamp.coreRevision, result };
        this.#cache.set(key, entry);
        // Keep only a few recently read worlds; this is a view cache, not storage.
        if (this.#cache.size > 16) {
          const oldest = this.#cache.keys().next().value;
          if (oldest !== undefined && oldest !== key)
            this.#cache.delete(oldest);
        }
      }
      let snapshot: PlayWorkspaceSnapshot | null;
      try {
        snapshot = await entry.result;
      } catch (error) {
        if (this.#cache.get(key) === entry) this.#cache.delete(key);
        throw error;
      }
      if (snapshot === null && this.#cache.get(key) === entry)
        this.#cache.delete(key);
      if (
        this.services.changes.stamp(scope).coreRevision === stamp.coreRevision
      )
        return snapshot;
    }
    return null;
  }

  async #materialize(
    worldId: string,
    stamp: PlayWorkspaceSnapshot["stamp"],
  ): Promise<PlayWorkspaceSnapshot | null> {
    const { worldCommands, worlds, objectConfiguration, models, chains } =
      this.services;
    const world = await worldCommands.readWorld(worldId);
    const chain = await chains.observeWorld(worldId);
    const invocation = chains.worldInvocation(worldId);
    const settings = await objectConfiguration.preferences({
      kind: "world",
      id: worldId,
    });
    const preferences = await objectConfiguration.view({
      kind: "world",
      id: worldId,
    });
    const model = await models.bindActiveIfPresent(settings.connectionId);
    const compatible =
      model === null ||
      (await chains.compatibleContinuation(
        worldId,
        new FileNativeModelHost(model).binding(),
      ));
    if (world.head !== (await worlds.currentHead(worldId))) return null;
    const timeline = world.playTimeline;
    if (timeline.activeChainId !== (chain?.chainId ?? null)) return null;
    // Authority may settle a new head (or a fresh chain may be preparing)
    // before its durable conversation projection is published. Do not
    // advertise an idle old context while that real operation is active.
    if (
      invocation !== null &&
      (chain?.chainId !== invocation.chainId ||
        timeline.activeStatus !== "running" ||
        chain.parentHead !== world.head)
    )
      return null;

    const freshContextReason =
      chain?.freshContextReason ??
      (world.archiveNeedsFreshContext
        ? "world_changed"
        : chain !== null &&
            invocation === null &&
            chain.parentHead !== world.head
          ? "world_changed"
          : undefined);
    const usable = preferences.preset.revision !== null && model !== null;
    const recentCommand = this.#recent.get(worldId);
    const core: Omit<PlayWorkspaceCore, "actions"> = {
      worldId,
      head: world.head,
      playerViews: world.playerViews,
      worldRevision: world.worldRevision,
      archiveNeedsFreshContext: world.archiveNeedsFreshContext,
      extensionControls: world.extensionControls,
      suppressedPlayerViewIds: world.suppressedPlayerViewIds,
      playTimeline: {
        ...timeline,
        ...(chain === null
          ? {}
          : {
              activeCanRetry:
                freshContextReason === undefined && chain.canRetry,
              activeCanContinuePartial:
                freshContextReason === undefined &&
                (chain.canContinuePartial ?? false),
              activeAcceptablePartialEventId:
                freshContextReason === undefined
                  ? chain.acceptablePartialEventId
                  : undefined,
              activeFreshContextReason: freshContextReason,
            }),
      },
      usage:
        chain === null
          ? null
          : {
              worldId,
              chainId: chain.chainId,
              ...(chain.contextWindowTokens === undefined
                ? {}
                : { contextWindowTokens: chain.contextWindowTokens }),
              ...(chain.latestCompletedResponse === undefined
                ? {}
                : { latestCompletedResponse: chain.latestCompletedResponse }),
            },
      model: {
        configured: usable,
        ...(model === null ? {} : { protocol: model.provider }),
        protocolMismatch: !compatible,
        usingChatGptPlan: model?.chatgptPlan !== undefined,
      },
      ...(freshContextReason === undefined ? {} : { freshContextReason }),
      ...(recentCommand === undefined ? {} : { recentCommand }),
    };
    const route =
      core.playTimeline.activeStatus === "interrupted" &&
      core.playTimeline.activeRetryUsesSavedConnection === true
        ? await chains.frozenRecoveryRoute(worldId)
        : undefined;
    const savedRecoveryAvailable =
      route !== undefined &&
      (await models
        .bindFrozen(route)
        .then(() => true)
        .catch((error: unknown) => {
          if (
            error instanceof RuntimeDomainError ||
            error instanceof ChatGptAuthError
          )
            return false;
          throw error;
        }));
    return {
      stamp,
      core: {
        ...core,
        actions: playWorkspaceActions(
          core,
          savedRecoveryAvailable,
          chains.worldInvocationCancellable(worldId),
        ),
      },
    };
  }
}
