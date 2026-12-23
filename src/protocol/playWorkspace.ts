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

/** A single coherent, bounded, durable playback view. Expensive surfaces and
 * extension details have their own endpoints. Live provider output belongs
 * to the observation connection, not to this view. */
export interface PlayWorkspaceCore {
  worldId: string;
  head: string;
  playerViews: {
    views: RenderedPlayerView[];
    diagnostics: PlayerViewDiagnostic[];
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
  recentCommand?: PlayCommandResult;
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
