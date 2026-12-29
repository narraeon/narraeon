import { settleMediaProposals } from "../image/MediaProposalTools.ts";
import { proposeMediaAsset } from "../image/MediaLibrary.ts";
import {
  assertAuthoringToolProtocol,
  documentAuthoringRecovery,
} from "../authoring/AuthoringToolProtocol.ts";
import { DOCUMENT_TOOL_PROTOCOL_VERSION } from "../model/DocumentToolProtocol.ts";
import {
  AuthoringLiveScopes,
  AuthoringSessionBase,
  assertAuthoringFilePolicy,
  assertCanSendAuthoringMessage,
  assertKnownAuthoringOutcome,
  beginAuthoringRequest,
  captureAuthoringRequestPreview,
  finishInterruptedAuthoringRun,
  resumeAuthoringRequest,
  type AuthoringContinuation,
} from "../authoring/AuthoringSessionBase.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import type { GenerationActivity } from "../GenerationActivity.ts";
import {
  authoringConversationTurns,
  authoringCoreCall,
} from "../authoring/AuthoringCallDetails.ts";
import {
  planAuthoringEdit,
  revertAuthoringChanges,
} from "../authoring/AuthoringEditPlan.ts";
import {
  assertCompatibleAuthoring,
  compatibleAuthoringSelection,
  checkpointNextAuthoringDispatch,
  recoverAuthoringDispatch,
} from "../authoring/AuthoringRetry.ts";
import { authoringActiveBinding } from "../authoring/AuthoringRequestSnapshot.ts";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { AppLocale } from "../../protocol/appPreferences.ts";
import { emptyAggregatedModelUsage } from "../../protocol/modelUsage.ts";
import type {
  V1SettingConversationTurn,
  V1WorldRevisionHistoryItem,
  V1WorldRevisionEpochView,
  V1WorldRevisionOverview,
  V1WorldRevisionStatus,
  V1WorldRevisionView,
} from "../../protocol/v1.ts";
import {
  recordAuthoringRetryPreview,
  ModelToolConversation,
  type ModelToolConversationStreaming,
  isResponseCorrection,
} from "../authoring/ModelToolConversation.ts";
import { contentTreeFingerprint } from "../content/ContentTreeFingerprint.ts";
import type {
  ModelConnectionPrompt,
  ModelHost,
  ModelHostBinding,
  ModelHostAppendItem,
  ModelHostExchange,
  ModelHostToolCall,
} from "../model/ModelHost.ts";
import type { PlayPresetBinding } from "../play/FileNativePlayPresetStore.ts";
import type {
  FileNativePromptCompiler,
  PromptPreview,
} from "../prompt/FileNativePromptCompiler.ts";
import type {
  FileNativePlayBinding,
  FileNativeWorldStore,
} from "../world/FileNativeWorldStore.ts";
import {
  authoringPreloadAuthorization,
  buildAuthoringPreload,
  worldRevisionAuthoringSurface,
  type AuthoringPreload,
} from "../setting/SettingAuthoringTransaction.ts";
import { WorldDocumentStore } from "../world/WorldDocumentStore.ts";
import type {
  FileNativeWorldRevisionStore,
  StoredWorldRevisionEpoch,
  StoredWorldRevisionPendingSettlement,
  StoredWorldRevisionSession,
  StoredWorldRevisionToolResult,
} from "./FileNativeWorldRevisionStore.ts";
import {
  WorldRevisionAuthoringTransaction,
  inspectWorldRevisionFiles,
  worldRevisionToolDefinitions,
} from "./WorldRevisionAuthoringTransaction.ts";
import type { WorldRevisionWorkspace } from "./WorldRevisionWorkspace.ts";
import { WorldRevisionWorkspaceError } from "./WorldRevisionWorkspace.ts";
import { historyEntries } from "../history/HistoryTools.ts";

export type WorldRevisionContinuation = AuthoringContinuation;

export class WorldRevisionMessageEditError extends RuntimeDomainError {
  readonly reason: "conflict" | "sealed" | "invalid_tree";
  readonly paths: string[];
  constructor(
    reason: "conflict" | "sealed" | "invalid_tree",
    paths: string[] = [],
  ) {
    super(
      reason === "sealed"
        ? "Changes in a sealed revision cannot be reverted; keep current files to continue"
        : reason === "conflict"
          ? `Cannot revert changed files: ${paths.join(", ")}`
          : `Reverting would make the revision invalid: ${paths.join(", ")}`,
      {
        receipt: {
          code: "invalid_request",
          commands: ["world.revision.message.edit"],
          details: { kind: "world_revision_message_edit", reason, paths },
        },
      },
    );
    this.name = "WorldRevisionMessageEditError";
    this.reason = reason;
    this.paths = paths;
  }
}

interface ActiveTransaction {
  revision: string;
  transaction: WorldRevisionAuthoringTransaction;
}

interface WorldRevisionPreviewInput {
  snapshot: WorldDocumentStore;
  modelPrompt?: ModelConnectionPrompt | undefined;
  modelBinding: ModelHostBinding;
  playPreset: PlayPresetBinding;
  binding: FileNativePlayBinding;
  /** A candidate preview has a base endpoint but no allocated epoch identity. */
  epoch: Pick<StoredWorldRevisionEpoch, "worldId" | "baseHead"> & {
    epochId?: string;
  };
  maintenance: Awaited<
    ReturnType<FileNativeWorldStore["inspectDocumentMaintenance"]>
  >;
}

interface WorldRevisionLiveScope {
  conversation: ModelToolConversation<
    StoredWorldRevisionSession,
    V1WorldRevisionView
  >;
  mutations: { tail: Promise<void> };
}
const liveScopes = new AuthoringLiveScopes<WorldRevisionLiveScope>();

/** Conversation orchestration over the shared locked revision worktree. */
export class WorldRevisionSession {
  readonly #store: FileNativeWorldRevisionStore;
  readonly #workspace: WorldRevisionWorkspace;
  readonly #worlds: FileNativeWorldStore;
  readonly #compiler: FileNativePromptCompiler;
  readonly #locale: () => AppLocale;
  readonly #bindModelHost: (id: string) => Promise<ModelHost>;
  readonly #bindExistingModelHost: (
    binding: ModelHostBinding,
  ) => Promise<ModelHost>;
  readonly #bindConfiguration: (
    id: string,
  ) => Promise<{ host: ModelHost; playPreset: PlayPresetBinding }>;
  readonly #preview: (input: WorldRevisionPreviewInput) => PromptPreview;
  readonly #live: WorldRevisionLiveScope;
  readonly #authoring: AuthoringSessionBase<
    StoredWorldRevisionSession,
    V1WorldRevisionView
  >;
  readonly #changed: (id: string, durable: boolean) => void;
  readonly #generationActivity: GenerationActivity | undefined;

  constructor(input: {
    changed?: (id: string, durable: boolean) => void;
    generationActivity?: GenerationActivity;
    store: FileNativeWorldRevisionStore;
    workspace: WorldRevisionWorkspace;
    worlds: FileNativeWorldStore;
    compiler: FileNativePromptCompiler;
    locale: () => AppLocale;
    bindModelHost: (id: string) => Promise<ModelHost>;
    bindExistingModelHost: (binding: ModelHostBinding) => Promise<ModelHost>;
    bindPlayPreset: () => Promise<PlayPresetBinding>;
    bindConfiguration?: (
      id: string,
    ) => Promise<{ host: ModelHost; playPreset: PlayPresetBinding }>;
    preview: (input: WorldRevisionPreviewInput) => PromptPreview;
  }) {
    this.#generationActivity = input.generationActivity;
    this.#changed =
      input.changed ??
      (() => {
        /* No observers attached. */
      });
    this.#store = input.store;
    const live = liveScopes.get(input.store.sessionScope, () => ({
      conversation: new ModelToolConversation(),
      mutations: { tail: Promise.resolve() },
    }));
    this.#live = live;
    this.#authoring = new AuthoringSessionBase(
      this.#live.conversation,
      {
        name: "world-revision",
        inputError: WorldRevisionWorkspaceError,
        read: (id) => this.#store.readSession(id),
        assertOwner: assertWorld,
        bindPreview: (targetId) => this.#bindConfiguration(targetId),
        compilePreview: async (targetId, host, preset) =>
          (await this.#compileCurrent(targetId, host, preset!)).bootstrap,
      },
      this.#live.mutations,
    );
    this.#workspace = input.workspace;
    this.#worlds = input.worlds;
    this.#compiler = input.compiler;
    this.#locale = input.locale;
    this.#bindModelHost = input.bindModelHost;
    this.#bindConfiguration =
      input.bindConfiguration ??
      (async (id) => ({
        host: await input.bindModelHost(id),
        playPreset: await input.bindPlayPreset(),
      }));
    this.#bindExistingModelHost = input.bindExistingModelHost;
    this.#preview = input.preview;
  }

  async open(worldId: string): Promise<V1WorldRevisionOverview> {
    await this.#authoring.mutate(async () => {
      await this.#recoverWorldSessions(worldId);
      await this.#workspace.open(worldId);
    });
    return this.overview(worldId);
  }

  async activeEpoch(worldId: string): Promise<V1WorldRevisionEpochView | null> {
    return this.#authoring.mutate(async () => {
      const epoch = await this.#workspace.active(worldId);
      return epoch === null
        ? null
        : this.#workspace.view(
            epoch,
            true,
            await this.#worlds.readMediaAssets(worldId),
          );
    });
  }

  async overview(worldId: string): Promise<V1WorldRevisionOverview> {
    return this.#authoring.mutate(async () => {
      const sessions = await this.#recoverWorldSessions(worldId);
      const [activeEpoch, sealedEpochs] = await Promise.all([
        this.#workspace.active(worldId),
        this.#workspace.sealed(worldId),
      ]);
      const latest =
        sessions.find((session) => !session.damagedContinuation) ?? null;
      const shownEpoch = activeEpoch ?? (await this.#workspace.latest(worldId));
      return {
        epoch:
          shownEpoch === null
            ? null
            : this.#workspace.view(
                shownEpoch,
                activeEpoch?.epochId === shownEpoch.epochId,
                await this.#worlds.readMediaAssets(worldId),
              ),
        sealedEpochs,
        latest: latest === null ? null : this.#view(latest, activeEpoch),
        history: sessions.map(historyItem),
      };
    });
  }

  observeProgress(status: V1WorldRevisionStatus): V1WorldRevisionStatus {
    return this.#authoring.observeProgress(status);
  }

  async status(
    worldId: string,
    sessionId?: string,
  ): Promise<V1WorldRevisionStatus> {
    return this.#authoring.mutate(async () => {
      await this.#workspace.active(worldId);
      const sessions = await this.#store.listSessions(worldId);
      const selectedIndex =
        sessionId === undefined
          ? sessions.length === 0
            ? -1
            : 0
          : sessions.findIndex((session) => session.sessionId === sessionId);
      let selected = selectedIndex < 0 ? null : sessions[selectedIndex]!;
      if (
        selected !== null &&
        !this.#authoring.conversation.isRunning(selected.sessionId) &&
        (selected.runStatus === "running" ||
          selected.pendingSettlement !== null)
      ) {
        selected = await this.#recoverIfNeeded(selected);
        sessions[selectedIndex] = selected;
      }
      const active = await this.#workspace.active(worldId);
      const epoch = active ?? (await this.#workspace.latest(worldId));
      return {
        revision: statusFingerprint(epoch, sessions),
        selected: selected === null ? null : this.#statusView(selected),
      };
    });
  }

  async workspaceStatus(
    worldId: string,
    worldHead: string,
    sessionId?: string,
    configuration?: { configured: boolean; host?: ModelHost },
  ): Promise<V1WorldRevisionStatus> {
    return this.#authoring.mutate(async () => {
      const sessions = await this.#recoverWorldSessions(worldId);
      const [active, sealedEpochs] = await Promise.all([
        this.#workspace.active(worldId),
        this.#workspace.sealed(worldId),
      ]);
      const latest = sessions.find((session) => !session.damagedContinuation);
      const selected =
        sessionId === undefined
          ? latest
          : sessions.find((session) => session.sessionId === sessionId);
      const epoch = active ?? (await this.#workspace.latest(worldId));
      const epochView =
        epoch === null
          ? null
          : this.#workspace.view(
              epoch,
              active?.epochId === epoch.epochId,
              await this.#worlds.readMediaAssets(worldId),
            );
      const epochMetadata =
        epochView === null ? null : withoutEpochFiles(epochView);
      const compatible = compatibleAuthoringSelection(
        selected,
        configuration?.host,
      );
      return {
        revision: statusFingerprint(epoch, sessions),
        selected:
          selected === undefined ? null : this.#authoring.progress(selected),
        workspace: {
          ...(configuration === undefined
            ? {}
            : { configured: configuration.configured }),
          ...(compatible === undefined ? {} : { compatible }),
          selectedView:
            selected === undefined ? null : this.#view(selected, active, false),
          latestSessionId: latest?.sessionId ?? null,
          history: sessions.map(historyItem),
          epoch: epochMetadata,
          sealedEpochs,
          treeRevision:
            active === null
              ? `head:${worldHead}`
              : `epoch:${active.epochId}:${active.revision}`,
          worldHead,
        },
      };
    });
  }

  async readSession(
    worldId: string,
    sessionId: string,
  ): Promise<V1WorldRevisionView> {
    return this.#authoring.mutate(async () => {
      const session = await this.#store.readSession(sessionId);
      assertWorld(session, worldId);
      const recovered = await this.#recoverIfNeeded(session);
      return this.#view(recovered, await this.#workspace.active(worldId));
    });
  }

  async deleteSession(
    worldId: string,
    sessionId: string,
  ): Promise<V1WorldRevisionOverview> {
    await this.#authoring.mutate(async () => {
      if (this.#authoring.conversation.isRunning(sessionId))
        throw new WorldRevisionWorkspaceError(
          "A running world-revision conversation cannot be deleted",
        );
      const session = await this.#store.readSession(sessionId);
      assertWorld(session, worldId);
      await this.#recoverIfNeeded(session);
      await this.#store.deleteSession(worldId, sessionId);
    });
    return this.overview(worldId);
  }

  async replaceFiles(input: {
    worldId: string;
    epochId: string;
    expectedRevision: string;
    files: readonly { path: string; contents: string; encoding?: "base64" }[];
  }): Promise<V1WorldRevisionOverview> {
    await this.#authoring.mutate(async () => {
      await this.#assertNoRunningConversation(input.worldId);
      await this.#workspace.replace(input);
    });
    return this.overview(input.worldId);
  }

  async rollback(input: {
    worldId: string;
    epochId: string;
    changeSetId: string;
    path: string;
  }) {
    const result = await this.#authoring.mutate(async () => {
      await this.#assertNoRunningConversation(input.worldId);
      return this.#workspace.rollback(input);
    });
    return {
      status: result.status,
      changeSetId: result.changeSetId,
      path: result.path,
      changes: result.changes,
    };
  }

  async apply(input: {
    worldId: string;
    epochId: string;
    expectedRevision: string;
  }): Promise<V1WorldRevisionOverview> {
    await this.#authoring.mutate(async () => {
      await this.#assertNoRunningConversation(input.worldId);
      const epoch = await this.#workspace.active(input.worldId);
      if (epoch?.epochId !== input.epochId)
        throw new WorldRevisionWorkspaceError(
          "The world-revision epoch is no longer active",
        );
      await this.#validateApply(epoch);
      await this.#workspace.apply(input);
    });
    return this.overview(input.worldId);
  }

  async discard(input: {
    worldId: string;
    epochId: string;
    expectedRevision?: string;
  }): Promise<V1WorldRevisionOverview> {
    await this.#authoring.mutate(async () => {
      await this.#assertNoRunningConversation(input.worldId);
      await this.#workspace.discard(input);
    });
    return this.overview(input.worldId);
  }

  async send(input: {
    worldId: string;
    requestId: string;
    message: string;
    continuation: WorldRevisionContinuation;
  }): Promise<V1WorldRevisionView> {
    const message = this.#authoring.message(input.message);
    const requestId = this.#authoring.requestId(input.requestId);
    const prepared = await this.#authoring.mutate(async () => {
      let session: StoredWorldRevisionSession | null;
      if (input.continuation.kind === "fresh_context") {
        session = await this.#store.findByCreationRequest(
          input.worldId,
          requestId,
        );
      } else {
        session = await this.#store.readSession(input.continuation.sessionId);
        assertWorld(session, input.worldId);
      }
      if (session !== null) {
        session = await this.#recoverIfNeeded(session);
        const existing = this.#authoring.existingRequest(session, requestId);
        if (existing !== null) return existing;
        assertAuthoringToolProtocol(session);
        assertKnownAuthoringOutcome(session);
        assertCanSendAuthoringMessage(session);
      }
      await this.#assertNoRunningConversation(
        input.worldId,
        session?.sessionId,
      );
      const { host, playPreset: preset } = await this.#bindConfiguration(
        input.worldId,
      );
      if (session !== null)
        assertCompatibleAuthoring(
          session.modelBinding,
          session.modelItems,
          host,
        );
      const epoch = await this.#workspace.open(input.worldId);
      session ??= await this.#create(
        input.worldId,
        epoch,
        requestId,
        host,
        preset,
      );
      if (session.epochId !== epoch.epochId) {
        retargetSession(session, epoch, this.#locale());
        await this.#store.saveSession(session);
      }
      const { playPreset, bootstrap, preload, modelPrompt } =
        await this.#compileCurrent(input.worldId, host, preset, epoch);
      session.schemaVersion = 4;
      session.authorization = authoringPreloadAuthorization(
        session.authorization,
        preload.record,
      );
      beginAuthoringRequest(session, host, requestId, message, {
        bootstrap,
        playPreset,
        modelPrompt,
        preload: preload.record,
      });
      const boundaries = await this.#validatedEpochBoundaries(session);
      captureAuthoringRequestPreview(session, host, requestId, boundaries);
      await this.#store.saveSession(session);
      return {
        session,
        run: this.#startRun(session, host, requestId, boundaries),
      };
    });
    return (
      prepared.run ??
      this.#view(prepared.session, await this.#workspace.active(input.worldId))
    );
  }

  async editMessage(input: {
    worldId: string;
    sessionId: string;
    requestId: string;
    messageId: string;
    message: string;
    filePolicy: "keep" | "revert";
  }): Promise<V1WorldRevisionView> {
    const message = this.#authoring.message(input.message);
    const requestId = this.#authoring.requestId(input.requestId);
    assertAuthoringFilePolicy(input.filePolicy);
    const prepared = await this.#authoring.mutate(async () => {
      // Recover the epoch intent before reading the conversation it may replace.
      let epoch = await this.#workspace.active(input.worldId);
      let session = await this.#store.readSession(input.sessionId);
      assertWorld(session, input.worldId);
      session = await this.#recoverIfNeeded(session);
      const edit = {
        requestId,
        messageId: input.messageId,
        message,
        filePolicy: input.filePolicy,
      };
      const existing = this.#authoring.existingEdit(session, edit);
      if (existing !== null) return existing;
      assertAuthoringToolProtocol(session);
      assertKnownAuthoringOutcome(session);
      await this.#assertNoRunningConversation(input.worldId, session.sessionId);
      const { host, playPreset: preset } = await this.#bindConfiguration(
        input.worldId,
      );
      const { tail, next } = planAuthoringEdit(session, edit);
      assertCompatibleAuthoring(session.modelBinding, next.modelItems, host);
      if (input.filePolicy === "revert") {
        const activeChangeIds = new Set(
          epoch?.changes.map(({ changeSetId }) => changeSetId) ?? [],
        );
        if (
          tail.some(
            (item) =>
              item.kind === "tool" &&
              !item.isError &&
              item.changes.length > 0 &&
              (item.changeSetId === null ||
                !activeChangeIds.has(item.changeSetId)),
          )
        )
          throw new WorldRevisionMessageEditError("sealed");
      }
      epoch ??= await this.#workspace.open(input.worldId);
      const reverted =
        input.filePolicy === "revert"
          ? revertAuthoringChanges(epoch.files, tail)
          : { files: epoch.files, conflicts: [] };
      if (reverted.conflicts.length > 0)
        throw new WorldRevisionMessageEditError("conflict", reverted.conflicts);
      const afterFiles = reverted.files;
      if (input.filePolicy === "revert") {
        const inspection = inspectWorldRevisionFiles(
          afterFiles,
          epoch.baseFiles,
        );
        if (inspection.status !== "usable")
          throw new WorldRevisionMessageEditError(
            "invalid_tree",
            [...new Set(inspection.diagnostics.map(({ path }) => path))].sort(),
          );
      }
      const candidate = {
        ...epoch,
        files: afterFiles,
        revision: contentTreeFingerprint(afterFiles),
      };
      const { playPreset, bootstrap, preload, modelPrompt } =
        await this.#compileCurrent(input.worldId, host, preset, candidate);
      next.schemaVersion = 4;
      if (
        session.epochId !== epoch.epochId ||
        tail.some(
          (item) =>
            item.kind === "prompt_delta" &&
            item.logicalMessages.some((entry) =>
              entry.blocks.some((block) =>
                block.source.startsWith("runtime:world-revision-epoch:"),
              ),
            ),
        )
      )
        retargetSession(next, epoch, this.#locale());
      next.epochId = epoch.epochId;
      next.authorization = authoringPreloadAuthorization(null, preload.record);
      beginAuthoringRequest(next, host, requestId, message, {
        bootstrap,
        playPreset,
        modelPrompt,
        preload: preload.record,
      });
      const boundaries = await this.#validatedEpochBoundaries(next);
      captureAuthoringRequestPreview(next, host, requestId, boundaries);
      await this.#workspace.publishEdit({
        worldId: input.worldId,
        epochId: epoch.epochId,
        expectedRevision: epoch.revision,
        files: afterFiles,
        session: next,
      });
      this.#changed(input.worldId, true);
      return {
        session: next,
        run: this.#startRun(next, host, requestId, boundaries),
      };
    });
    return (
      prepared.run ??
      this.#view(prepared.session, await this.#workspace.active(input.worldId))
    );
  }

  /** Continues a paused conversation within the revision it paused in. */
  async resume(input: {
    worldId: string;
    sessionId: string;
    requestId: string;
    recovery?: "continue_partial";
  }): Promise<V1WorldRevisionView> {
    const requestId = this.#authoring.requestId(input.requestId);
    const prepared = await this.#authoring.mutate(async () => {
      let session = await this.#store.readSession(input.sessionId);
      assertWorld(session, input.worldId);
      session = await this.#recoverIfNeeded(session);
      const existing = this.#authoring.existingRequest(session, requestId);
      if (existing !== null) return existing;
      assertAuthoringToolProtocol(session);
      await this.#assertNoRunningConversation(input.worldId, session.sessionId);
      const epoch = await this.#workspace.active(input.worldId);
      if (epoch?.epochId !== session.epochId)
        throw new WorldRevisionWorkspaceError(
          "The paused conversation belongs to a revision that is no longer active; send a new message instead",
        );
      const recovery = documentAuthoringRecovery(
        session,
        false,
        epoch.revision,
      );
      if (recovery.freshContextReason)
        throw new WorldRevisionWorkspaceError(
          `The saved revision request cannot be recovered (${recovery.freshContextReason}); use a new context.`,
        );
      const frozen =
        session.runStatus === "paused" || input.recovery === "continue_partial"
          ? authoringActiveBinding(session)
          : undefined;
      const host =
        frozen?.connectionFingerprint === undefined
          ? await this.#bindModelHost(input.worldId)
          : await this.#bindExistingModelHost(frozen);
      assertCompatibleAuthoring(session.modelBinding, session.modelItems, host);
      resumeAuthoringRequest(session, host, input.recovery);
      const boundaries = await this.#validatedEpochBoundaries(session);
      session.schemaVersion = 4;
      recordAuthoringRetryPreview(
        session,
        host,
        requestId,
        boundaries,
        frozen === undefined,
      );
      await this.#store.saveSession(session);
      return {
        session,
        run: this.#startRun(session, host, requestId, boundaries),
      };
    });
    return (
      prepared.run ??
      this.#view(prepared.session, await this.#workspace.active(input.worldId))
    );
  }

  async readCallContext(worldId: string, sessionId: string, callId: string) {
    return this.#authoring.readCallContext(worldId, sessionId, callId);
  }

  async readRequestPreviews(worldId: string, sessionId: string) {
    return this.#authoring.readRequestPreviews(worldId, sessionId);
  }

  async preview(worldId: string, sessionId?: string) {
    return this.#authoring.preview(worldId, sessionId);
  }

  async #compileCurrent(
    worldId: string,
    host: ModelHost,
    playPreset: PlayPresetBinding,
    overrideEpoch?: StoredWorldRevisionEpoch,
  ) {
    const modelBinding = host.binding();
    const modelPrompt = host.modelPrompt?.();
    const epoch = overrideEpoch ?? (await this.#workspace.active(worldId));
    const worlds = await this.#worlds.listWorlds();
    const locale = this.#locale();
    const gameplay = await this.#worlds.gameplay(worldId);
    const preload = await this.#preload(
      worldId,
      epoch,
      modelBinding,
      playPreset,
      locale,
      modelPrompt,
    );
    const bootstrap = this.#compiler.compileWorldRevision({
      ...(epoch === null
        ? {}
        : { epoch: { id: epoch.epochId, baseHead: epoch.baseHead } }),
      worldTitle:
        worlds.find((world) => world.worldId === worldId)?.title ?? worldId,
      gameplay,
      playPreset,
      modelBinding,
      modelPrompt,
      tools: worldRevisionToolDefinitions(locale, gameplay),
      preload: preload.blocks,
    });

    return { bootstrap, playPreset, preload, modelPrompt };
  }

  /**
   * Preloads the control documents and the documents the world frame injects.
   * A preview that cannot be built degrades to the directory and control files.
   */
  async #preload(
    worldId: string,
    epoch: StoredWorldRevisionEpoch | null,
    modelBinding: ModelHostBinding,
    playPreset: PlayPresetBinding,
    locale: AppLocale,
    modelPrompt: ModelConnectionPrompt | undefined,
  ): Promise<AuthoringPreload> {
    // Before the first edit or message there is no worktree. Compile against
    // one read of the current Authority tree, without creating an epoch.
    const binding =
      epoch === null
        ? await this.#worlds.bindPlayCallChain(worldId)
        : await this.#worlds.bindWorldRevision({
            worldId,
            epochId: epoch.epochId,
          });
    const baseHead = epoch?.baseHead ?? binding.parentHead;
    const maintenance = await this.#worlds.inspectDocumentMaintenance(
      worldId,
      baseHead,
    );
    const files =
      epoch?.files ??
      Object.entries(binding.files).map(([path, contents]) => ({
        path,
        contents,
      }));
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      mediaAssets: binding.mediaAssets,
      files,
    });
    let preview: PromptPreview | null = null;
    let injectedUnavailable: string | undefined;
    try {
      preview = this.#preview({
        snapshot,
        modelBinding,
        modelPrompt,
        playPreset,
        binding,
        epoch: epoch ?? { worldId, baseHead },
        maintenance,
      });
    } catch (error: unknown) {
      injectedUnavailable =
        error instanceof Error ? error.message : "unknown preview failure";
    }
    return buildAuthoringPreload({
      snapshot,
      surface: worldRevisionAuthoringSurface,
      locale,
      revision: epoch?.revision ?? contentTreeFingerprint(files),
      sourcePrefix: "world-revision:preload",
      preview,
      ...(injectedUnavailable === undefined ? {} : { injectedUnavailable }),
    });
  }

  async cancel(sessionId: string): Promise<V1WorldRevisionView> {
    return this.#authoring.cancel(sessionId, async () => {
      const session = await this.#recoverIfNeeded(
        await this.#store.readSession(sessionId),
      );
      return this.#view(session, await this.#workspace.active(session.worldId));
    });
  }

  async #create(
    worldId: string,
    epoch: StoredWorldRevisionEpoch,
    creationRequestId: string,
    host: ModelHost,
    playPreset: PlayPresetBinding,
  ): Promise<StoredWorldRevisionSession> {
    const [worlds, gameplay] = await Promise.all([
      this.#worlds.listWorlds(),
      this.#worlds.gameplay(worldId),
    ]);
    const worldTitle =
      worlds.find((world) => world.worldId === worldId)?.title ?? worldId;
    const locale = this.#locale();
    const modelBinding = host.binding();
    const tools = worldRevisionToolDefinitions(locale, gameplay);
    const bootstrap = this.#compiler.compileWorldRevision({
      epoch: { id: epoch.epochId, baseHead: epoch.baseHead },
      worldTitle,
      gameplay,
      playPreset,
      modelBinding,
      tools,
    });
    const now = Date.now();
    const session: StoredWorldRevisionSession = {
      schemaVersion: 4,
      documentToolProtocolVersion: DOCUMENT_TOOL_PROTOCOL_VERSION,
      requests: [],
      sessionId: this.#store.createSessionId(),
      worldId,
      worldTitle,
      epochId: epoch.epochId,
      locale,
      runStatus: "ready",
      createdAt: now,
      updatedAt: now,
      creationRequestId,
      bootstrap,
      modelBinding,
      playPreset: structuredClone(playPreset),
      modelItems: [],
      messages: [],
      usage: emptyAggregatedModelUsage(),
      exchange: 0,
      toolCalls: 0,
      activeRequestId: null,
      completedRequestIds: [],
      lastFailure: null,
      authorization: null,
      pendingSettlement: null,
    };
    return session;
  }

  #startRun(
    session: StoredWorldRevisionSession,
    host: ModelHost,
    requestId: string,
    worldRevisionBoundaries?: ModelHostExchange["worldRevisionBoundaries"],
  ): Promise<V1WorldRevisionView> {
    let activeTransaction: ActiveTransaction | null = null;
    return this.#authoring.conversation.run({
      ...(this.#generationActivity === undefined
        ? {}
        : { generationActivity: this.#generationActivity }),
      changed: (durable) => this.#changed(session.worldId, durable),
      session,
      host,
      requestId,
      exchangeRequestId: session.activeRequestId ?? requestId,
      ...(worldRevisionBoundaries === undefined
        ? {}
        : { worldRevisionBoundaries }),
      save: (next) => this.#store.saveSession(next),
      recordGoogleHop: (id, hop) =>
        this.#store.recordGoogleHop(session.sessionId, id, hop),
      settleToolResponse: async (
        next,
        assistantItemIndex,
        calls,
        dispatchedItems,
      ) => {
        activeTransaction = await this.#settleToolResponse(
          next,
          assistantItemIndex,
          calls,
          dispatchedItems,
          activeTransaction,
          host.binding(),
        );
      },
      view: (next) => this.#view(next),
      retrySupported: session.requests?.at(-1) !== undefined,
      failure: {
        cancelled:
          "The world-revision response was cancelled. Settled worktree changes were retained.",
        interrupted: "The world-revision response was interrupted",
      },
    });
  }

  async #validatedEpochBoundaries(session: StoredWorldRevisionSession) {
    const entries: {
      itemIndex: number;
      epochId: string;
      baseHead: string;
      markdown: string;
    }[] = [];
    for (const [itemIndex, item] of session.modelItems.entries()) {
      if (item.kind !== "prompt_delta") continue;
      const source = item.logicalMessages[0]?.blocks[0]?.source;
      if (source?.startsWith("runtime:world-revision-epoch:") !== true)
        continue;
      const epochId = source.slice("runtime:world-revision-epoch:".length);
      const epoch = await this.#store.readEpoch(epochId);
      if (epoch.worldId !== session.worldId)
        throw new Error(
          "World-revision epoch boundary belongs to another world",
        );
      const valid = (["en", "zh-CN"] as const).some((locale) =>
        isDeepStrictEqual(item, epochBoundaryItem(epoch, locale)),
      );
      if (!valid) throw new Error("World-revision epoch boundary is damaged");
      entries.push({
        itemIndex,
        epochId,
        baseHead: epoch.baseHead,
        markdown: item.logicalMessages[0]!.markdown,
      });
    }
    if (entries.length > 0 && entries.at(-1)?.epochId !== session.epochId)
      throw new Error(
        "World-revision epoch boundary does not match the current epoch",
      );
    return entries.length === 0
      ? undefined
      : { currentEpochId: session.epochId, entries };
  }

  async #settleToolResponse(
    session: StoredWorldRevisionSession,
    assistantItemIndex: number,
    calls: readonly ModelHostToolCall[],
    dispatchedItems: readonly ModelHostAppendItem[],
    active: ActiveTransaction | null,
    modelBinding: ModelHostBinding,
  ): Promise<ActiveTransaction> {
    const epoch = await this.#requiredActiveEpoch(session);
    const beforeRevision = epoch.revision;
    session.pendingSettlement = {
      phase: "response_confirmed",
      assistantItemIndex,
      epochId: epoch.epochId,
      beforeRevision,
    };
    session.updatedAt = Date.now();
    await this.#store.saveSession(session);
    const bound = await this.#worlds.bindWorldRevision({
      worldId: epoch.worldId,
      epochId: epoch.epochId,
    });
    const request = session.requests?.at(-1);
    const bootstrap =
      request?.retryAttempts?.at(-1)?.compilation ??
      request?.bootstrap ??
      session.bootstrap;
    const proposals = await settleMediaProposals(
      calls,
      bootstrap.tools.map(({ name }) => name),
      session.locale,
      [
        "revision",
        session.sessionId,
        epoch.epochId,
        request?.requestId ?? session.creationRequestId,
        assistantItemIndex,
      ],
      (input, operation) =>
        this.#worlds.mediaOperation(epoch.worldId, (store, files) =>
          proposeMediaAsset(
            store,
            { kind: "world", id: epoch.worldId },
            files,
            input,
            operation,
            epoch.files,
          ),
        ),
    );
    const binding =
      proposals.size === 0
        ? bound
        : {
            ...bound,
            mediaAssets: await this.#worlds.readMediaAssets(epoch.worldId),
          };
    const transaction =
      active?.revision === beforeRevision && !binding.mediaAssets?.length
        ? active.transaction
        : await this.#openTransaction(session, epoch, binding, modelBinding);
    const rawResults = transaction.execute(
      calls,
      {
        // Editing an earlier message can remove full reads from the transcript.
        id: JSON.stringify([
          "revision",
          session.sessionId,
          epoch.epochId,
          session.editReceipts?.at(-1)?.requestId ?? null,
        ]),
        dispatchedItems,
      },
      proposals,
    );
    const files = transaction.files();
    const afterRevision = contentTreeFingerprint(files);
    const toolResults = rawResults.map(
      (result): StoredWorldRevisionToolResult => ({
        ...structuredClone(result),
        changeSetId:
          result.isError || result.changes.length === 0
            ? null
            : this.#store.createChangeSetId(),
      }),
    );
    const prepared: Extract<
      StoredWorldRevisionPendingSettlement,
      { phase: "publication_prepared" }
    > = {
      phase: "publication_prepared",
      assistantItemIndex,
      epochId: epoch.epochId,
      beforeRevision,
      afterRevision,
      afterFiles: files,
      toolResults,
      authorization: transaction.authorization(afterRevision),
    };
    session.pendingSettlement = prepared;
    session.updatedAt = Date.now();
    await this.#store.saveSession(session);
    await this.#workspace.publishAi({
      worldId: epoch.worldId,
      epochId: epoch.epochId,
      expectedRevision: beforeRevision,
      afterRevision,
      files,
      toolResults,
    });
    finalizeSettlement(session, prepared);
    checkpointNextAuthoringDispatch(session, "dispatching");
    session.updatedAt = Date.now();
    await this.#store.saveSession(session);
    return { revision: afterRevision, transaction };
  }

  async #openTransaction(
    session: StoredWorldRevisionSession,
    epoch: StoredWorldRevisionEpoch,
    binding: FileNativePlayBinding,
    modelBinding: ModelHostBinding = authoringActiveBinding(session),
  ): Promise<WorldRevisionAuthoringTransaction> {
    const maintenance = await this.#worlds.inspectDocumentMaintenance(
      epoch.worldId,
      epoch.baseHead,
    );
    const request = session.requests?.at(-1);
    return new WorldRevisionAuthoringTransaction({
      baseFiles: epoch.files,
      immutableBaseFiles: epoch.baseFiles,
      mediaAssets: binding.mediaAssets,
      history: {
        scope: epoch.worldId,
        entries: historyEntries(
          binding.history,
          binding.historyBackgrounds,
          binding.historyMetadata,
        ),
        version: binding.historyVersion,
      },
      locale: session.locale,
      revision: epoch.revision,
      authorization: session.authorization,
      preview: (snapshot) =>
        this.#preview({
          snapshot,
          modelBinding,
          playPreset: request?.playPreset ?? session.playPreset,
          modelPrompt: request?.modelPrompt,
          binding,
          epoch,
          maintenance,
        }),
    });
  }

  async #validateApply(epoch: StoredWorldRevisionEpoch): Promise<void> {
    const [{ host, playPreset }, binding, maintenance] = await Promise.all([
      this.#bindConfiguration(epoch.worldId),
      this.#worlds.bindWorldRevision({
        worldId: epoch.worldId,
        epochId: epoch.epochId,
      }),
      this.#worlds.inspectDocumentMaintenance(epoch.worldId, epoch.baseHead),
    ]);
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      mediaAssets: binding.mediaAssets,
      files: epoch.files,
    });
    if (snapshot.status !== "usable")
      throw new WorldRevisionWorkspaceError(
        "Only a usable world-revision worktree can be applied",
      );
    try {
      this.#preview({
        snapshot,
        modelBinding: host.binding(),
        modelPrompt: host.modelPrompt?.(),
        playPreset,
        binding,
        epoch,
        maintenance,
      });
    } catch (error: unknown) {
      throw new WorldRevisionWorkspaceError(
        `World-revision Prompt Preview failed: ${
          error instanceof Error ? error.message : "unknown preview failure"
        }`,
        error instanceof Error ? { cause: error } : undefined,
      );
    }
  }

  async #recoverIfNeeded(
    session: StoredWorldRevisionSession,
  ): Promise<StoredWorldRevisionSession> {
    if (session.damagedContinuation) return session;
    if (this.#authoring.conversation.isRunning(session.sessionId))
      return session;
    await this.#workspace.active(session.worldId);
    session = await this.#store.readSession(session.sessionId);
    if (session.runStatus === "running") delete session.partialResponse;
    const lastItem = session.modelItems.at(-1);
    if (
      session.pendingSettlement === null &&
      lastItem?.kind === "assistant" &&
      lastItem.toolCalls.length > 0
    ) {
      finalizeUnconfirmed(
        session,
        session.modelItems.length - 1,
        new Error(
          "Runtime found a complete tool response without a persisted worktree settlement intent",
        ),
      );
      if (session.modelBinding.provider === "google_interactions")
        session.googleOutcomeUnknown = false;
      finishInterruptedAuthoringRun(
        session,
        "interrupted",
        "The complete tool response could not be settled; its calls received failure receipts. Re-read the worktree before editing.",
      );
      await this.#store.saveSession(session);
      return session;
    }
    if (
      session.runStatus === "running" &&
      session.pendingSettlement === null &&
      session.modelBinding.provider === "google_interactions" &&
      session.googleOutcomeUnknown !== false
    )
      session.googleOutcomeUnknown = true;
    const recoveringSettlement = session.pendingSettlement !== null;
    let settlementPublished = false;
    if (session.pendingSettlement !== null) {
      if (session.modelBinding.provider === "google_interactions")
        session.googleOutcomeUnknown = false;
      const pending = session.pendingSettlement;
      if (pending.phase === "publication_prepared") {
        const active = await this.#workspace.active(session.worldId);
        if (
          active?.epochId === pending.epochId &&
          (active.revision === pending.beforeRevision ||
            active.revision === pending.afterRevision)
        ) {
          await this.#workspace.publishAi({
            worldId: session.worldId,
            epochId: pending.epochId,
            expectedRevision: pending.beforeRevision,
            afterRevision: pending.afterRevision,
            files: pending.afterFiles,
            toolResults: pending.toolResults,
          });
          finalizeSettlement(session, pending);
          settlementPublished = true;
        } else
          finalizeUnconfirmed(
            session,
            pending.assistantItemIndex,
            new Error(
              active?.epochId === pending.epochId
                ? "The revision files changed before tool publication recovered"
                : "The revision epoch ended before tool publication recovered",
            ),
          );
      } else
        finalizeUnconfirmed(
          session,
          pending.assistantItemIndex,
          new Error(
            "Runtime restarted before the complete tool response was prepared",
          ),
        );
    }
    if (session.runStatus !== "running" && !recoveringSettlement)
      return session;
    if (settlementPublished && session.requests?.at(-1) !== undefined) {
      session.schemaVersion = 4;
      checkpointNextAuthoringDispatch(session, "retryable");
    }
    if (
      session.runStatus === "running" &&
      !session.settlementConflict &&
      session.retryDispatch === undefined &&
      session.pendingSettlement === null &&
      session.requests?.at(-1) !== undefined &&
      (lastItem?.kind === "user" ||
        lastItem?.kind === "tool" ||
        isResponseCorrection(lastItem))
    )
      checkpointNextAuthoringDispatch(session, "retryable");
    recoverAuthoringDispatch(session);
    finishInterruptedAuthoringRun(
      session,
      "interrupted",
      "The previous model request stopped after its last settled worktree change. Continue this conversation when ready.",
    );
    await this.#store.saveSession(session);
    return session;
  }

  async #requiredActiveEpoch(
    session: StoredWorldRevisionSession,
  ): Promise<StoredWorldRevisionEpoch> {
    const epoch = await this.#workspace.active(session.worldId);
    if (epoch?.epochId !== session.epochId)
      throw new WorldRevisionWorkspaceError(
        "The conversation's revision epoch is no longer active",
      );
    return epoch;
  }

  async #recoverWorldSessions(
    worldId: string,
  ): Promise<StoredWorldRevisionSession[]> {
    const sessions: StoredWorldRevisionSession[] = [];
    for (const stored of await this.#store.listSessions(worldId))
      sessions.push(await this.#recoverIfNeeded(stored));
    return sessions;
  }

  async #assertNoRunningConversation(
    worldId: string,
    exceptSessionId?: string,
  ): Promise<void> {
    const sessions = await this.#recoverWorldSessions(worldId);
    if (
      sessions.some(
        ({ sessionId }) =>
          sessionId !== exceptSessionId &&
          this.#authoring.conversation.isRunning(sessionId),
      )
    )
      throw new WorldRevisionWorkspaceError(
        "Wait for or cancel the running AI response before changing the revision",
      );
  }

  #view(
    session: StoredWorldRevisionSession,
    epoch?: Pick<StoredWorldRevisionEpoch, "epochId" | "revision"> | null,
    includeLive = true,
  ): V1WorldRevisionView {
    const view = this.#authoring.view(session);
    const streaming = includeLive
      ? view.progress.streaming
      : authoringCoreCall(view.progress.streaming);
    if (!includeLive) view.progress.streaming = null;
    return {
      ...view,
      worldId: session.worldId,
      epochId: session.epochId,
      turns: conversationTurns(session, streaming),
      ...documentAuthoringRecovery(
        session,
        epoch !== undefined && epoch?.epochId !== session.epochId,
        epoch?.revision,
      ),
    };
  }

  #statusView(
    session: StoredWorldRevisionSession,
  ): NonNullable<V1WorldRevisionStatus["selected"]> {
    return this.#authoring.progress(session);
  }
}

function retargetSession(
  session: StoredWorldRevisionSession,
  epoch: StoredWorldRevisionEpoch,
  locale: AppLocale,
): void {
  session.modelItems.push(epochBoundaryItem(epoch, locale));
  session.epochId = epoch.epochId;
  session.authorization = null;
  session.pendingSettlement = null;
  session.lastFailure = null;
  session.updatedAt = Date.now();
}

function epochBoundaryItem(
  epoch: StoredWorldRevisionEpoch,
  locale: AppLocale,
): Extract<
  StoredWorldRevisionSession["modelItems"][number],
  { kind: "prompt_delta" }
> {
  const markdown =
    locale === "zh-CN"
      ? `# 新的世界修订 epoch\n\n上一轮修订已经应用或放弃。当前工作树是 ${epoch.epochId}，从世界端点 ${epoch.baseHead} 重新建立。此前全部 search cursor 和 read 写授权已失效；修改前必须重新读取。`
      : `# New world-revision epoch\n\nThe previous revision was applied or discarded. Worktree ${epoch.epochId} was rebuilt from world endpoint ${epoch.baseHead}. Every prior search cursor and read authorization is invalid; re-read before writing.`;
  return {
    kind: "prompt_delta",
    logicalMessages: [
      {
        role: "runtime_system",
        markdown,
        blocks: [
          {
            source: `runtime:world-revision-epoch:${epoch.epochId}`,
            markdown,
          },
        ],
      },
    ],
  };
}

function finalizeSettlement(
  session: StoredWorldRevisionSession,
  pending: Extract<
    StoredWorldRevisionPendingSettlement,
    { phase: "publication_prepared" }
  >,
): void {
  for (const result of pending.toolResults)
    session.modelItems.push({
      kind: "tool",
      toolCallId: result.toolCallId,
      markdown: result.markdown,
      ...(result.isError ? { isError: true } : {}),
      ...(result.completeHistoryRefs === undefined
        ? {}
        : { completeHistoryRefs: [...result.completeHistoryRefs] }),
      changes: structuredClone(result.changes),
      changeSetId: result.changeSetId,
    });
  session.authorization = structuredClone(pending.authorization);
  session.toolCalls += pending.toolResults.length;
  session.pendingSettlement = null;
}

function finalizeUnconfirmed(
  session: StoredWorldRevisionSession,
  assistantItemIndex: number,
  error: unknown,
): void {
  const assistant = assistantAt(session, assistantItemIndex);
  session.settlementConflict = true;
  delete session.retryDispatch;
  delete session.partialResponse;
  const message = error instanceof Error ? error.message : "unknown failure";
  for (const call of assistant.toolCalls)
    session.modelItems.push({
      kind: "tool",
      toolCallId: call.id,
      markdown: `# Revision settlement could not be confirmed\n\n${message}. Re-read the active worktree before editing.`,
      isError: true,
      changes: [],
      changeSetId: null,
    });
  session.authorization = null;
  session.toolCalls += assistant.toolCalls.length;
  session.pendingSettlement = null;
}

function assistantAt(
  session: StoredWorldRevisionSession,
  itemIndex: number,
): Extract<
  StoredWorldRevisionSession["modelItems"][number],
  { kind: "assistant" }
> {
  const item = session.modelItems[itemIndex];
  if (item?.kind !== "assistant" || item.toolCalls.length === 0)
    throw new Error("Pending world-revision settlement is damaged");
  return item;
}

function conversationTurns(
  session: StoredWorldRevisionSession,
  streaming: ModelToolConversationStreaming | null = null,
): V1SettingConversationTurn[] {
  return authoringConversationTurns(
    session,
    streaming,
    (item) => item.changeSetId,
  );
}

function historyItem(
  session: StoredWorldRevisionSession,
): V1WorldRevisionHistoryItem {
  const assistants = session.modelItems.filter(
    (item) => item.kind === "assistant",
  );
  const changed = new Set(
    session.modelItems.flatMap((item) =>
      item.kind === "tool" ? item.changes.map(({ path }) => path) : [],
    ),
  );
  return {
    sessionId: session.sessionId,
    ...(session.damagedContinuation
      ? {
          unavailableReason:
            "Google continuation is damaged; start a fresh model context.",
        }
      : {}),
    epochId: session.epochId,
    runStatus: session.runStatus,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    excerpt: Array.from(
      (session.messages.find(({ role }) => role === "user")?.text ?? "")
        .replace(/\s+/gu, " ")
        .trim(),
    )
      .slice(0, 120)
      .join(""),
    turnCount: session.modelItems.filter((item) => item.kind === "user").length,
    exchangeCount: assistants.length,
    toolCallCount: assistants.reduce(
      (count, item) => count + item.toolCalls.length,
      0,
    ),
    changedFileCount: changed.size,
  };
}

function statusFingerprint(
  epoch: StoredWorldRevisionEpoch | null,
  sessions: readonly StoredWorldRevisionSession[],
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        epoch:
          epoch === null
            ? null
            : {
                epochId: epoch.epochId,
                lifecycle: epoch.lifecycle,
                revision: epoch.revision,
                updatedAt: epoch.updatedAt,
              },
        sessions: sessions.map((session) => ({
          sessionId: session.sessionId,
          epochId: session.epochId,
          runStatus: session.runStatus,
          updatedAt: session.updatedAt,
          exchange: session.exchange,
          toolCalls: session.toolCalls,
        })),
      }),
    )
    .digest("hex");
}

function assertWorld(
  session: StoredWorldRevisionSession,
  worldId: string,
): void {
  if (session.worldId !== worldId)
    throw new WorldRevisionWorkspaceError(
      "World-revision conversation belongs to another world",
    );
}

function withoutEpochFiles({
  files: _files,
  ...metadata
}: V1WorldRevisionEpochView): Omit<V1WorldRevisionEpochView, "files"> {
  void _files;
  return metadata;
}
