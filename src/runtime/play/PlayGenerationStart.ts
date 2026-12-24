import { isNarrativeTextFormat } from "../../shared/dialogue-format.ts";
import { isPlayerActionIdentity } from "../../shared/action-identity.ts";
import type { V1PlayGenerationStart } from "../../protocol/v1.ts";
import { isTurnGuideLine } from "../../shared/ordered-play-prompts.ts";

/** Optional in pre-upgrade timelines; never derive a missing start from prose. */
export function isPlayGenerationStart(
  value: unknown,
): value is V1PlayGenerationStart {
  if (typeof value !== "object" || value === null) return false;
  const start = value as Record<string, unknown>;
  return (
    typeof start.parentHead === "string" &&
    /^(?:genesis|commit:[1-9][0-9]*)$/u.test(start.parentHead) &&
    Number.isSafeInteger(start.eventId) &&
    Number(start.eventId) >= 1 &&
    Number.isSafeInteger(start.transcriptLength) &&
    Number(start.transcriptLength) >= 0 &&
    typeof start.exchangeId === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(start.exchangeId) &&
    (start.turnNote === undefined ||
      (typeof start.turnNote === "string" &&
        isTurnGuideLine(start.turnNote))) &&
    (start.action === undefined || isPlayerActionIdentity(start.action)) &&
    (start.textFormat === undefined ||
      isNarrativeTextFormat(start.textFormat)) &&
    (start.trigger === "player" || start.trigger === "continue")
  );
}
