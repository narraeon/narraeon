import { playTimelineLayoutFile } from "../world/WorldStorageFormat.ts";
import {
  supersededPlayEvents,
  publicAttempt,
} from "../../shared/latest-model-attempts.ts";
import { validOptionalModelRetries } from "../../protocol/modelRetry.ts";
import type { PlayRequestContext } from "../../protocol/playRequestContext.ts";
import { playFreshContextReason } from "./PlayFailure.ts";
import {
  isCommittedPlayNarrative,
  latestCommittedPlayNarrativeId,
  sealedPlayerRevisionRequiresChangedText,
} from "./PlayPlayerRevisionAvailability.ts";
import {
  playToolProtocolChanged,
  playToolProtocolIsIncompatible,
  type PlayToolProtocolRecord,
} from "./PlayToolProtocolCompatibility.ts";
import {
  acceptablePlayPartial,
  canAcceptPlayEnding,
  matchesInterruptedPlayProse,
  playAssistantPrefill,
} from "../model/AssistantPrefill.ts";
import {
  captureRequestContext,
  contextDigest,
  logicalBootstrapDigest,
  continuationMessage,
  projectRequestContext,
  validRequestContextEvidence,
} from "./PlayRequestContext.ts";
import { isResolutionReceipt } from "../../protocol/resolution.ts";
import { projectPlayToolResult } from "../../shared/play-tool-result-projection.ts";
import { validAuthoringNativeContinuation } from "../model/FileNativeModelAdapters.ts";
import { validProviderKind } from "../prompt/PromptCompilationCodec.ts";
import { isSafeGoogleWireRequest } from "../model/GoogleRequestPreview.ts";
import { readGoogleHops, writeGoogleHop } from "../model/GoogleHopJournal.ts";
import {
  legacyModelBindingFailure,
  projectLegacyModelBindingFailure,
} from "./LegacyModelBindingFailure.ts";
import {
  isPlayFailureKind,
  isFreshContextReason,
  type FreshContextReason,
  type PlayFailureKind,
} from "../../protocol/playFailure.ts";
import {
  isNarrativeOrigin,
  type NarrativeOrigin,
} from "../history/HistoryBackground.ts";
import {
  contextPromptBasis,
  decodePlayPromptRun,
  encodePlayPromptRunRecord,
  isPlayPromptRunReference,
  promptRunCompiled,
  promptRunFromReference,
  sharePromptCompiled,
  sharePromptRun,
  type PlayPromptRun,
  type PromptRunBasis,
  type PromptRunCompiled,
  type PromptRunStrings,
} from "./PlayPromptRun.ts";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { linkExclusive } from "../FileNativeExclusiveLink.ts";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type {
  V1PlayCallChainEvent,
  V1PlayCallChainStatus,
  V1PlayCallChainView,
  V1PlayTimelineEventSummary,
  V1PlayTimelineItem,
  V1PlayTimelinePage,
} from "../../protocol/v1.ts";
import type { ModelProviderKind } from "../../protocol/modelConnections.ts";
import type { ModelUsage, ModelUsageField } from "../../protocol/modelUsage.ts";
import type {
  ModelHostAppendItem,
  ModelHostBinding,
  ModelHostExchange,
  ModelHostWireRequest,
  GoogleHopEvidence,
} from "../model/ModelHost.ts";
import { validOptionalChatGptPlanFingerprint } from "../model/ModelHost.ts";
import type {
  MaterialSelection,
  PlayFollowupCompilation,
  PromptCompilation,
} from "../prompt/FileNativePromptCompiler.ts";
import type { PlayDocumentToolResult } from "./PlayDocumentTools.ts";

export interface PersistedCompletedToolCall {
  key: string;
  name: string;
  signature: string;
  result: PlayDocumentToolResult;
}

export interface PersistedPlayCallChainContext extends PlayToolProtocolRecord {
  /** Source-machine contexts stay readable but can never resume Provider state. */
  importedFromArchive?: true;
  narrativeOrigin?: NarrativeOrigin;
  promptRuns?: PlayPromptRun[];
  /** Narrative context identity survives transport chain renaming on forks. */
  continuityContextId?: string;
  presetFiles?: Record<string, string>;
  chainId: string;
  baselineHead: string;
  baselineHistoryLength?: number;
  parentHead: string;
  derivedFrom?: { worldId: string; chainId: string; head: string };
  branchedBeforePlayer?: {
    worldId: string;
    chainId: string;
    eventId: number;
  };
  playPreset: V1PlayCallChainView["playPreset"];
  followups?: PlayFollowupCompilation[];
  playPresetScriptsEnabled?: boolean;
  /** Missing only for contexts written before bindings became durable. */
  modelBinding?: ModelHostBinding;
  status: V1PlayCallChainStatus;
  canRetry: boolean;
  bootstrap: PromptCompilation;
  tools: PromptCompilation["tools"];
  transcript: ModelHostAppendItem[];
  events: V1PlayCallChainEvent[];
  completedTools: PersistedCompletedToolCall[];
  changedDocuments: V1PlayCallChainView["changedDocuments"];
  nextMaterials: MaterialSelection[];
  nextEventId: number;
  exchange: number;
  lastRequest: ModelHostExchange | null;
  freshContextReason?: FreshContextReason;
  lastRequestAttempt: number;
  lastFailure: string | null;
  lastFailureKind?: PlayFailureKind;
  /** The player's one-turn request line for the current turn; a request-level suffix, never transcript. */
  turnNote?: string;
  updatedAt: number;
}

export interface PersistedPlayCallChain extends PersistedPlayCallChainContext {
  schemaVersion: 3;
  kind: "play_call_chain";
  worldId: string;
  previousContexts?: PersistedPlayCallChainContext[];
  previousChainId: string | null;
  timelineGeneration: string;
}

interface PersistedContextIndex extends PlayToolProtocolRecord {
  importedFromArchive?: true;
  schemaVersion: 3;
  kind: "play_context_index";
  worldId: string;
  chainId: string;
  previousChainId: string | null;
  timelineGeneration: string;
  playPreset: PersistedPlayCallChainContext["playPreset"];
}

interface PersistedContextBase {
  continuityContextId?: string;
  presetFiles?: Record<string, string>;
  schemaVersion: 3;
  kind: "play_context_frozen";
  worldId: string;
  chainId: string;
  baselineHead: string;
  baselineHistoryLength?: number;
  derivedFrom?: PersistedPlayCallChainContext["derivedFrom"];
  branchedBeforePlayer?: PersistedPlayCallChainContext["branchedBeforePlayer"];
  followups?: PlayFollowupCompilation[];
  playPresetScriptsEnabled?: boolean;
  modelBinding?: ModelHostBinding;
  bootstrap: PromptCompilation;
  tools: PromptCompilation["tools"];
}

interface PersistedContextState {
  /** Absent in old state records. Null when the frozen base has no binding. */
  modelProtocol?: ModelProviderKind | null;
  retryUsesSavedConnection?: true;
  supersededEventIds?: number[];
  canContinuePartial?: boolean;
  /** Null records a checked lack of prose. Absent in releases before local adoption. */
  acceptablePartialEventId?: number | null;
  /** Absent in older records; null means this context has no committed narrative. */
  latestCommittedNarrativeEventId?: number | null;
  freshContextReason?: FreshContextReason;
  schemaVersion: 3;
  chainId: string;
  parentHead: string;
  status: V1PlayCallChainStatus;
  canRetry: boolean;
  eventCount: number;
  transcriptCount: number;
  completedToolCount: number;
  promptRunCount?: number;
  changedDocuments: V1PlayCallChainView["changedDocuments"];
  nextEventId: number;
  exchange: number;
  continuationDigest: string;
  lastRequestAttempt: number;
  lastFailure: string | null;
  lastFailureKind?: PlayFailureKind;
  updatedAt: number;
}

interface PersistedContextContinuation {
  narrativeOrigin?: NarrativeOrigin;
  schemaVersion: 3;
  kind: "play_context_continuation";
  chainId: string;
  nextMaterials: MaterialSelection[];
  lastRequestDigest: string | null;
}

interface PersistedTimelineHead {
  schemaVersion: 3;
  worldId: string;
  chainId: string;
  generation: string;
}

export interface PlayContextPersistenceCursor {
  eventCount: number;
  transcriptCount: number;
  completedToolCount: number;
  promptRunCount?: number;
}

export interface LoadedPlayContext {
  value: PersistedPlayCallChain;
  cursor: PlayContextPersistenceCursor;
}

interface TimelineCursor {
  generation: string;
  chainId: string | null;
  eventId: number;
  boundaryPending: boolean;
  genesisIndex: number;
}

export class FileNativePlayTimelineStore {
  readonly #legacyAttemptProjection = new Map<string, Promise<Set<number>>>();
  readonly #legacyNarrativeProjection = new Map<
    string,
    Promise<number | null>
  >();

  readonly #worldsRoot: string;

  readonly #currentHead: ((worldId: string) => Promise<string>) | undefined;

  constructor(
    dataRoot: string,
    currentHead?: (worldId: string) => Promise<string>,
  ) {
    this.#currentHead = currentHead;
    this.#worldsRoot = join(resolve(dataRoot), "worlds-file-native");
  }

  async persist(
    value: PersistedPlayCallChain,
    cursor?: PlayContextPersistenceCursor,
  ): Promise<PlayContextPersistenceCursor> {
    return this.#persistAtRuntimeRoot(
      this.#worldRuntimeRoot(value.worldId),
      value,
      cursor,
    );
  }

  /** Write a sealed context segment without making it the active timeline. */
  /** Physically remove the segments of contexts a rewind discarded. */
  async discardContexts(
    worldId: string,
    chainIds: readonly string[],
  ): Promise<void> {
    for (const chainId of chainIds) {
      assertIdentity(chainId, "Call-chain ID");
      await rm(this.#contextRoot(worldId, chainId), {
        recursive: true,
        force: true,
      });
    }
  }

  async persistDetached(
    value: PersistedPlayCallChain,
    cursor?: PlayContextPersistenceCursor,
  ): Promise<PlayContextPersistenceCursor> {
    return this.#persistAtRuntimeRoot(
      this.#worldRuntimeRoot(value.worldId),
      value,
      cursor,
      false,
    );
  }

  async persistStaged(
    targetWorldRoot: string,
    value: PersistedPlayCallChain,
    cursor?: PlayContextPersistenceCursor,
  ): Promise<PlayContextPersistenceCursor> {
    return this.#persistAtRuntimeRoot(
      join(resolve(targetWorldRoot), "runtime"),
      value,
      cursor,
    );
  }

  async cloneContextPrefixToStaging(input: {
    sourceWorldId: string;
    targetWorldRoot: string;
    source: PersistedPlayCallChainContext;
    target: PersistedPlayCallChain;
  }): Promise<PlayContextPersistenceCursor> {
    assertIdentity(input.sourceWorldId, "Source world ID");
    assertIdentity(input.source.chainId, "Source call-chain ID");
    const sourceRoot = this.#contextRoot(
      input.sourceWorldId,
      input.source.chainId,
    );
    const targetRuntime = join(resolve(input.targetWorldRoot), "runtime");
    const targetRoot = join(
      targetRuntime,
      "play-contexts",
      createHash("sha256").update(input.target.chainId).digest("hex"),
    );
    const transcriptCount = prefixLength(
      input.source.transcript,
      input.target.transcript,
    );
    const eventCount = prefixLength(input.source.events, input.target.events);
    const completedToolCount = prefixLength(
      input.source.completedTools,
      input.target.completedTools,
    );
    await this.#copyRetainedEncodings(
      input.sourceWorldId,
      input.source.chainId,
      targetRoot,
      input.target,
    );
    await Promise.all([
      cloneNumberedPrefix({
        sourceRoot,
        targetRoot,
        directory: "transcript",
        count: transcriptCount,
        immutable: true,
      }),
      cloneNumberedPrefix({
        sourceRoot,
        targetRoot,
        directory: "events",
        count: eventCount,
        immutable: false,
      }),
      cloneNumberedPrefix({
        sourceRoot,
        targetRoot,
        directory: "summaries",
        count: eventCount,
        immutable: false,
      }),
      cloneNumberedPrefix({
        sourceRoot,
        targetRoot,
        directory: "completed-tools",
        count: completedToolCount,
        immutable: true,
      }),
    ]);
    return this.persistStaged(input.targetWorldRoot, input.target, {
      transcriptCount,
      eventCount,
      completedToolCount,
    });
  }

  async #persistAtRuntimeRoot(
    runtimeRoot: string,
    value: PersistedPlayCallChain,
    cursor?: PlayContextPersistenceCursor,
    publishHead = true,
  ): Promise<PlayContextPersistenceCursor> {
    assertIdentity(value.worldId, "World ID");
    assertIdentity(value.chainId, "Call-chain ID");
    const root = join(
      runtimeRoot,
      "play-contexts",
      createHash("sha256").update(value.chainId).digest("hex"),
    );
    const index = contextIndex(value);
    const existingIndex = await readOptionalJson<unknown>(
      join(root, "index.json"),
    );
    if (existingIndex === null)
      await publishImmutableJson(join(root, "index.json"), index);
    else if (!isDeepStrictEqual(existingIndex, index))
      throw new Error("A play context identity is bound to a different index");
    const base = contextBase(value);
    const existingBase = await readOptionalJson<unknown>(
      join(root, "base.json"),
    );
    if (existingBase === null)
      await publishImmutableJson(join(root, "base.json"), base);
    else if (!isDeepStrictEqual(existingBase, base))
      throw new Error(
        "A play context identity is bound to different frozen data",
      );

    await publishImmutableJson(join(root, "reply-context.json"), {
      contextId: value.continuityContextId ?? value.chainId,
    });

    const supplied = cursor ?? emptyPersistenceCursor();
    // Recovery may replace the unresolved tail (for example, a generic crash
    // failure becomes the already-returned Provider response). Numbered files
    // beyond the new state counts are unreachable projection residue.
    const previous = {
      eventCount: Math.min(supplied.eventCount, value.events.length),
      transcriptCount: Math.min(
        supplied.transcriptCount,
        value.transcript.length,
      ),
      completedToolCount: Math.min(
        supplied.completedToolCount,
        value.completedTools.length,
      ),
    };

    const lastRequestDigest =
      value.lastRequest === null
        ? null
        : await this.#publishRequest(root, value.lastRequest);
    const continuation = {
      schemaVersion: 3,
      kind: "play_context_continuation",
      chainId: value.chainId,
      nextMaterials: structuredClone(value.nextMaterials),
      lastRequestDigest,
      ...(value.narrativeOrigin === undefined
        ? {}
        : { narrativeOrigin: structuredClone(value.narrativeOrigin) }),
    } satisfies PersistedContextContinuation;
    const continuationDigest = createHash("sha256")
      .update(JSON.stringify(continuation))
      .digest("hex");
    await publishImmutableJson(
      join(root, "continuations", `${continuationDigest}.json`),
      continuation,
    );
    for (
      let index = previous.transcriptCount;
      index < value.transcript.length;
      index += 1
    )
      await publishImmutableJson(
        join(root, "transcript", numbered(index + 1)),
        value.transcript[index],
      );

    const eventStart = previous.eventCount === 0 ? 0 : previous.eventCount - 1;
    for (let index = eventStart; index < value.events.length; index += 1) {
      const event = value.events[index]!;
      if (event.id !== index + 1)
        throw new Error("Play call-chain event IDs must be contiguous");
      await publishJson(join(root, "events", numbered(event.id)), event);
      await publishJson(
        join(root, "summaries", numbered(event.id)),
        summarizeEvent(event),
      );
    }
    for (
      let index = previous.completedToolCount;
      index < value.completedTools.length;
      index += 1
    )
      await publishImmutableJson(
        join(root, "completed-tools", numbered(index + 1)),
        value.completedTools[index],
      );
    const promptRuns = value.promptRuns ?? [];
    const promptBase = contextPromptBasis(value);
    for (
      let index = supplied.promptRunCount ?? 0;
      index < promptRuns.length;
      index += 1
    ) {
      await publishImmutableJson(
        join(root, "prompt-runs", numbered(index + 1)),
        encodePlayPromptRunRecord(
          promptRuns[index]!,
          promptRunBasisAt(promptRuns, index, promptBase),
        ),
      );
    }

    const freshContextReason = playFreshContextReason(
      value,
      value.playToolProtocolVersion,
    );
    const state: PersistedContextState = {
      schemaVersion: 3,
      chainId: value.chainId,
      parentHead: value.parentHead,
      status: value.status,
      modelProtocol: value.modelBinding?.provider ?? null,
      ...(value.lastRequest?.modelConfig?.route === undefined
        ? {}
        : { retryUsesSavedConnection: true as const }),
      canRetry: value.canRetry && !freshContextReason,
      canContinuePartial:
        freshContextReason === undefined &&
        playAssistantPrefill(value) !== null,
      ...(freshContextReason === undefined ? {} : { freshContextReason }),
      acceptablePartialEventId: freshContextReason
        ? null
        : (acceptablePlayPartial(value)?.id ?? null),
      eventCount: value.events.length,
      latestCommittedNarrativeEventId: latestCommittedPlayNarrativeId(
        value.events,
      ),
      supersededEventIds: supersededPlayEvents(value.events),
      transcriptCount: value.transcript.length,
      completedToolCount: value.completedTools.length,
      promptRunCount: promptRuns.length,
      changedDocuments: structuredClone(value.changedDocuments),
      nextEventId: value.nextEventId,
      exchange: value.exchange,
      continuationDigest,
      lastRequestAttempt: value.lastRequestAttempt,
      lastFailure: value.lastFailure,
      ...(value.lastFailureKind === undefined
        ? {}
        : { lastFailureKind: value.lastFailureKind }),
      updatedAt: value.updatedAt,
    };
    await publishJson(join(root, "state.json"), state);
    // Only after state.json names the new continuation and request do the
    // superseded ones go; a reader holding the old state retries (readContext).
    await pruneSupersededContextFiles(root, {
      continuationDigest,
      lastRequestDigest,
    });
    // v1.0.0 identifies the per-context layout by this marker.
    if (
      (await readOptionalJson<unknown>(
        join(runtimeRoot, playTimelineLayoutFile),
      )) === null
    )
      await publishJson(
        join(runtimeRoot, playTimelineLayoutFile),
        layoutMarker(),
      );
    if (publishHead)
      await publishJson(join(runtimeRoot, "play-timeline-head.json"), {
        schemaVersion: 3,
        worldId: value.worldId,
        chainId: value.chainId,
        generation: value.timelineGeneration,
      } satisfies PersistedTimelineHead);
    return {
      eventCount: value.events.length,
      transcriptCount: value.transcript.length,
      completedToolCount: value.completedTools.length,
      promptRunCount: promptRuns.length,
    };
  }

  async readCurrent(worldId: string): Promise<LoadedPlayContext | null> {
    assertIdentity(worldId, "World ID");
    const head = await this.#readTimelineHead(worldId);
    if (head === null) return null;
    const loaded = await this.readContext(worldId, head.chainId);
    if (loaded !== null && loaded.value.timelineGeneration !== head.generation)
      throw new Error("Play timeline head generation is inconsistent");
    return loaded;
  }

  /** Read only the small active context index, never its transcript or bootstrap. */
  async currentContextImportedFromArchive(worldId: string): Promise<boolean> {
    assertIdentity(worldId, "World ID");
    const head = await this.#readTimelineHead(worldId);
    if (head === null) return false;
    const index = await readJson<unknown>(
      join(this.#contextRoot(worldId, head.chainId), "index.json"),
    );
    assertContextIndex(index);
    if (
      index.worldId !== worldId ||
      index.chainId !== head.chainId ||
      index.timelineGeneration !== head.generation
    )
      throw new Error("Play context durable identity is inconsistent");
    return index.importedFromArchive === true;
  }

  async readContext(
    worldId: string,
    chainId: string,
  ): Promise<LoadedPlayContext | null> {
    assertIdentity(worldId, "World ID");
    assertIdentity(chainId, "Call-chain ID");
    // Reads take no lock. A writer prunes the superseded continuation and request
    // only after publishing the state that names their replacements, so a reader
    // that loaded the older state retries from the current one.
    for (let attempt = 1; ; attempt += 1)
      try {
        return await this.#readContextOnce(worldId, chainId);
      } catch (error: unknown) {
        if (attempt === 3 || !isNodeError(error) || error.code !== "ENOENT")
          throw error;
      }
  }

  async #readContextOnce(
    worldId: string,
    chainId: string,
  ): Promise<LoadedPlayContext | null> {
    const metadata = await this.#readContextMetadata(worldId, chainId);
    if (metadata === null) return null;
    const { index: indexValue, state: stateValue, root } = metadata;
    const [baseValue, continuationValue, transcript, events, completedTools] =
      await Promise.all([
        readJson<unknown>(join(root, "base.json")),
        readJson<unknown>(
          join(root, "continuations", `${stateValue.continuationDigest}.json`),
        ),
        readNumbered<ModelHostAppendItem>(
          join(root, "transcript"),
          stateValue.transcriptCount,
        ),
        readNumberedValidated<V1PlayCallChainEvent>(
          join(root, "events"),
          stateValue.eventCount,
          assertPlayEvent,
        ),
        readNumbered<PersistedCompletedToolCall>(
          join(root, "completed-tools"),
          stateValue.completedToolCount,
        ),
      ]);
    assertContextBase(baseValue);
    assertContextContinuation(continuationValue);
    const promptRuns = await readPromptRuns(
      join(root, "prompt-runs"),
      stateValue.promptRunCount ?? 0,
      contextPromptBasis({ ...baseValue, playPreset: indexValue.playPreset }),
    );
    if (
      baseValue.worldId !== worldId ||
      baseValue.chainId !== chainId ||
      continuationValue.chainId !== chainId ||
      createHash("sha256")
        .update(JSON.stringify(continuationValue))
        .digest("hex") !== stateValue.continuationDigest
    )
      throw new Error("Play context durable identity is inconsistent");
    let lastRequest: ModelHostExchange | null = null;
    if (continuationValue.lastRequestDigest !== null) {
      const requestPath = join(
        root,
        "requests",
        `${continuationValue.lastRequestDigest}.json`,
      );
      try {
        lastRequest = await readJson<ModelHostExchange>(requestPath);
      } catch (error: unknown) {
        if (
          (stateValue.status !== "interrupted" &&
            stateValue.freshContextReason !== playToolProtocolChanged) ||
          !isNodeError(error) ||
          error.code !== "ENOENT"
        )
          throw error;
        // Retry the outer read when a concurrent writer has superseded this snapshot.
        const latestState = await readJson<PersistedContextState>(
          join(root, "state.json"),
        );
        if (latestState.continuationDigest !== stateValue.continuationDigest)
          throw error;
      }
      if (
        lastRequest !== null &&
        (!isRecord(lastRequest) ||
          contextDigest(lastRequest) !== continuationValue.lastRequestDigest)
      ) {
        throw new Error(
          "Frozen play request does not match its durable identity",
        );
      }
    }
    const value: PersistedPlayCallChain = {
      schemaVersion: 3,
      kind: "play_call_chain",
      worldId,
      chainId,
      previousChainId: indexValue.previousChainId,
      timelineGeneration: indexValue.timelineGeneration,
      ...(indexValue.importedFromArchive ? { importedFromArchive: true } : {}),
      ...(indexValue.playToolProtocolVersion === undefined
        ? {}
        : { playToolProtocolVersion: indexValue.playToolProtocolVersion }),
      ...(baseValue.continuityContextId === undefined
        ? {}
        : { continuityContextId: baseValue.continuityContextId }),
      ...(baseValue.presetFiles === undefined
        ? {}
        : { presetFiles: structuredClone(baseValue.presetFiles) }),
      baselineHead: baseValue.baselineHead,
      parentHead: stateValue.parentHead,
      ...(baseValue.baselineHistoryLength === undefined
        ? {}
        : { baselineHistoryLength: baseValue.baselineHistoryLength }),
      ...(baseValue.derivedFrom === undefined
        ? {}
        : { derivedFrom: structuredClone(baseValue.derivedFrom) }),
      ...(baseValue.branchedBeforePlayer === undefined
        ? {}
        : {
            branchedBeforePlayer: structuredClone(
              baseValue.branchedBeforePlayer,
            ),
          }),
      playPreset: structuredClone(indexValue.playPreset),
      ...(baseValue.followups === undefined
        ? {}
        : { followups: structuredClone(baseValue.followups) }),
      ...(baseValue.playPresetScriptsEnabled === undefined
        ? {}
        : { playPresetScriptsEnabled: baseValue.playPresetScriptsEnabled }),
      ...(baseValue.modelBinding === undefined
        ? {}
        : { modelBinding: structuredClone(baseValue.modelBinding) }),
      status: stateValue.status,
      canRetry: stateValue.canRetry && lastRequest !== null,
      ...(stateValue.freshContextReason
        ? { freshContextReason: stateValue.freshContextReason }
        : {}),
      bootstrap: structuredClone(baseValue.bootstrap),
      tools: structuredClone(baseValue.tools),
      transcript,
      events,
      completedTools,
      promptRuns,
      changedDocuments: structuredClone(stateValue.changedDocuments),
      nextMaterials: structuredClone(continuationValue.nextMaterials),
      ...(continuationValue.narrativeOrigin === undefined
        ? {}
        : {
            narrativeOrigin: structuredClone(continuationValue.narrativeOrigin),
          }),
      nextEventId: stateValue.nextEventId,
      exchange: stateValue.exchange,
      lastRequest,
      lastRequestAttempt: stateValue.lastRequestAttempt,
      lastFailure: stateValue.lastFailure,
      ...(stateValue.lastFailureKind === undefined
        ? {}
        : { lastFailureKind: stateValue.lastFailureKind }),
      updatedAt: stateValue.updatedAt,
    };
    return {
      value,
      cursor: {
        eventCount: stateValue.eventCount,
        transcriptCount: stateValue.transcriptCount,
        completedToolCount: stateValue.completedToolCount,
        promptRunCount: stateValue.promptRunCount ?? 0,
      },
    };
  }

  /**
   * The first dispatched request encoding is diagnostic evidence, not Authority.
   * A context keeps only the encodings of its two latest exchanges, which are
   * what the AI-reading diagnostics compare.
   */
  async recordInitialEncoding(
    worldId: string,
    chainId: string,
    encoding: ModelHostWireRequest,
    exchange = 1,
  ): Promise<void> {
    const root = this.#contextRoot(worldId, chainId);
    await publishImmutableJson(
      join(root, encodingFileName(exchange)),
      encoding,
    );
    await pruneEncodings(root);
  }

  async readInitialEncoding(
    worldId: string,
    chainId: string,
    exchange = 1,
  ): Promise<ModelHostWireRequest | null> {
    const root = this.#contextRoot(worldId, chainId);
    if (!(await retainedEncodingExchanges(root)).includes(exchange))
      return null;
    const value = await readOptionalJson<unknown>(
      join(root, encodingFileName(exchange)),
    );
    if (value === null) return null;
    if (
      isRecord(value) &&
      value.provider === "google_interactions" &&
      !isSafeGoogleWireRequest(value)
    )
      return null;
    if (
      !isRecord(value) ||
      value.method !== "POST" ||
      ![
        "chat_completions",
        "openai_responses",
        "anthropic_messages",
        "google_interactions",
      ].includes(String(value.provider)) ||
      !isRecord(value.body) ||
      typeof value.endpointPath !== "string" ||
      !Array.isArray(value.headerNames) ||
      !value.headerNames.every((name: unknown) => typeof name === "string")
    )
      throw new Error("Initial request encoding has an invalid shape");
    const wire = value as unknown as ModelHostWireRequest;
    return wire.provider === "google_interactions"
      ? readGoogleHops(
          join(root, "google-hops", String(exchange)),
          "main",
          wire,
        )
      : wire;
  }

  async recordGoogleHop(
    worldId: string,
    chainId: string,
    runExchange: number,
    hop: GoogleHopEvidence,
    followupId?: string,
  ): Promise<void> {
    const root = this.#contextRoot(worldId, chainId);
    await writeGoogleHop(
      join(root, "google-hops", String(runExchange)),
      followupId === undefined ? "main" : `followup:${followupId}`,
      hop,
      async () => (await retainedEncodingExchanges(root)).includes(runExchange),
    );
  }

  async copyRetainedEncodings(
    worldId: string,
    sourceChainId: string,
    target: PersistedPlayCallChain,
  ): Promise<void> {
    await this.#copyRetainedEncodings(
      worldId,
      sourceChainId,
      this.#contextRoot(worldId, target.chainId),
      target,
    );
  }

  async #copyRetainedEncodings(
    worldId: string,
    sourceChainId: string,
    targetRoot: string,
    target: PersistedPlayCallChain,
  ): Promise<void> {
    const sourceRoot = this.#contextRoot(worldId, sourceChainId);
    for (const event of target.events) {
      if (event.kind !== "assistant" && event.kind !== "followup") continue;
      try {
        const evidence = await readOptionalJson<unknown>(
          join(sourceRoot, "request-contexts", numbered(event.id)),
        );
        if (
          validRequestContextEvidence(evidence) &&
          (event.kind === "followup" ||
            (evidence.exchange === event.exchange &&
              evidence.attempt === event.attempt)) &&
          evidence.transcriptCount <= target.transcript.length &&
          contextDigest(
            target.transcript.slice(0, evidence.transcriptCount),
          ) === evidence.transcriptDigest
        )
          await publishImmutableJson(
            join(targetRoot, "request-contexts", numbered(event.id)),
            evidence,
          );
      } catch {
        /* Optional diagnostics must not prevent a fork. */
      }
    }
    const retainedResponses = new Set(
      target.events.flatMap((event) =>
        event.kind === "assistant"
          ? [`${event.exchange}:${event.attempt}`]
          : [],
      ),
    );
    const targetFollowups = new Map(
      target.events.flatMap((event) =>
        event.kind === "followup" && event.requestPreviewExchange !== undefined
          ? [
              [
                followupEncodingFileName(
                  event.requestPreviewExchange,
                  event.followupId,
                ),
                event.followupId,
              ] as const,
            ]
          : [],
      ),
    );
    for (const exchange of (await retainedEncodingExchanges(sourceRoot)).filter(
      (value) => value <= target.exchange,
    )) {
      const encoding = await this.readInitialEncoding(
        worldId,
        sourceChainId,
        exchange,
      ).catch(() => null);
      if (encoding === null) continue;
      if (encoding.googleHops !== undefined)
        encoding.googleHops = encoding.googleHops.filter((hop) =>
          retainedResponses.has(`${hop.exchange}:${hop.attempt}`),
        );
      await publishImmutableJson(
        join(targetRoot, encodingFileName(exchange)),
        encoding,
      );
      for (const name of await followupEncodingNames(sourceRoot, exchange)) {
        const followupId = targetFollowups.get(name);
        if (followupId === undefined) continue;
        try {
          const value = await this.readFollowupEncoding(
            worldId,
            sourceChainId,
            exchange,
            followupId,
          );
          if (safeFollowupEncoding(value))
            await publishImmutableJson(join(targetRoot, name), value);
        } catch {
          // A single optional diagnostic must not prevent other evidence or a fork.
        }
      }
    }
  }

  async recordFollowupEncoding(
    worldId: string,
    chainId: string,
    exchange: number,
    requestId: string,
    encoding: ModelHostWireRequest,
  ): Promise<boolean> {
    const root = this.#contextRoot(worldId, chainId);
    // The main encoding owns the bounded run slot; never create an orphan slot.
    if (
      !(await retainedEncodingExchanges(root)).includes(exchange) ||
      !safeFollowupEncoding(encoding)
    )
      return false;
    await publishImmutableJson(
      join(root, followupEncodingFileName(exchange, requestId)),
      encoding,
    );
    await pruneEncodings(root);
    return true;
  }

  async readFollowupEncoding(
    worldId: string,
    chainId: string,
    exchange: number,
    requestId: string,
  ): Promise<ModelHostWireRequest | null> {
    const root = this.#contextRoot(worldId, chainId);
    if (!(await retainedEncodingExchanges(root)).includes(exchange))
      return null;
    const value = await readOptionalJson<unknown>(
      join(root, followupEncodingFileName(exchange, requestId)),
    );
    if (value === null) return null;
    if (!safeFollowupEncoding(value))
      throw new Error("Follow-up request encoding has an invalid shape");
    return readGoogleHops(
      join(root, "google-hops", String(exchange)),
      `followup:${requestId}`,
      value,
    );
  }

  async readAllContexts(
    worldId: string,
  ): Promise<PersistedPlayCallChainContext[]> {
    const current = await this.readCurrent(worldId);
    if (current === null) return [];
    const reverse: PersistedPlayCallChainContext[] = [current.value];
    let previous = current.value.previousChainId;
    while (previous !== null) {
      const loaded = await this.readContext(worldId, previous);
      if (loaded === null)
        throw new Error("Play timeline points to a missing context");
      reverse.push(loaded.value);
      previous = loaded.value.previousChainId;
    }
    return reverse.reverse();
  }

  /**
   * The timeline's context IDs, oldest first, and its generation, read from the
   * small context indexes only, never their transcripts or prompt runs.
   */
  async readTimelineOutline(
    worldId: string,
  ): Promise<{ generation: string; chainIds: string[] } | null> {
    assertIdentity(worldId, "World ID");
    const head = await this.#readTimelineHead(worldId);
    if (head === null) return null;
    const reverse: string[] = [];
    let chainId: string | null = head.chainId;
    while (chainId !== null) {
      const metadata = await this.#readContextMetadata(worldId, chainId);
      if (metadata === null)
        throw new Error("Play timeline points to a missing context");
      reverse.push(chainId);
      chainId = metadata.index.previousChainId;
    }
    return { generation: head.generation, chainIds: reverse.reverse() };
  }

  /** Resolve only requested reply summaries; decoration reads never load Provider transcripts. */
  async resolveReplies(
    worldId: string,
    targets: readonly { contextId: string; eventId: number; head: string }[],
  ): Promise<
    { contextId: string; eventId: number; head: string; chainId: string }[]
  > {
    if (targets.length === 0) return [];
    const result: {
      contextId: string;
      eventId: number;
      head: string;
      chainId: string;
    }[] = [];
    let chainId = (await this.#readTimelineHead(worldId))?.chainId ?? null;
    while (chainId !== null) {
      const metadata = await this.#readContextMetadata(worldId, chainId);
      if (metadata === null)
        throw new Error("Play timeline points to a missing context");
      const identity = await readOptionalJson<unknown>(
        join(metadata.root, "reply-context.json"),
      );
      if (
        identity !== null &&
        (!isRecord(identity) || typeof identity.contextId !== "string")
      )
        throw new Error("Play reply context identity is invalid");
      const contextId =
        identity === null
          ? null
          : (identity as { contextId: string }).contextId;
      for (const target of targets.filter(
        (item) =>
          item.contextId === contextId &&
          item.eventId <= metadata.state.eventCount,
      )) {
        const event = await readJson<unknown>(
          join(metadata.root, "summaries", numbered(target.eventId)),
        );
        assertTimelineEventSummary(event);
        if (
          event.id === target.eventId &&
          event.kind === "assistant" &&
          event.committedHead === target.head
        )
          result.push({ ...target, chainId });
      }
      if (
        targets.every((target) =>
          result.some(
            (item) =>
              item.contextId === target.contextId &&
              item.eventId === target.eventId &&
              item.head === target.head,
          ),
        )
      )
        break;
      chainId = metadata.index.previousChainId;
    }
    return result;
  }

  async #superseded(
    worldId: string,
    chainId: string,
    state: PersistedContextState,
  ): Promise<Set<number>> {
    if (state.supersededEventIds !== undefined)
      return new Set(state.supersededEventIds);
    const key = JSON.stringify([
      worldId,
      chainId,
      state.eventCount,
      state.updatedAt,
      state.continuationDigest,
    ]);
    const cached = this.#legacyAttemptProjection.get(key);
    if (cached !== undefined) return cached;
    const read = async () => {
      const summaries: V1PlayTimelineEventSummary[] = [];
      for (let offset = 0; offset < state.eventCount; offset += 16) {
        summaries.push(
          ...(await Promise.all(
            Array.from(
              { length: Math.min(16, state.eventCount - offset) },
              async (_, index) => {
                const value = await readJson<unknown>(
                  join(
                    this.#contextRoot(worldId, chainId),
                    "summaries",
                    numbered(offset + index + 1),
                  ),
                );
                assertTimelineEventSummary(value);
                return value;
              },
            ),
          )),
        );
      }
      return new Set(supersededPlayEvents(summaries));
    };
    const pending = read().catch((error: unknown) => {
      this.#legacyAttemptProjection.delete(key);
      throw error;
    });
    this.#legacyAttemptProjection.set(key, pending);
    while (this.#legacyAttemptProjection.size > 16)
      this.#legacyAttemptProjection.delete(
        this.#legacyAttemptProjection.keys().next().value!,
      );
    return pending;
  }

  #latestCommittedNarrativeId(
    root: string,
    state: PersistedContextState,
  ): Promise<number | null> {
    if (state.latestCommittedNarrativeEventId !== undefined)
      return Promise.resolve(state.latestCommittedNarrativeEventId);
    const key = JSON.stringify([
      root,
      state.eventCount,
      state.parentHead,
      state.updatedAt,
      state.continuationDigest,
    ]);
    const cached = this.#legacyNarrativeProjection.get(key);
    if (cached !== undefined) return cached;
    // A page can start in the middle of a sealed context. Find the latest
    // narrative once per legacy snapshot rather than inferring from that page.
    const find = async () => {
      for (let last = state.eventCount; last > 0; last -= 16) {
        const events = await Promise.all(
          Array.from({ length: Math.min(16, last) }, (_, index) =>
            readTimelineEventSummary(root, last - index),
          ),
        );
        const narrative = events.find(isCommittedPlayNarrative);
        if (narrative !== undefined) return narrative.id;
      }
      return null;
    };
    const pending = find().catch((error: unknown) => {
      this.#legacyNarrativeProjection.delete(key);
      throw error;
    });
    this.#legacyNarrativeProjection.set(key, pending);
    while (this.#legacyNarrativeProjection.size > 16)
      this.#legacyNarrativeProjection.delete(
        this.#legacyNarrativeProjection.keys().next().value!,
      );
    return pending;
  }

  async readPage(
    worldId: string,
    limit: number,
    cursor?: string,
  ): Promise<V1PlayTimelinePage> {
    assertIdentity(worldId, "World ID");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new TypeError("Play timeline page limit must be between 1 and 100");
    const head = await this.#readTimelineHead(worldId);
    const generation = head?.generation ?? `genesis:${worldId}`;
    let pointer =
      cursor === undefined
        ? await this.#initialCursor(worldId, generation, head?.chainId ?? null)
        : decodeCursor(cursor);
    if (pointer.generation !== generation)
      throw new Error(
        "Play timeline cursor belongs to a different timeline revision",
      );
    const reverse: V1PlayTimelineItem[] = [];
    const suppressed = new Map<string, Set<number>>();
    const metadata = new Map<
      string,
      {
        root: string;
        index: PersistedContextIndex;
        state: PersistedContextState;
      } | null
    >();
    const readMetadata = async (chainId: string) => {
      if (metadata.has(chainId)) return metadata.get(chainId) ?? null;
      const loaded = await this.#readContextMetadata(worldId, chainId);
      metadata.set(chainId, loaded);
      if (loaded !== null)
        suppressed.set(
          chainId,
          await this.#superseded(worldId, chainId, loaded.state),
        );
      return loaded;
    };
    while (reverse.length < limit && pointer.chainId !== null) {
      const context = await readMetadata(pointer.chainId);
      if (context === null)
        throw new Error("Play timeline cursor points to a missing context");
      if (pointer.eventId > 0) {
        if (suppressed.get(pointer.chainId)?.has(pointer.eventId)) {
          pointer = { ...pointer, eventId: pointer.eventId - 1 };
          continue;
        }
        const summary = await readTimelineEventSummary(
          context.root,
          pointer.eventId,
        );
        const protocolChanged = playToolProtocolIsIncompatible(
          context.index.playToolProtocolVersion,
        );
        const event = publicAttempt(projectLegacyModelBindingFailure(summary));
        reverse.push({
          kind: "event",
          chainId: pointer.chainId,
          current: pointer.chainId === head?.chainId,
          ...(context.index.importedFromArchive || protocolChanged
            ? { requiresFreshContext: true }
            : {}),
          ...(protocolChanged
            ? { freshContextReason: playToolProtocolChanged }
            : {}),
          event:
            protocolChanged &&
            event.kind === "player" &&
            event.committedHead !== undefined &&
            sealedPlayerRevisionRequiresChangedText(
              event,
              await this.#latestCommittedNarrativeId(
                context.root,
                context.state,
              ),
            )
              ? { ...event, requireChangedPlayerText: true }
              : protocolChanged &&
                  event.kind === "assistant" &&
                  event.status === "streaming"
                ? { ...event, status: "interrupted" }
                : event,
        });
        pointer = { ...pointer, eventId: pointer.eventId - 1 };
        continue;
      }
      if (pointer.boundaryPending) {
        reverse.push({
          kind: "context_boundary",
          chainId: pointer.chainId,
          playPreset: structuredClone(context.index.playPreset),
          changedDocuments: structuredClone(context.state.changedDocuments),
          current: pointer.chainId === head?.chainId,
        });
        pointer = { ...pointer, boundaryPending: false };
        continue;
      }
      if (context.index.previousChainId !== null) {
        const previous = await readMetadata(context.index.previousChainId);
        if (previous === null)
          throw new Error("Play timeline points to a missing previous context");
        pointer = {
          ...pointer,
          chainId: context.index.previousChainId,
          eventId: previous.state.eventCount,
          boundaryPending: true,
        };
      } else {
        pointer = { ...pointer, chainId: null };
      }
    }
    if (
      reverse.length < limit &&
      pointer.chainId === null &&
      pointer.genesisIndex >= 0
    ) {
      const genesis = await this.#readGenesisMessages(worldId);
      while (reverse.length < limit && pointer.genesisIndex >= 0) {
        const message = genesis[pointer.genesisIndex];
        if (message === undefined)
          throw new Error("Play timeline genesis cursor is invalid");
        reverse.push({ kind: "genesis", ...structuredClone(message) });
        pointer = { ...pointer, genesisIndex: pointer.genesisIndex - 1 };
      }
    }
    const active =
      head === null
        ? null
        : (metadata.get(head.chainId) ??
          (await this.#readContextMetadata(worldId, head.chainId)));
    let activeModelProtocol = active?.state.modelProtocol;
    if (active !== null && activeModelProtocol === undefined) {
      // Released contexts only recorded the binding in their frozen base.
      const base = await readOptionalJson<unknown>(
        join(active.root, "base.json"),
      ).catch(() => null);
      if (isRecord(base) && validModelHostBinding(base.modelBinding))
        activeModelProtocol = base.modelBinding.provider;
    }
    let activeFreshContextReason = active?.state.freshContextReason;
    if (
      activeFreshContextReason !== playToolProtocolChanged &&
      active?.state.status === "interrupted" &&
      this.#currentHead &&
      active.state.parentHead !== (await this.#currentHead(worldId))
    )
      activeFreshContextReason = "world_changed";
    return {
      worldId,
      generation,
      activeChainId: head?.chainId ?? null,
      activeStatus:
        activeFreshContextReason === playToolProtocolChanged &&
        active?.state.status === "running"
          ? "interrupted"
          : (active?.state.status ?? null),
      ...(active === null ? {} : { activeParentHead: active.state.parentHead }),
      ...(activeModelProtocol == null ? {} : { activeModelProtocol }),
      ...(active?.state.retryUsesSavedConnection
        ? { activeRetryUsesSavedConnection: true as const }
        : {}),
      activeCanRetry:
        !activeFreshContextReason && (active?.state.canRetry ?? false),
      activeCanContinuePartial:
        !activeFreshContextReason &&
        (active?.state.canContinuePartial ?? false),
      ...(!activeFreshContextReason &&
      active?.state.acceptablePartialEventId != null
        ? {
            activeAcceptablePartialEventId:
              active.state.acceptablePartialEventId,
          }
        : {}),
      ...(activeFreshContextReason ? { activeFreshContextReason } : {}),
      activeLastFailure: active?.state.lastFailure ?? null,
      ...(active?.state.lastFailureKind === undefined
        ? {}
        : { activeLastFailureKind: active.state.lastFailureKind }),
      items: reverse.reverse(),
      supersededEvents: [...suppressed].map(([chainId, eventIds]) => ({
        chainId,
        eventIds: [...eventIds],
      })),
      nextCursor:
        pointer.chainId === null && pointer.genesisIndex < 0
          ? null
          : encodeCursor(pointer),
    };
  }

  async recordRequestContext(
    worldId: string,
    chainId: string,
    eventId: number,
    request: ModelHostExchange,
    transcript: ModelHostAppendItem[],
    attempt: number,
    includeFollowupPrompt = false,
  ): Promise<void> {
    const evidence = captureRequestContext(
      request,
      transcript,
      attempt,
      includeFollowupPrompt,
    );
    if (evidence !== null)
      await publishImmutableJson(
        join(
          this.#contextRoot(worldId, chainId),
          "request-contexts",
          numbered(eventId),
        ),
        evidence,
      );
  }

  async #contextIsReachable(
    worldId: string,
    chainId: string,
  ): Promise<boolean> {
    let current = (await this.#readTimelineHead(worldId))?.chainId ?? null;
    const visited = new Set<string>();
    while (current !== null && !visited.has(current)) {
      if (current === chainId) return true;
      visited.add(current);
      current =
        (await this.#readContextMetadata(worldId, current))?.index
          .previousChainId ?? null;
    }
    return false;
  }

  async readRequestContext(
    worldId: string,
    chainId: string,
    eventId: number,
  ): Promise<PlayRequestContext> {
    const unavailable: PlayRequestContext = {
      status: "unavailable",
      messages: [],
    };
    assertIdentity(worldId, "World ID");
    assertIdentity(chainId, "Call-chain ID");
    if (!(await this.#contextIsReachable(worldId, chainId))) return unavailable;
    const event = await this.readDetail(worldId, chainId, eventId).catch(
      () => null,
    );
    if (event?.kind !== "assistant" && event?.kind !== "followup")
      return unavailable;
    const context = (await this.readContext(worldId, chainId))?.value;
    if (context === undefined) return unavailable;
    const run =
      context.promptRuns?.findLast((run) => run.firstEventId <= eventId) ??
      context;
    const finish = async (
      result: PlayRequestContext,
    ): Promise<PlayRequestContext> => {
      const metadata = await this.#readContextMetadata(worldId, chainId);
      return metadata !== null &&
        metadata.state.eventCount >= eventId &&
        !(await this.#superseded(worldId, chainId, metadata.state)).has(
          eventId,
        ) &&
        (await this.#contextIsReachable(worldId, chainId))
        ? result
        : unavailable;
    };
    const incomplete: PlayRequestContext = {
      status: "incomplete",
      messages: projectRequestContext(run.bootstrap, []),
    };
    const evidence = await readOptionalJson<unknown>(
      join(
        this.#contextRoot(worldId, chainId),
        "request-contexts",
        numbered(eventId),
      ),
    ).catch(() => null);
    if (!validRequestContextEvidence(evidence)) {
      const request = context.lastRequest;
      if (
        event.kind === "assistant" &&
        request !== null &&
        request.exchange === event.exchange &&
        context.lastRequestAttempt === event.attempt
      )
        return finish({
          status: "available",
          messages: projectRequestContext(
            request.bootstrap,
            request.appended,
            request.toolUniverse ?? request.tools,
            continuationMessage(request.assistantPrefill),
          ),
        });
      return finish(incomplete);
    }
    if (
      (event.kind === "assistant" &&
        (evidence.exchange !== event.exchange ||
          evidence.attempt !== event.attempt)) ||
      evidence.transcriptCount > context.transcript.length
    )
      return finish(incomplete);
    const bootstrap = run.bootstrap;
    const prefix = context.transcript.slice(0, evidence.transcriptCount);
    const followup =
      event.kind === "followup"
        ? run.followups?.find(({ id }) => id === event.followupId)
        : undefined;
    if (
      event.kind === "followup" &&
      (followup === undefined ||
        contextDigest(followup.logicalMessages) !==
          evidence.followupPromptDigest)
    )
      return finish(incomplete);
    const tools =
      followup !== undefined &&
      !followup.allowedTools.every((name) =>
        bootstrap.toolUniverse.some((tool) => tool.name === name),
      )
        ? followup.tools
        : bootstrap.toolUniverse;
    if (
      (evidence.logicalBootstrapDigest === undefined
        ? contextDigest(bootstrap) !== evidence.bootstrapDigest
        : logicalBootstrapDigest(bootstrap) !==
          evidence.logicalBootstrapDigest) ||
      contextDigest(tools) !== evidence.toolsDigest ||
      contextDigest(prefix) !== evidence.transcriptDigest
    )
      return finish(incomplete);
    return finish({
      status: "available",
      messages: projectRequestContext(
        bootstrap,
        [
          ...prefix,
          ...evidence.suffix,
          ...(followup === undefined
            ? []
            : [
                {
                  kind: "prompt_delta" as const,
                  logicalMessages: followup.logicalMessages,
                },
              ]),
        ],
        tools,
        evidence.continuation,
      ),
    });
  }

  async readDetail(
    worldId: string,
    chainId: string,
    eventId: number,
  ): Promise<V1PlayCallChainEvent> {
    assertIdentity(worldId, "World ID");
    assertIdentity(chainId, "Call-chain ID");
    if (!Number.isSafeInteger(eventId) || eventId < 1)
      throw new TypeError("Play timeline event ID is invalid");
    const metadata = await this.#readContextMetadata(worldId, chainId);
    if (metadata === null || eventId > metadata.state.eventCount)
      throw new Error("Play timeline event is outside the current context");
    if ((await this.#superseded(worldId, chainId, metadata.state)).has(eventId))
      throw new Error("The model attempt has been superseded");
    const event = await readJson<unknown>(
      join(this.#contextRoot(worldId, chainId), "events", numbered(eventId)),
    );
    assertPlayEvent(event);
    if (event.id !== eventId)
      throw new Error("Play timeline event identity is inconsistent");
    if (event.kind === "followup") {
      const wireRequest =
        event.requestPreviewExchange === undefined ||
        event.requestPreviewStatus === undefined
          ? null
          : await this.readFollowupEncoding(
              worldId,
              chainId,
              event.requestPreviewExchange,
              event.followupId,
            ).catch(() => null);
      return {
        ...publicAttempt(event),
        requestPreview:
          wireRequest === null || event.requestPreviewStatus === undefined
            ? { status: "unavailable" }
            : { status: event.requestPreviewStatus, wireRequest },
      };
    }
    return publicAttempt(projectLegacyModelBindingFailure(event));
  }

  newGeneration(): string {
    return `timeline:${randomUUID()}`;
  }

  #worldRuntimeRoot(worldId: string): string {
    return join(this.#worldsRoot, worldId, "runtime");
  }

  #contextRoot(worldId: string, chainId: string): string {
    return join(
      this.#worldRuntimeRoot(worldId),
      "play-contexts",
      createHash("sha256").update(chainId).digest("hex"),
    );
  }

  #timelineHeadPath(worldId: string): string {
    return join(this.#worldRuntimeRoot(worldId), "play-timeline-head.json");
  }

  async #readTimelineHead(
    worldId: string,
  ): Promise<PersistedTimelineHead | null> {
    const value = await readOptionalJson<unknown>(
      this.#timelineHeadPath(worldId),
    );
    if (value === null) return null;
    assertTimelineHead(value);
    if (value.worldId !== worldId)
      throw new Error("Play timeline head belongs to a different world");
    assertIdentity(value.chainId, "Call-chain ID");
    return value;
  }

  /** The context's frozen request lives in the context: forks copy the one they keep. */
  async #publishRequest(
    contextRoot: string,
    request: ModelHostExchange,
  ): Promise<string> {
    const digest = createHash("sha256")
      .update(JSON.stringify(request))
      .digest("hex");
    await publishImmutableJson(
      join(contextRoot, "requests", `${digest}.json`),
      request,
    );
    return digest;
  }

  async #initialCursor(
    worldId: string,
    generation: string,
    chainId: string | null,
  ): Promise<TimelineCursor> {
    const genesis = await this.#readGenesisMessages(worldId);
    if (chainId === null)
      return {
        generation,
        chainId: null,
        eventId: 0,
        boundaryPending: false,
        genesisIndex: genesis.length - 1,
      };
    const current = await this.#readContextMetadata(worldId, chainId);
    if (current === null)
      throw new Error("Play timeline head points to a missing context");
    if (current.index.timelineGeneration !== generation)
      throw new Error("Play timeline head generation is inconsistent");
    return {
      generation,
      chainId,
      eventId: current.state.eventCount,
      boundaryPending: true,
      genesisIndex: genesis.length - 1,
    };
  }

  async #readGenesisMessages(
    worldId: string,
  ): Promise<
    { messageId: string; role: "player" | "narrator"; exactText: string }[]
  > {
    const value = await readJson<unknown>(
      join(this.#worldRuntimeRoot(worldId), "play-genesis-timeline.json"),
    );
    if (
      !isRecord(value) ||
      value.schemaVersion !== 1 ||
      value.worldId !== worldId ||
      !Array.isArray(value.history) ||
      !value.history.every(
        (message) =>
          isRecord(message) &&
          typeof message.messageId === "string" &&
          (message.role === "player" || message.role === "narrator") &&
          typeof message.exactText === "string",
      )
    )
      throw new Error("World genesis timeline projection is invalid");
    return structuredClone(value.history) as {
      messageId: string;
      role: "player" | "narrator";
      exactText: string;
    }[];
  }

  async #readContextMetadata(
    worldId: string,
    chainId: string,
  ): Promise<{
    root: string;
    index: PersistedContextIndex;
    state: PersistedContextState;
  } | null> {
    const root = this.#contextRoot(worldId, chainId);
    const [indexValue, stateValue] = await Promise.all([
      readOptionalJson<unknown>(join(root, "index.json")),
      readOptionalJson<unknown>(join(root, "state.json")),
    ]);
    if (indexValue === null && stateValue === null) return null;
    assertContextIndex(indexValue);
    assertContextState(stateValue);
    if (
      indexValue.worldId !== worldId ||
      indexValue.chainId !== chainId ||
      stateValue.chainId !== chainId
    )
      throw new Error("Play context durable identity is inconsistent");
    if (playToolProtocolIsIncompatible(indexValue.playToolProtocolVersion)) {
      // This is a read-only projection, not a migration or an old retry.
      stateValue.freshContextReason = playToolProtocolChanged;
      stateValue.canRetry = false;
      stateValue.canContinuePartial = false;
      stateValue.acceptablePartialEventId = null;
      return { root, index: indexValue, state: stateValue };
    }
    // Older releases disallowed retry after a player cancellation. The tail
    // cancellation and interrupted assistant prove this was a dispatch ending,
    // not a settlement failure. Validate the frozen request before exposing it.
    if (
      !indexValue.importedFromArchive &&
      stateValue.status === "interrupted" &&
      !stateValue.canRetry &&
      stateValue.eventCount >= 2
    ) {
      try {
        const [tail, previous] = await Promise.all([
          readJson<unknown>(
            join(root, "events", numbered(stateValue.eventCount)),
          ),
          readJson<unknown>(
            join(root, "events", numbered(stateValue.eventCount - 1)),
          ),
        ]);
        assertPlayEvent(tail);
        assertPlayEvent(previous);
        if (
          tail.kind === "cancellation" &&
          previous.kind === "assistant" &&
          previous.status === "interrupted"
        ) {
          const [base, continuation] = await Promise.all([
            readJson<unknown>(join(root, "base.json")),
            readJson<unknown>(
              join(
                root,
                "continuations",
                `${stateValue.continuationDigest}.json`,
              ),
            ),
          ]);
          assertContextBase(base);
          assertContextContinuation(continuation);
          if (
            base.worldId === worldId &&
            base.chainId === chainId &&
            continuation.chainId === chainId &&
            continuation.lastRequestDigest !== null &&
            createHash("sha256")
              .update(JSON.stringify(continuation))
              .digest("hex") === stateValue.continuationDigest
          ) {
            const request = await readJson<ModelHostExchange>(
              join(root, "requests", `${continuation.lastRequestDigest}.json`),
            );
            const provider =
              request.modelConfig?.provider ?? base.modelBinding?.provider;
            if (
              provider !== undefined &&
              provider !== "google_interactions" &&
              Array.isArray(request.appended) &&
              // The legacy record carries no codec-validation receipt. Only
              // requests without native assistant fragments can be proven safe.
              request.appended.every((item) => item.kind !== "assistant") &&
              createHash("sha256")
                .update(JSON.stringify(request))
                .digest("hex") === continuation.lastRequestDigest
            )
              stateValue.canRetry = true;
          }
        }
      } catch {
        // Missing or damaged legacy evidence never grants retry or breaks metadata reads.
      }
    }
    // Old versions persisted a configuration preflight failure as a terminal
    // context failure. Recover only the disposition proven by its event prefix.
    // Archive contexts and genuine provider failures retain their restrictions.
    if (
      !indexValue.importedFromArchive &&
      stateValue.status === "interrupted" &&
      stateValue.lastFailure === legacyModelBindingFailure &&
      (stateValue.lastFailureKind === undefined ||
        stateValue.lastFailureKind === "context_unavailable")
    ) {
      for (let id = stateValue.eventCount; id > 0; id -= 1) {
        const event = await readJson<unknown>(
          join(root, "events", numbered(id)),
        );
        assertPlayEvent(event);
        if (
          event.kind === "followup" ||
          (event.kind === "failure" &&
            event.message === legacyModelBindingFailure)
        )
          continue;
        if (
          event.kind === "assistant" &&
          event.status === "completed" &&
          event.responseKind === "narrative" &&
          event.continuation === "available" &&
          event.committedHead === stateValue.parentHead
        ) {
          stateValue.status = "ready";
          stateValue.canRetry = false;
          stateValue.lastFailure = null;
          delete stateValue.lastFailureKind;
        } else if (event.kind === "failure") {
          stateValue.canRetry = event.failureKind === "retryable";
          stateValue.lastFailure = event.message;
          if (event.failureKind === undefined)
            delete stateValue.lastFailureKind;
          else stateValue.lastFailureKind = event.failureKind;
        }
        break;
      }
    }
    if (stateValue.status === "interrupted") {
      const continuation = await readOptionalJson<unknown>(
        join(root, "continuations", `${stateValue.continuationDigest}.json`),
      );
      if (continuation !== null) {
        assertContextContinuation(continuation);
        const hasRequest =
          continuation.lastRequestDigest !== null &&
          (await pathExists(
            join(root, "requests", `${continuation.lastRequestDigest}.json`),
          ));
        if (!hasRequest) stateValue.freshContextReason = "snapshot_missing";
        else if (
          !stateValue.canRetry &&
          !stateValue.freshContextReason &&
          (stateValue.lastFailureKind === "context_limit" ||
            stateValue.lastFailureKind === "output_limit") &&
          !indexValue.importedFromArchive
        ) {
          // Previous releases blocked length failures. Only restore the ability to replay
          // a matching dispatch checkpoint with an intact native prefix.
          const request = await readOptionalJson<ModelHostExchange>(
            join(root, "requests", `${continuation.lastRequestDigest}.json`),
          );
          const base = request?.modelConfig
            ? null
            : await readOptionalJson<PersistedContextBase>(
                join(root, "base.json"),
              );
          const provider =
            request?.modelConfig?.provider ?? base?.modelBinding?.provider;
          const previous = await readOptionalJson<V1PlayCallChainEvent>(
            join(root, "events", numbered(stateValue.eventCount - 1)),
          );
          stateValue.canRetry =
            request !== null &&
            provider !== undefined &&
            contextDigest(request) === continuation.lastRequestDigest &&
            Array.isArray(request.appended) &&
            validAuthoringNativeContinuation(request.appended, provider) &&
            previous?.kind === "assistant" &&
            previous.status === "interrupted" &&
            previous.attempt === stateValue.lastRequestAttempt &&
            previous.exchange === stateValue.exchange;
          if (!stateValue.canRetry)
            stateValue.freshContextReason = "continuation_unavailable";
        }
        const reason =
          stateValue.freshContextReason ??
          playFreshContextReason(
            {
              ...stateValue,
              ...(indexValue.importedFromArchive
                ? { importedFromArchive: true }
                : {}),
              lastRequest: hasRequest ? true : null,
            },
            indexValue.playToolProtocolVersion,
          );
        if (reason) {
          stateValue.freshContextReason = reason;
          stateValue.canRetry = false;
          stateValue.canContinuePartial = false;
          stateValue.acceptablePartialEventId = null;
        } else if (
          stateValue.acceptablePartialEventId === undefined &&
          stateValue.eventCount >= 2
        ) {
          // Released states have no adoption flag. Read just the failed attempt and its ending.
          const [event, ending] = await Promise.all(
            [stateValue.eventCount - 1, stateValue.eventCount].map((id) =>
              readJson<unknown>(join(root, "events", numbered(id))),
            ),
          );
          assertPlayEvent(event);
          assertPlayEvent(ending);
          if (
            canAcceptPlayEnding(stateValue.lastFailureKind, ending) &&
            matchesInterruptedPlayProse(
              event,
              stateValue.exchange,
              stateValue.lastRequestAttempt,
            ) &&
            event.text.trim()
          )
            stateValue.acceptablePartialEventId = event.id;
        }
      }
    }
    return { root, index: indexValue, state: stateValue };
  }
}

function contextIndex(value: PersistedPlayCallChain): PersistedContextIndex {
  return {
    ...(value.importedFromArchive ? { importedFromArchive: true } : {}),
    ...(value.playToolProtocolVersion === undefined
      ? {}
      : { playToolProtocolVersion: value.playToolProtocolVersion }),
    schemaVersion: 3,
    kind: "play_context_index",
    worldId: value.worldId,
    chainId: value.chainId,
    previousChainId: value.previousChainId,
    timelineGeneration: value.timelineGeneration,
    playPreset: structuredClone(value.playPreset),
  };
}

function contextBase(value: PersistedPlayCallChain): PersistedContextBase {
  return {
    schemaVersion: 3,
    kind: "play_context_frozen",
    worldId: value.worldId,
    chainId: value.chainId,
    ...(value.continuityContextId === undefined
      ? {}
      : { continuityContextId: value.continuityContextId }),
    ...(value.presetFiles === undefined
      ? {}
      : { presetFiles: structuredClone(value.presetFiles) }),
    baselineHead: value.baselineHead,
    ...(value.baselineHistoryLength === undefined
      ? {}
      : { baselineHistoryLength: value.baselineHistoryLength }),
    ...(value.derivedFrom === undefined
      ? {}
      : { derivedFrom: structuredClone(value.derivedFrom) }),
    ...(value.branchedBeforePlayer === undefined
      ? {}
      : { branchedBeforePlayer: structuredClone(value.branchedBeforePlayer) }),
    ...(value.followups === undefined
      ? {}
      : { followups: structuredClone(value.followups) }),
    ...(value.playPresetScriptsEnabled === undefined
      ? {}
      : { playPresetScriptsEnabled: value.playPresetScriptsEnabled }),
    ...(value.modelBinding === undefined
      ? {}
      : { modelBinding: structuredClone(value.modelBinding) }),
    bootstrap: structuredClone(value.bootstrap),
    tools: structuredClone(value.tools),
  };
}

async function readTimelineEventSummary(
  root: string,
  eventId: number,
): Promise<V1PlayTimelineEventSummary> {
  const event = await readJson<unknown>(
    join(root, "summaries", numbered(eventId)),
  );
  assertTimelineEventSummary(event);
  if (event.id !== eventId)
    throw new Error("Play timeline summary identity is inconsistent");
  return event;
}

function summarizeEvent(
  event: V1PlayCallChainEvent,
): V1PlayTimelineEventSummary {
  if (event.kind === "player") return structuredClone(event);
  if (event.kind === "assistant") {
    const { reasoning, toolFragment, ...summary } = event;
    return {
      ...structuredClone(summary),
      hasReasoning: reasoning !== undefined && reasoning.length > 0,
      hasToolFragment: toolFragment !== undefined,
      hasUsage: event.usage !== undefined,
      detailsAvailable:
        (reasoning !== undefined && reasoning.length > 0) ||
        (toolFragment !== undefined && toolFragment.length > 0) ||
        event.usage !== undefined ||
        event.stopReason !== undefined ||
        event.continuation !== undefined,
    };
  }
  if (event.kind === "tool_call") {
    const { arguments: _arguments, ...summary } = event;
    void _arguments;
    return { ...structuredClone(summary), detailsAvailable: true };
  }
  if (event.kind === "tool_result")
    return { ...projectPlayToolResult(event), detailsAvailable: true };
  if (event.kind === "followup")
    return {
      id: event.id,
      kind: "followup",
      followupId: event.followupId,
      displayName: event.displayName,
      ...(event.replyEventId === undefined
        ? {}
        : { replyEventId: event.replyEventId }),
      ...(event.status === undefined ? {} : { status: event.status }),
      toolCallCount: event.toolCalls.length,
      ...(event.retries === undefined
        ? {}
        : { retries: structuredClone(event.retries) }),
      hasReasoning: Boolean(event.reasoning),
      failed: event.failure !== undefined,
      ...(event.usage === undefined
        ? {}
        : { usage: structuredClone(event.usage) }),
      detailsAvailable: true,
    };
  return structuredClone(event);
}

function emptyPersistenceCursor(): PlayContextPersistenceCursor {
  return {
    eventCount: 0,
    transcriptCount: 0,
    completedToolCount: 0,
  };
}

function numbered(index: number): string {
  return `${String(index).padStart(10, "0")}.json`;
}

function encodeCursor(cursor: TimelineCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeCursor(value: string): TimelineCursor {
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as unknown;
    if (
      !isRecord(parsed) ||
      typeof parsed.generation !== "string" ||
      (parsed.chainId !== null && typeof parsed.chainId !== "string") ||
      !Number.isSafeInteger(parsed.eventId) ||
      Number(parsed.eventId) < 0 ||
      typeof parsed.boundaryPending !== "boolean" ||
      !Number.isSafeInteger(parsed.genesisIndex) ||
      Number(parsed.genesisIndex) < -1
    )
      throw new Error("invalid cursor");
    return parsed as unknown as TimelineCursor;
  } catch (error: unknown) {
    throw new Error("Play timeline cursor is invalid", { cause: error });
  }
}

function assertContextIndex(
  value: unknown,
): asserts value is PersistedContextIndex {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 3 ||
    value.kind !== "play_context_index" ||
    (value.importedFromArchive !== undefined &&
      value.importedFromArchive !== true) ||
    (value.playToolProtocolVersion !== undefined &&
      (!Number.isSafeInteger(value.playToolProtocolVersion) ||
        Number(value.playToolProtocolVersion) < 1)) ||
    typeof value.worldId !== "string" ||
    typeof value.chainId !== "string" ||
    (value.previousChainId !== null &&
      typeof value.previousChainId !== "string") ||
    typeof value.timelineGeneration !== "string" ||
    !isRecord(value.playPreset)
  )
    throw new Error("Play context index has an invalid shape");
}

function assertContextBase(
  value: unknown,
): asserts value is PersistedContextBase {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 3 ||
    value.kind !== "play_context_frozen" ||
    typeof value.worldId !== "string" ||
    typeof value.chainId !== "string" ||
    typeof value.baselineHead !== "string" ||
    (value.continuityContextId !== undefined &&
      (typeof value.continuityContextId !== "string" ||
        value.continuityContextId.length === 0)) ||
    (value.modelBinding !== undefined &&
      !validModelHostBinding(value.modelBinding)) ||
    !isRecord(value.bootstrap) ||
    !Array.isArray(value.tools)
  )
    throw new Error("Play context frozen data has an invalid shape");
}

function assertContextState(
  value: unknown,
): asserts value is PersistedContextState {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 3 ||
    typeof value.chainId !== "string" ||
    typeof value.parentHead !== "string" ||
    (value.status !== "ready" &&
      value.status !== "running" &&
      value.status !== "interrupted") ||
    typeof value.canRetry !== "boolean" ||
    (value.modelProtocol != null && !validProviderKind(value.modelProtocol)) ||
    (value.retryUsesSavedConnection !== undefined &&
      value.retryUsesSavedConnection !== true) ||
    (value.canContinuePartial !== undefined &&
      typeof value.canContinuePartial !== "boolean") ||
    (value.acceptablePartialEventId != null &&
      (!Number.isSafeInteger(value.acceptablePartialEventId) ||
        Number(value.acceptablePartialEventId) < 1 ||
        Number(value.acceptablePartialEventId) > Number(value.eventCount))) ||
    (value.latestCommittedNarrativeEventId != null &&
      (!Number.isSafeInteger(value.latestCommittedNarrativeEventId) ||
        Number(value.latestCommittedNarrativeEventId) < 1 ||
        Number(value.latestCommittedNarrativeEventId) >
          Number(value.eventCount))) ||
    (value.supersededEventIds !== undefined &&
      (!Array.isArray(value.supersededEventIds) ||
        !value.supersededEventIds.every(
          (id: unknown) =>
            Number.isSafeInteger(id) &&
            Number(id) >= 1 &&
            Number(id) <= Number(value.eventCount),
        ))) ||
    !validCount(value.eventCount) ||
    !validCount(value.transcriptCount) ||
    !validCount(value.completedToolCount) ||
    (value.promptRunCount !== undefined && !validCount(value.promptRunCount)) ||
    !Array.isArray(value.changedDocuments) ||
    !validCount(value.nextEventId) ||
    !validCount(value.exchange) ||
    typeof value.continuationDigest !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.continuationDigest) ||
    !validCount(value.lastRequestAttempt) ||
    (value.lastFailure !== null && typeof value.lastFailure !== "string") ||
    (value.freshContextReason !== undefined &&
      !isFreshContextReason(value.freshContextReason)) ||
    (value.lastFailureKind !== undefined &&
      !isPlayFailureKind(value.lastFailureKind)) ||
    typeof value.updatedAt !== "number"
  )
    throw new Error("Play context state has an invalid shape");
}

function assertContextContinuation(
  value: unknown,
): asserts value is PersistedContextContinuation {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 3 ||
    value.kind !== "play_context_continuation" ||
    (value.narrativeOrigin !== undefined &&
      !isNarrativeOrigin(value.narrativeOrigin)) ||
    typeof value.chainId !== "string" ||
    !Array.isArray(value.nextMaterials) ||
    (value.lastRequestDigest !== null &&
      (typeof value.lastRequestDigest !== "string" ||
        !/^[a-f0-9]{64}$/u.test(value.lastRequestDigest)))
  )
    throw new Error("Play context continuation has an invalid shape");
}

function assertTimelineHead(
  value: unknown,
): asserts value is PersistedTimelineHead {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 3 ||
    typeof value.worldId !== "string" ||
    typeof value.chainId !== "string" ||
    typeof value.generation !== "string"
  )
    throw new Error("Play timeline head has an invalid shape");
}

function validModelHostBinding(value: unknown): value is ModelHostBinding {
  return (
    isRecord(value) &&
    validProviderKind(value.provider) &&
    typeof value.endpointFingerprint === "string" &&
    value.endpointFingerprint.length > 0 &&
    typeof value.modelId === "string" &&
    value.modelId.length > 0 &&
    typeof value.contextWindowTokens === "number" &&
    validCount(value.contextWindowTokens) &&
    value.contextWindowTokens > 0 &&
    typeof value.maxOutputTokens === "number" &&
    validCount(value.maxOutputTokens) &&
    value.maxOutputTokens > 0 &&
    typeof value.protocolConfigFingerprint === "string" &&
    value.protocolConfigFingerprint.length > 0 &&
    validOptionalChatGptPlanFingerprint(value) &&
    (value.cacheStrategy === undefined ||
      value.cacheStrategy === "explicit_anthropic_blocks" ||
      value.cacheStrategy === "explicit_cliproxyapi_message" ||
      value.cacheStrategy === "provider_managed")
  );
}

function assertPlayEvent(
  value: unknown,
): asserts value is V1PlayCallChainEvent {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.id) ||
    Number(value.id) < 1
  )
    throw new Error("Play timeline event has an invalid identity");
  if (value.kind === "player") {
    if (
      typeof value.exchangeId !== "string" ||
      typeof value.text !== "string" ||
      (value.context !== "fresh" && value.context !== "append") ||
      !validOptionalString(value.committedHead)
    )
      throw new Error("Player timeline event has an invalid shape");
    return;
  }
  if (value.kind === "assistant") {
    if (
      !validAssistantEventCore(value) ||
      !validOptionalAssistantResponseKind(value.responseKind) ||
      !validOptionalString(value.reasoning) ||
      !validOptionalString(value.toolFragment) ||
      !validOptionalUsage(value.usage) ||
      !validOptionalString(value.stopReason) ||
      (value.continuation !== undefined &&
        value.continuation !== "available" &&
        value.continuation !== "unavailable") ||
      !validOptionalString(value.committedHead)
    )
      throw new Error("Assistant timeline event has an invalid shape");
    return;
  }
  if (value.kind === "tool_call") {
    if (
      typeof value.callId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.replayed !== "boolean" ||
      !validOptionalString(value.executedName)
    )
      throw new Error("Tool-call timeline event has an invalid shape");
    return;
  }
  if (value.kind === "tool_result") {
    if (
      value.resolution !== undefined &&
      !isResolutionReceipt(value.resolution)
    )
      throw new Error("Invalid resolution receipt");
    if (
      typeof value.callId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.ok !== "boolean" ||
      typeof value.markdown !== "string" ||
      typeof value.replayed !== "boolean" ||
      !validOptionalString(value.executedName)
    )
      throw new Error("Tool-result timeline event has an invalid shape");
    return;
  }
  if (value.kind === "followup") {
    if (
      typeof value.followupId !== "string" ||
      typeof value.displayName !== "string" ||
      !validOptionalFollowupIdentity(value) ||
      typeof value.text !== "string" ||
      !validOptionalString(value.reasoning) ||
      !validOptionalString(value.toolFragment) ||
      !validOptionalUsage(value.usage) ||
      (value.requestPreviewExchange !== undefined &&
        (!Number.isSafeInteger(value.requestPreviewExchange) ||
          Number(value.requestPreviewExchange) < 1)) ||
      (value.requestPreviewStatus !== undefined &&
        value.requestPreviewStatus !== "attempted" &&
        value.requestPreviewStatus !== "completed" &&
        value.requestPreviewStatus !== "cancelled") ||
      !Array.isArray(value.toolCalls) ||
      !value.toolCalls.every(validFollowupToolCall) ||
      !validOptionalString(value.failure)
    )
      throw new Error("Follow-up timeline event has an invalid shape");
    return;
  }
  if (
    (value.kind !== "failure" && value.kind !== "cancellation") ||
    typeof value.message !== "string" ||
    (value.kind === "failure" &&
      value.failureKind !== undefined &&
      !isPlayFailureKind(value.failureKind))
  )
    throw new Error("Play timeline event has an invalid kind");
}

function assertTimelineEventSummary(
  value: unknown,
): asserts value is V1PlayTimelineEventSummary {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.id) ||
    Number(value.id) < 1
  )
    throw new Error("Play timeline summary has an invalid identity");
  if (
    value.kind === "player" ||
    value.kind === "failure" ||
    value.kind === "cancellation"
  ) {
    assertPlayEvent(value);
    return;
  }
  if (value.kind === "assistant") {
    if (
      !validAssistantEventCore(value) ||
      !validOptionalAssistantResponseKind(value.responseKind) ||
      !validOptionalString(value.committedHead) ||
      !validOptionalString(value.stopReason) ||
      !validOptionalUsage(value.usage) ||
      (value.continuation !== undefined &&
        value.continuation !== "available" &&
        value.continuation !== "unavailable") ||
      typeof value.hasReasoning !== "boolean" ||
      typeof value.hasToolFragment !== "boolean" ||
      typeof value.hasUsage !== "boolean" ||
      typeof value.detailsAvailable !== "boolean"
    )
      throw new Error("Assistant timeline summary has an invalid shape");
    return;
  }
  if (value.kind === "tool_call") {
    if (
      typeof value.callId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.replayed !== "boolean" ||
      !validOptionalString(value.executedName) ||
      value.detailsAvailable !== true
    )
      throw new Error("Tool-call timeline summary has an invalid shape");
    return;
  }
  if (value.kind === "tool_result") {
    if (
      value.resolution !== undefined &&
      !isResolutionReceipt(value.resolution)
    )
      throw new Error("Invalid resolution receipt");
    if (
      typeof value.callId !== "string" ||
      typeof value.name !== "string" ||
      typeof value.ok !== "boolean" ||
      typeof value.replayed !== "boolean" ||
      !validOptionalString(value.executedName) ||
      (value.hiddenResolution !== undefined &&
        (value.hiddenResolution !== true || value.resolution !== undefined)) ||
      (isRecord(value.resolution) &&
        value.resolution.visibility === "hidden") ||
      value.detailsAvailable !== true
    )
      throw new Error("Tool-result timeline summary has an invalid shape");
    return;
  }
  if (
    value.kind !== "followup" ||
    typeof value.followupId !== "string" ||
    typeof value.displayName !== "string" ||
    !validOptionalFollowupIdentity(value) ||
    !validCount(value.toolCallCount) ||
    (value.hasReasoning !== undefined &&
      typeof value.hasReasoning !== "boolean") ||
    typeof value.failed !== "boolean" ||
    !validOptionalUsage(value.usage) ||
    value.detailsAvailable !== true
  )
    throw new Error("Follow-up timeline summary has an invalid shape");
}

function validOptionalFollowupIdentity(
  value: Record<string, unknown>,
): boolean {
  return (
    validOptionalModelRetries(value.retries) &&
    (value.replyEventId === undefined ||
      (Number.isSafeInteger(value.replyEventId) &&
        Number(value.replyEventId) >= 1)) &&
    (value.status === undefined ||
      value.status === "streaming" ||
      value.status === "completed" ||
      value.status === "interrupted" ||
      value.status === "cancelled")
  );
}

function validAssistantEventCore(value: Record<string, unknown>): boolean {
  return (
    validOptionalModelRetries(value.retries) &&
    (value.retryOf === undefined ||
      (Number.isSafeInteger(value.retryOf) &&
        Number(value.retryOf) >= 1 &&
        Number(value.retryOf) < Number(value.id))) &&
    (value.acceptedPartial === undefined ||
      (value.acceptedPartial === true &&
        value.status === "completed" &&
        value.responseKind === "narrative" &&
        typeof value.committedHead === "string")) &&
    (value.checkpoint === undefined ||
      (value.checkpoint === true &&
        value.status === "completed" &&
        value.responseKind === "narrative" &&
        typeof value.committedHead === "string")) &&
    typeof value.text === "string" &&
    (value.usageRecorded === undefined || value.usageRecorded === true) &&
    (value.status === "streaming" ||
      value.status === "completed" ||
      value.status === "interrupted") &&
    validCount(value.exchange) &&
    Number.isSafeInteger(value.attempt) &&
    Number(value.attempt) >= 1
  );
}

function validOptionalAssistantResponseKind(value: unknown): boolean {
  return (
    value === undefined ||
    value === "pending" ||
    value === "narrative" ||
    value === "tool_step" ||
    value === "empty"
  );
}

function validOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === "string";
}

function validOptionalUsage(value: unknown): boolean {
  return value === undefined || validFullUsage(value);
}

function validFullUsage(value: unknown): value is ModelUsage {
  if (!isRecord(value) || !isRecord(value.provenance)) return false;
  if (value.providerRaw !== undefined && !isRecord(value.providerRaw))
    return false;
  if (
    value.accounting !== undefined &&
    value.accounting !== "google_interactions"
  )
    return false;
  const provenance = value.provenance;
  const fields = [
    "inputTokens",
    "uncachedInputTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "reasoningTokens",
    "outputTokens",
    "totalTokens",
  ] as const;
  return fields.every(
    (field) =>
      validUsageToken(value[field]) && validUsageField(provenance[field]),
  );
}

function validUsageToken(value: unknown): boolean {
  return (
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

function validUsageField(value: unknown): value is ModelUsageField {
  return (
    value === "provider" ||
    value === "unavailable" ||
    value === "derived_provider_fields"
  );
}

function validFollowupToolCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.callId === "string" &&
    typeof value.name === "string" &&
    typeof value.ok === "boolean" &&
    typeof value.markdown === "string"
  );
}

function validCount(value: unknown): boolean {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function assertIdentity(value: string, label: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u.test(value))
    throw new TypeError(`${label} is invalid`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNodeError(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && "code" in value;
}

function prefixLength<T>(source: readonly T[], target: readonly T[]): number {
  return isDeepStrictEqual(source.slice(0, target.length), target)
    ? target.length
    : 0;
}

async function cloneNumberedPrefix(input: {
  sourceRoot: string;
  targetRoot: string;
  directory: string;
  count: number;
  immutable: boolean;
}): Promise<void> {
  for (let index = 1; index <= input.count; index += 1)
    await cloneTimelineFile(
      join(input.sourceRoot, input.directory, numbered(index)),
      join(input.targetRoot, input.directory, numbered(index)),
      input.immutable,
    );
}

async function cloneTimelineFile(
  source: string,
  target: string,
  immutable: boolean,
): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  try {
    await copyFile(source, target, constants.COPYFILE_EXCL);
  } catch (error: unknown) {
    if (!isNodeError(error) || error.code !== "EEXIST") throw error;
    await assertSameFileBytes(source, target);
    return;
  }
  if (immutable) await chmod(target, 0o444);
}

async function assertSameFileBytes(
  source: string,
  target: string,
): Promise<void> {
  const [sourceBytes, targetBytes] = await Promise.all([
    readFile(source),
    readFile(target),
  ]);
  if (!sourceBytes.equals(targetBytes))
    throw new Error("Cloned play timeline prefix conflicts in target staging");
}

async function readNumbered<T>(root: string, count: number): Promise<T[]> {
  return Promise.all(
    Array.from({ length: count }, (_, index) =>
      readJson<T>(join(root, numbered(index + 1))),
    ),
  );
}

/**
 * Runs are read one at a time and share their strings as they are decoded, so
 * a long context never holds every run's raw text and parsed copy at once. A
 * reference repeats an earlier compiled prompt: the context base (0) or a run
 * decoded before it.
 */
async function readPromptRuns(
  root: string,
  count: number,
  base: PromptRunCompiled | null,
): Promise<PlayPromptRun[]> {
  const strings: PromptRunStrings = new Map();
  const sharedBase = base === null ? null : sharePromptCompiled(base, strings);
  const runs: PlayPromptRun[] = [];
  for (let index = 0; index < count; index += 1) {
    const record = await readJson<unknown>(join(root, numbered(index + 1)));
    runs.push(
      isPlayPromptRunReference(record)
        ? promptRunFromReference(record, (basisRun) =>
            basisRun === 0
              ? sharedBase
              : basisRun <= runs.length
                ? runs[basisRun - 1]!
                : null,
          )
        : sharePromptRun(decodePlayPromptRun(record), strings),
    );
  }
  return runs;
}

/** The basis a run repeats: the context base for the first run, else the run before it. */
function promptRunBasisAt(
  runs: readonly PlayPromptRun[],
  index: number,
  base: PromptRunCompiled | null,
): PromptRunBasis | null {
  if (index === 0) return base === null ? null : { index: 0, compiled: base };
  return { index, compiled: promptRunCompiled(runs[index - 1]!) };
}

function layoutMarker(): { schemaVersion: 1; kind: "play_timeline_layout" } {
  return { schemaVersion: 1, kind: "play_timeline_layout" };
}

async function pathExists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    (error: unknown) => {
      if (isNodeError(error) && error.code === "ENOENT") return false;
      throw error;
    },
  );
}

function encodingFileName(exchange: number): string {
  return exchange === 1
    ? "initial-request-encoding.json"
    : `request-encoding-${exchange}.json`;
}

function followupEncodingFileName(exchange: number, requestId: string): string {
  return `followup-encoding-${exchange}-${createHash("sha256").update(requestId).digest("hex")}.json`;
}

function safeFollowupEncoding(value: unknown): value is ModelHostWireRequest {
  if (
    !isSafeGoogleWireRequest(value) ||
    !isRecord(value.body) ||
    !Array.isArray(value.body.input)
  )
    return false;
  // Provider function calls must have been redacted; only the Runtime's
  // explicitly marked bootstrap call can remain in the projected input.
  return value.body.input.every(
    (item: unknown) =>
      !isRecord(item) ||
      item.type !== "function_call" ||
      (item.name === "runtime_load_context" &&
        isRecord(item.arguments) &&
        Object.keys(item.arguments).length === 0),
  );
}

async function followupEncodingNames(
  root: string,
  exchange: number,
): Promise<string[]> {
  const prefix = `followup-encoding-${exchange}-`;
  return (await readDirectoryNames(root)).filter(
    (name) =>
      name.startsWith(prefix) &&
      /^[a-f0-9]{64}\.json$/u.test(name.slice(prefix.length)),
  );
}

/** The exchanges with a recorded encoding in a context, latest first. */
async function recordedEncodingExchanges(
  contextRoot: string,
): Promise<number[]> {
  return (await readDirectoryNames(contextRoot))
    .map((name) => {
      if (name === "initial-request-encoding.json") return 1;
      const match = /^request-encoding-([1-9][0-9]*)\.json$/u.exec(name);
      return match === null ? null : Number(match[1]);
    })
    .filter((exchange): exchange is number => exchange !== null)
    .sort((left, right) => right - left);
}

async function retainedEncodingExchanges(
  contextRoot: string,
): Promise<number[]> {
  return (await recordedEncodingExchanges(contextRoot)).slice(0, 2);
}

/**
 * Keep the encodings of the two latest exchanges, the pair the AI-reading
 * diagnostics compare. A context without runs is read at exchange 1.
 */
async function pruneEncodings(contextRoot: string): Promise<void> {
  const exchanges = await recordedEncodingExchanges(contextRoot);
  const retained = new Set(exchanges.slice(0, 2));
  const hopRoot = join(contextRoot, "google-hops");
  for (const name of await readDirectoryNames(hopRoot))
    if (/^[1-9]\d*$/u.test(name) && !retained.has(Number(name)))
      await rm(join(hopRoot, name), { recursive: true, force: true });
  for (const name of await readDirectoryNames(contextRoot)) {
    const match = /^followup-encoding-([1-9][0-9]*)-[a-f0-9]{64}\.json$/u.exec(
      name,
    );
    if (match !== null && !retained.has(Number(match[1])))
      await rm(join(contextRoot, name), { force: true });
  }
  for (const exchange of exchanges.slice(2))
    await rm(join(contextRoot, encodingFileName(exchange)), { force: true });
}

/** Remove continuations and requests that the current state no longer names. */
async function pruneSupersededContextFiles(
  root: string,
  current: { continuationDigest: string; lastRequestDigest: string | null },
): Promise<void> {
  for (const [directory, keep] of [
    ["continuations", current.continuationDigest],
    ["requests", current.lastRequestDigest],
  ] as const) {
    for (const name of await readDirectoryNames(join(root, directory)))
      if (name !== `${keep}.json`)
        await rm(join(root, directory, name), { force: true });
  }
}

async function readDirectoryNames(directory: string): Promise<string[]> {
  try {
    return await readdir(directory);
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === "ENOENT") return [];
    throw error;
  }
}

async function readNumberedValidated<T>(
  root: string,
  count: number,
  assertValue: (value: unknown) => asserts value is T,
): Promise<T[]> {
  const values = await readNumbered<unknown>(root, count);
  const validated: T[] = [];
  for (const value of values) {
    assertValue(value);
    validated.push(value);
  }
  return validated;
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function readOptionalJson<T>(path: string): Promise<T | null> {
  try {
    return await readJson<T>(path);
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === "ENOENT") return null;
    throw error;
  }
}

async function publishJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await rename(temporary, path);
}

async function publishImmutableJson(
  path: string,
  value: unknown,
): Promise<void> {
  const contents = `${JSON.stringify(value, null, 2)}\n`;
  const temporary = `${path}.${randomUUID()}.tmp`;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  try {
    await writeFile(temporary, contents, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    try {
      await linkExclusive(temporary, path);
    } catch (error: unknown) {
      if (!isNodeError(error) || error.code !== "EEXIST") throw error;
      if ((await readFile(path, "utf8")) !== contents)
        throw new Error("Immutable play timeline record conflicts", {
          cause: error,
        });
    }
  } finally {
    await rm(temporary, { force: true });
  }
}
