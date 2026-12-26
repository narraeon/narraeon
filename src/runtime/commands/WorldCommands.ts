import { readPackageOrchestrationRecommendation } from "../../shared/package-orchestration.ts";
import type { ObjectConfiguration } from "../config/ObjectConfiguration.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { WorldExtensionsView } from "../../protocol/worldExtensions.ts";
import { readPlayerViewPresentations } from "../../shared/player-view-presentation.ts";
import { builtinStatusPanelId } from "../../shared/first-party-play-preset-templates.ts";
import type {
  PlayerViewDiagnostic,
  RenderedPlayerView,
} from "../../protocol/playerViews.ts";
import {
  projectArtifactForFrontend,
  projectDebugArtifactForFrontend,
  type FrontendBundleFailure,
  type FrontendArtifactDebugRecord,
} from "../extension/FrontendExtensionBundle.ts";
import {
  projectPlayerViewPanels,
  projectWorldPlayerViewPanels,
  type FrontendPlayerViewPanelProjection,
} from "../extension/PlayerViewPanelProjector.ts";
import { PackageScriptPermissions } from "../extension/PackageScriptPermissions.ts";
import type { FileNativeArtifactStore } from "../artifact/FileNativeArtifactStore.ts";
import type { WorldArchives } from "../archive/WorldArchives.ts";
import type { ContentWorkspace } from "../content/ContentWorkspace.ts";
import type { PlayCallChain } from "../play/PlayCallChain.ts";
import type { ModelConnectionStore } from "../model/ModelConnectionStore.ts";
import { FileNativeModelHost } from "../model/FileNativeModelAdapters.ts";
import {
  FileNativePlayPresetError,
  presetHostBinding,
  type FileNativePlayPresetStore,
  type PlayPresetBinding,
} from "../play/FileNativePlayPresetStore.ts";
import { type FileNativeWorldStore } from "../world/FileNativeWorldStore.ts";
import type { WorldRevisionSession } from "../world-revision/WorldRevisionSession.ts";
import { readPlayTimeline, readingCurrentEndpoint } from "./CommandQueries.ts";
import type { CommandFor } from "./Command.ts";

interface WorldCommandsServices {
  objectConfiguration: ObjectConfiguration;
  worlds: FileNativeWorldStore;
  worldArchives: WorldArchives;
  content: ContentWorkspace;
  models: ModelConnectionStore;
  playPresets: FileNativePlayPresetStore;
  playCallChains: PlayCallChain;
  worldRevisions: WorldRevisionSession;
  artifacts: FileNativeArtifactStore;
  locale: () => AppLocale;
}

export class WorldCommands {
  readonly #services: WorldCommandsServices;

  constructor(services: WorldCommandsServices) {
    this.#services = services;
  }

  readWorld(worldId: string) {
    return readingCurrentEndpoint(async () => {
      await this.#services.objectConfiguration.worldPreferences(worldId);
      const head = await this.#services.worlds.currentHead(worldId);
      const playerViews = await this.#services.worlds.renderPlayerViewsAtHead(
        worldId,
        head,
      );
      const extensionControls = await this.#currentExtensionControls(
        worldId,
        head,
      );
      const [playerViewPanels, playTimeline, revisionEpoch] = await Promise.all(
        [
          this.#frontendPlayerViewPanels(
            worldId,
            head,
            playerViews,
            extensionControls,
          ),
          readPlayTimeline(
            this.#services.worlds,
            this.#services.playCallChains,
            worldId,
            40,
            undefined,
            head,
          ),
          this.#services.worldRevisions.activeEpoch(worldId),
        ],
      );
      return {
        worldId: worldId,
        head,
        state: [],
        control: [],
        history: [],
        runtime: { head, surfaces: "lazy" },
        playerViews,
        committedMessages: [],
        artifacts: [],
        extensions: [],
        playerViewPanels,
        extensionControls,
        suppressedPlayerViewIds: await this.#suppressedPlayerViewIds(
          worldId,
          extensionControls,
          playerViewPanels,
        ),
        artifactDebug: [],
        playCallChain: null,
        playTimeline,
        worldRevision: revisionEpoch,
        archiveNeedsFreshContext:
          await this.#services.worlds.archiveNeedsFreshContext(worldId),
      };
    });
  }

  async handle(
    request: Exclude<
      CommandFor<"world" | "artifacts">,
      CommandFor<"world.revision" | "world.play-context" | "world.backgrounds">
    >,
  ): Promise<unknown> {
    switch (request.type) {
      case "world.package-scripts.read":
        return this.#services.worlds.packageScriptPermissions(request.worldId);
      case "world.package-scripts.set":
        return this.#services.worlds.packageScriptPermissions(
          request.worldId,
          request.enabled,
        );
      case "world.create": {
        const [package_, packageScriptGrants] = await Promise.all([
          this.#services.content.readCurrentTreeContentPackage(
            request.packageId,
            true,
          ),
          this.#services.content.readPackageScriptGrants(request.packageId),
        ]);
        const recommended = readPackageOrchestrationRecommendation(
          package_.files,
        );
        const { preferences, effective } =
          await this.#services.objectConfiguration.newWorldPreferences(
            request.packageId,
            {
              gameplay: package_.gameplay,
              ...(recommended === undefined ? {} : { recommended }),
            },
          );
        const connection =
          request.model === undefined
            ? null
            : await this.#services.models.bindActiveIfPresent(
                preferences.connectionId,
              );
        const preset =
          connection === null
            ? undefined
            : await this.#services.objectConfiguration
                .bindPreset(effective)
                .catch((error: unknown) => {
                  if (!(error instanceof FileNativePlayPresetError))
                    throw error;
                });
        return this.#services.worlds.createFromContentPackage({
          operationId: request.operationId,
          sourcePackageId: request.packageId,
          sourcePackageTitle: package_.title,
          packageScriptGrants,
          packageFiles: package_.files,
          preferences,
          ...(connection === null || preset === undefined
            ? {}
            : {
                prompt: {
                  hostBinding: presetHostBinding(preset),
                  playPreset: preset,
                  modelBinding: new FileNativeModelHost(connection).binding(),
                  modelPrompt: connection.modelPrompt,
                },
              }),
        });
      }
      case "world.creation-outcome":
        return this.#services.worlds.getCreationOutcome(request.operationId);
      case "world.rename":
        return this.#services.worlds.renameWorld(request.worldId, request.name);
      case "world.story.export":
        return this.#services.worlds.exportStory(
          request.worldId,
          request.format,
          this.#services.locale(),
        );
      case "world.delete":
        return this.#services.worlds.deleteWorld(request.worldId, async () => {
          await this.#services.worlds.assertWorldRevisionUnlocked(
            request.worldId,
          );
          await this.#services.playCallChains.abortWorld(request.worldId);
          this.#services.playCallChains.forgetWorld(request.worldId);
        });
      case "world.archive.export":
        return this.#services.worldArchives.exportWorld(request);
      case "world.archive.import":
        return this.#services.worldArchives.importWorld(request);
      case "world.read":
        return this.readWorld(request.worldId);
      case "world.surface.read":
        if (request.surface === "control" && request.controlDraft === true)
          return this.#services.worlds.readControlEditor(
            request.worldId,
            request.head,
          );
        return request.surface === "runtime"
          ? this.#services.worlds.readSurface(
              request.worldId,
              "runtime",
              request.head,
            )
          : this.#services.worlds.readSurface(
              request.worldId,
              request.surface,
              request.head,
            );
      case "world.extensions.read":
        return this.#services.worlds.extensionControls(
          request.worldId,
          await this.#worldPresetOrNull(request.worldId),
          this.#services.locale(),
        );
      case "world.extensions.set": {
        const result = await this.#services.worlds.extensionControls(
          request.worldId,
          await this.#worldPresetOrNull(request.worldId),
          this.#services.locale(),
          request,
        );
        return result;
      }
      case "world.play-decorations.read":
        return readingCurrentEndpoint(async () => {
          for (;;) {
            const head = await this.reconcileArtifacts(request.worldId);
            const extensionControls = await this.#currentExtensionControls(
              request.worldId,
              head,
            );
            const [projection, artifactDebug] = await Promise.all([
              this.#frontendDecorations(request.worldId),
              this.#frontendDebug(request.worldId),
            ]);
            const playerViews =
              await this.#services.worlds.renderPlayerViewsAtHead(
                request.worldId,
                head,
              );
            const playerViewPanels = await this.#frontendPlayerViewPanels(
              request.worldId,
              head,
              playerViews,
              extensionControls,
            );
            const suppressedPlayerViewIds = await this.#suppressedPlayerViewIds(
              request.worldId,
              extensionControls,
              playerViewPanels,
            );
            // Never attach a newer controls revision to a projection read before
            // that choice was accepted. Concurrent toggles restart this read.
            if (
              (await this.#services.worlds.extensionControlsRevision(
                request.worldId,
              )) !== extensionControls.revision
            )
              continue;
            return {
              head,
              ...projection,
              artifactDebug,
              playerViews,
              playerViewPanels,
              extensionControls,
              suppressedPlayerViewIds,
            };
          }
        });
      case "artifacts.read":
        await this.reconcileArtifacts(request.worldId);
        return (
          await this.#frontendDecorations(request.worldId, request.channel)
        ).artifacts;
      case "artifacts.debug":
        await this.reconcileArtifacts(request.worldId);
        return this.#frontendDebug(request.worldId, request.operationId);
      case "world.control-draft.save":
        await this.#services.worlds.assertWorldRevisionUnlocked(
          request.worldId,
        );
        return this.#services.worlds.saveControlDraft(
          request.worldId,
          request.files,
          request.baseFingerprint,
        );
      case "world.control-draft.discard":
        return this.#services.worlds.discardControlDraft(
          request.worldId,
          request.expectedFingerprint,
        );
      case "world.control-draft.preview": {
        const prompt = {
          ...(await this.#promptBinding(request.worldId)),
          playerInput:
            this.#services.locale() === "zh-CN"
              ? "预览世界控制。"
              : "Preview world control.",
        };
        return this.#services.worlds.previewControlDraft(
          request.worldId,
          prompt,
          request.expectedFingerprint,
        );
      }
      case "world.control-draft.apply": {
        const prompt = {
          ...(await this.#promptBinding(request.worldId)),
          playerInput:
            this.#services.locale() === "zh-CN"
              ? "预览世界控制。"
              : "Preview world control.",
        };
        return this.#services.worlds.applyControlDraft(
          request.worldId,
          prompt,
          request.expectedFingerprint,
          request.expectedPreviewFingerprint,
        );
      }
      case "world.derive": {
        const locale = this.#services.locale();
        const result = await this.#services.playCallChains.deriveWorld({
          operationId: request.operationId,
          sourceWorldId: request.sourceWorldId,
          sourceHead: request.sourceHead,
          hostPresetId: "world-derive",
          locale,
        });
        await this.#reconcileResultArtifacts(result);
        return { outcome: result.outcome, world: result.world };
      }
    }
  }
  async reconcileArtifacts(worldId: string): Promise<string> {
    const { head, operationId } =
      await this.#services.worlds.currentEndpoint(worldId);
    await this.#services.artifacts.reconcileHead(
      worldId,
      head,
      operationId ?? undefined,
    );
    return head;
  }

  async #frontendDecorations(worldId: string, channel?: string) {
    await this.#currentExtensionControls(worldId);
    const summaries =
      await this.#services.artifacts.readExtensionSummaries(worldId);
    const targets = await this.#services.worlds.playTimeline.resolveReplies(
      worldId,
      summaries.flatMap((item) =>
        item.attachment === undefined ? [] : [item.attachment],
      ),
    );
    const matches = (attachment: {
      contextId: string;
      eventId: number;
      head: string;
    }) =>
      targets.find(
        (target) =>
          target.contextId === attachment.contextId &&
          target.eventId === attachment.eventId &&
          target.head === attachment.head,
      );
    const extensions = summaries
      .filter(
        (item) =>
          item.attachment === undefined ||
          matches(item.attachment) !== undefined,
      )
      .sort(
        (left, right) =>
          Number(left.head?.replace("commit:", "") ?? 0) -
          Number(right.head?.replace("commit:", "") ?? 0),
      );
    const artifacts = await this.#services.artifacts.readActiveProjection(
      worldId,
      channel,
      targets,
    );
    const projected = (
      await Promise.all(
        artifacts.map(async (artifact) => {
          const { renderer, ...safeArtifact } = artifact;
          void renderer;
          const resolved = await this.#frontendBinding(
            artifact.playPresetId,
            artifact.playPresetRevision,
          );
          return {
            ...safeArtifact,
            ...(artifact.attachment === undefined
              ? {}
              : {
                  reply: matches(artifact.attachment)!,
                }),
            frontend: projectArtifactForFrontend(
              artifact,
              resolved.binding,
              resolved.failure,
              artifact.requestId.startsWith("package:") &&
                artifact.frozenPresentation !== undefined &&
                (
                  await this.#services.worlds.readPackageScriptGrants(worldId)
                ).includes(
                  PackageScriptPermissions.fingerprint(
                    artifact.frozenPresentation.files,
                  ),
                ),
            ),
          };
        }),
      )
    ).filter(
      (artifact) =>
        artifact.frontend.mount !== "story" || artifact.reply !== undefined,
    );
    return { artifacts: projected, extensions };
  }

  async #worldPresetOrNull(worldId: string): Promise<PlayPresetBinding | null> {
    try {
      return await this.#worldPreset(worldId);
    } catch (error) {
      if (!(error instanceof FileNativePlayPresetError)) throw error;
      return null;
    }
  }

  async #currentExtensionControls(
    worldId: string,
    head?: string,
  ): Promise<WorldExtensionsView> {
    return this.#services.worlds.extensionControls(
      worldId,
      await this.#worldPresetOrNull(worldId),
      this.#services.locale(),
      undefined,
      head,
    );
  }

  async #suppressedPlayerViewIds(
    worldId: string,
    controls: WorldExtensionsView,
    panels: FrontendPlayerViewPanelProjection[],
  ): Promise<string[]> {
    const binding = await this.#worldPresetOrNull(worldId);
    return [
      ...new Set([
        ...(binding?.definition.playerViewPanels ?? [])
          .filter((panel) =>
            controls.items.some(
              (item) => item.kind === "panel" && item.id === panel.id,
            ),
          )
          .map((panel) => panel.source.view),
        ...panels.map((panel) => panel.source.viewId),
        ...controls.items
          .filter((item) => item.kind === "view" && !item.enabled)
          .map((item) => item.id),
      ]),
    ];
  }

  async #frontendPlayerViewPanels(
    worldId: string,
    head: string,
    playerViews: {
      views: RenderedPlayerView[];
      diagnostics: PlayerViewDiagnostic[];
    },
    controls: WorldExtensionsView,
  ): Promise<FrontendPlayerViewPanelProjection[]> {
    const [control, grants, binding] = await Promise.all([
      this.#services.worlds.readSurface(worldId, "control", head),
      this.#services.worlds.readPackageScriptGrants(worldId),
      this.#worldPresetOrNull(worldId),
    ]);
    const files = control.map((file) => ({
      ...file,
      path: `control/${file.path}`,
    }));
    const { presentations } = readPlayerViewPresentations(files);
    const hiddenViewIds = new Set(
      controls.items
        .filter((item) => item.kind === "view" && !item.enabled)
        .map((item) => item.id),
    );
    const source = { worldId, head, playerViews };
    const localPanels = projectWorldPlayerViewPanels(
      source,
      files,
      grants,
      hiddenViewIds,
    );
    if (binding === null) return localPanels;
    const sharedPanels = projectPlayerViewPanels(
      { ...source, binding },
      controls.items.some(
        (item) =>
          item.kind === "panel" &&
          item.id === builtinStatusPanelId &&
          item.enabled,
      )
        ? {
            locale: this.#services.locale(),
            hiddenViewIds,
            coveredViewIds: new Set(presentations.keys()),
          }
        : undefined,
    ).filter((panel) =>
      controls.items.some(
        (item) =>
          item.kind === "panel" && item.id === panel.panelId && item.enabled,
      ),
    );
    return [
      ...localPanels,
      ...sharedPanels.filter(
        (panel) => !presentations.has(panel.source.viewId),
      ),
    ];
  }

  async #frontendDebug(
    worldId: string,
    operationId?: string,
  ): Promise<FrontendArtifactDebugRecord[]> {
    const records = await this.#services.artifacts.readDebug(
      worldId,
      operationId,
    );
    return Promise.all(
      records.map(async (record) => {
        const { renderer, ...safeRecord } = record;
        void renderer;
        const resolved = await this.#frontendBinding(
          record.playPresetId,
          record.playPresetRevision,
        );
        return {
          ...safeRecord,
          frontend: projectDebugArtifactForFrontend(
            record,
            resolved.binding,
            resolved.failure,
            record.requestId.startsWith("package:") &&
              record.frozenPresentation !== undefined &&
              (
                await this.#services.worlds.readPackageScriptGrants(worldId)
              ).includes(
                PackageScriptPermissions.fingerprint(
                  record.frozenPresentation.files,
                ),
              ),
          ),
        };
      }),
    );
  }

  async #frontendBinding(
    id: string,
    revision: string,
  ): Promise<{
    binding: PlayPresetBinding | null;
    failure: FrontendBundleFailure;
  }> {
    try {
      return {
        binding: await this.#services.playPresets.bindRevision(id, revision),
        failure: "missing_revision",
      };
    } catch (error: unknown) {
      // A historical revision is intentionally not replaced with current.
      if (
        !(error instanceof FileNativePlayPresetError) ||
        error.code === "store_invalid"
      )
        throw error;
      return {
        binding: null,
        failure:
          error.code === "revision_not_found" || error.code === "not_found"
            ? "missing_revision"
            : "invalid_revision",
      };
    }
  }

  async #reconcileResultArtifacts(
    result: unknown,
    fallbackWorldId?: string,
  ): Promise<void> {
    const candidate = isRecord(result) ? result : undefined;
    const nestedWorld =
      candidate !== undefined && isRecord(candidate.world)
        ? candidate.world
        : undefined;
    const worldId =
      (candidate !== undefined && typeof candidate.worldId === "string"
        ? candidate.worldId
        : undefined) ??
      (nestedWorld !== undefined && typeof nestedWorld.worldId === "string"
        ? nestedWorld.worldId
        : undefined) ??
      fallbackWorldId;
    if (worldId === undefined) return;
    await this.reconcileArtifacts(worldId);
  }

  #worldPreset(id: string) {
    return this.#services.objectConfiguration.preset({ kind: "world", id });
  }

  async #promptBinding(id: string) {
    const settings = await this.#services.objectConfiguration.preferences({
      kind: "world",
      id,
    });
    const [preset, connection] = await Promise.all([
      this.#services.objectConfiguration.bindPreset(settings),
      this.#services.models.bind(settings.connectionId),
    ]);
    const modelHost = new FileNativeModelHost(connection);
    return {
      hostBinding: presetHostBinding(preset),
      playPreset: preset,
      modelBinding: modelHost.binding(),
      modelPrompt: modelHost.modelPrompt(),
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
