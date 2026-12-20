import type { AppLocale } from "../../protocol/appPreferences.ts";
import { PlayCallChainError } from "./PlayCallChainError.ts";

import { PLAY_TOOL_PROTOCOL_VERSION } from "./PlayToolProtocol.ts";

const legacyPlayToolProtocolVersion = 1;

export interface PlayToolProtocolRecord {
  /** Contexts written before this field use the first tool protocol. */
  playToolProtocolVersion?: number;
}

export const playToolProtocolChanged = "play_tool_protocol_changed" as const;

export function playToolProtocolIsIncompatible(
  recordedVersion: number | undefined,
): boolean {
  return (
    (recordedVersion ?? legacyPlayToolProtocolVersion) !==
    PLAY_TOOL_PROTOCOL_VERSION
  );
}

export function playToolProtocolError(locale: AppLocale): PlayCallChainError {
  return PlayCallChainError.requiresFreshContext(
    locale === "en"
      ? "The play tools have changed. Your progress is preserved. Start a fresh context to continue."
      : "游玩工具已升级，已提交的世界进度会保留。请开启全新上下文继续。",
    playToolProtocolChanged,
  );
}

export function assertPlayToolProtocol(
  context: PlayToolProtocolRecord,
  locale: AppLocale,
): void {
  if (playToolProtocolIsIncompatible(context.playToolProtocolVersion))
    throw playToolProtocolError(locale);
}
