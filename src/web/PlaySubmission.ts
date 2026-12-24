import type {
  V1PlayCallChainView,
  V1PlayTimelinePage,
  V1Request,
} from "../protocol/v1.ts";
import type { ConversationState } from "../protocol/conversationObservation.ts";
import { modelSendRecovery } from "./ModelSendRecovery.ts";

export type PlayCommand = Extract<
  V1Request,
  { type: "play.chain.start" | "play.chain.append" }
>;
type PlayState = Pick<
  V1PlayCallChainView,
  | "status"
  | "lastFailure"
  | "lastFailureKind"
  | "canRetry"
  | "canContinuePartial"
  | "freshContextReason"
  | "lastCancelled"
>;

export type PlaySubmissionOutcome =
  | { kind: "unconfirmed"; error: unknown; retryRejected: boolean }
  | { kind: "ready" | "cancelled" | "running" }
  | { kind: "interrupted"; failure: PlayState };

type PlayObservation = Extract<ConversationState, { kind: "play" }>;
function observedState(page: V1PlayTimelinePage): PlayState | null {
  if (page.activeStatus === null) return null;
  const lastItem = page.items.findLast(
    (item) => item.kind === "event" && item.chainId === page.activeChainId,
  );
  return {
    status: page.activeStatus,
    lastFailure: page.activeLastFailure,
    ...(page.activeLastFailureKind === undefined
      ? {}
      : { lastFailureKind: page.activeLastFailureKind }),
    ...(page.activeFreshContextReason === undefined
      ? {}
      : { freshContextReason: page.activeFreshContextReason }),
    canRetry: page.activeCanRetry,
    canContinuePartial: page.activeCanContinuePartial ?? false,
    ...(lastItem?.kind === "event" && lastItem.event.kind === "cancellation"
      ? { lastCancelled: true }
      : {}),
  };
}

/** Durable player identity, independent of matching text or the currently open context. */
export function recordedPlaySubmission(
  command: Pick<PlayCommand, "chainId" | "exchangeId">,
  chain: V1PlayCallChainView | null,
  timeline: V1PlayTimelinePage | undefined,
): boolean {
  return (
    timeline?.items.some(
      (item) =>
        item.kind === "event" &&
        item.chainId === command.chainId &&
        item.event.kind === "player" &&
        item.event.exchangeId === command.exchangeId,
    ) === true ||
    (chain?.chainId === command.chainId &&
      chain.events.some(
        (event) =>
          event.kind === "player" && event.exchangeId === command.exchangeId,
      ))
  );
}

/** Exact invocation or generation identity, not matching text or a new head. */
export function confirmedPlaySubmission(
  command: PlayCommand,
  observation: PlayObservation | null,
): PlayState | null {
  const core = observation?.workspace?.core;
  const timeline = core?.playTimeline;
  if (
    core?.recentCommand?.id === command.exchangeId &&
    core.recentCommand.chainId === command.chainId
  )
    return core.recentCommand;
  if (timeline?.activeChainId !== command.chainId) return null;
  const evidence =
    timeline.activeInvocationExchangeId === command.exchangeId ||
    recordedPlaySubmission(command, observation?.value ?? null, timeline) ||
    timeline.items.some(
      (item) =>
        item.kind === "event" &&
        item.chainId === command.chainId &&
        item.event.kind === "assistant" &&
        item.event.generationStart?.exchangeId === command.exchangeId,
    );
  return evidence ? observedState(timeline) : null;
}

/** Dispatch once; confirmation and display are distinct. Only the canonical
 * view publishes durable playback state, including after a lost receipt. */
export async function submitPlay(
  client: { request(request: V1Request): Promise<unknown> },
  command: PlayCommand,
  readWorld: (recover: boolean) => Promise<PlayObservation | null>,
  observedNow: () => PlayObservation | null,
) {
  let receipt: V1PlayCallChainView | null = null;
  let sendError: unknown;
  try {
    receipt = (await client.request(command)) as V1PlayCallChainView;
  } catch (error) {
    sendError = error;
  }

  let observation = observedNow();
  let confirmed = confirmedPlaySubmission(command, observation);
  if (confirmed === null || confirmed.status === "running") {
    const loaded = await readWorld(receipt === null);
    // The read target may have retired its older result in favour of SSE.
    observation = observedNow() ?? loaded;
    confirmed = confirmedPlaySubmission(command, observation);
  }
  const timeline = observation?.workspace?.core.playTimeline;
  const chain = receipt ?? observation?.value ?? null;
  const playerRecorded = recordedPlaySubmission(command, chain, timeline);
  const state = receipt ?? confirmed;
  let outcome: PlaySubmissionOutcome;
  if (state === null) {
    outcome = {
      kind: "unconfirmed",
      error: sendError,
      retryRejected:
        command.action?.intent !== "observe" &&
        command.playerText.trim() === "" &&
        timeline?.activeChainId === command.chainId &&
        timeline.activeStatus === "interrupted" &&
        modelSendRecovery(sendError) === null,
    };
  } else if (state.lastCancelled === true) {
    outcome = { kind: "cancelled" };
  } else if (state.status === "interrupted") {
    outcome = { kind: "interrupted", failure: state };
  } else outcome = { kind: state.status };
  return { chain, outcome, playerAccepted: receipt !== null || playerRecorded };
}
