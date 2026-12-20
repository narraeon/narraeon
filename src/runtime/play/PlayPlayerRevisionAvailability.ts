import type {
  V1PlayCallChainEvent,
  V1PlayTimelineEventSummary,
} from "../../protocol/v1.ts";

export function isCommittedPlayNarrative(
  event: V1PlayCallChainEvent | V1PlayTimelineEventSummary,
): boolean {
  return (
    event.kind === "assistant" &&
    event.status === "completed" &&
    event.responseKind === "narrative" &&
    event.committedHead !== undefined
  );
}

export function latestCommittedPlayNarrativeId(
  events: readonly V1PlayCallChainEvent[],
): number | null {
  return events.findLast(isCommittedPlayNarrative)?.id ?? null;
}

/** Within one sealed context, a player event can be replayed verbatim from a
 * fresh context only if a later committed narrative exists in that context. */
export function sealedPlayerRevisionRequiresChangedText(
  event: V1PlayCallChainEvent | V1PlayTimelineEventSummary,
  latestNarrativeId: number | null,
): boolean {
  return (
    event.kind === "player" &&
    event.committedHead !== undefined &&
    event.id > (latestNarrativeId ?? 0)
  );
}
