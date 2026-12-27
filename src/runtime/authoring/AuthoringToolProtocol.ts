import type { AppLocale } from "../../protocol/appPreferences.ts";
import { DOCUMENT_TOOL_PROTOCOL_VERSION } from "../model/DocumentToolProtocol.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import { authoringRecovery } from "./AuthoringRetry.ts";

export interface AuthoringToolProtocolRecord {
  /** Missing denotes a conversation recorded before the batch document tools. */
  documentToolProtocolVersion?: number;
}

export function authoringToolProtocolIsIncompatible(
  session: AuthoringToolProtocolRecord,
): boolean {
  return session.documentToolProtocolVersion !== DOCUMENT_TOOL_PROTOCOL_VERSION;
}

export function assertAuthoringToolProtocol(
  session: AuthoringToolProtocolRecord & { locale: AppLocale },
): void {
  if (!authoringToolProtocolIsIncompatible(session)) return;
  throw new RuntimeDomainError(
    session.locale === "zh-CN"
      ? "文档工具已升级，已保存的创作工作会保留。请开启全新上下文继续。"
      : "The document tools have changed. Your saved authoring work is preserved. Start a fresh context to continue.",
    {
      receipt: {
        code: "invalid_request",
        details: { reason: "authoring_tool_protocol_changed" },
      },
    },
  );
}

/** Applies only to content authoring and world revision, not the orchestration editor. */
export function documentAuthoringRecovery(
  session: Parameters<typeof authoringRecovery>[0] &
    AuthoringToolProtocolRecord,
  revisionClosed = false,
  currentRevision?: string,
): ReturnType<typeof authoringRecovery> {
  if (authoringToolProtocolIsIncompatible(session))
    return {
      canRetry: false,
      canContinuePartial: false,
      freshContextReason: "authoring_tool_protocol_changed",
    };
  return authoringRecovery(session, revisionClosed, currentRevision);
}
