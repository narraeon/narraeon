import {
  playToolProtocolChanged,
  playToolProtocolIsIncompatible,
} from "./PlayToolProtocolCompatibility.ts";
import { ChatGptPlanInterruptedError } from "../model/ChatGptPlanInference.ts";
import type {
  FreshContextReason,
  PlayFailureKind,
} from "../../protocol/playFailure.ts";
import {
  ModelHostBindingMismatchError,
  ModelHostContinuationError,
  ModelHostFailureError,
  ModelHostOutcomeUnknownError,
  isModelHostTokenLimitFailure,
} from "../model/ModelHost.ts";

export function playFreshContextReason(
  context: {
    status: string;
    canRetry: boolean;
    lastFailureKind?: PlayFailureKind;
    lastRequest: unknown;
    freshContextReason?: FreshContextReason;
    importedFromArchive?: boolean;
  },
  recordedToolProtocolVersion: number | undefined,
): FreshContextReason | undefined {
  if (playToolProtocolIsIncompatible(recordedToolProtocolVersion))
    return playToolProtocolChanged;
  if (context.status !== "interrupted") return undefined;
  if (context.freshContextReason) return context.freshContextReason;
  if (context.importedFromArchive) return "continuation_unavailable";
  if (context.lastRequest === null) return "snapshot_missing";
  if (context.canRetry) return undefined;
  if (context.lastFailureKind === "context_unavailable")
    return "continuation_unavailable";
  // An accepted response or player write that could not settle may have advanced Authority.
  return "world_changed";
}

/** Evidence supplied by the provider, not inferred from displayed prose or error wording. */
export function explicitlyRejectedPlayProse(error: unknown): boolean {
  if (
    !(error instanceof ModelHostFailureError) ||
    typeof error.details !== "object" ||
    !error.details
  )
    return false;
  const details = error.details as Record<string, unknown>;
  return [
    details.code,
    details.type,
    details.reason,
    details.providerCode,
  ].some((value) => value === "content_filter" || value === "refusal");
}

/** Ordinary upstream errors can follow valid text; an explicit refusal or invalid terminal cannot settle that prefix. */
export function providerRejectedPlayProse(error: unknown): boolean {
  if (error instanceof ChatGptPlanInterruptedError)
    return (
      error.details.stage !== "sse_read" &&
      error.details.stage !== "sse_end_before_completed"
    );
  if (
    !(error instanceof ModelHostFailureError) ||
    typeof error.details !== "object" ||
    !error.details
  )
    return false;
  const details = error.details as Record<string, unknown>;
  if (explicitlyRejectedPlayProse(error)) return true;
  if (details.chatgptPlanFailure === undefined) return false;
  return (
    details.stage !== "sse_terminal_failure" ||
    (details.chatgptPlanFailure !== "failed" &&
      !(
        details.chatgptPlanFailure === "incomplete" &&
        details.reason === "max_output_tokens"
      ))
  );
}

/** Classification does not grant permission to replay a request. */
export function classifyPlayFailure(
  error: unknown,
  canRetry: boolean,
): PlayFailureKind {
  if (error instanceof ModelHostOutcomeUnknownError) return "outcome_unknown";
  if (
    error instanceof ModelHostContinuationError ||
    error instanceof ModelHostBindingMismatchError
  )
    return "context_unavailable";
  if (error instanceof ModelHostFailureError) {
    if (
      typeof error.details === "object" &&
      error.details !== null &&
      "chatgptPlanFailure" in error.details
    ) {
      if (error.details.chatgptPlanFailure === "quota")
        return "chatgpt_plan_quota";
      if (error.details.chatgptPlanFailure === "authentication")
        return "chatgpt_plan_authorization";
    }
    if (
      typeof error.details === "object" &&
      error.details !== null &&
      "code" in error.details &&
      error.details.code === "model_output_limit"
    )
      return "output_limit";
    if (isModelHostTokenLimitFailure(error)) return "context_limit";
    return canRetry ? "retryable" : "provider_error";
  }
  return canRetry ? "retryable" : "other";
}
