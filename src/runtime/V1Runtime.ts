import { renderHistoryMessage } from "./history/HistoryRendering.ts";
import type { Readable } from "node:stream";
import { summarizeContentPackage } from "./content/CurrentTreeContentLibrary.ts";
import { StoryIllustrations } from "./image/StoryIllustrations.ts";
import type { MediaRequest } from "../protocol/media.ts";
import { MediaLibrary } from "./image/MediaLibrary.ts";
import { WorldDocumentStore } from "./world/WorldDocumentStore.ts";
import { builtinOrchestrationId } from "../shared/builtin-orchestration-templates.ts";
import { previewLocalPlayerViews } from "./extension/PlayerViewPanelProjector.ts";
import { PlayWorkspaceProjection } from "./play/PlayWorkspaceProjection.ts";
import type { BackgroundRequest } from "../protocol/backgrounds.ts";
import { ConversationReadPending } from "./ConversationReadPending.ts";
import type { FrozenConnectionRoute } from "./model/ModelHost.ts";
import type { ObjectTarget } from "../protocol/objectPreferences.ts";
import { ObjectConfiguration } from "./config/ObjectConfiguration.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { RuntimeDomainError } from "./RuntimeDomainError.ts";
import { AuthoringCommands } from "./commands/AuthoringCommands.ts";
import { hasCommandPrefix } from "./commands/Command.ts";
import { handleContentCommand } from "./commands/ContentCommands.ts";
import { chatGptMessage } from "./commands/ChatGptMessages.ts";
import { ChatGptAuthError, type ChatGptAuth } from "./model/ChatGptAuth.ts";
import { handleModelCommand } from "./commands/ModelCommands.ts";
import { PlayCommands, previewWorld } from "./commands/PlayCommands.ts";
import { WorldCommands } from "./commands/WorldCommands.ts";
import type { GenerationActivity } from "./GenerationActivity.ts";
import { mayChangeUserState } from "../protocol/requestEffect.ts";
import type { ArchiveUploadPolicy } from "./archive/ArchiveUploads.ts";
import { WorldArchives } from "./archive/WorldArchives.ts";
import { join } from "node:path";

import {
  assertV1RequestType,
  V1ProtocolError,
  v1Protocol,
  type V1PlayCallChainView,
  type V1Request,
  type V1Response,
} from "../protocol/v1.ts";
import {
  defaultAppLocale,
  type AppLocale,
} from "../protocol/appPreferences.ts";
import { ContentWorkspace } from "./content/ContentWorkspace.ts";
import { contentTreeFingerprint } from "./content/ContentTreeFingerprint.ts";
import { FileNativeModelHost } from "./model/FileNativeModelAdapters.ts";
import { type ModelHostBinding } from "./model/ModelHost.ts";
import { ImageGeneration } from "./image/ImageGeneration.ts";
import { BackgroundLibrary } from "./image/BackgroundLibrary.ts";
import {
  suggestBackgroundPrompt,
  suggestMediaPrompt,
} from "./image/BackgroundPrompt.ts";
import {
  ModelConnectionStore,
  ModelConnectionUnavailableError,
} from "./model/ModelConnectionStore.ts";
import { fingerprintControl } from "./play/PlayDocumentTools.ts";
import {
  PlayCallChain,
  type PlayCallChainObserver,
} from "./play/PlayCallChain.ts";
import {
  FileNativePlayPresetStore,
  presetHostBinding,
} from "./play/FileNativePlayPresetStore.ts";
import { FileNativeArtifactStore } from "./artifact/FileNativeArtifactStore.ts";
import { FileNativePromptCompiler } from "./prompt/FileNativePromptCompiler.ts";
import { FileNativeSettingImprovementStore } from "./setting/FileNativeSettingImprovementStore.ts";
import { SettingImprovementSession } from "./setting/SettingImprovementSession.ts";
import { FileNativeWorldStore } from "./world/FileNativeWorldStore.ts";
import { FileNativeAiFailureLog } from "./model/AiFailureLog.ts";
import { FileNativeRuntimeErrorLog } from "./RuntimeErrorLog.ts";
import { ProtagonistTemplateStore } from "./config/ProtagonistTemplateStore.ts";
import { AppPreferencesStore } from "./config/AppPreferencesStore.ts";
import { FileNativeWorldRevisionStore } from "./world-revision/FileNativeWorldRevisionStore.ts";
import { WorldRevisionSession } from "./world-revision/WorldRevisionSession.ts";
import { WorldRevisionWorkspace } from "./world-revision/WorldRevisionWorkspace.ts";

import { EditorSessionStore } from "./orchestration/EditorSessionStore.ts";
import { OrchestrationEditorSession } from "./orchestration/OrchestrationEditorSession.ts";
import type { OrchestrationEditorExtension } from "./orchestration/EditorTools.ts";
import { sillyTavernEditorSource } from "./orchestration/SillyTavernEditorSource.ts";

import { ConversationChanges } from "./ConversationChanges.ts";
import type {
  ConversationTarget,
  ConversationState,
} from "../protocol/conversationObservation.ts";

export class V1Runtime {
  readonly worldArchives: WorldArchives;
  readonly #conversationChanges = new ConversationChanges();
  readonly #content: ContentWorkspace;
  readonly #playPresets: FileNativePlayPresetStore;
  readonly #objectConfiguration: ObjectConfiguration;
  readonly #worlds: FileNativeWorldStore;
  readonly #artifacts: FileNativeArtifactStore;
  readonly #models: ModelConnectionStore;
  readonly images: ImageGeneration;
  readonly backgrounds: BackgroundLibrary;
  readonly media: MediaLibrary;
  readonly #storyIllustrations: StoryIllustrations;
  readonly #generationActivity: GenerationActivity | undefined;
  readonly #chatGptAccess = new AsyncLocalStorage<boolean>();
  readonly #modelFetch: typeof fetch;
  readonly #playCallChains: PlayCallChain;
  readonly #failureLog: FileNativeAiFailureLog | undefined;
  readonly #errorLog: FileNativeRuntimeErrorLog | undefined;
  readonly #preferences: AppPreferencesStore;
  readonly #protagonistTemplates: ProtagonistTemplateStore;
  readonly #orchestration: OrchestrationEditorSession;
  readonly #settingImprovements: SettingImprovementSession;
  readonly #worldRevisions: WorldRevisionSession;
  readonly #authoringCommands: AuthoringCommands;
  readonly #worldCommands: WorldCommands;
  readonly #playCommands: PlayCommands;
  readonly #playWorkspace: PlayWorkspaceProjection;
  readonly #compiler = new FileNativePromptCompiler();
  #locale: AppLocale = defaultAppLocale;

  constructor(input: {
    dataRoot: string;
    configRoot: string;
    logRoot?: string;
    archiveUploadPolicy?: ArchiveUploadPolicy;
    generationActivity?: GenerationActivity;
    orchestrationEditorExtension?: OrchestrationEditorExtension;
    chatGptAuth?: ChatGptAuth;
    modelFetch?: typeof fetch;
  }) {
    this.images = new ImageGeneration(input);
    this.#generationActivity = input.generationActivity;
    this.#preferences = new AppPreferencesStore(input.configRoot);
    this.#protagonistTemplates = new ProtagonistTemplateStore(input.configRoot);
    this.#content = new ContentWorkspace(input.dataRoot, {
      locale: () => this.#locale,
    });
    this.#playPresets = new FileNativePlayPresetStore(input.configRoot, {
      locale: () => this.#locale,
      migratePanels: async (definitions, legacyCurrentPresetId) => {
        if (
          ![...definitions.values()].some(
            (definition) => definition.playerViewPanels.length > 0,
          )
        )
          return;
        for (const worldId of await this.#worlds.listPreferenceWorldIds(
          legacyCurrentPresetId !== undefined,
        )) {
          const presetId =
            (await this.#worlds.readPreferences(worldId)).presetId ??
            legacyCurrentPresetId;
          const definition =
            presetId === undefined ? undefined : definitions.get(presetId);
          if (definition && presetId)
            await this.#worlds.migrateLegacyPlayerViewPresentation(
              worldId,
              presetId,
              definition,
            );
        }
      },
      usedMembers: () => this.#objectConfiguration.usedPromptMembers(),
      reconcileMembers: (members, previous) =>
        this.#objectConfiguration.reconcilePromptMembers(members, previous),
    });
    this.#worlds = new FileNativeWorldStore(input.dataRoot);
    const worldRevisionStore = new FileNativeWorldRevisionStore(input.dataRoot);
    this.media = new MediaLibrary(
      this.#content,
      this.#worlds,
      this.images,
      async (worldId) => {
        const lock = await this.#worlds.readWorldRevisionLock(worldId);
        if (lock === null) return undefined;
        const epoch = await worldRevisionStore.readEpochIfPresent(lock.epochId);
        return epoch?.worldId === worldId ? epoch.files : undefined;
      },
      (owner) => {
        if (owner.kind === "world") {
          this.#conversationChanges.publish(`play:${owner.id}`);
          this.#conversationChanges.publish(`revision:${owner.id}`);
        } else this.#conversationChanges.publish(`setting:${owner.id}`);
      },
    );
    this.#storyIllustrations = new StoryIllustrations(this.#worlds);
    this.backgrounds = new BackgroundLibrary(
      this.#content,
      this.#worlds,
      this.images,
      this.media,
    );
    this.#artifacts = new FileNativeArtifactStore(input.dataRoot);
    this.#failureLog =
      input.logRoot === undefined
        ? undefined
        : new FileNativeAiFailureLog(join(input.logRoot, "ai-failures"));
    this.#errorLog =
      input.logRoot === undefined
        ? undefined
        : new FileNativeRuntimeErrorLog(join(input.logRoot, "runtime-errors"));
    this.#playCallChains = new PlayCallChain(
      this.#worlds,
      this.#compiler,
      this.#artifacts,
      this.#failureLog,
      (id, durable) => this.#conversationChanges.publish(`play:${id}`, durable),
      input.generationActivity,
    );
    this.worldArchives = new WorldArchives({
      dataRoot: input.dataRoot,
      worlds: this.#worlds,
      chains: this.#playCallChains,
      ...(input.archiveUploadPolicy === undefined
        ? {}
        : { uploadPolicy: input.archiveUploadPolicy }),
    });
    this.#modelFetch =
      input.modelFetch ?? ((url, init) => globalThis.fetch(url, init));
    this.#models = new ModelConnectionStore(
      input.configRoot,
      input.modelFetch,
      () =>
        this.#chatGptAccess.getStore() === true ? input.chatGptAuth : undefined,
    );
    this.#objectConfiguration = new ObjectConfiguration(
      this.#content,
      this.#worlds,
      this.#playPresets,
      this.#models,
      () => this.#locale,
    );
    const generation =
      input.generationActivity === undefined
        ? {}
        : { generationActivity: input.generationActivity };
    this.#orchestration = new OrchestrationEditorSession({
      ...generation,
      changed: (presetId, durable) =>
        this.#conversationChanges.publish(`orchestration:${presetId}`, durable),
      store: new EditorSessionStore(
        join(input.configRoot, "orchestration-sessions"),
      ),
      drafts: this.#playPresets,
      locale: () => this.#locale,
      bindModelHost: () => this.#modelHost(undefined, false),
      bindExistingModelHost: (binding) => this.#matchingModelHost(binding),
      extension:
        input.orchestrationEditorExtension ??
        sillyTavernEditorSource(this.#playPresets),
    });
    this.#settingImprovements = new SettingImprovementSession({
      ...generation,
      changed: (id, durable) =>
        this.#conversationChanges.publish(`setting:${id}`, durable),
      store: new FileNativeSettingImprovementStore(input.dataRoot),
      content: this.#content,
      compiler: this.#compiler,
      locale: () => this.#locale,
      bindModelHost: async (id) =>
        this.#modelHost(
          (await this.#objectConfiguration.preferences({ kind: "package", id }))
            .connectionId,
        ),
      bindExistingModelHost: (binding) => this.#retryModelHost(binding),
      bindPlayPreset: () =>
        this.#playPresets.freeze({
          presetId: builtinOrchestrationId("interactive-fiction"),
        }),
      bindConfiguration: (id) => this.#bindObject({ kind: "package", id }),
      preview: (snapshot, modelBinding, playPreset, modelPrompt) =>
        this.#compiler.preview(
          {
            endpoint: { id: "setting-authoring", commit: "current-tree" },
            hostBinding:
              playPreset === undefined
                ? {
                    hostPresetId: "legacy-setting-authoring",
                    files: defaultSettingPreviewHost(),
                  }
                : presetHostBinding(playPreset),
            world: previewWorld(
              snapshot,
              "setting-authoring.message.genesis.narrator",
              "setting-authoring",
            ),
            playerInputPlacement: "append",
            playerInput:
              this.#locale === "zh-CN"
                ? "检查内容包当前树。"
                : "Inspect the content package current tree.",
            modelBinding,
            modelPrompt,
          },
          playPreset,
        ),
    });
    const worldRevisionWorkspace = new WorldRevisionWorkspace({
      store: worldRevisionStore,
      worlds: this.#worlds,
    });
    this.#worldRevisions = new WorldRevisionSession({
      ...generation,
      changed: (id, durable) =>
        this.#conversationChanges.publish(`revision:${id}`, durable),
      store: worldRevisionStore,
      workspace: worldRevisionWorkspace,
      worlds: this.#worlds,
      compiler: this.#compiler,
      locale: () => this.#locale,
      bindModelHost: async (id) =>
        this.#modelHost(
          (await this.#objectConfiguration.preferences({ kind: "world", id }))
            .connectionId,
        ),
      bindExistingModelHost: (binding) => this.#retryModelHost(binding),
      bindPlayPreset: () =>
        this.#playPresets.freeze({
          presetId: builtinOrchestrationId("interactive-fiction"),
        }),
      bindConfiguration: (id) => this.#bindObject({ kind: "world", id }),
      preview: ({
        snapshot,
        modelBinding,
        modelPrompt,
        playPreset,
        binding,
        epoch,
        maintenance,
      }) =>
        this.#compiler.preview(
          {
            endpoint: {
              id: `${epoch.worldId}:${epoch.baseHead}:revision`,
              commit: `worktree:${contentTreeFingerprint(snapshot.files)}`,
              ...(epoch.epochId === undefined
                ? {}
                : { operationId: epoch.epochId }),
            },
            hostBinding: presetHostBinding(playPreset),
            world: {
              controlFingerprint: fingerprintControl(
                Object.fromEntries(
                  snapshot.files.map(({ path, contents }) => [path, contents]),
                ),
              ),
              documentSnapshot: snapshot,
              history: structuredClone(binding.history),
              historyBackgrounds: structuredClone(
                binding.historyBackgrounds ?? {},
              ),
              historyMetadata: structuredClone(binding.historyMetadata ?? {}),
              narrativeCheckpoint: binding.narrativeCheckpoint,
              ...maintenance,
              additionalMaterials: structuredClone(binding.additionalMaterials),
            },
            playerInputPlacement: "append",
            playerInput:
              this.#locale === "zh-CN"
                ? "检查世界修订工作树。"
                : "Inspect the world-revision worktree.",
            modelBinding,
            modelPrompt,
          },
          playPreset,
        ),
    });
    this.#worldCommands = new WorldCommands({
      objectConfiguration: this.#objectConfiguration,
      worlds: this.#worlds,
      worldArchives: this.worldArchives,
      content: this.#content,
      models: this.#models,
      playPresets: this.#playPresets,
      playCallChains: this.#playCallChains,
      worldRevisions: this.#worldRevisions,
      artifacts: this.#artifacts,
      locale: () => this.#locale,
    });
    this.#playWorkspace = new PlayWorkspaceProjection({
      changes: this.#conversationChanges,
      worlds: this.#worlds,
      worldCommands: this.#worldCommands,
      objectConfiguration: this.#objectConfiguration,
      models: this.#models,
      chains: this.#playCallChains,
    });
    this.#playCommands = new PlayCommands({
      objectConfiguration: this.#objectConfiguration,
      orchestrationSessions: this.#orchestration,
      worlds: this.#worlds,
      content: this.#content,
      models: this.#models,
      playPresets: this.#playPresets,
      playCallChains: this.#playCallChains,
      compiler: this.#compiler,
      locale: () => this.#locale,
      modelHost: (connectionId) => this.#modelHost(connectionId),
      matchingModelHost: (route) => this.#retryModelHost(route),
      reconcileArtifacts: (worldId) =>
        this.#worldCommands.reconcileArtifacts(worldId),
    });
    this.#authoringCommands = new AuthoringCommands({
      settingImprovements: this.#settingImprovements,
      worldRevisions: this.#worldRevisions,
      reconcileArtifacts: (worldId) =>
        this.#worldCommands.reconcileArtifacts(worldId),
    });
  }

  async initialize(): Promise<void> {
    this.#locale = (await this.#preferences.view()).locale;
    this.#compiler.setLocale(this.#locale);
    await this.#playPresets.initialize();
    await this.#orchestration.initialize();
    await this.worldArchives.initialize();
  }

  handle(
    request: V1Request,
    playCallChainObserver?: PlayCallChainObserver,
    chatGptAccess = false,
  ): Promise<V1Response> {
    return this.#chatGptAccess.run(chatGptAccess, () =>
      this.#handle(request, playCallChainObserver),
    );
  }

  async #handle(
    request: V1Request,
    playCallChainObserver?: PlayCallChainObserver,
  ): Promise<V1Response> {
    assertV1RequestType(request.type);
    const configurationReadStamp =
      this.#conversationChanges.configurationStamp();
    let response: V1Response | undefined;
    const observedCommand =
      request.type === "play.chain.start" ||
      request.type === "play.chain.append"
        ? { worldId: request.worldId, id: request.exchangeId }
        : request.type === "play.chain.replay-generation"
          ? { worldId: request.worldId, id: request.operationId }
          : undefined;
    if (
      "worldId" in request &&
      request.type.startsWith("play.chain.") &&
      mayChangeUserState(request.type) &&
      request.type !== "play.chain.cancel"
    )
      this.#playWorkspace.commandStarted(request.worldId);
    try {
      const result = await this.#dispatch(request, playCallChainObserver);
      if (observedCommand !== undefined) {
        const chain = (
          request.type === "play.chain.replay-generation"
            ? (result as { playCallChain: V1PlayCallChainView }).playCallChain
            : result
        ) as V1PlayCallChainView;
        this.#playWorkspace.commandCompleted(
          observedCommand.worldId,
          observedCommand.id,
          chain,
        );
      }
      await this.#recordPlayInterruption(request, result);
      response = { protocol: v1Protocol, result };
      return response;
    } catch (error) {
      if (error instanceof ChatGptAuthError)
        throw new V1ProtocolError(
          "invalid_request",
          chatGptMessage(error.code, this.#locale),
          {
            details: { chatGptAuthError: error.code },
          },
        );
      await this.#errorLog?.recordRequestFailure(request, error);
      throw error instanceof RuntimeDomainError
        ? (error.toProtocolError(request.type) ?? error)
        : error;
    } finally {
      // Explicit commands may partially settle before failing. Readers recover
      // through the same Runtime projection, never infer success from this signal.
      const configChanged =
        request.type === "object-preferences.set" ||
        request.type === "model.chatgpt.sign-in-status" ||
        (mayChangeUserState(request.type) &&
          (request.type.startsWith("model.") ||
            request.type === "preferences.save" ||
            ("presetId" in request &&
              (request.type.startsWith("play.") ||
                request.type.startsWith("orchestration.")))));
      if (configChanged) this.#conversationChanges.publishKnown();
      if (response !== undefined) {
        const viewStamp = configChanged
          ? this.#conversationChanges.configurationStamp()
          : configurationReadStamp;
        if (
          request.type === "object-preferences.read" ||
          request.type === "object-preferences.set" ||
          request.type === "model.read" ||
          request.type === "model.save" ||
          request.type === "model.select" ||
          request.type === "model.delete"
        ) {
          response.result = { ...(response.result as object), viewStamp };
        } else if (request.type === "model.copy") {
          const result = response.result as { library: object };
          response.result = {
            ...result,
            library: { ...result.library, viewStamp },
          };
        } else if (request.type === "workspace.read") {
          const result = response.result as { model: object };
          response.result = {
            ...result,
            model: { ...result.model, viewStamp },
          };
        }
      }
      if (mayChangeUserState(request.type)) {
        if (hasCommandPrefix(request, "media")) {
          if (request.owner.kind === "world") {
            this.#conversationChanges.publish(`play:${request.owner.id}`);
            this.#conversationChanges.publish(`revision:${request.owner.id}`);
          } else
            this.#conversationChanges.publish(`setting:${request.owner.id}`);
        }
        if ("packageId" in request)
          this.#conversationChanges.publish(`setting:${request.packageId}`);
        if (
          "presetId" in request &&
          typeof request.presetId === "string" &&
          (request.type.startsWith("orchestration.") ||
            request.type.startsWith("play."))
        )
          this.#conversationChanges.publish(
            `orchestration:${request.presetId}`,
          );
        if ("worldId" in request) {
          this.#conversationChanges.publish(`play:${request.worldId}`);
          this.#conversationChanges.publish(`revision:${request.worldId}`);
        }
      }
    }
  }

  async #recordPlayInterruption(
    request: V1Request,
    result: unknown,
  ): Promise<void> {
    if (
      this.#errorLog === undefined ||
      (request.type !== "play.chain.start" &&
        request.type !== "play.chain.append")
    )
      return;
    const chain = result as Partial<V1PlayCallChainView> | null;
    if (
      chain?.status !== "interrupted" ||
      typeof chain.lastFailure !== "string" ||
      chain.lastCancelled === true
    )
      return;
    await this.#errorLog.recordPlayInterruption(request, {
      message: chain.lastFailure,
      ...(chain.lastFailureKind === undefined
        ? {}
        : { kind: chain.lastFailureKind }),
    });
  }

  async recordConversationFailure(
    target: ConversationTarget,
    error: unknown,
  ): Promise<void> {
    await this.#errorLog?.recordRequestFailure(
      {
        type: `${target.kind}.observe`,
        targetId: target.id,
        ...("sessionId" in target && target.sessionId !== undefined
          ? { sessionId: target.sessionId }
          : {}),
      },
      error,
    );
  }

  /** Archive routes sit outside `handle`, so they record their own failures. */
  async recordArchiveFailure(
    target: {
      type: "world.archive.download" | "world.archive.upload";
      archiveId?: string;
    },
    error: unknown,
  ): Promise<void> {
    await this.#errorLog?.recordRequestFailure(target, error);
  }

  subscribeConversation(
    target: ConversationTarget,
    changed: (durable: boolean) => void,
  ): () => void {
    return this.#conversationChanges.subscribe(
      `${target.kind}:${target.id}`,
      changed,
    );
  }

  readConversation(
    target: ConversationTarget,
    previous?: ConversationState,
    chatGptAccess = false,
  ): Promise<ConversationState> {
    return this.#chatGptAccess.run(chatGptAccess, () =>
      this.#readConversation(target, previous),
    );
  }

  async #readConversation(
    target: ConversationTarget,
    previous?: ConversationState,
  ): Promise<ConversationState> {
    switch (target.kind) {
      case "play": {
        const workspace = await this.#playWorkspace.read(
          target.id,
          this.#chatGptAccess.getStore() === true,
        );
        const value = await this.#playCallChains.observeWorld(target.id);
        const current =
          workspace !== null &&
          this.#conversationChanges.stamp(`play:${target.id}`).coreRevision ===
            workspace.stamp.coreRevision;
        return {
          kind: "play",
          value,
          workspace: current ? workspace : null,
          ...(!current ? { synchronizing: true as const } : {}),
          extensionsRevision:
            workspace?.core.extensionControls.revision ??
            (await this.#worlds.extensionControlsRevision(target.id)),
        };
      }
      case "setting":
      case "orchestration":
      case "revision":
        return this.#readAuthoringWorkspace(target, previous);
    }
  }

  async #readAuthoringWorkspace(
    target: Extract<
      ConversationTarget,
      { kind: "setting" | "revision" | "orchestration" }
    >,
    previous?: ConversationState,
  ): Promise<ConversationState> {
    const scope = `${target.kind}:${target.id}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      const start = this.#conversationChanges.stamp(scope);
      const sameCore = (
        stamp: { instance: string; coreRevision: number } | undefined,
      ) =>
        stamp?.instance === start.instance &&
        stamp.coreRevision === start.coreRevision;
      let state: ConversationState;
      switch (target.kind) {
        case "setting":
          state = {
            kind: "setting",
            value:
              previous?.kind === "setting" &&
              sameCore(previous.value.workspace?.stamp)
                ? this.#settingImprovements.observeProgress(previous.value)
                : await this.#settingImprovements.workspaceStatus(
                    target.id,
                    target.sessionId,
                    await this.#authoringConfiguration({
                      kind: "package",
                      id: target.id,
                    }),
                  ),
          };
          break;
        case "revision":
          state = {
            kind: "revision",
            value:
              previous?.kind === "revision" &&
              sameCore(previous.value.workspace?.stamp)
                ? this.#worldRevisions.observeProgress(previous.value)
                : await this.#worldRevisions.workspaceStatus(
                    target.id,
                    await this.#worlds.currentHead(target.id),
                    target.sessionId,
                    await this.#authoringConfiguration({
                      kind: "world",
                      id: target.id,
                    }),
                  ),
          };
          break;
        case "orchestration":
          state = {
            kind: "orchestration",
            value:
              previous?.kind === "orchestration" &&
              sameCore(previous.value.workspace?.stamp)
                ? this.#orchestration.observeProgress(previous.value)
                : await this.#orchestration.status(
                    target.id,
                    target.sessionId,
                    await this.#authoringConfiguration(),
                  ),
          };
          break;
      }
      const stamp = this.#conversationChanges.stamp(scope);
      if (start.coreRevision !== stamp.coreRevision) continue;
      // Core is unchanged during pure token updates. Refresh only the transient progress.
      if (state.kind === "setting" && state.value.workspace) {
        return {
          kind: "setting",
          value: this.#settingImprovements.observeProgress({
            ...state.value,
            workspace: { ...state.value.workspace, stamp },
          }),
        };
      }
      if (state.kind === "revision" && state.value.workspace) {
        return {
          kind: "revision",
          value: this.#worldRevisions.observeProgress({
            ...state.value,
            workspace: { ...state.value.workspace, stamp },
          }),
        };
      }
      if (state.kind === "orchestration" && state.value.workspace) {
        return {
          kind: "orchestration",
          value: this.#orchestration.observeProgress({
            ...state.value,
            workspace: { ...state.value.workspace, stamp },
          }),
        };
      }
      return state;
    }
    throw new ConversationReadPending();
  }

  async #authoringConfiguration(
    target?: ObjectTarget,
  ): Promise<{ configured: boolean; host?: FileNativeModelHost }> {
    const selection =
      target === undefined
        ? null
        : await this.#objectConfiguration.view(target);
    const configured =
      selection === null
        ? (await this.#models.view()).configured
        : selection.connection.available && selection.preset.revision !== null;
    if (!configured) return { configured };
    try {
      const host = await this.#modelHost(
        selection?.connection.id ?? undefined,
        target !== undefined,
      );
      return { configured, host };
    } catch (error) {
      if (
        error instanceof ModelConnectionUnavailableError ||
        error instanceof ChatGptAuthError
      )
        return { configured: false };
      throw error;
    }
  }

  async #dispatch(
    request: V1Request,
    playCallChainObserver?: PlayCallChainObserver,
  ): Promise<unknown> {
    if (hasCommandPrefix(request, "story-image"))
      return this.#storyIllustrations.handle(request);
    if (hasCommandPrefix(request, "media")) return this.#mediaCommand(request);
    if (
      hasCommandPrefix(request, "content.backgrounds") ||
      hasCommandPrefix(request, "world.backgrounds")
    )
      return this.#backgroundCommand(request);
    if (hasCommandPrefix(request, "orchestration"))
      return this.#orchestration.handle(request);
    if (
      hasCommandPrefix(request, "setting-improvement") ||
      hasCommandPrefix(request, "world.revision")
    )
      return this.#authoringCommands.handle(request);
    if (
      hasCommandPrefix(request, "play") ||
      hasCommandPrefix(request, "prompt") ||
      hasCommandPrefix(request, "world.play-context")
    )
      return this.#playCommands.handle(request, playCallChainObserver);
    if (
      hasCommandPrefix(request, "world") ||
      hasCommandPrefix(request, "artifacts")
    )
      return this.#worldCommands.handle(request);
    if (request.type === "content.gameplay.set")
      return this.#settingImprovements.setGameplayScheme(
        request.packageId,
        request.scheme,
      );
    if (hasCommandPrefix(request, "content"))
      return handleContentCommand(request, this.#content, this.#locale);
    if (hasCommandPrefix(request, "image")) return this.images.handle(request);
    if (hasCommandPrefix(request, "model"))
      return handleModelCommand(request, this.#models, this.#locale);
    switch (request.type) {
      case "player-view.preview": {
        const { target, files } = request;
        const grants =
          target.kind === "package"
            ? await this.#content.readPackageScriptGrants(target.id)
            : await this.#worlds.readPackageScriptGrants(target.id);
        const assets =
          target.kind === "package"
            ? await this.#content.readMediaAssets(target.id)
            : await this.#worlds.readMediaAssets(target.id);
        return previewLocalPlayerViews(target, files, grants, assets);
      }
      case "object-preferences.read":
        return this.#objectConfiguration.view(request.target);
      case "object-preferences.set":
        return this.#objectConfiguration.change(request.target, request.change);
      case "workspace.read":
        return {
          ...(request.scope === "orchestration"
            ? { scope: request.scope }
            : {}),
          preferences: await this.#preferences.view(),
          contentPackages:
            request.scope === "orchestration"
              ? []
              : await this.#content.listCurrentTreeContentPackages(),
          playPresets: await this.#playPresets.list(),
          model: await this.#models.view(),
          worlds:
            request.scope === "orchestration"
              ? []
              : await this.#worlds.listWorlds(),
          storageNotices: this.#storageNotices(),
        };
      case "preferences.read":
        return this.#preferences.view();
      case "preferences.save": {
        const preferences = await this.#preferences.save({
          ...(request.locale === undefined ? {} : { locale: request.locale }),
          ...(request.reading === undefined
            ? {}
            : { reading: request.reading }),
        });
        this.#locale = preferences.locale;
        this.#compiler.setLocale(this.#locale);
        await this.#playPresets.syncBuiltinDefaultLocale();
        return preferences;
      }
      case "protagonist-templates.read":
        return this.#protagonistTemplates.view();
      case "protagonist-templates.save":
        return this.#protagonistTemplates.save(request);
      case "protagonist-templates.copy":
        return this.#protagonistTemplates.copy(request.id);
      case "protagonist-templates.delete":
        return this.#protagonistTemplates.delete(request.id);
    }
  }

  get contentArchives() {
    return this.#content.archives;
  }
  async importContentArchive(source: Readable, title?: string) {
    return summarizeContentPackage(
      await this.#content.importPortableContentPackageStream(source, title),
    );
  }

  async #mediaCommand(request: MediaRequest): Promise<unknown> {
    switch (request.type) {
      case "media.list":
        return this.media.list(request.owner);
      case "media.add":
        return this.media.add(request.owner, request);
      case "media.update":
        return this.media.update(request.owner, request.id, request);
      case "media.propose":
        return this.media.propose(request.owner, request);
      case "media.fill":
        return this.media.fill(request.owner, request.id, request.source);
      case "media.generate.start":
        return this.media.startGeneration(
          request.owner,
          request.id,
          request,
          request.replaceOperationId,
        );
      case "media.generate.resume":
        return this.media.resumeGeneration(
          request.owner,
          request.id,
          request.operationId,
        );
      case "media.generate.finish":
        return this.media.finishGeneration(
          request.owner,
          request.id,
          request.operationId,
        );
      case "media.visual-style.set":
        return this.media.setVisualStyle(request.owner, request.visualStyle);
      case "media.suggest": {
        const owner = request.owner;
        const [gallery, settings] = await Promise.all([
          this.media.list(owner),
          this.#objectConfiguration.preferences(owner),
        ]);
        let target = "";
        if (request.storyMessageId !== undefined) {
          if (owner.kind !== "world" || request.documentRef !== undefined)
            throw new V1ProtocolError(
              "invalid_request",
              "Select one committed story passage or document.",
            );
          const message = (
            await this.#worlds.openHistoryQuery(owner.id)
          ).messages.find(
            (entry) =>
              entry.id === request.storyMessageId && entry.role === "narrator",
          );
          if (message === undefined)
            throw new V1ProtocolError(
              "invalid_request",
              "The selected story passage is unavailable.",
            );
          // ADR-0041 captured the public background on this original message.
          // It is never reconstructed from the world's current documents or
          // private state; absent annotations remain absent.
          target = renderHistoryMessage(message, this.#locale);
        } else if (request.documentRef) {
          let snapshot: WorldDocumentStore;
          if (owner.kind === "package") {
            const p = await this.#content.readCurrentTreeContentPackage(
              owner.id,
            );
            snapshot = WorldDocumentStore.open({
              layout: "content_package",
              mediaAssets: gallery.assets,
              files: p.files,
            });
          } else {
            const b = await this.#worlds.bindPlayCallChain(owner.id);
            snapshot = WorldDocumentStore.open({
              layout: "world_state",
              mediaAssets: gallery.assets,
              files: Object.entries(b.files)
                .filter(([path]) => path.startsWith("state/"))
                .map(([path, contents]) => ({ path, contents })),
            });
          }
          const result = snapshot.query({
            kind: "read_document",
            document: { shortRef: request.documentRef.replace(/^@/u, "") },
            referenceProjection: "short_ref",
          });
          if (!result.ok || result.kind !== "read_document")
            throw new V1ProtocolError(
              "invalid_request",
              "The selected reference document is unavailable",
            );
          target = `# ${result.document.title}\n\n${result.body.slice(0, 12_000).toWellFormed()}`;
        }
        const host = await this.#modelHost(settings.connectionId).catch(
          (cause: unknown) => {
            if (cause instanceof ModelConnectionUnavailableError)
              throw new V1ProtocolError(
                "invalid_request",
                this.#locale === "zh-CN"
                  ? "请选择文字模型，或直接填写绘图提示词。"
                  : "Select a text model or write your own image prompt.",
                { cause },
              );
            throw cause;
          },
        );
        const release = this.#generationActivity?.start();
        try {
          return await suggestMediaPrompt(
            {
              target,
              visualStyle: gallery.visualStyle,
              intent: request.intent ?? "",
            },
            host,
            this.#locale,
          );
        } finally {
          release?.();
        }
      }
    }
  }

  async #backgroundCommand(request: BackgroundRequest): Promise<unknown> {
    switch (request.type) {
      case "world.backgrounds.list":
        return this.backgrounds.listWorld(request.worldId);
      case "content.backgrounds.list":
        return this.backgrounds.listPackage(request.packageId);
      case "content.backgrounds.add":
        return this.backgrounds.add(
          request.packageId,
          request.title,
          request.source,
        );
      case "content.backgrounds.remove":
        return this.backgrounds.remove(request.packageId, request.id);
      case "content.backgrounds.suggest": {
        const id = request.packageId;
        const [content, settings] = await Promise.all([
          this.#content.readCurrentTreeContentPackage(id),
          this.#objectConfiguration.preferences({ kind: "package", id }),
        ]);
        const host = await this.#modelHost(settings.connectionId).catch(
          (cause: unknown) => {
            if (cause instanceof ModelConnectionUnavailableError)
              throw new V1ProtocolError(
                "invalid_request",
                this.#locale === "zh-CN"
                  ? "请为内容包选择可用的文字模型，或直接填写图片描述。"
                  : "Choose an available text model for this package or write your own image description.",
                {
                  cause,
                  details: { reason: "background_prompt_connection_missing" },
                },
              );
            throw cause;
          },
        );
        const release = this.#generationActivity?.start();
        try {
          return await suggestBackgroundPrompt(content, host, this.#locale);
        } finally {
          release?.();
        }
      }
    }
  }

  async #bindObject(target: ObjectTarget) {
    const settings = await this.#objectConfiguration.preferences(target);
    const [host, playPreset] = await Promise.all([
      this.#modelHost(settings.connectionId),
      this.#objectConfiguration.bindPreset(settings),
    ]);
    return { host, playPreset };
  }

  async #modelHost(
    connectionId?: string,
    retainRoute = true,
  ): Promise<FileNativeModelHost> {
    const { connection, fingerprint } =
      await this.#models.bindForSend(connectionId);
    return new FileNativeModelHost(
      connection,
      this.#modelFetch,
      this.#failureLog,
      false,
      retainRoute ? fingerprint : undefined,
    );
  }

  async #retryModelHost(
    route: FrozenConnectionRoute,
  ): Promise<FileNativeModelHost> {
    const { connection, fingerprint } = await this.#models.bindFrozen(route);
    return new FileNativeModelHost(
      connection,
      this.#modelFetch,
      this.#failureLog,
      false,
      fingerprint,
    );
  }

  async #matchingModelHost(
    binding: ModelHostBinding,
  ): Promise<FileNativeModelHost> {
    return new FileNativeModelHost(
      await this.#models.bindMatching(binding),
      this.#modelFetch,
      this.#failureLog,
    );
  }

  #storageNotices(): { surface: string; message: string }[] {
    const notices = [];
    const recovery = this.#playPresets.recovery;
    if (recovery !== null)
      notices.push({
        surface:
          this.#locale === "zh-CN" ? "编排方案库" : "Orchestration library",
        message:
          this.#locale === "zh-CN"
            ? `无法读取编排方案库。已重建默认库，原始文件备份在 ${recovery.quarantinedPath}（${recovery.message}）。`
            : `The orchestration library could not be read (${recovery.message}). A default library was rebuilt. The original file is backed up at ${recovery.quarantinedPath}.`,
      });
    return notices;
  }
}

function defaultSettingPreviewHost(): Record<string, string> {
  return {
    "frame.yaml": `format: narraeon.host-frame/v1
roles:
  runtime_system:
    - builtin: runtime.play-contract
    - builtin: runtime.tool-contract
    - builtin: runtime.operation-contract
  author_instruction:
    - include: world.instructions
  world_context:
    - builtin: runtime.coverage
    - include: world.context
`,
  };
}
