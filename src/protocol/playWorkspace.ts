import type { PlayerImages } from "./playerImages.ts";
import type { FreshContextReason } from "./playFailure.ts";

import type { ModelProviderKind } from "./modelConnections.ts";
import type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "./playerViews.ts";
import type {
  V1PlayCallChainView,
  V1PlayTimelinePage,
  V1WorldRevisionEpochView,
} from "./v1.ts";
import type { WorldExtensionsView } from "./worldExtensions.ts";

/** Publication identities exist only inside the Runtime process. */
export interface WorkspaceStamp {
  instance: string;
  version: number;
  coreRevision: number;
}

export type WorkspacePublication = Pick<WorkspaceStamp, "instance" | "version">;

/** A confirmed configuration is usable only with its publication or a newer one. */
export function workspacePublicationPending(
  expected: WorkspacePublication | undefined,
  observed: WorkspacePublication | undefined,
): boolean {
  return (
    expected !== undefined &&
    (observed?.instance !== expected.instance ||
      observed.version < expected.version)
  );
}

/** A single coherent, bounded, durable playback view. Expensive surfaces and
 * extension details have their own endpoints. Live provider output belongs
 * to the observation connection, not to this view. */
export interface PlayWorkspaceCore {
  worldId: string;
  head: string;
  playerViews: {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
    images?: PlayerImages;
  };
  worldRevision: V1WorldRevisionEpochView | null;
  archiveNeedsFreshContext: boolean;
  extensionControls: WorldExtensionsView;
  suppressedPlayerViewIds: string[];
  playTimeline: V1PlayTimelinePage;
  usage: Pick<
    V1PlayCallChainView,
    "worldId" | "chainId" | "contextWindowTokens" | "latestCompletedResponse"
  > | null;
  model: {
    configured: boolean;
    protocol?: ModelProviderKind;
    protocolMismatch: boolean;
    usingChatGptPlan: boolean;
  };
  freshContextReason?: FreshContextReason;
  actions: PlayWorkspaceActions;
  recentCommand?: PlayCommandResult;
}

export interface PlayWorkspaceActions {
  start: boolean;
  append: boolean;
  continueStory: boolean;
  retry: boolean;
  continuePartial: boolean;
  acceptPartial: boolean;
  abandonReplay: boolean;
  cancel: boolean;
}

/** Project existing Runtime guards without introducing another state machine.
 * These are availability hints; actual commands still validate at dispatch. */
export function playWorkspaceActions(
  core: Omit<PlayWorkspaceCore, "actions">,
  savedRecoveryAvailable: boolean,
  cancellable: boolean,
): PlayWorkspaceActions {
  const page = core.playTimeline;
  const idle =
    core.worldRevision?.locked !== true && page.activeStatus !== "running";
  const continuous =
    idle &&
    core.freshContextReason === undefined &&
    !core.archiveNeedsFreshContext;
  const currentModel = core.model.configured && !core.model.protocolMismatch;
  const ready = continuous && page.activeStatus === "ready" && currentModel;
  const interrupted = continuous && page.activeStatus === "interrupted";
  const saved = page.activeRetryUsesSavedConnection === true;
  return {
    start: idle && core.model.configured,
    append: ready,
    continueStory: ready,
    retry:
      interrupted &&
      page.activeCanRetry &&
      (page.activeLastFailureKind === "dispatch_budget" && saved
        ? savedRecoveryAvailable
        : currentModel),
    continuePartial:
      interrupted &&
      page.activeCanContinuePartial === true &&
      (saved ? savedRecoveryAvailable : currentModel),
    acceptPartial:
      interrupted && page.activeAcceptablePartialEventId !== undefined,
    abandonReplay: idle && page.activePendingReplay === true,
    cancel: cancellable,
  };
}

export interface PlayCommandResult {
  id: string;
  chainId: string;
  status: V1PlayCallChainView["status"];
  lastFailure: V1PlayCallChainView["lastFailure"];
  lastFailureKind?: NonNullable<V1PlayCallChainView["lastFailureKind"]>;
  canRetry: boolean;
  canContinuePartial?: boolean;
  freshContextReason?: FreshContextReason;
  lastCancelled?: true;
}

export interface PlayWorkspaceSnapshot {
  stamp: WorkspaceStamp;
  core: PlayWorkspaceCore;
}
