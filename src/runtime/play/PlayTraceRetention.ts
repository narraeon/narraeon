import type { MediaReference } from "../../shared/world-documents/MediaReference.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import { captureNarrativeOrigin } from "../history/HistoryBackground.ts";
import type {
  V1PlayCallChainEvent,
  V1PlayCallChainView,
  V1PlayGenerationStart,
  V1PlayerActionIdentity,
  V1NarrativeTextFormat,
} from "../../protocol/v1.ts";
import type { ModelHostAppendItem } from "../model/ModelHost.ts";
import type {
  FileNativePlayBinding,
  FileNativeRecoveredEndpoint,
} from "../world/FileNativeWorldStore.ts";
import type { PersistedPlayCallChainContext } from "./FileNativePlayTimelineStore.ts";
import { FileNativePlayDocuments } from "./PlayDocumentTools.ts";
import type { WorldDocumentLocator } from "../world/WorldDocumentStore.ts";
import {
  cloneSharingPromptRuns,
  playPromptRunsThroughEvents,
} from "./PlayPromptRun.ts";
import { isPlayerRoundMarker, playerInputAppend } from "./PlayContinuity.ts";
import { PlayCallChainError } from "./PlayCallChainError.ts";
import {
  playToolProtocolIsIncompatible,
  type PlayToolProtocolRecord,
} from "./PlayToolProtocolCompatibility.ts";

interface TraceEndpoint {
  baseline: FileNativeRecoveredEndpoint;
  selected: FileNativeRecoveredEndpoint;
  binding: FileNativePlayBinding;
}

type RetainedPlayTrace = Omit<
  PersistedPlayCallChainContext,
  | "chainId"
  | "parentHead"
  | "updatedAt"
  | "derivedFrom"
  | "branchedBeforePlayer"
>;

/**
 * Split a context at a selected player message for an edit: the prefix before
 * it is kept, and the replacement is appended once the world has rewound and
 * committed it (PlayCallChain.revisePlayer).
 */
export function preparePlayerRevisionTrace(
  source: PersistedPlayCallChainContext,
  eventIndex: number,
  generationStart?: V1PlayGenerationStart,
) {
  const prefix = structuredClone(source.events.slice(0, eventIndex));
  const transcript =
    generationStart === undefined
      ? transcriptThroughEvents(source.transcript, prefix)
      : structuredClone(
          source.transcript.slice(0, generationStart.transcriptLength),
        );
  const firstEvent = source.events[eventIndex];
  if (firstEvent === undefined)
    throw new PlayCallChainError("Revision start is missing from its context.");
  return {
    withReplacement(replacement: {
      head: string;
      exchangeId: string;
      text: string;
      locale: AppLocale;
      trigger?: "player" | "continue";
      action?: V1PlayerActionIdentity;
      textFormat?: V1NarrativeTextFormat;
    }) {
      const events: V1PlayCallChainEvent[] = [
        ...prefix,
        ...(replacement.trigger === "continue"
          ? []
          : [
              {
                id: firstEvent.id,
                kind: "player" as const,
                exchangeId: replacement.exchangeId,
                text: replacement.text,
                ...(replacement.action === undefined
                  ? {}
                  : { action: structuredClone(replacement.action) }),
                ...(replacement.textFormat === undefined
                  ? {}
                  : { textFormat: replacement.textFormat }),
                context:
                  firstEvent.kind === "player"
                    ? firstEvent.context
                    : ("append" as const),
                committedHead: replacement.head,
              },
            ]),
      ];
      const continuedTranscript = [
        ...transcript,
        ...(replacement.trigger === "continue"
          ? []
          : playerInputAppend(
              replacement.text,
              replacement.locale,
              replacement.action,
            )),
      ];
      return {
        atEndpoint(endpoint: TraceEndpoint): RetainedPlayTrace {
          return assembleRetainedTrace(source, endpoint, {
            events,
            transcript: continuedTranscript,
            toolEvents: prefix,
            authorizationEvents: prefix,
            exchangeEvents: prefix,
            complete: false,
            materials: endpoint.binding.additionalMaterials,
          });
        },
      };
    },
    pagePrefixAtEndpoint(endpoint: TraceEndpoint): RetainedPlayTrace | null {
      if (prefix.length === 0) return null;
      // A fresh context keeps the page before the edit as a detached prefix.
      const prefixTranscript = transcript;
      return assembleRetainedTrace(source, endpoint, {
        events: prefix,
        transcript: prefixTranscript,
        toolEvents: prefix,
        authorizationEvents: prefix,
        exchangeEvents: prefix,
        complete: false,
        materials: endpoint.selected.additionalMaterials,
      });
    },
  };
}

/** A complete context defines its own closure; partial contexts use page events. */
export function prepareForkTrace(
  source: PersistedPlayCallChainContext,
  events: readonly V1PlayCallChainEvent[],
) {
  const complete = events.length === source.events.length;
  const transcript = complete
    ? structuredClone(source.transcript)
    : transcriptThroughEvents(source.transcript, events);
  return {
    atEndpoint(endpoint: TraceEndpoint): RetainedPlayTrace {
      const retained = assembleRetainedTrace(source, endpoint, {
        events,
        transcript,
        toolEvents: events,
        authorizationEvents: events,
        exchangeEvents: events,
        complete,
        materials: endpoint.binding.additionalMaterials,
      });
      // A fork may stop at a player or a settled tool inside a recorded
      // generation. Resume that genuine start, rather than inventing a new
      // boundary once the fork eventually commits its narration.
      const lastId = events.at(-1)?.id ?? 0;
      const nextNarrative = source.events.find(
        (event) =>
          event.id > lastId &&
          event.kind === "assistant" &&
          event.status === "completed" &&
          event.responseKind === "narrative",
      );
      const start =
        nextNarrative?.kind === "assistant"
          ? nextNarrative.generationStart
          : source.generationStart;
      if (
        start !== undefined &&
        start.eventId <= lastId &&
        !events.some(
          (event) =>
            event.kind === "assistant" &&
            event.generationStart?.eventId === start.eventId,
        )
      )
        retained.generationStart = structuredClone(start);
      return retained;
    },
  };
}

function assembleRetainedTrace(
  source: PersistedPlayCallChainContext,
  endpoint: TraceEndpoint,
  selection: {
    events: readonly V1PlayCallChainEvent[];
    transcript: ModelHostAppendItem[];
    toolEvents: readonly V1PlayCallChainEvent[];
    authorizationEvents: readonly V1PlayCallChainEvent[];
    exchangeEvents: readonly V1PlayCallChainEvent[];
    complete: boolean;
    materials: PersistedPlayCallChainContext["nextMaterials"];
  },
): RetainedPlayTrace {
  const completedKeys = selection.complete
    ? null
    : completedToolKeys(selection.toolEvents);
  const documents = restorePlayDocuments(
    endpoint.binding.files,
    source,
    selection.authorizationEvents,
    endpoint.binding.mediaAssets,
  );
  const lastEvent = selection.events.at(-1);
  return {
    ...(source.importedFromArchive ? { importedFromArchive: true } : {}),
    ...(source.playToolProtocolVersion === undefined
      ? {}
      : { playToolProtocolVersion: source.playToolProtocolVersion }),
    continuityContextId: source.continuityContextId ?? source.chainId,
    baselineHead: source.baselineHead,
    baselineHistoryLength:
      source.baselineHistoryLength ?? endpoint.baseline.history.length,
    promptRuns: playPromptRunsThroughEvents(source, selection.events),
    ...(source.presetFiles === undefined
      ? {}
      : { presetFiles: structuredClone(source.presetFiles) }),
    playPreset: structuredClone(source.playPreset),
    ...(source.followups === undefined
      ? {}
      : { followups: structuredClone(source.followups) }),
    ...(source.playPresetScriptsEnabled === undefined
      ? {}
      : { playPresetScriptsEnabled: source.playPresetScriptsEnabled }),
    ...(source.modelBinding === undefined
      ? {}
      : { modelBinding: structuredClone(source.modelBinding) }),
    ...(lastEvent?.kind === "player" || lastEvent?.kind === "tool_result"
      ? {
          narrativeOrigin: captureNarrativeOrigin(
            documents.snapshot,
            lastEvent.kind === "player" ? lastEvent.id : lastEvent.id + 1,
          ),
        }
      : {}),
    status: "ready",
    canRetry: false,
    bootstrap: structuredClone(source.bootstrap),
    tools: structuredClone(source.tools),
    transcript: structuredClone(selection.transcript),
    events: structuredClone([...selection.events]),
    completedTools: source.completedTools
      .filter(({ key }) => completedKeys === null || completedKeys.has(key))
      .map((item) => structuredClone(item)),
    changedDocuments: changedDocumentsAtHead(
      source.changedDocuments,
      endpoint.baseline.state,
      endpoint.selected.state,
    ),
    nextMaterials: structuredClone(selection.materials),
    nextEventId: Math.max(0, ...selection.events.map(({ id }) => id)) + 1,
    exchange: completedAssistantExchange(selection.exchangeEvents),
    lastRequest: null,
    lastRequestAttempt: 0,
    lastFailure: null,
  };
}

export function restorePlayDocuments(
  files: Readonly<Record<string, string>>,
  context: Pick<PersistedPlayCallChainContext, "bootstrap" | "completedTools"> &
    PlayToolProtocolRecord,
  events: readonly V1PlayCallChainEvent[],
  mediaAssets?: readonly MediaReference[],
): FileNativePlayDocuments {
  const documents = new FileNativePlayDocuments(files, mediaAssets);
  // A sealed context is still inspectable, but its old calls are not reinterpreted.
  if (playToolProtocolIsIncompatible(context.playToolProtocolVersion))
    return documents;
  try {
    // Initial coverage and exact reads grant scopes. Later settled edits can
    // invalidate those scopes even when the same address still resolves.
    documents.bindBootstrap(context.bootstrap);
    replayAuthorizationEvents(documents, context, events);
  } catch (error: unknown) {
    throw new PlayCallChainError(
      `Call-chain document authorization could not be restored: ${
        error instanceof Error ? error.message : "invalid checkpoint"
      }。`,
    );
  }
  return documents;
}

/**
 * Replay only completed tool results in the selected event prefix. Repeated
 * results from a duplicate call ID did not execute against the live documents.
 */
function replayAuthorizationEvents(
  documents: FileNativePlayDocuments,
  context: Pick<PersistedPlayCallChainContext, "completedTools">,
  events: readonly V1PlayCallChainEvent[],
): void {
  const completed = new Map(
    context.completedTools.map((tool) => [tool.key, tool]),
  );
  let assistant: Extract<V1PlayCallChainEvent, { kind: "assistant" }> | null =
    null;
  for (const event of events) {
    if (event.kind === "player" || event.kind === "assistant") {
      assistant =
        event.kind === "assistant" && event.status === "completed"
          ? event
          : null;
    } else if (
      event.kind === "tool_result" &&
      event.ok &&
      !event.replayed &&
      assistant !== null
    ) {
      const tool = completed.get(`${assistant.exchange}:${event.callId}`);
      if (!tool?.result.ok || tool.name !== (event.executedName ?? event.name))
        continue;
      // New document results contain one ordered receipt per input group.
      // Old persisted singleton results are read-only historical evidence.
      for (const item of tool.result.documentResults ?? [tool.result]) {
        if (!item.ok) continue;
        if (tool.name === "world_patch") documents.replayPatch(item);
        if (
          tool.name === "world_create" &&
          assistant.committedHead !== undefined
        )
          documents.replayCreation(
            item,
            tool.result.documentResults === undefined,
          );
        if (tool.name === "context_read") {
          const authorization: unknown = item.readAuthorization;
          if (isReplayableReadAuthorization(authorization))
            documents.replayRead(authorization.shortRef, authorization.locator);
        }
      }
    }
  }
}

function isReplayableReadAuthorization(
  value: unknown,
): value is { shortRef: string; locator: WorldDocumentLocator | null } {
  if (typeof value !== "object" || value === null) return false;
  const { shortRef, locator } = value as Record<string, unknown>;
  if (typeof shortRef !== "string") return false;
  if (locator === null) return true;
  if (typeof locator !== "object" || locator === null) return false;
  const { yaml, markdown } = locator as Record<string, unknown>;
  if (Array.isArray(yaml))
    return yaml.every(
      (segment) =>
        typeof segment === "string" ||
        (Number.isSafeInteger(segment) && Number(segment) >= 0),
    );
  return (
    Array.isArray(markdown) &&
    markdown.every((segment) => typeof segment === "string")
  );
}

export function independentContextCopy(
  source: PersistedPlayCallChainContext,
): PersistedPlayCallChainContext {
  const context = cloneSharingPromptRuns(source);
  context.continuityContextId ??= source.chainId;
  delete context.derivedFrom;
  delete context.branchedBeforePlayer;
  return context;
}

export function transcriptThroughEvents(
  transcript: readonly ModelHostAppendItem[],
  events: readonly V1PlayCallChainEvent[],
): ModelHostAppendItem[] {
  const result: ModelHostAppendItem[] = [];
  let cursor = 0;
  for (const [index, event] of events.entries()) {
    if (event.kind === "player") {
      const media = transcript[cursor];
      if (media?.kind === "runtime_notice" && media.notice === "media_index") {
        result.push(structuredClone(media));
        cursor += 1;
      }
      const marker = transcript[cursor];
      if (isPlayerRoundMarker(marker)) {
        result.push(structuredClone(marker));
        cursor += 1;
      }
      const item = transcript[cursor];
      if (item?.kind !== "player" || item.text !== event.text)
        throw new PlayCallChainError(
          "Source call-chain events do not match the model transcript, so a fork cannot be created safely.",
        );
      result.push(structuredClone(item));
      cursor += 1;
      continue;
    }
    if (event.kind === "assistant" && event.status === "completed") {
      const media = transcript[cursor];
      const hasMediaNotice =
        media?.kind === "runtime_notice" && media.notice === "media_index";
      const notice = transcript[cursor + (hasMediaNotice ? 1 : 0)];
      const hasContinuationNotice =
        notice?.kind === "runtime_notice" && notice.notice === "continuation";
      const item =
        transcript[
          cursor + (hasMediaNotice ? 1 : 0) + (hasContinuationNotice ? 1 : 0)
        ];
      const hasToolCall = events
        .slice(index + 1)
        .find(
          (candidate) =>
            candidate.kind === "player" ||
            candidate.kind === "assistant" ||
            candidate.kind === "tool_call",
        );
      // An empty Provider response without a settled step is normally only
      // a diagnostic event. Google Interactions is the exception: its native
      // empty response may carry opaque steps that were actually persisted.
      // Do not consume the later successful assistant when an empty attempt
      // was followed by a retry (even if the next response is a tool step).
      const emptyAttempt =
        event.responseKind === "empty" &&
        event.committedHead === undefined &&
        hasToolCall?.kind !== "tool_call";
      const recordedGoogleEmpty =
        emptyAttempt &&
        item?.kind === "assistant" &&
        item.text.trim().length === 0 &&
        item.toolCalls.length === 0 &&
        item.providerState?.protocol === "google_interactions";
      if (emptyAttempt && !recordedGoogleEmpty) continue;
      const recorded =
        event.text.trim().length > 0 ||
        hasToolCall?.kind === "tool_call" ||
        item?.kind === "assistant";
      if (!recorded) continue;
      const matches =
        recordedGoogleEmpty ||
        (event.acceptedPartial
          ? item?.kind === "runtime_notice" &&
            item.notice === "accepted_partial" &&
            item.text.slice(item.text.indexOf("\n\n") + 2) === event.text
          : item?.kind === "assistant" && item.text === event.text);
      if (item === undefined || !matches)
        throw new PlayCallChainError(
          "Source call-chain responses do not match the model transcript, so a fork cannot be created safely.",
        );
      // A continuation notice belongs to the generation it precedes, never
      // to a fork ending at the previously completed narrative.
      if (hasMediaNotice) {
        result.push(structuredClone(media));
        cursor += 1;
      }
      if (hasContinuationNotice) {
        result.push(structuredClone(notice));
        cursor += 1;
      }
      result.push(structuredClone(item));
      cursor += 1;
      continue;
    }
    if (event.kind === "tool_result") {
      const item = transcript[cursor];
      if (item?.kind !== "tool" || item.toolCallId !== event.callId)
        throw new PlayCallChainError(
          "Source call-chain tool results do not match the model transcript, so a fork cannot be created safely.",
        );
      result.push(structuredClone(item));
      cursor += 1;
      // A tool-step notice follows the entire settled batch and remains part
      // of its closure even when the selected endpoint stops at that batch.
      const notice = transcript[cursor];
      if (notice?.kind === "runtime_notice" && notice.notice === "tool_step") {
        result.push(structuredClone(notice));
        cursor += 1;
      }
    }
  }
  return result;
}

function completedToolKeys(
  events: readonly V1PlayCallChainEvent[],
): Set<string> {
  const keys = new Set<string>();
  let exchange: number | null = null;
  for (const event of events) {
    if (event.kind === "player") exchange = null;
    else if (event.kind === "assistant") exchange = event.exchange;
    else if (event.kind === "tool_call" && exchange !== null)
      keys.add(`${exchange}:${event.callId}`);
  }
  return keys;
}

function changedDocumentsAtHead(
  changes: readonly V1PlayCallChainView["changedDocuments"][number][],
  baseline: readonly { path: string; contents: string }[],
  selected: readonly { path: string; contents: string }[],
): V1PlayCallChainView["changedDocuments"] {
  const before = new Map(baseline.map((file) => [file.path, file.contents]));
  const after = new Map(selected.map((file) => [file.path, file.contents]));
  return changes
    .filter(
      ({ path }) => after.has(path) && before.get(path) !== after.get(path),
    )
    .map((change) => structuredClone(change));
}

function completedAssistantExchange(
  events: readonly V1PlayCallChainEvent[],
): number {
  return Math.max(
    0,
    ...events
      .filter(
        (
          event,
        ): event is Extract<V1PlayCallChainEvent, { kind: "assistant" }> =>
          event.kind === "assistant" && event.status === "completed",
      )
      .map(({ exchange }) => exchange),
  );
}
