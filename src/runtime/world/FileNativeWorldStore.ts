import { pruneStoryImageAttachments } from "../image/StoryImageAttachments.ts";
import { publicDisplayImage } from "../../protocol/playerImages.ts";
import type { MediaAsset } from "../../protocol/media.ts";
import {
  MediaStore,
  isManagedMediaFile,
  mediaIndexPath,
  parseMediaIndex,
  legacyWorldMedia,
} from "../image/MediaStore.ts";
import {
  builtinOrchestrationId,
  defaultOrchestrationKey,
} from "../../shared/builtin-orchestration-templates.ts";
import { migrateLegacyPlayerViews } from "../extension/LegacyPlayerViewMigration.ts";
import type { PlayPresetDefinition } from "../play/FileNativePlayPresetStore.ts";
import { isNarrativeTextFormat } from "../../shared/dialogue-format.ts";
import {
  isPlayerActionIdentity,
  playHistoryMetadata,
  type PlayHistoryMetadata,
} from "../../shared/action-identity.ts";
import { packageOrchestrationPath } from "../../shared/package-orchestration.ts";
import type { ObjectPreferences } from "../../protocol/objectPreferences.ts";
import {
  readObjectPreferences,
  writeObjectPreferences,
} from "../config/ObjectPreferencesFile.ts";
import { hasImageFileError } from "../image/ImageFiles.ts";
import {
  backgroundFolder,
  isBackgroundPath,
} from "../image/BackgroundFiles.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import type { V1Request, V1ControlDraftView } from "../../protocol/v1.ts";
import { compareWorldActivity } from "../../shared/world-activity-order.ts";
import {
  captureNarrativeOrigin,
  snapshotBackground,
  isHistoryBackground,
  type HistoryBackground,
} from "../history/HistoryBackground.ts";
import {
  FileNativeArtifactStore,
  forkArtifactClosure,
} from "../artifact/FileNativeArtifactStore.ts";
import { hasCurrentWorldStorage } from "./WorldStorageFormat.ts";
import { preOneUpgradeRequired } from "../shared/preOneUpgradeRequired.ts";
import { WorldExtensionRequests } from "../extension/WorldExtensionRequests.ts";
import {
  WorldExtensionControls,
  extensionDefinitions,
} from "../extension/WorldExtensionControls.ts";
import type { WorldExtensionChoice } from "../../protocol/worldExtensions.ts";
import type { PlayPresetBinding } from "../play/FileNativePlayPresetStore.ts";
import {
  defaultAppLocale,
  type AppLocale,
} from "../../protocol/appPreferences.ts";
import {
  derivedDisplayName,
  localDisplayNameLimit,
} from "../DerivedDisplayName.ts";
import {
  assertSameGameplay,
  gameplayPath,
  readGameplay,
  type Gameplay,
} from "../../protocol/gameplay.ts";
import type { V1StoryExport, V1StoryExportFormat } from "../../protocol/v1.ts";
import { HistoryQuery } from "../history/HistoryQuery.ts";
import { createHistoryQuery } from "../history/HistoryTools.ts";
import { exportStory } from "../history/StoryExport.ts";
import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";
import { PackageScriptPermissions } from "../extension/PackageScriptPermissions.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  cp,
  mkdir,
  readFile,
  readdir,
  lstat,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";

import {
  contentTreeFileFromBytes,
  type ContentTreeFile,
} from "../content/ContentTreeFile.ts";
import {
  inspectContentPackageCurrentTree,
  isContentPackageWorldDocumentPath,
  type FileNativeContentDocument,
} from "../content/FileNativeContentTree.ts";
import {
  FileNativePromptCompiler,
  type FileNativePromptInput,
  type MaterialSelection,
  type PromptPreview,
} from "../prompt/FileNativePromptCompiler.ts";
import { mediaAssetView } from "../../protocol/media.ts";
import { renderPlayerImages } from "../../shared/PlayerImageRenderer.ts";
import { PlayerViewRenderer } from "../../shared/PlayerViewRenderer.ts";
import { WorldDocumentStore } from "./WorldDocumentStore.ts";
import {
  readWorldActivity,
  updateWorldActivity,
  type WorldActivity,
  type WorldActivitySummary,
} from "./WorldActivity.ts";
import { FileNativePlayTimelineStore } from "../play/FileNativePlayTimelineStore.ts";
import { FileNativePlayAdvanceStore } from "../play/FileNativePlayAdvanceStore.ts";
import {
  isCorrectionCommit,
  WorldAuthorityError,
  WorldLedgerAuthority,
  type WorldCommitMode,
  type WorldRecoveredEndpoint,
  type WorldTurnCommit,
  type WorldHistoryMessage,
} from "./WorldLedgerAuthority.ts";
import {
  forgetLedger,
  planForkLedger,
  recoverIncomplete,
  rewindTo,
  WorldTurnLedgerError,
} from "./WorldTurnLedger.ts";
import {
  FileNativeWorldOperationCoordinator,
  WorldOperationBusyError,
  type WorldRevisionLockHandle,
} from "./WorldOperationCoordinator.ts";
import {
  committedHistoryEntries,
  historyMetadataRecord,
  projectFileNativeHistorySurface,
  projectHistoryBackgrounds,
  historyBackgroundRecord,
} from "./FileNativeHistoryProjection.ts";

const publicationFile = "publication.json";
const localMetadataFile = "local.json";

export class FileNativeWorldCreationError extends RuntimeDomainError {
  readonly code:
    | "content_package_needs_repair"
    | "content_package_title_invalid"
    | "candidate_validation_failed"
    | "operation_conflict"
    | "endpoint_discarded"
    | "endpoint_read_conflict"
    | "world_corrupt"
    | "inconsistent_materialization";

  constructor(
    code: FileNativeWorldCreationError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "FileNativeWorldCreationError";
    this.code = code;
  }

  override toProtocolError(command: V1Request["type"]) {
    if (
      this.code === "endpoint_discarded" ||
      this.code === "endpoint_read_conflict"
    )
      return this.protocolError(this.code);
    if (
      (command === "world.archive.export" ||
        command === "world.delete" ||
        command === "play.chain.accept-partial") &&
      this.code === "operation_conflict"
    )
      return this.protocolError(this.code);
    if (
      command === "world.archive.export" &&
      this.code === "inconsistent_materialization"
    )
      return this.protocolError(this.code);
    return undefined;
  }
}

export class FileNativeWorldNotFoundError extends RuntimeDomainError {
  constructor(options?: ErrorOptions) {
    super("World does not exist", {
      ...options,
      receipt: {
        code: "invalid_request",
        commands: ["world.rename", "world.story.export", "world.delete"],
      },
    });
    this.name = "FileNativeWorldNotFoundError";
  }
}

type CreationPreviewInput = Pick<
  FileNativePromptInput,
  "hostBinding" | "modelBinding" | "modelPrompt"
> & { playerInput?: string; playPreset?: PlayPresetBinding };

export interface FileNativeWorldCreationInput {
  packageScriptGrants?: string[];
  operationId: string;
  sourcePackageId: string;
  sourcePackageTitle: string;
  packageFiles: readonly ContentTreeFile[];
  mediaSource?: MediaStore;
  prompt?: CreationPreviewInput;
  preferences?: ObjectPreferences;
}

interface CreatedWorld {
  outcome: "created";
  world: FileNativeWorldSummary;
}

export interface FileNativeWorldSummary extends WorldActivitySummary {
  worldId: string;
  title: string;
  parentEndpoint: "genesis";
  gameplay: Gameplay;
}

interface Publication extends Pick<
  FileNativeWorldSummary,
  "worldId" | "title" | "parentEndpoint"
> {
  schemaVersion: 1;
  operationId: string;
  sourceFingerprint: string;
}

interface WorldLocalMetadata {
  schemaVersion: 1;
  worldId: string;
  name: string;
}

interface Genesis {
  schemaVersion: 1;
  type: "file_native_genesis";
  worldId: string;
  operationId: string;
  parentEndpoint: "genesis";
  state: { path: string; sha256: string; canonicalBytes: string }[];
  control: { path: string; sha256: string; canonicalBytes: string }[];
  history: WorldHistoryMessage[];
  additionalMaterials: MaterialSelection[];
}

interface LegacyDerivationGenesis extends Genesis {
  derivedFrom?: { worldId: string; head: string };
  hostPresetId?: string;
}

export type FileNativeWorldCreationOutcome =
  | { outcome: "created"; world: FileNativeWorldSummary }
  | { outcome: "not_created" | "in_progress" };

export interface FileNativePlayBinding {
  worldId: string;
  parentHead: string;
  files: Record<string, string>;
  additionalMaterials: MaterialSelection[];
  history: Record<string, string>;
  historyVersion: string;
  mediaAssets?: readonly MediaAsset[];
  historyBackgrounds?: Record<string, HistoryBackground>;
  historyMetadata?: Record<string, PlayHistoryMetadata>;
  narrativeCheckpoint?: NarrativeCheckpoint | undefined;
}

export interface FileNativeStateChange {
  kind: "create" | "replace" | "delete";
  documentId: string;
  stableShortRef: string;
  relativePath: string;
  codec: "yaml" | "markdown";
  expectedPreviousHash: string | null;
  nextHash: string | null;
  canonicalNextBytes: string | null;
}

export type FileNativePlayCommit = WorldTurnCommit;

export type FileNativeOperationOutcome =
  | { outcome: "not_started" | "in_progress" }
  | {
      outcome: "committed";
      worldId: string;
      parentHead: string;
      head: string;
      commitDigest: string;
      historyAppend: Omit<WorldHistoryMessage, "messageId">[];
      nextAdditionalMaterials: MaterialSelection[];
      mode: WorldCommitMode;
    };

type CommittedOperationOutcome = Extract<
  FileNativeOperationOutcome,
  { outcome: "committed" }
>;

type OperationEntry =
  | { phase: "in_progress" }
  | { phase: "done"; outcome: CommittedOperationOutcome };

/**
 * Completed operations kept per world for same-process duplicate guards. A
 * pending player-revision intent resumes against its own world's entry, so
 * retention is per world: another world's traffic cannot evict it.
 */
const RETAINED_OPERATION_OUTCOMES_PER_WORLD = 256;

export interface FileNativeRecoveredEndpoint {
  worldId: string;
  head: string;
  state: ContentTreeFile[];
  history: WorldHistoryMessage[];
  additionalMaterials: MaterialSelection[];
  narrativeCheckpoint?: NarrativeCheckpoint | undefined;
}

export type FileNativeDerivationOutcome =
  | { outcome: "derived"; world: FileNativeWorldSummary }
  | { outcome: "not_derived" | "in_progress" };

export interface FileNativeWorldDerivationInput {
  operationId: string;
  sourceWorldId: string;
  sourceHead: string;
  hostPresetId: string;
  locale?: AppLocale;
  targetDataRoot?: string;
  targetName?: string;
  /** An unpublished closure, outside the world's library. */
  publish?: false;
  targetWorldRoot?: string;
  identityPrefix?: "import";
  resetPackageScriptPermissions?: boolean;
  /** Explicit portable binding, without machine-local model or preset IDs. */
  importedPreferences?: ObjectPreferences;
  /** Bind legacy same-device source at its first actual fork. */
  retainCompleteTimeline?: true;
  /** Additional idempotency identity for a higher-level branch request. */
  requestDiscriminator?: string;
  stageTarget?: (input: {
    targetWorldRoot: string;
    targetWorldId: string;
    binding: FileNativePlayBinding;
    sourceHead: string;
  }) => Promise<void>;
}

export class FileNativeWorldStore {
  readonly extensionRequests: WorldExtensionRequests;
  readonly #documentMaintenanceCache = new Map<
    string,
    Map<string, DocumentMaintenanceState>
  >();
  readonly #worldsRoot: string;
  // Process-local duplicate guard keyed by operation ID (ADR-0044): entries are
  // not persisted, so a restart forgets them and a repeated operation redoes.
  // Completed entries are bounded per world; in-progress entries are not.
  readonly #operationOutcomes = new Map<string, OperationEntry>();
  readonly #retainedOperationIds = new Map<string, string[]>();
  readonly #promptCompiler: FileNativePromptCompiler;
  readonly #activeControlUsers = new Map<string, Set<string>>();
  readonly #openingWorldRevisions = new Set<string>();
  readonly #archiveExports = new Set<string>();
  readonly operations: FileNativeWorldOperationCoordinator;
  readonly playTimeline: FileNativePlayTimelineStore;
  readonly playAdvances: FileNativePlayAdvanceStore;
  readonly #openingStorage = new Map<string, Promise<void>>();
  readonly #currentStorage = new Set<string>();
  readonly #mediaInitialized = new Set<string>();

  constructor(
    dataRoot: string,
    options: { promptCompiler?: FileNativePromptCompiler } = {},
  ) {
    const root = resolve(dataRoot);
    this.#worldsRoot = join(root, "worlds-file-native");
    this.extensionRequests = new WorldExtensionRequests(this.#worldsRoot);
    this.#promptCompiler =
      options.promptCompiler ?? new FileNativePromptCompiler();
    this.operations = new FileNativeWorldOperationCoordinator(root);
    this.playTimeline = new FileNativePlayTimelineStore(root, (worldId) =>
      this.currentHead(worldId),
    );
    this.playAdvances = new FileNativePlayAdvanceStore(root);
  }

  /**
   * Open a current-format world and recover any turn that did not finish before the process
   * stopped (ADR-0045). Runs once per world in the world's queue slot, so no
   * in-process advance can interleave with recovery. Concurrent callers share one
   * in-process promise.
   */
  async ensureCurrentStorage(worldId: string): Promise<void> {
    assertIdentity(worldId, "World ID");
    if (this.#currentStorage.has(worldId)) return;
    // A shared open may be queued behind this caller; when the caller
    // already holds the world, open inline instead of awaiting it.
    if (this.operations.isWorldHeld(worldId))
      return this.#ensureCurrentStorageSerialized(worldId);
    const existing = this.#openingStorage.get(worldId);
    if (existing !== undefined) return existing;
    const opening = this.#ensureCurrentStorageSerialized(worldId);
    this.#openingStorage.set(worldId, opening);
    try {
      await opening;
    } finally {
      if (this.#openingStorage.get(worldId) === opening)
        this.#openingStorage.delete(worldId);
    }
  }

  async #ensureCurrentStorageSerialized(worldId: string): Promise<void> {
    try {
      const root = join(this.#worldsRoot, worldId);
      await this.operations.withWorldAuthorityLock(worldId, async () => {
        // A caller queued behind the first open finds the world already open.
        if (this.#currentStorage.has(worldId)) return;
        const authority = new WorldLedgerAuthority(root);
        if (!(await hasCurrentWorldStorage(root))) {
          // Distinguish an unpublished/missing world from an older directory.
          await stat(root);
          throw preOneUpgradeRequired();
        }
        await recoverIncomplete(root, true);
        await authority.readHead();
        this.#currentStorage.add(worldId);
      });
    } catch (error: unknown) {
      if (
        error instanceof FileNativeWorldCreationError ||
        error instanceof RuntimeRequestRejection
      )
        throw error;
      if (isNodeError(error) && error.code === "ENOENT") {
        const root = await stat(join(this.#worldsRoot, worldId)).catch(
          (statError: unknown) => {
            if (isNodeError(statError) && statError.code === "ENOENT")
              return null;
            throw statError;
          },
        );
        if (root === null)
          throw new FileNativeWorldNotFoundError({ cause: error });
      }
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World storage is busy with another operation",
          { cause: error },
        );
      if (error instanceof WorldTurnLedgerError)
        throw new FileNativeWorldCreationError("world_corrupt", error.message, {
          cause: error,
        });
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        "World storage could not be opened",
        error instanceof Error ? { cause: error } : undefined,
      );
    }
  }

  async gameplay(worldId: string): Promise<Gameplay> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    return readWorldGameplayAt(root);
  }

  async readWorldSummary(worldId: string): Promise<FileNativeWorldSummary> {
    assertIdentity(worldId, "World ID");
    return readWorldSummaryAt(
      join(this.#worldsRoot, worldId),
      undefined,
      (rebuild) => this.operations.withWorldAuthorityLock(worldId, rebuild),
    );
  }

  async listWorlds(): Promise<FileNativeWorldSummary[]> {
    const entries = await this.#listWorldDirectories();
    const worlds: FileNativeWorldSummary[] = [];
    // Bound concurrent shell/head/cache reads even in a large workspace.
    for (let offset = 0; offset < entries.length; offset += 16) {
      worlds.push(
        ...(await Promise.all(
          entries
            .slice(offset, offset + 16)
            .map((entry) =>
              readWorldSummaryAt(
                join(this.#worldsRoot, entry.name),
                undefined,
                (rebuild) =>
                  this.operations.withWorldAuthorityLock(entry.name, rebuild),
              ),
            ),
        )),
      );
    }
    return worlds.sort(compareWorldActivity);
  }

  async listPreferenceWorldIds(includeUnbound = false): Promise<string[]> {
    const result: string[] = [];
    for (const entry of await this.#listWorldDirectories()) {
      const root = join(this.#worldsRoot, entry.name);
      // No ledger/history reads or migrations while pruning local metadata.
      if (
        (includeUnbound ||
          (await stat(join(root, "local-preferences.json")).then(
            () => true,
            (error: unknown) => {
              if (isNodeError(error) && error.code === "ENOENT") return false;
              throw error;
            },
          ))) &&
        (await hasCurrentWorldStorage(root))
      )
        result.push(entry.name);
    }
    return result;
  }

  async #listWorldDirectories() {
    await mkdir(this.#worldsRoot, { recursive: true, mode: 0o700 });
    return (await readdir(this.#worldsRoot, { withFileTypes: true })).filter(
      (entry) => entry.isDirectory() && !entry.name.startsWith("."),
    );
  }

  async #listWorldTitles(): Promise<string[]> {
    const entries = await this.#listWorldDirectories();
    const titles: string[] = [];
    for (let offset = 0; offset < entries.length; offset += 16) {
      const batch = await Promise.all(
        entries.slice(offset, offset + 16).map(async (entry) => {
          const root = join(this.#worldsRoot, entry.name);
          try {
            return await readWorldTitleAt(root, await readPublicationAt(root));
          } catch (error: unknown) {
            // A concurrently deleted world no longer occupies a title.
            if (isNodeError(error) && error.code === "ENOENT") return null;
            throw error;
          }
        }),
      );
      for (const title of batch) if (title !== null) titles.push(title);
    }
    return titles;
  }

  /** Explicit full-history read; independent of page and model projections. */
  async exportStory(
    worldId: string,
    format: V1StoryExportFormat,
    locale: AppLocale,
  ): Promise<V1StoryExport> {
    assertIdentity(worldId, "World ID", RuntimeRequestRejection);
    await this.ensureCurrentStorage(worldId);
    return this.operations.withWorldAuthorityLock(worldId, async () => {
      const root = join(this.#worldsRoot, worldId);
      const publication = await readPublicationAt(root);
      const title = await readWorldTitleAt(root, publication);
      const endpoint = await new WorldLedgerAuthority(root).recoverHeadResult();
      const history = new HistoryQuery(
        worldId,
        endpoint.history.map(({ messageId, role, exactText, ...metadata }) => ({
          ...playHistoryMetadata(metadata),
          id: messageId,
          role,
          text: exactText,
        })),
      );
      return exportStory(title, history.messages, format, locale);
    });
  }

  /** Open a published history snapshot without recovery writes. */
  async openHistoryQuery(worldId: string): Promise<HistoryQuery> {
    assertIdentity(worldId, "World ID");
    const root = join(this.#worldsRoot, worldId);
    try {
      await readPublicationAt(root);
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT")
        throw new FileNativeWorldNotFoundError({ cause: error });
      throw error;
    }

    const authority = new WorldLedgerAuthority(root);
    if (!(await hasCurrentWorldStorage(root))) throw preOneUpgradeRequired();
    const { history, historyVersion } =
      await authority.recoverCommittedHistory();
    return createHistoryQuery(
      worldId,
      committedHistoryEntries(history),
      historyVersion,
    );
  }

  /** Maintenance only: inspect the local file before opening an unrelated world. */
  readPreferenceFile(worldId: string): Promise<ObjectPreferences> {
    assertIdentity(worldId, "World ID", RuntimeRequestRejection);
    return readObjectPreferences(join(this.#worldsRoot, worldId));
  }

  async readPreferences(worldId: string): Promise<ObjectPreferences> {
    assertIdentity(worldId, "World ID", RuntimeRequestRejection);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    await this.ensureCurrentStorage(worldId);
    return this.readPreferenceFile(worldId);
  }

  updatePreferences(
    worldId: string,
    update: (current: ObjectPreferences) => Promise<ObjectPreferences>,
  ) {
    return this.operations.withWorldLocalMetadataMutation(worldId, async () => {
      const next = await update(await this.readPreferences(worldId));
      await writeObjectPreferences(join(this.#worldsRoot, worldId), next);
    });
  }

  async renameWorld(
    worldId: string,
    name: string,
  ): Promise<FileNativeWorldSummary> {
    assertIdentity(worldId, "World ID", RuntimeRequestRejection);
    const trimmed = name.trim();
    if (!validWorldName(trimmed))
      throw new RuntimeRequestRejection(
        "World name must contain 1 to 160 characters and no line breaks",
      );
    return this.operations.withWorldLocalMetadataMutation(worldId, async () => {
      const root = join(this.#worldsRoot, worldId);
      let publication: Publication;
      try {
        publication = await readPublicationAt(root);
      } catch (error: unknown) {
        if (isNodeError(error) && error.code === "ENOENT")
          throw new FileNativeWorldNotFoundError({ cause: error });
        throw error;
      }
      await this.ensureCurrentStorage(worldId);
      await publishJson(join(root, localMetadataFile), {
        schemaVersion: 1,
        worldId,
        name: trimmed,
      } satisfies WorldLocalMetadata);
      return readWorldSummaryAt(root, publication);
    });
  }

  /**
   * Delete a world and everything the runtime keeps under it. The exclusive
   * world-state mutation serializes deletion with play and respects the
   * persistent world-revision lock.
   */
  async deleteWorld(
    worldId: string,
    beforeDelete?: () => Promise<void>,
  ): Promise<{ deleted: true }> {
    assertIdentity(worldId, "World ID", RuntimeRequestRejection);
    const root = join(this.#worldsRoot, worldId);
    try {
      await readPublicationAt(root);
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT")
        throw new FileNativeWorldNotFoundError({ cause: error });
      throw error;
    }
    await beforeDelete?.();
    return this.operations.withExclusiveWorldStateMutation(worldId, () =>
      this.operations.withWorldAuthorityLock(worldId, async () => {
        forgetLedger(root);
        await rm(root, { recursive: true, force: true });
        // 删除期间的并发读取可能重新填充缓存，删除后再失效一次。
        forgetLedger(root);
        this.#currentStorage.delete(worldId);
        this.#mediaInitialized.delete(worldId);
        this.#documentMaintenanceCache.delete(worldId);
        for (const operationId of this.#retainedOperationIds.get(worldId) ?? [])
          this.#operationOutcomes.delete(operationId);
        this.#retainedOperationIds.delete(worldId);
        return { deleted: true } as const;
      }),
    );
  }

  /** Startup-only one-time ownership migration. The previous preset archive
   * remains the source for declarations that cannot be moved exactly. */
  async migrateLegacyPlayerViewPresentation(
    worldId: string,
    presetId: string,
    definition: PlayPresetDefinition,
  ): Promise<void> {
    if (definition.playerViewPanels.length === 0) return;
    const root = join(this.#worldsRoot, worldId);
    const head = await this.currentHead(worldId);
    const authority = new WorldLedgerAuthority(root);
    const current = await authority.recoverSurface("control", head);
    const controls = await WorldExtensionControls.read(root);
    const legacy = definition.playerViewPanels.map((panel) => ({
      panel,
      enabled:
        controls.entries[`preset:${presetId}:panel:${panel.id}`]?.override ??
        true,
    }));
    const original = current.map((file) => ({
      ...file,
      path: `control/${file.path}`,
    }));
    const migrated = migrateLegacyPlayerViews(
      original,
      legacy,
      definition.files,
    );
    // The view visibility is a local display setting, not a world commit, and
    // preserving it is valid even when an open revision prevents conversion.
    const before = JSON.stringify(controls.entries);
    for (const [id, enabled] of migrated.visibility) {
      const key = `view:${id}`;
      const previous = controls.entries[key];
      controls.entries[key] = {
        generation:
          (previous?.generation ?? 0) +
          (previous?.enabled === true && !enabled ? 1 : 0),
        enabled,
        override: enabled,
      };
    }
    if (JSON.stringify(controls.entries) !== before) {
      controls.revision++;
      await WorldExtensionControls.write(root, controls);
    }
    if (isDeepStrictEqual(migrated.files, original)) return;
    try {
      await this.operations.withExclusiveWorldStateMutation(
        worldId,
        async () => {
          // Existing drafts and unsettled play keep their original endpoint.
          const timeline = await this.playTimeline.readPage(worldId, 1);
          if (
            (this.#activeControlUsers.get(worldId)?.size ?? 0) > 0 ||
            (await this.#controlCandidate(root)) !== null ||
            (await this.readPlayerRevisionIntent(worldId)) !== null ||
            timeline.activeStatus === "running" ||
            timeline.activeCanRetry ||
            timeline.activeCanContinuePartial ||
            timeline.activePendingReplay ||
            timeline.activeAcceptablePartialEventId !== undefined ||
            (await this.currentHead(worldId)) !== head
          )
            return;
          const endpoint = await authority.recover();
          const next = migrated.files.map((file) => ({
            ...file,
            path: file.path.slice("control/".length),
          }));
          await this.#commitHistoryChange({
            operationId: `control-apply-${randomUUID()}`,
            worldId,
            parentHead: head,
            nextMaterials: worldNeutralMaterials(
              worldId,
              endpoint.additionalMaterials,
            ),
            stateChanges: [],
            mode: "control_apply",
            historyAppend: [],
            control: next,
          });
        },
      );
    } catch (error) {
      if (!(error instanceof WorldOperationBusyError)) throw error;
      // A revision lock owns this world; leave the original configuration in
      // the migration backup rather than editing the draft or historical head.
    }
  }

  async extensionControls(
    worldId: string,
    binding: PlayPresetBinding | null,
    locale: AppLocale,
    change?: { key: string; value: WorldExtensionChoice },
    expectedHead?: string,
  ) {
    assertIdentity(worldId, "World ID");
    const head = expectedHead ?? (await this.currentHead(worldId));
    const [control, playerViews] = await Promise.all([
      this.readSurface(worldId, "control", head),
      this.renderPlayerViewsAtHead(worldId, head),
    ]);
    const definitions = extensionDefinitions(
      binding,
      control.map((file) => ({ ...file, path: `control/${file.path}` })),
      playerViews.views,
      locale,
    );
    return this.operations.withWorldAuthorityLock(worldId, () =>
      FileNativeArtifactStore.withWorldControlsMutation(
        dirname(this.#worldsRoot),
        worldId,
        async () => {
          // Definitions were loaded before taking the lock; deletion may have
          // completed while this reader was waiting. Never recreate its shell.
          await readPublicationAt(join(this.#worldsRoot, worldId));
          const view = await WorldExtensionControls.resolve(
            join(this.#worldsRoot, worldId),
            definitions,
            binding?.id,
            change,
          );
          await this.extensionRequests.changed(worldId);
          return view;
        },
      ),
    );
  }
  /** Read effective extension choices at a historical cut without creating or
   * revoking controls before the player has committed the rewind. */
  async previewExtensionControlsAt(
    worldId: string,
    head: string,
    binding: PlayPresetBinding,
    locale: AppLocale,
  ) {
    const [control, playerViews] = await Promise.all([
      this.readSurface(worldId, "control", head),
      this.renderPlayerViewsAtHead(worldId, head),
    ]);
    const definitions = extensionDefinitions(
      binding,
      control.map((file) => ({ ...file, path: `control/${file.path}` })),
      playerViews.views,
      locale,
    );
    return WorldExtensionControls.resolve(
      join(this.#worldsRoot, worldId),
      definitions,
      binding.id,
      undefined,
      true,
    );
  }

  async extensionControlsRevision(worldId: string): Promise<number> {
    assertIdentity(worldId, "World ID");
    return (await WorldExtensionControls.read(join(this.#worldsRoot, worldId)))
      .revision;
  }

  async readPackageScriptGrants(worldId: string): Promise<string[]> {
    assertIdentity(worldId, "World ID");
    await this.currentHead(worldId);
    return PackageScriptPermissions.read(join(this.#worldsRoot, worldId));
  }

  async packageScriptPermissions(
    worldId: string,
    enabled?: boolean,
  ): Promise<{ enabled: boolean }> {
    assertIdentity(worldId, "World ID");
    const files = (await this.readSurface(worldId, "control")).map((file) => ({
      ...file,
      path: `control/${file.path}`,
    }));
    const root = join(this.#worldsRoot, worldId);
    if (enabled !== undefined)
      await PackageScriptPermissions.write(
        root,
        enabled ? PackageScriptPermissions.currentGrants(files) : [],
      );
    return PackageScriptPermissions.status(
      files,
      await PackageScriptPermissions.read(root),
    );
  }

  async createFromContentPackage(
    input: FileNativeWorldCreationInput & { prompt: CreationPreviewInput },
  ): Promise<CreatedWorld & { preview: PromptPreview }>;
  async createFromContentPackage(
    input: FileNativeWorldCreationInput,
  ): Promise<CreatedWorld & { preview?: PromptPreview }>;
  async createFromContentPackage(
    input: FileNativeWorldCreationInput,
  ): Promise<CreatedWorld & { preview?: PromptPreview }> {
    assertIdentity(input.operationId, "operation ID");
    assertIdentity(input.sourcePackageId, "Content-package local identity");
    if (
      input.sourcePackageTitle !== input.sourcePackageTitle.trim() ||
      !validWorldName(input.sourcePackageTitle)
    )
      throw new FileNativeWorldCreationError(
        "content_package_title_invalid",
        "The source content package has no valid standalone title",
      );
    const mediaIndex = input.packageFiles.find(
      (f) => f.path === mediaIndexPath,
    );
    const sourceMedia = input.mediaSource
      ? await input.mediaSource.read()
      : mediaIndex
        ? parseMediaIndex(JSON.parse(mediaIndex.contents))
        : undefined;
    const mediaAssets = sourceMedia?.assets ?? [];
    const textFiles = input.packageFiles.filter(
      (f) => !isManagedMediaFile(f.path),
    );
    const inspection = inspectContentPackageCurrentTree(textFiles, {
      mediaAssets,
    });
    if (inspection.status !== "usable") {
      throw new FileNativeWorldCreationError(
        "content_package_needs_repair",
        `Only a content package that passes all validation can create a world: ${inspection.issues
          .map(({ message }) => message)
          .join("；")}`,
      );
    }
    const sourceFiles = inspection.worldDocumentSnapshot.files.map(
      ({ path, contents, encoding }) => ({
        path,
        contents,
        ...(encoding === undefined ? {} : { encoding }),
      }),
    );
    const packageFiles = sourceFiles.filter(
      ({ path }) => path !== packageOrchestrationPath,
    );
    const stateSnapshot = WorldDocumentStore.open({
      layout: "world_state",
      mediaAssets,
      files: packageFiles
        .filter(({ path }) => isContentPackageWorldDocumentPath(path))
        .map(({ path, contents, encoding }) => ({
          path: toWorldStatePath(path),
          contents,
          ...(encoding === undefined ? {} : { encoding }),
        })),
    });
    assertEquivalentWorldDocumentSnapshots(inspection.documents, stateSnapshot);
    const state = selectSurface(stateSnapshot.files, "state/");
    const control = selectSurface(packageFiles, "control/");

    const legacySourceFingerprint = fingerprint(input.packageFiles);
    const sourceFingerprint = contentPackageCreationFingerprint(
      input.sourcePackageTitle,
      sourceMedia &&
        input.mediaSource &&
        (sourceMedia.assets.length || sourceMedia.visualStyle)
        ? [
            ...input.packageFiles,
            { path: mediaIndexPath, contents: JSON.stringify(sourceMedia) },
          ]
        : input.packageFiles,
    );
    const previous = await this.#readPublication(input.operationId);
    if (previous !== null) {
      if (
        previous.sourceFingerprint !== sourceFingerprint &&
        previous.sourceFingerprint !== legacySourceFingerprint
      ) {
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "The same operation ID is bound to a different creation payload",
        );
      }
      return {
        outcome: "created",
        world: await this.#currentSummary(previous),
        ...this.#creationPreview(
          input.prompt,
          packageFiles,
          previous.worldId,
          mediaAssets,
        ),
      };
    }

    // Preview happens before any staging write, so a slot/overlap/budget failure
    // cannot leave a partially published world.
    const worldId = `world-${operationDigest(input.operationId).slice(0, 24)}`;
    const preview = this.#creationPreview(
      input.prompt,
      packageFiles,
      worldId,
      mediaAssets,
    );
    const finalRoot = join(this.#worldsRoot, worldId);
    const stagingRoot = join(
      this.#worldsRoot,
      `.staging-${worldId}-${randomUUID()}`,
    );
    await mkdir(this.#worldsRoot, { recursive: true, mode: 0o700 });
    await rm(stagingRoot, { recursive: true, force: true });
    try {
      const openingMessage = {
        ...genesisOpeningMessage(openingText(packageFiles)),
        ...backgroundField(
          snapshotBackground(
            captureNarrativeOrigin(inspection.worldDocumentSnapshot, 1).value,
          ),
        ),
      };
      const initialMaterials: MaterialSelection[] = [
        { kind: "history_message", message: openingMessage.messageId },
      ];
      const media = new MediaStore(stagingRoot);
      if (input.mediaSource) await input.mediaSource.copyTo(stagingRoot);
      else await media.importFiles(input.packageFiles);
      await media.migrateLegacy(input.packageFiles, (assets) =>
        assertWorldMediaIdentities(state, assets),
      );
      assertWorldMediaIdentities(state, (await media.read()).assets);
      await writeSurface(stagingRoot, "state", state);
      await writeSurface(stagingRoot, "control", control);
      await PackageScriptPermissions.write(
        stagingRoot,
        (input.packageScriptGrants ?? []).filter((grant) =>
          PackageScriptPermissions.currentGrants(packageFiles).includes(grant),
        ),
      );
      await mkdir(join(stagingRoot, "history"), { recursive: true });
      await mkdir(join(stagingRoot, "runtime"), { recursive: true });
      await writeIdempotentText(
        join(
          stagingRoot,
          "history",
          historySurfaceFiles([openingMessage])[0]!.path,
        ),
        openingMessage.exactText,
      );
      await replaceMaterializedTree(
        join(stagingRoot, "runtime", "history-backgrounds"),
        projectHistoryBackgrounds([openingMessage]),
      );
      const genesis: Genesis = {
        schemaVersion: 1,
        type: "file_native_genesis",
        worldId,
        operationId: input.operationId,
        parentEndpoint: "genesis",
        state: immutableFiles(state),
        control: immutableFiles(
          control.filter((file) => !isBackgroundPath("control/" + file.path)),
        ),
        history: [openingMessage],
        additionalMaterials: initialMaterials,
      };
      await writeJson(join(stagingRoot, "runtime", "genesis.json"), genesis);
      await writeJson(
        join(stagingRoot, "runtime", "play-genesis-timeline.json"),
        {
          schemaVersion: 1,
          worldId,
          history: genesis.history,
        },
      );
      await new WorldLedgerAuthority(stagingRoot).initialize();
      await writeJson(
        join(stagingRoot, "runtime", "additional-materials.json"),
        { head: "genesis", items: initialMaterials },
      );
      const publication: Publication = {
        schemaVersion: 1,
        worldId,
        title: input.sourcePackageTitle,
        parentEndpoint: "genesis",
        operationId: input.operationId,
        sourceFingerprint,
      };
      await writeJson(join(stagingRoot, publicationFile), publication);
      if (
        input.preferences !== undefined &&
        Object.keys(input.preferences).length > 0
      )
        await writeObjectPreferences(stagingRoot, input.preferences);

      await updateWorldActivity(
        stagingRoot,
        "genesis",
        [openingMessage],
        Date.now(),
      );
      await rename(stagingRoot, finalRoot);
      return {
        outcome: "created",
        world: await this.#currentSummary(publication),
        ...preview,
      };
    } catch (error: unknown) {
      await rm(stagingRoot, { recursive: true, force: true }).catch(
        () => undefined,
      );
      const recovered = await this.#readPublication(input.operationId);
      if (recovered !== null) {
        if (
          recovered.sourceFingerprint === sourceFingerprint ||
          recovered.sourceFingerprint === legacySourceFingerprint
        ) {
          return {
            outcome: "created",
            world: await this.#currentSummary(recovered),
            ...preview,
          };
        }
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "The same operation ID is bound to a different creation payload",
          { cause: error },
        );
      }
      throw error;
    }
  }

  async getCreationOutcome(
    operationId: string,
  ): Promise<FileNativeWorldCreationOutcome> {
    assertIdentity(operationId, "operation ID");
    const publication = await this.#readPublication(operationId);
    return publication === null
      ? { outcome: "not_created" }
      : { outcome: "created", world: await this.#currentSummary(publication) };
  }

  async readSurface(
    worldId: string,
    surface: "state" | "control" | "history" | "revision",
    head?: string,
  ): Promise<ContentTreeFile[]>;
  async readSurface(
    worldId: string,
    surface: "runtime",
    head?: string,
  ): Promise<Genesis & { historyEntries: number }>;
  async readSurface(
    worldId: string,
    surface: "state" | "control" | "history" | "runtime" | "revision",
    head?: string,
  ): Promise<ContentTreeFile[] | (Genesis & { historyEntries: number })> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    const authority = new WorldLedgerAuthority(root);
    try {
      if (surface === "revision")
        return await authority.recoverRevisionFiles(head);
      if (surface !== "runtime")
        return await authority.recoverSurface(surface, head);
      const genesis = await readJson<Genesis>(
        join(root, "runtime", "genesis.json"),
      );
      return {
        ...genesis,
        historyEntries: (await authority.recoverSurface("history", head))
          .length,
      };
    } catch (error: unknown) {
      throw endpointReadError(error, head);
    }
  }

  async mediaDirectory(worldId: string): Promise<string> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    if (!this.#mediaInitialized.has(worldId)) {
      await this.operations.withWorldLocalMetadataMutation(
        worldId,
        async () => {
          if (this.#mediaInitialized.has(worldId)) return;
          const store = new MediaStore(root);
          const files = await legacyWorldMedia(root);
          if (files.length) {
            const current = await new WorldLedgerAuthority(root).recover();
            await store.migrateLegacy(files, (assets) =>
              assertWorldMediaIdentities(current.state, assets),
            );
          }
          await pruneStoryImageAttachments(root);
          this.#mediaInitialized.add(worldId);
        },
      );
    }
    return root;
  }

  async readMediaAssets(worldId: string): Promise<MediaAsset[]> {
    return (await new MediaStore(await this.mediaDirectory(worldId)).read())
      .assets;
  }

  async mediaOperation<T>(
    worldId: string,
    operation: (
      store: MediaStore,
      files: readonly ContentTreeFile[],
    ) => Promise<T>,
  ): Promise<T> {
    const root = await this.mediaDirectory(worldId);
    return this.operations.withWorldLocalMetadataMutation(worldId, async () => {
      await readPublicationAt(root);
      const files = (await new WorldLedgerAuthority(root).recover()).state.map(
        (f) => ({ ...f, path: `state/${f.path}` }),
      );
      return operation(new MediaStore(root), files);
    });
  }

  async backgroundDirectory(worldId: string): Promise<string | undefined> {
    assertIdentity(worldId, "World ID");
    const root = join(this.#worldsRoot, worldId);
    const directory = join(root, backgroundFolder);
    try {
      // A direct child path and two fixed subdirectories cannot follow a link
      // into another world's files, including on case-insensitive filesystems.
      for (const dir of [root, join(root, "control"), directory])
        if (!(await lstat(dir)).isDirectory()) return undefined;
      await readPublicationAt(root);
      return directory;
    } catch (error) {
      if (hasImageFileError(error, "ENOENT")) return undefined;
      throw error;
    }
  }

  async renderPlayerViews(worldId: string) {
    const head = await this.currentHead(worldId);
    return this.renderPlayerViewsAtHead(worldId, head);
  }

  /**
   * Render only from the immutable Authority endpoint named by `head`.
   * Materialized files may lag an accepted commit, so player-view projections
   * must never pair a mutable state tree with a different response head.
   */
  async renderPlayerViewsAtHead(worldId: string, head: string) {
    const [{ state }, control] = await Promise.all([
      this.recoverEndpoint(worldId, head),
      this.#recoverEndpointControl(worldId, head),
    ]);
    const source = control.find(({ path }) => path === "player-views.yaml");
    const assets = await this.readMediaAssets(worldId);
    const snapshot = openWorldDocumentSnapshot(state, assets);
    const mediaByRef = new Map(assets.map((asset) => [asset.ref, asset]));
    const playerViews = new PlayerViewRenderer().render({
      snapshot,
      control: source?.contents ?? "",
      image(ref) {
        const asset = mediaByRef.get(ref);
        if (!asset) return undefined;
        return publicDisplayImage(
          mediaAssetView(asset, {
            kind: "world",
            id: worldId,
          }),
        );
      },
    });
    return {
      ...playerViews,
      images: renderPlayerImages({
        snapshot,
        assets,
        owner: { kind: "world", id: worldId },
        control: source?.contents ?? "",
        frame:
          control.find(({ path }) => path === "frame.yaml")?.contents ?? "",
      }),
    };
  }

  async currentHead(worldId: string): Promise<string> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    try {
      return (await new WorldLedgerAuthority(root).readHead()).head;
    } catch (error: unknown) {
      if (
        error instanceof WorldTurnLedgerError &&
        error.code === "read_conflict"
      )
        throw endpointReadError(error, undefined);
      throw error;
    }
  }

  async withArchiveExport<T>(
    worldId: string,
    action: () => Promise<T>,
  ): Promise<T> {
    assertIdentity(worldId, "World ID");
    if (
      (this.#activeControlUsers.get(worldId)?.size ?? 0) > 0 ||
      this.#archiveExports.has(worldId) ||
      this.#openingWorldRevisions.has(worldId)
    )
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "Wait for the current generation or world operation before exporting a backup",
      );
    this.#archiveExports.add(worldId);
    try {
      if (await this.readWorldRevisionLock(worldId))
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "Please apply or discard the world revision before exporting a backup",
        );
      return await action();
    } finally {
      this.#archiveExports.delete(worldId);
    }
  }

  async archiveNeedsFreshContext(worldId: string): Promise<boolean> {
    assertIdentity(worldId, "World ID");
    return (
      (await readOptionalJson(
        join(this.#worldsRoot, worldId, "runtime", "archive-import.json"),
      )) !== null ||
      (await this.playTimeline.currentContextImportedFromArchive(worldId))
    );
  }

  async completeArchiveFreshContext(worldId: string): Promise<void> {
    assertIdentity(worldId, "World ID");
    await rm(
      join(this.#worldsRoot, worldId, "runtime", "archive-import.json"),
      { force: true },
    );
  }

  /** 端点名称与它的操作标识取自同一次读取，回退不会让两者分属不同端点。 */
  async currentEndpoint(
    worldId: string,
  ): Promise<{ head: string; operationId: string | null }> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    const { head, operationId } = await new WorldLedgerAuthority(
      root,
    ).readHead();
    return { head, operationId };
  }

  async readControlEditor(
    worldId: string,
    head?: string,
  ): Promise<V1ControlDraftView> {
    const files = await this.readSurface(worldId, "control", head);
    const root = join(this.#worldsRoot, worldId);
    const candidate = await this.#controlCandidate(root);
    return {
      files,
      baseFingerprint: controlDraftFingerprint(files),
      candidate,
    };
  }

  async #controlCandidate(
    root: string,
  ): Promise<V1ControlDraftView["candidate"]> {
    const files = await readTree(
      join(root, "runtime/control-draft"),
      readControlFile,
    );
    if (files.length === 0) return null;
    const fingerprint = controlDraftFingerprint(files);
    const metadata = await readOptionalJson<{
      baseFingerprint: string;
      fingerprint: string;
    }>(join(root, "runtime/control-draft-base.json"));
    return {
      files,
      fingerprint,
      baseFingerprint:
        metadata?.fingerprint === fingerprint ? metadata.baseFingerprint : null,
    };
  }

  async discardControlDraft(
    worldId: string,
    expectedFingerprint: string,
  ): Promise<{ discarded: true }> {
    assertIdentity(worldId, "World ID");
    return this.operations.withExclusiveWorldStateMutation(
      worldId,
      async () => {
        await this.ensureCurrentStorage(worldId);
        const root = join(this.#worldsRoot, worldId);
        await readPublicationAt(root);
        const candidate = await this.#controlCandidate(root);
        if (candidate !== null) {
          if (candidate.fingerprint !== expectedFingerprint)
            throw controlDraftChanged();
          await this.#removeControlDraft(root);
        }
        return { discarded: true };
      },
    );
  }

  async #removeControlDraft(root: string): Promise<void> {
    await rm(join(root, "runtime/control-draft"), {
      recursive: true,
      force: true,
    });
    await rm(join(root, "runtime/control-draft-base.json"), { force: true });
  }

  async saveControlDraft(
    worldId: string,
    files: readonly ContentTreeFile[],
    expectedBaseFingerprint?: string,
  ): Promise<{ fingerprint: string }> {
    assertIdentity(worldId, "World ID");
    for (const file of files) {
      assertRelativePath(file.path);
      if (isBackgroundPath("control/" + file.path))
        throw new RuntimeDomainError("游玩背景是世界创建时携带的只读资源。", {
          receipt: {
            code: "invalid_request",
            details: { reason: "control_resource_read_only", path: file.path },
          },
        });
    }
    try {
      return await this.operations.withExclusiveWorldStateMutation(
        worldId,
        async () => {
          await this.ensureCurrentStorage(worldId);
          const root = join(this.#worldsRoot, worldId);
          await readPublicationAt(root);
          const current = await new WorldLedgerAuthority(root).recoverSurface(
            "control",
          );
          const baseFingerprint = controlDraftFingerprint(current);
          if (
            expectedBaseFingerprint !== undefined &&
            expectedBaseFingerprint !== baseFingerprint
          )
            throw controlBaseChanged();
          assertControlGameplayUnchanged(current, files);
          if (files.length === 0) throw unsavedControlDraft();
          const staging = join(root, `runtime/.control-draft-${randomUUID()}`);
          const staged = join(staging, "control");
          try {
            await writeSurface(staging, "control", files);
            const written = exactControlDraftWrite(files)
              ? files
              : await readTree(staged, readControlFile);
            assertOpaqueControlResourcesUnchanged(current, written);
            const final = join(root, "runtime/control-draft");
            const fingerprint = controlDraftFingerprint(written);
            const metadata = join(staging, "base.json");
            await writeFile(
              metadata,
              JSON.stringify({ baseFingerprint, fingerprint }),
            );
            // Clear the previous binding before replacing the candidate, so an
            // interruption cannot publish new files with an old base.
            await rm(join(root, "runtime/control-draft-base.json"), {
              force: true,
            });
            await rm(final, { recursive: true, force: true });
            await rename(staged, final);
            await rename(
              metadata,
              join(root, "runtime/control-draft-base.json"),
            );
            return { fingerprint };
          } finally {
            await rm(staging, { recursive: true, force: true });
          }
        },
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World control drafts are locked while a world revision is open",
        );
      throw error;
    }
  }

  async acquireWorldRevisionLock(worldId: string, epochId: string) {
    if (
      (this.#activeControlUsers.get(worldId)?.size ?? 0) > 0 ||
      this.#openingWorldRevisions.has(worldId) ||
      this.#archiveExports.has(worldId)
    )
      return { kind: "busy" } as const;
    this.#openingWorldRevisions.add(worldId);
    try {
      return await this.operations.acquireWorldRevision(worldId, epochId);
    } finally {
      this.#openingWorldRevisions.delete(worldId);
    }
  }

  readWorldRevisionLock(worldId: string) {
    return this.operations.readWorldRevisionLock(worldId);
  }

  releaseWorldRevisionLock(handle: WorldRevisionLockHandle): Promise<void> {
    return this.operations.releaseWorldRevision(handle);
  }

  async assertWorldRevisionUnlocked(worldId: string): Promise<void> {
    try {
      await this.operations.assertWorldRevisionUnlocked(worldId);
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World play and other changes are locked while a world revision is open",
        );
      throw error;
    }
  }

  async bindWorldRevision(
    handle: WorldRevisionLockHandle,
  ): Promise<FileNativePlayBinding> {
    return this.operations.withWorldRevisionLock(handle, () =>
      this.bindPlayCallChain(handle.worldId),
    );
  }

  async previewControlDraft(
    worldId: string,
    prompt: CreationPreviewInput,
    expectedFingerprint?: string,
  ): Promise<PromptPreview & { previewFingerprint: string }> {
    const { root, draft, fingerprint, baseFingerprint } =
      await this.#readControlDraft(worldId, expectedFingerprint);
    const authority = new WorldLedgerAuthority(root);
    const endpoint = await authority.recover();
    assertControlBase(
      baseFingerprint,
      await authority.recoverSurface("control", endpoint.head),
    );
    const preview = this.#compileControlDraft(
      worldId,
      prompt,
      endpoint.state,
      draft,
      fingerprint,
      await this.readMediaAssets(worldId),
    );
    return { ...preview, previewFingerprint: sha256(JSON.stringify(preview)) };
  }

  #compileControlDraft(
    worldId: string,
    prompt: CreationPreviewInput,
    state: readonly ContentTreeFile[],
    draft: readonly ContentTreeFile[],
    fingerprint: string,
    mediaAssets: readonly MediaAsset[] = [],
  ): PromptPreview {
    const rendered = new PlayerViewRenderer().render({
      snapshot: openWorldDocumentSnapshot(state, mediaAssets),
      control:
        draft.find(({ path }) => path === "player-views.yaml")?.contents ?? "",
    });
    if (rendered.diagnostics.length > 0)
      throw new FileNativeWorldCreationError(
        "content_package_needs_repair",
        `Player views in the control draft cannot be applied: ${rendered.diagnostics.map(({ message }) => message).join("; ")}`,
      );
    return this.#promptCompiler.preview(
      {
        endpoint: { id: `${worldId}:current`, commit: "current" },
        hostBinding: prompt.hostBinding,
        world: {
          controlFingerprint: fingerprint,
          documentSnapshot: WorldDocumentStore.open({
            layout: "world_state",
            mediaAssets,
            files: [
              ...state.map(({ path, contents }) => ({
                path: `state/${path}`,
                contents,
              })),
              ...draft.map((file) => ({
                ...file,
                path: `control/${file.path}`,
              })),
            ],
          }),
          additionalMaterials: [],
        },
        playerInputPlacement: "bootstrap",
        playerInput: prompt.playerInput ?? "Preview world control.",
        modelBinding: prompt.modelBinding,
        modelPrompt: prompt.modelPrompt,
      },
      prompt.playPreset,
    );
  }

  async applyControlDraft(
    worldId: string,
    prompt: CreationPreviewInput,
    expectedFingerprint?: string,
    expectedPreviewFingerprint?: string,
  ): Promise<{ controlFingerprint: string; preview: PromptPreview }> {
    try {
      return await this.operations.withExclusiveWorldStateMutation(
        worldId,
        async () => {
          if ((this.#activeControlUsers.get(worldId)?.size ?? 0) > 0)
            throw new FileNativeWorldCreationError(
              "operation_conflict",
              "World control is frozen by a running attempt",
            );
          const { root, draft, fingerprint, baseFingerprint } =
            await this.#readControlDraft(worldId, expectedFingerprint);
          const authority = new WorldLedgerAuthority(root);
          const endpoint = await authority.recover();
          const current = await authority.recoverSurface(
            "control",
            endpoint.head,
          );
          assertControlBase(baseFingerprint, current);
          assertOpaqueControlResourcesUnchanged(current, draft);
          const preview = this.#compileControlDraft(
            worldId,
            prompt,
            endpoint.state,
            draft,
            fingerprint,
            await this.readMediaAssets(worldId),
          );
          if (
            expectedPreviewFingerprint !== undefined &&
            sha256(JSON.stringify(preview)) !== expectedPreviewFingerprint
          )
            throw new RuntimeDomainError(
              "World-control preview inputs changed; preview again",
              {
                receipt: {
                  code: "operation_conflict",
                  details: { reason: "control_draft_changed" },
                },
              },
            );
          assertControlGameplayUnchanged(current, draft);
          // 控制编辑应用是一轮 `control_apply`：只含 control 改动，与其他轮一样可回退。
          await this.#commitHistoryChange({
            operationId: `control-apply-${randomUUID()}`,
            worldId,
            parentHead: endpoint.head,
            nextMaterials: worldNeutralMaterials(
              worldId,
              endpoint.additionalMaterials,
            ),
            stateChanges: [],
            mode: "control_apply",
            historyAppend: [],
            control: draft,
          });
          await this.#removeControlDraft(root);
          return {
            controlFingerprint: preview.diagnosticBinding.controlFingerprint,
            preview,
          };
        },
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World control is frozen by a running play call chain",
        );
      throw error;
    }
  }

  freezeControl(worldId: string, operationId: string): void {
    assertIdentity(worldId, "World ID");
    assertIdentity(operationId, "operation ID");
    if (this.#archiveExports.has(worldId))
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "A world backup is being exported; wait for it to finish",
      );
    if (this.#openingWorldRevisions.has(worldId))
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "World control is locked while a world revision opens",
      );
    const users = this.#activeControlUsers.get(worldId) ?? new Set<string>();
    users.add(operationId);
    this.#activeControlUsers.set(worldId, users);
  }

  releaseControl(worldId: string, operationId: string): void {
    const users = this.#activeControlUsers.get(worldId);
    users?.delete(operationId);
    if (users?.size === 0) this.#activeControlUsers.delete(worldId);
  }

  async #readControlDraft(
    worldId: string,
    expectedFingerprint: string | undefined,
  ): Promise<{
    root: string;
    draft: ContentTreeFile[];
    fingerprint: string;
    baseFingerprint: string;
  }> {
    assertIdentity(worldId, "World ID");
    const root = join(this.#worldsRoot, worldId);
    let candidate: V1ControlDraftView["candidate"];
    try {
      await this.ensureCurrentStorage(worldId);
      await readPublicationAt(root);
      candidate = await this.#controlCandidate(root);
    } catch (error: unknown) {
      if (
        expectedFingerprint !== undefined &&
        (error instanceof FileNativeWorldNotFoundError ||
          (isNodeError(error) && error.code === "ENOENT"))
      )
        throw controlDraftChanged(error);
      throw error;
    }
    if (
      expectedFingerprint !== undefined &&
      candidate?.fingerprint !== expectedFingerprint
    )
      throw controlDraftChanged();
    if (candidate === null) throw unsavedControlDraft();
    if (candidate.baseFingerprint === null) throw controlBaseChanged();
    return {
      root,
      draft: candidate.files,
      fingerprint: candidate.fingerprint,
      baseFingerprint: candidate.baseFingerprint,
    };
  }

  /** Bind the current Authority endpoint for a model-directed play call chain. */
  async bindPlayCallChain(worldId: string): Promise<FileNativePlayBinding> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    try {
      await readPublicationAt(root);
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT") {
        const worldRoot = await stat(root).catch((rootError: unknown) => {
          if (isNodeError(rootError) && rootError.code === "ENOENT")
            return null;
          throw rootError;
        });
        if (worldRoot === null)
          throw new FileNativeWorldNotFoundError({ cause: error });
        throw new FileNativeWorldCreationError(
          "world_corrupt",
          worldRoot.isDirectory()
            ? "World publication is missing"
            : "World storage root is not a directory",
          { cause: error },
        );
      }
      throw error;
    }
    try {
      return await this.operations.withWorldAuthorityLock(worldId, async () => {
        const authority = new WorldLedgerAuthority(root);
        const recovered = await authority.recover();
        const control = await authority.recoverControl(recovered.head);
        return {
          worldId,
          mediaAssets: await this.readMediaAssets(worldId),
          parentHead: recovered.head,
          files: [...recovered.state, ...control].reduce<
            Record<string, string>
          >((files, { path, contents }, index) => {
            files[
              `${index < recovered.state.length ? "state" : "control"}/${path}`
            ] = contents;
            return files;
          }, {}),
          additionalMaterials: recovered.additionalMaterials,
          history: Object.fromEntries(
            recovered.history.map(({ messageId, exactText }) => [
              messageId,
              exactText,
            ]),
          ),
          historyBackgrounds: historyBackgroundRecord(recovered.history),
          historyMetadata: historyMetadataRecord(recovered.history),
          historyVersion: recovered.historyVersion,
          narrativeCheckpoint: recovered.narrativeCheckpoint,
        };
      });
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World Authority is being updated by another durable operation",
        );
      throw error;
    }
  }

  /**
   * Bind an immutable historical endpoint with that endpoint's own control
   * surface. This is the same semantic input as a fresh context started while
   * that endpoint was current, without rewinding today's head.
   */
  async bindPlayCallChainAt(
    worldId: string,
    head: string,
  ): Promise<FileNativePlayBinding> {
    assertIdentity(worldId, "World ID");
    const [endpoint, control] = await Promise.all([
      this.#recoverAuthorityEndpoint(worldId, head),
      this.#recoverEndpointControl(worldId, head),
    ]);
    return {
      worldId,
      mediaAssets: await this.readMediaAssets(worldId),
      parentHead: endpoint.head,
      files: [...endpoint.state, ...control].reduce<Record<string, string>>(
        (files, { path, contents }, index) => {
          files[
            `${index < endpoint.state.length ? "state" : "control"}/${path}`
          ] = contents;
          return files;
        },
        {},
      ),
      additionalMaterials: structuredClone(endpoint.additionalMaterials),
      narrativeCheckpoint: endpoint.narrativeCheckpoint,
      historyBackgrounds: historyBackgroundRecord(endpoint.history),
      historyMetadata: historyMetadataRecord(endpoint.history),
      historyVersion: endpoint.historyVersion,
      history: Object.fromEntries(
        endpoint.history.map(({ messageId, exactText }) => [
          messageId,
          exactText,
        ]),
      ),
    };
  }

  reserveOperation(operationId: string): Promise<boolean> {
    assertIdentity(operationId, "operation ID");
    if (this.#operationOutcomes.has(operationId)) return Promise.resolve(false);
    this.#operationOutcomes.set(operationId, { phase: "in_progress" });
    return Promise.resolve(true);
  }

  #rememberOperationOutcome(
    worldId: string,
    operationId: string,
    outcome: CommittedOperationOutcome,
  ): CommittedOperationOutcome {
    const snapshot = structuredClone(outcome);
    this.#operationOutcomes.set(operationId, {
      phase: "done",
      outcome: snapshot,
    });
    const retained = this.#retainedOperationIds.get(worldId) ?? [];
    retained.push(operationId);
    while (retained.length > RETAINED_OPERATION_OUTCOMES_PER_WORLD) {
      const evicted = retained.shift();
      if (evicted !== undefined) this.#operationOutcomes.delete(evicted);
    }
    this.#retainedOperationIds.set(worldId, retained);
    return snapshot;
  }

  releaseOperationReservation(operationId: string): Promise<void> {
    assertIdentity(operationId, "operation ID");
    if (this.#operationOutcomes.get(operationId)?.phase === "in_progress")
      this.#operationOutcomes.delete(operationId);
    return Promise.resolve();
  }

  async recoverEndpoint(
    worldId: string,
    head?: string,
  ): Promise<FileNativeRecoveredEndpoint> {
    const recovered = await this.#recoverAuthorityEndpoint(worldId, head);
    return {
      worldId,
      head: recovered.head,
      state: recovered.state,
      history: recovered.history,
      additionalMaterials: recovered.additionalMaterials,
      narrativeCheckpoint: recovered.narrativeCheckpoint,
    };
  }

  async #recoverAuthorityEndpoint(
    worldId: string,
    head?: string,
  ): Promise<WorldRecoveredEndpoint> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    try {
      return await new WorldLedgerAuthority(root).recover(head);
    } catch (error: unknown) {
      throw endpointReadError(error, head);
    }
  }

  /** 端点的控制文件；与 recoverEndpoint 的状态取同一个端点，回退与分叉随端点恢复。 */
  async #recoverEndpointControl(
    worldId: string,
    head?: string,
  ): Promise<ContentTreeFile[]> {
    try {
      return await new WorldLedgerAuthority(
        join(this.#worldsRoot, worldId),
      ).recoverControl(head);
    } catch (error: unknown) {
      throw endpointReadError(error, head);
    }
  }

  async deriveWorld(input: FileNativeWorldDerivationInput): Promise<{
    outcome: "derived";
    world: FileNativeWorldSummary;
    worldRoot: string;
  }> {
    assertIdentity(input.operationId, "Fork operation ID");
    assertIdentity(input.sourceWorldId, "Source world ID");
    assertIdentity(input.hostPresetId, "Host-preset ID");
    if (input.requestDiscriminator !== undefined)
      assertIdentity(input.requestDiscriminator, "Fork request discriminator");
    if (
      input.sourceHead !== "genesis" &&
      input.sourceHead !== "current" &&
      !/^commit:[1-9][0-9]*$/u.test(input.sourceHead)
    )
      throw new TypeError("Source endpoint is invalid");
    if (input.targetName !== undefined && !validWorldName(input.targetName))
      throw new TypeError("Target world name is invalid");
    if (input.publish === false && input.targetWorldRoot === undefined)
      throw new TypeError("An unpublished closure requires a target directory");
    const target =
      input.targetDataRoot === undefined
        ? this
        : new FileNativeWorldStore(input.targetDataRoot);
    const requestFingerprint = derivationRequestFingerprint(input);
    const worldId = `world-${operationDigest(`${input.identityPrefix ?? "derive"}:${input.operationId}`).slice(0, 24)}`;
    const finalRoot =
      input.publish === false
        ? resolve(input.targetWorldRoot!)
        : join(target.#worldsRoot, worldId);
    const alreadyPublished = await readOptionalJson<Publication>(
      join(finalRoot, publicationFile),
    );
    if (alreadyPublished !== null) {
      if (input.publish !== false)
        await target.ensureCurrentStorage(alreadyPublished.worldId);
      if (
        !(await derivationPublicationMatches(
          finalRoot,
          alreadyPublished,
          input,
          requestFingerprint,
        ))
      )
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "Published fork world does not match the operation payload",
        );
      return {
        outcome: "derived",
        world: await readWorldSummaryAt(finalRoot, alreadyPublished),
        worldRoot: finalRoot,
      };
    }

    await this.ensureCurrentStorage(input.sourceWorldId);
    const retainSourceSnapshot = async (): Promise<{
      outcome: "derived";
      world: FileNativeWorldSummary;
      worldRoot: string;
    }> => {
      const sourceRoot = join(this.#worldsRoot, input.sourceWorldId);
      const sourcePublication = await readPublicationAt(sourceRoot);
      const sourceTitle = await readWorldTitleAt(sourceRoot, sourcePublication);
      const sourceAuthority = new WorldLedgerAuthority(sourceRoot);
      const sourceHead =
        input.sourceHead === "current"
          ? (await sourceAuthority.readHead()).head
          : input.sourceHead;
      const sourceGenesis = await readGenesisForFork(
        sourceRoot,
        input.sourceWorldId,
      );
      const staging = join(
        dirname(finalRoot),
        `.staging-${worldId}-${randomUUID()}`,
      );
      await mkdir(dirname(finalRoot), { recursive: true, mode: 0o700 });
      try {
        const ledger = await planForkLedger(
          sourceRoot,
          headPosition(sourceHead),
        );
        await copyForkClosure(sourceRoot, staging, ledger.shouldCopy);
        await new MediaStore(staging).detachGenerationBindings();
        await ledger.finish(staging);
        await forkArtifactClosure(staging, {
          sourceWorldId: input.sourceWorldId,
          targetWorldId: worldId,
          restoredHead: sourceHead,
        });
        const stagedAuthority = new WorldLedgerAuthority(staging);
        const selected = await stagedAuthority.reconcileCurrentFiles();
        await pruneStoryImageAttachments(staging);
        const selectedControl = await stagedAuthority.recoverControl(
          selected.head,
        );
        await PackageScriptPermissions.write(
          staging,
          input.resetPackageScriptPermissions
            ? []
            : await PackageScriptPermissions.read(sourceRoot),
        );
        await WorldExtensionControls.copy(sourceRoot, staging);
        if (
          input.publish !== false &&
          (input.importedPreferences !== undefined ||
            !input.resetPackageScriptPermissions)
        ) {
          const preferences =
            input.importedPreferences ??
            (await readObjectPreferences(sourceRoot));
          if (
            preferences.presetId === undefined &&
            input.importedPreferences === undefined
          ) {
            // Resolve only when deriving a new world. A replay of a completed
            // derive may no longer have a source world at all.
            preferences.presetId = builtinOrchestrationId(
              defaultOrchestrationKey(await readWorldGameplayAt(sourceRoot)),
            );
            await writeObjectPreferences(sourceRoot, preferences);
          }
          if (Object.keys(preferences).length > 0)
            await writeObjectPreferences(staging, preferences);
        }
        const genesis: Genesis = {
          schemaVersion: 1,
          type: "file_native_genesis",
          worldId,
          operationId: input.operationId,
          parentEndpoint: "genesis",
          state: structuredClone(sourceGenesis.state),
          control: immutableFiles(selectedControl),
          history: structuredClone(sourceGenesis.history),
          additionalMaterials: structuredClone(
            sourceGenesis.additionalMaterials,
          ),
        };
        await writeJson(join(staging, "runtime", "genesis.json"), genesis);
        await writeJson(
          join(staging, "runtime", "play-genesis-timeline.json"),
          {
            schemaVersion: 1,
            worldId,
            history: genesis.history,
          },
        );
        await input.stageTarget?.({
          sourceHead,
          targetWorldRoot: staging,
          targetWorldId: worldId,
          binding: {
            worldId,
            parentHead: sourceHead,
            files: [...selected.state, ...selectedControl].reduce<
              Record<string, string>
            >((files, { path, contents }, index) => {
              files[
                `${index < selected.state.length ? "state" : "control"}/${path}`
              ] = contents;
              return files;
            }, {}),
            additionalMaterials: structuredClone(selected.additionalMaterials),
            historyBackgrounds: historyBackgroundRecord(selected.history),
            historyMetadata: historyMetadataRecord(selected.history),
            historyVersion: selected.historyVersion,
            history: Object.fromEntries(
              selected.history.map(({ messageId, exactText }) => [
                messageId,
                exactText,
              ]),
            ),
          },
        });
        if (
          input.identityPrefix === "import" ||
          (await this.archiveNeedsFreshContext(input.sourceWorldId))
        )
          await writeJson(join(staging, "runtime", "archive-import.json"), {
            schemaVersion: 1,
          });
        await updateWorldActivity(
          staging,
          sourceHead,
          selected.history,
          Date.now(),
        );
        const publish = async (title: string): Promise<Publication> => {
          const publication: Publication = {
            schemaVersion: 1,
            worldId,
            title,
            parentEndpoint: "genesis",
            operationId: input.operationId,
            sourceFingerprint: requestFingerprint,
          };
          await writeJson(join(staging, publicationFile), publication);
          forgetLedger(finalRoot);
          await rename(staging, finalRoot);
          return publication;
        };
        const defaultTitle = (titles: string[]) =>
          derivedDisplayName(
            sourceTitle,
            "fork",
            input.locale ?? defaultAppLocale,
            titles,
          );
        const publication =
          input.targetName !== undefined || input.publish === false
            ? await publish(input.targetName ?? defaultTitle([]))
            : await target.operations.withForkPublication(async () =>
                publish(defaultTitle(await target.#listWorldTitles())),
              );
        return {
          outcome: "derived",
          world: await readWorldSummaryAt(finalRoot, publication),
          worldRoot: finalRoot,
        };
      } catch (error: unknown) {
        await rm(staging, { recursive: true, force: true }).catch(
          () => undefined,
        );
        const published = await readOptionalJson<Publication>(
          join(finalRoot, publicationFile),
        );
        if (published !== null) {
          if (
            !(await derivationPublicationMatches(
              finalRoot,
              published,
              input,
              requestFingerprint,
            ))
          )
            throw new FileNativeWorldCreationError(
              "operation_conflict",
              "Published fork world does not match the operation payload",
            );
          return {
            outcome: "derived",
            world: await readWorldSummaryAt(finalRoot, published),
            worldRoot: finalRoot,
          };
        }
        throw error;
      }
    };
    try {
      return await this.operations.withExclusiveWorldStateMutation(
        input.sourceWorldId,
        async () =>
          this.operations.withWorldAuthorityLock(
            input.sourceWorldId,
            retainSourceSnapshot,
          ),
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "The source world is changing and cannot provide one stable fork snapshot",
          { cause: error },
        );
      throw error;
    }
  }

  async getOperationOutcome(
    operationId: string,
  ): Promise<FileNativeOperationOutcome> {
    assertIdentity(operationId, "operation ID");
    const entry = this.#operationOutcomes.get(operationId);
    if (entry === undefined) return { outcome: "not_started" };
    if (entry.phase === "in_progress") return { outcome: "in_progress" };
    const outcome = structuredClone(entry.outcome);
    await assertCommittedAuthorityOutcomeMatches(
      join(this.#worldsRoot, outcome.worldId),
      outcome,
    );
    return outcome;
  }

  /**
   * Roll the world back to a player message's logical parent endpoint before an
   * edited replacement is submitted (ADR-0045). Rewinding to the current head is
   * a no-op, so the edit's steps can repeat safely.
   */
  async rewindPlayerRevision(
    worldId: string,
    restoresHead: string,
  ): Promise<void> {
    assertIdentity(worldId, "World ID");
    if (!/^(?:genesis|commit:[1-9][0-9]*)$/u.test(restoresHead))
      throw new TypeError("Player-revision endpoint is invalid");
    await this.ensureCurrentStorage(worldId);
    try {
      await this.operations.withExclusiveWorldStateMutation(
        worldId,
        async () => {
          const root = join(this.#worldsRoot, worldId);
          await rewindTo(root, headPosition(restoresHead));
          await pruneStoryImageAttachments(root);
        },
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "Player edits are locked while a world revision is open",
        );
      throw error;
    }
  }

  /** The in-progress player edit record; written before the first world change. */
  async readPlayerRevisionIntent(worldId: string): Promise<unknown> {
    assertIdentity(worldId, "World ID");
    return readOptionalJsonFile(
      playerRevisionIntentPath(this.#worldsRoot, worldId),
    );
  }

  async writePlayerRevisionIntent(
    worldId: string,
    intent: unknown,
  ): Promise<void> {
    assertIdentity(worldId, "World ID");
    const path = playerRevisionIntentPath(this.#worldsRoot, worldId);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, `${JSON.stringify(intent)}\n`, "utf8");
    await rename(temporary, path);
  }

  async clearPlayerRevisionIntent(worldId: string): Promise<void> {
    assertIdentity(worldId, "World ID");
    await rm(playerRevisionIntentPath(this.#worldsRoot, worldId), {
      force: true,
    });
  }

  /**
   * 世界修订应用：state 与 control 的改动作为同一轮 `revision_apply` 提交。
   * 操作身份由 epoch 决定，同一身份已是当前端点时直接返回该提交（崩溃后重放不重复推进）。
   */
  async commitWorldRevisionApply(input: {
    worldClock?: string;
    operationId: string;
    worldId: string;
    parentHead: string;
    nextMaterials: MaterialSelection[];
    stateChanges: FileNativeStateChange[];
    control: readonly ContentTreeFile[];
    worldRevisionLock: WorldRevisionLockHandle;
  }): Promise<Extract<FileNativeOperationOutcome, { outcome: "committed" }>> {
    await this.ensureCurrentStorage(input.worldId);
    try {
      return await this.operations.withWorldRevisionLock(
        input.worldRevisionLock,
        async () => {
          const operationReserved =
            (await this.getOperationOutcome(input.operationId)).outcome ===
              "not_started" && (await this.reserveOperation(input.operationId));
          try {
            return await this.#commitHistoryChange({
              ...(input.worldClock === undefined
                ? {}
                : { worldClock: input.worldClock }),
              operationId: input.operationId,
              worldId: input.worldId,
              parentHead: input.parentHead,
              nextMaterials: worldNeutralMaterials(
                input.worldId,
                input.nextMaterials,
              ),
              stateChanges: input.stateChanges,
              mode: "revision_apply",
              historyAppend: [],
              operationReserved,
              control: input.control,
            });
          } catch (error: unknown) {
            if (operationReserved)
              await this.releaseOperationReservation(input.operationId);
            throw error;
          }
        },
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "This world already has a durable state operation in progress",
        );
      throw error;
    }
  }

  /**
   * Persist one already-visible step of the model-directed play call chain.
   * Player text, assistant text and world changes deliberately arrive in
   * separate commits; there is no synthetic call-chain-wide settlement boundary.
   */
  async commitPlayStep(input: {
    playContext?: string;
    worldClock?: string;
    operationId: string;
    worldId: string;
    parentHead: string;
    historyAppend: Omit<WorldHistoryMessage, "messageId">[];
    nextMaterials: MaterialSelection[];
    stateChanges: FileNativeStateChange[];
    narrativeCheckpoint?: NarrativeCheckpointDeclaration;
  }): Promise<Extract<FileNativeOperationOutcome, { outcome: "committed" }>> {
    await this.ensureCurrentStorage(input.worldId);
    if (input.historyAppend.length === 0 && input.stateChanges.length === 0)
      throw new TypeError(
        "A call-chain commit cannot omit both narrative and state changes",
      );
    try {
      return await this.operations.withExclusiveWorldStateMutation(
        input.worldId,
        () =>
          this.#commitHistoryChange({
            ...input,
            nextMaterials: worldNeutralMaterials(
              input.worldId,
              input.nextMaterials,
            ),
            mode: "play",
          }),
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "Play is locked while a world revision is open",
        );
      throw error;
    }
  }

  async #commitHistoryChange(input: {
    playContext?: string;
    worldClock?: string;
    operationId: string;
    worldId: string;
    parentHead: string;
    historyAppend: Omit<WorldHistoryMessage, "messageId">[];
    nextMaterials: MaterialSelection[];
    stateChanges: FileNativeStateChange[];
    narrativeCheckpoint?: NarrativeCheckpointDeclaration;
    mode: WorldCommitMode;
    operationReserved?: boolean;
    /** 提交后的完整控制文件集合；省略则控制保持端点上的值。 */
    control?: readonly ContentTreeFile[];
  }): Promise<CommittedOperationOutcome> {
    const existing = this.#operationOutcomes.get(input.operationId);
    if (existing?.phase === "done") {
      const outcome = existing.outcome;
      assertSameOperationOutcome(outcome, input);
      const fact = await new WorldLedgerAuthority(
        join(this.#worldsRoot, outcome.worldId),
      ).authorityFactAt(outcome.head);
      if (
        fact.digest !== outcome.commitDigest ||
        !authorityCommitMatchesInput(fact.commit, input)
      )
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "The same play operation ID is bound to a different complete commit payload",
        );
      return structuredClone(outcome);
    }
    if (existing?.phase === "in_progress" && input.operationReserved !== true)
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "The same play operation ID is occupied by another durable operation",
      );
    const root = join(this.#worldsRoot, input.worldId);
    try {
      return await this.operations.withWorldAuthorityLock(
        input.worldId,
        async () => {
          const concurrent = this.#operationOutcomes.get(input.operationId);
          if (concurrent?.phase === "done") {
            const outcome = concurrent.outcome;
            assertSameOperationOutcome(outcome, input);
            const known = await new WorldLedgerAuthority(
              join(this.#worldsRoot, outcome.worldId),
            ).authorityFactAt(outcome.head);
            if (
              known.digest !== outcome.commitDigest ||
              !authorityCommitMatchesInput(known.commit, input)
            )
              throw new FileNativeWorldCreationError(
                "operation_conflict",
                "The same play operation ID is bound to a different complete commit payload",
              );
            return structuredClone(outcome);
          }
          if (
            concurrent?.phase === "in_progress" &&
            input.operationReserved !== true
          )
            throw new FileNativeWorldCreationError(
              "operation_conflict",
              "The same play operation ID is occupied by another durable operation",
            );
          const authorityStore = new WorldLedgerAuthority(root);
          const authority = await authorityStore.readHead();
          if (
            input.mode === "revision_apply" &&
            authority.operationId === input.operationId
          ) {
            // 同一世界修订应用已经是当前端点：崩溃发生在端点发布之后、阶段记录之前。
            return this.#committedOutcomeAtHead(
              authorityStore,
              input,
              authority.head,
            );
          }
          if (authority.head !== input.parentHead)
            throw new FileNativeWorldCreationError(
              "operation_conflict",
              "The parent endpoint of the play operation has changed",
            );
          // Revalidate the document tree when a commit can change it.
          if (input.stateChanges.length > 0 || input.control !== undefined) {
            const [basisState, basisControl] = await Promise.all([
              authorityStore.recoverState(authority.head),
              authorityStore.recoverControl(authority.head),
            ]);
            const candidateState = new Map(
              basisState.map((file) => [file.path, file.contents]),
            );
            for (const change of input.stateChanges) {
              assertRelativePath(change.relativePath);
              const previous = candidateState.get(change.relativePath);
              const previousHash =
                previous === undefined ? null : sha256(previous);
              const nextBytes = change.canonicalNextBytes;
              const consistent =
                change.kind === "delete"
                  ? previous !== undefined &&
                    nextBytes === null &&
                    change.nextHash === null
                  : nextBytes !== null &&
                    change.nextHash !== null &&
                    sha256(nextBytes) === change.nextHash;
              if (previousHash !== change.expectedPreviousHash || !consistent)
                throw new FileNativeWorldCreationError(
                  "operation_conflict",
                  `State-change hash conflicts: ${change.relativePath}`,
                );
              if (nextBytes === null)
                candidateState.delete(change.relativePath);
              else candidateState.set(change.relativePath, nextBytes);
            }
            const inspection = inspectContentPackageCurrentTree(
              [
                ...[...candidateState].map(([path, contents]) => ({
                  path: `world/${path}`,
                  contents,
                })),
                ...(input.control ?? basisControl).map((file) => ({
                  ...file,
                  path: `control/${file.path}`,
                })),
              ],
              {
                requireOpening: false,
                mediaAssets: await this.readMediaAssets(input.worldId),
              },
            );
            if (inspection.status !== "usable")
              throw new FileNativeWorldCreationError(
                "candidate_validation_failed",
                `Candidate world failed mechanical validation: ${inspection.issues.map(({ message }) => message).join("; ")}`,
              );
          }
          const { commit, commitDigest } = await authorityStore.appendCommit({
            ...(input.playContext === undefined
              ? {}
              : { playContext: input.playContext }),
            ...(input.worldClock === undefined
              ? {}
              : { worldClock: input.worldClock }),
            operationId: input.operationId,
            parentHead: input.parentHead,
            mode: input.mode,
            historyAppend: input.historyAppend,
            stateChanges: input.stateChanges,
            nextMaterials: input.nextMaterials,
            ...(input.control === undefined ? {} : { control: input.control }),
            ...(input.narrativeCheckpoint === undefined
              ? {}
              : { narrativeCheckpoint: input.narrativeCheckpoint }),
            ...(isCorrectionCommit(input.mode)
              ? {
                  correctionTargets: input.stateChanges.map(
                    ({ documentId }) => documentId,
                  ),
                  corrects: input.parentHead,
                }
              : {}),
          });
          const outcome = this.#rememberOperationOutcome(
            input.worldId,
            input.operationId,
            {
              outcome: "committed",
              worldId: input.worldId,
              parentHead: input.parentHead,
              head: commit.head,
              commitDigest,
              historyAppend: input.historyAppend,
              nextAdditionalMaterials: input.nextMaterials,
              mode: input.mode,
            },
          );
          const { history } = await authorityStore.recoverCommittedHistory(
            commit.head,
          );
          await updateWorldActivity(root, commit.head, history, Date.now());
          return structuredClone(outcome);
        },
      );
    } catch (error: unknown) {
      if (error instanceof WorldOperationBusyError)
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "World Authority commit is being serialized by another process",
        );
      if (error instanceof WorldAuthorityError)
        throw new FileNativeWorldCreationError(
          error.code === "corrupt" ? "world_corrupt" : "operation_conflict",
          error.message,
          { cause: error },
        );
      throw error;
    }
  }

  /**
   * 操作身份已经是当前端点的提交：核对它与本次输入一致，然后按它的结果返回。
   * 不一致说明同一身份被用于另一份提交，拒绝而不是覆盖或重复推进。
   */
  async #committedOutcomeAtHead(
    authorityStore: WorldLedgerAuthority,
    input: Parameters<typeof authorityCommitMatchesInput>[1] & {
      worldId: string;
      operationId: string;
    },
    head: string,
  ): Promise<CommittedOperationOutcome> {
    const fact = await authorityStore.authorityFactAt(head);
    if (!authorityCommitMatchesInput(fact.commit, input))
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "The same operation ID is bound to a different complete commit payload",
      );
    const outcome = this.#rememberOperationOutcome(
      input.worldId,
      input.operationId,
      {
        outcome: "committed",
        worldId: input.worldId,
        parentHead: fact.commit.parentHead,
        head: fact.commit.head,
        commitDigest: fact.digest,
        historyAppend: input.historyAppend,
        nextAdditionalMaterials: input.nextMaterials,
        mode: input.mode,
      },
    );
    return structuredClone(outcome);
  }

  async readAuthorityHistory(
    worldId: string,
  ): Promise<{ head: string; commits: WorldTurnCommit[] }> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    return new WorldLedgerAuthority(root).readHistory();
  }

  async inspectDocumentMaintenance(
    worldId: string,
    head?: string,
  ): Promise<{
    documentMaintenance: Record<string, WorldDocumentMaintenance>;
    documentMaintenanceUnavailableReason?: string;
  }> {
    try {
      return {
        documentMaintenance: await this.readDocumentMaintenance(worldId, head),
      };
    } catch (error: unknown) {
      return {
        documentMaintenance: {},
        documentMaintenanceUnavailableReason:
          error instanceof Error
            ? error.message
            : "Document diagnostics unavailable",
      };
    }
  }

  async readDocumentMaintenance(
    worldId: string,
    head?: string,
  ): Promise<Record<string, WorldDocumentMaintenance>> {
    assertIdentity(worldId, "World ID");
    await this.ensureCurrentStorage(worldId);
    const root = join(this.#worldsRoot, worldId);
    await readPublicationAt(root);
    const authority = new WorldLedgerAuthority(root);
    let cache = this.#documentMaintenanceCache.get(worldId);
    if (cache === undefined) {
      cache = new Map();
      if (this.#documentMaintenanceCache.size >= 8)
        this.#documentMaintenanceCache.delete(
          this.#documentMaintenanceCache.keys().next().value!,
        );
      this.#documentMaintenanceCache.set(worldId, cache);
    }
    return readDocumentMaintenanceFacts(authority, head, cache);
  }

  async readAuthorityEndpoint(
    worldId: string,
    endpoint: string,
  ): Promise<{
    endpoint: string;
    state: ContentTreeFile[];
    history: Omit<WorldHistoryMessage, "messageId">[];
    additionalMaterials: MaterialSelection[];
  }> {
    const recovered = await this.recoverEndpoint(worldId, endpoint);
    return {
      endpoint: recovered.head,
      state: recovered.state,
      history: recovered.history.map(
        ({ role, exactText, background, ...metadata }) => ({
          ...playHistoryMetadata(metadata),
          role,
          exactText,
          ...backgroundField(background),
        }),
      ),
      additionalMaterials: recovered.additionalMaterials,
    };
  }

  async #readPublication(operationId: string): Promise<Publication | null> {
    // The world root's own publication record is the only creation receipt.
    const worldId = `world-${operationDigest(operationId).slice(0, 24)}`;
    let publication: Publication;
    try {
      publication = await readPublicationAt(join(this.#worldsRoot, worldId));
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT") return null;
      throw error;
    }
    if (publication.operationId !== operationId) {
      throw new FileNativeWorldCreationError(
        "operation_conflict",
        "Deterministic world identity is occupied by another creation operation",
      );
    }
    return publication;
  }

  #currentSummary(publication: Publication): Promise<FileNativeWorldSummary> {
    return readWorldSummaryAt(
      join(this.#worldsRoot, publication.worldId),
      publication,
    );
  }

  #creationPreview(
    prompt: CreationPreviewInput | undefined,
    packageFiles: readonly ContentTreeFile[],
    worldId: string,
    mediaAssets: readonly MediaAsset[] = [],
  ): { preview?: PromptPreview } {
    if (prompt === undefined) return {};
    packageFiles = packageFiles.filter((file) => !isBackgroundPath(file.path));
    const openingMessage = genesisOpeningMessage(openingText(packageFiles));
    const preview = this.#promptCompiler.preview(
      {
        endpoint: { id: `${worldId}:genesis`, commit: "genesis" },
        hostBinding: prompt.hostBinding,
        world: {
          controlFingerprint: fingerprint(
            packageFiles.filter(({ path }) => path.startsWith("control/")),
          ),
          documentSnapshot: WorldDocumentStore.open({
            layout: "content_package",
            mediaAssets,
            files: packageFiles,
          }),
          history: { [openingMessage.messageId]: openingMessage.exactText },
          additionalMaterials: [
            { kind: "history_message", message: openingMessage.messageId },
          ],
        },
        playerInputPlacement: "bootstrap",
        playerInput:
          prompt.playerInput ??
          "(Preview placeholder: the player's first real action after creating the world)",
        modelBinding: prompt.modelBinding,
        modelPrompt: prompt.modelPrompt,
      },
      prompt.playPreset,
    );
    return { preview };
  }
}

function toWorldStatePath(path: string): string {
  return path.startsWith("world/")
    ? `state/${path.slice("world/".length)}`
    : path;
}

function openingText(files: readonly ContentTreeFile[]): string {
  const opening = files.find(
    ({ path, encoding }) => path === "opening.md" && encoding === undefined,
  );
  if (opening === undefined)
    throw new FileNativeWorldCreationError(
      "content_package_needs_repair",
      "Content package is missing a usable opening.md",
    );
  return opening.contents;
}

function genesisOpeningMessage(exactText: string) {
  return {
    messageId: "message.genesis.narrator",
    role: "narrator" as const,
    exactText,
  };
}

function selectSurface(
  files: readonly ContentTreeFile[],
  prefix: "state/" | "control/",
): ContentTreeFile[] {
  return files
    .filter(({ path }) => path.startsWith(prefix))
    .map(({ path, contents, encoding }) => ({
      path: path.slice(prefix.length),
      contents,
      ...(encoding === undefined ? {} : { encoding }),
    }));
}

function assertEquivalentWorldDocumentSnapshots(
  contentDocuments: readonly FileNativeContentDocument[],
  worldState: WorldDocumentStore,
): void {
  if (worldState.status !== "usable") {
    throw new FileNativeWorldCreationError(
      "content_package_needs_repair",
      `Copied state world-document snapshot failed validation: ${worldState.diagnostics
        .map(({ message }) => message)
        .join("；")}`,
    );
  }
  const stateFiles = worldState.files.filter(({ path }) =>
    path.startsWith("state/"),
  );
  const mismatch =
    stateFiles.length !== contentDocuments.length ||
    contentDocuments.some((document) => {
      if (!document.path.startsWith("world/")) return true;
      const result = worldState.query({
        kind: "read_document",
        document: {
          logicalPath: `state/${document.path.slice("world/".length)}`,
        },
      });
      return (
        !result.ok ||
        result.kind !== "read_document" ||
        result.document.documentId !== document.id ||
        result.document.shortRef !== document.ref ||
        result.document.codec !== document.codec
      );
    });
  if (mismatch) {
    throw new FileNativeWorldCreationError(
      "content_package_needs_repair",
      "Copied state world-document identity, short reference, or codec does not match the content-package snapshot",
    );
  }
}

async function writeSurface(
  root: string,
  surface: "state" | "control",
  files: readonly ContentTreeFile[],
): Promise<void> {
  for (const file of files) {
    assertRelativePath(file.path);
    const path = join(root, surface, file.path);
    const background = isBackgroundPath(`${surface}/${file.path}`);
    await mkdir(dirname(path), {
      recursive: true,
      ...(background ? { mode: 0o700 } : {}),
    });
    await writeFile(
      path,
      file.encoding === "base64"
        ? Buffer.from(file.contents, "base64")
        : file.contents,
      background ? { mode: 0o600 } : undefined,
    );
  }
}

async function readTextFile(
  root: string,
  path: string,
): Promise<ContentTreeFile> {
  return { path, contents: await readFile(join(root, path), "utf8") };
}

async function readControlFile(
  root: string,
  path: string,
): Promise<ContentTreeFile> {
  return contentTreeFileFromBytes(path, await readFile(join(root, path)));
}

async function readTree(
  root: string,
  read: (root: string, path: string) => Promise<ContentTreeFile> = readTextFile,
  prefix = "",
): Promise<ContentTreeFile[]> {
  let entries;
  try {
    entries = await readdir(join(root, prefix), { withFileTypes: true });
  } catch (error: unknown) {
    if (isNodeError(error) && error.code === "ENOENT") return [];
    throw error;
  }
  const files: ContentTreeFile[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await readTree(root, read, path)));
    else if (entry.isFile()) files.push(await read(root, path));
  }
  return files;
}

function immutableFiles(files: readonly ContentTreeFile[]) {
  return files.map(({ path, contents }) => ({
    path,
    sha256: sha256(contents),
    canonicalBytes: contents,
  }));
}

function sha256(contents: string | Buffer): string {
  return `sha256:${createHash("sha256").update(contents).digest("hex")}`;
}

function fingerprint(files: readonly ContentTreeFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    hash.update(file.path).update("\0").update(file.contents).update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

// Portable, uniquely spelled text files round-trip as supplied. Encoded
// contents and names that a filesystem may alias use the staged readback.
function exactControlDraftWrite(files: readonly ContentTreeFile[]): boolean {
  const spellings = new Map<string, string>();
  for (const { path, contents, encoding } of files) {
    if (
      encoding !== undefined ||
      !contents.isWellFormed() ||
      !/^[A-Za-z0-9_./-]+$/u.test(path) ||
      /\.(?:\/|$)/u.test(path)
    )
      return false;
    const segments = path.split("/");
    let prefix = "";
    for (const [index, segment] of segments.entries()) {
      prefix += index === 0 ? segment : `/${segment}`;
      const key = prefix.toLowerCase();
      const previous = spellings.get(key);
      if (
        previous !== undefined &&
        (previous !== prefix || index === segments.length - 1)
      )
        return false;
      spellings.set(key, prefix);
    }
  }
  return true;
}

function controlDraftFingerprint(files: readonly ContentTreeFile[]): string {
  // Retain the published digest for ordinary text. Hash contents separately
  // for opaque files or sources with the legacy serialization separator.
  if (
    !files.some(
      ({ contents, encoding }) =>
        encoding !== undefined || contents.includes("\0"),
    )
  )
    return fingerprint(files);
  const digests = files.map(({ path, contents, encoding }) => ({
    path,
    contents: sha256(
      encoding === "base64" ? Buffer.from(contents, "base64") : contents,
    ),
  }));
  return sha256(`\0narraeon.control-draft/v1\0${fingerprint(digests)}`);
}

function assertOpaqueControlResourcesUnchanged(
  current: readonly ContentTreeFile[],
  draft: readonly ContentTreeFile[],
): void {
  const opaqueResources = (files: readonly ContentTreeFile[]) =>
    new Map(
      files
        .filter(({ encoding }) => encoding === "base64")
        .map(({ path, contents }) => [path, contents]),
    );
  const before = opaqueResources(current);
  const after = opaqueResources(draft);
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    if (before.get(path) === after.get(path)) continue;
    throw new RuntimeDomainError(
      `Opaque control resource "${path}" is read-only. Restore the current file or omit it if it is new.`,
      {
        receipt: {
          code: "invalid_request",
          commands: ["world.control-draft.save", "world.control-draft.apply"],
          details: { reason: "control_resource_read_only", path },
        },
      },
    );
  }
}

function unsavedControlDraft(): FileNativeWorldCreationError {
  return new FileNativeWorldCreationError(
    "content_package_needs_repair",
    "World-control draft has not been saved",
  );
}

function controlBaseChanged(): RuntimeDomainError {
  return new RuntimeDomainError(
    "World-control base changed; review the current control before editing again",
    {
      receipt: {
        code: "operation_conflict",
        details: { reason: "control_base_changed" },
      },
    },
  );
}

function assertControlBase(
  baseFingerprint: string,
  current: readonly ContentTreeFile[],
): void {
  if (controlDraftFingerprint(current) !== baseFingerprint)
    throw controlBaseChanged();
}

function controlDraftChanged(cause?: unknown): RuntimeDomainError {
  return new RuntimeDomainError("World-control draft was replaced or removed", {
    cause,
    receipt: {
      code: "operation_conflict",
      details: { reason: "control_draft_changed" },
    },
  });
}

function contentPackageCreationFingerprint(
  title: string,
  files: readonly ContentTreeFile[],
): string {
  const hash = createHash("sha256");
  hash
    .update("narraeon.file-native-world-creation/v2")
    .update("\0")
    .update(title)
    .update("\0")
    .update(fingerprint(files));
  return `sha256:${hash.digest("hex")}`;
}

function operationDigest(operationId: string): string {
  return createHash("sha256").update(operationId).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return (
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function hasRequiredAndOptionalKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

function corruptOperationOutcome(): FileNativeWorldCreationError {
  return new FileNativeWorldCreationError(
    "world_corrupt",
    "Authority operation outcome structure or operation identity is invalid",
  );
}

async function assertCommittedAuthorityOutcomeMatches(
  worldRoot: string,
  outcome: Extract<FileNativeOperationOutcome, { outcome: "committed" }>,
): Promise<WorldTurnCommit> {
  const fact = await new WorldLedgerAuthority(worldRoot).authorityFactAt(
    outcome.head,
  );
  const { commit } = fact;
  if (
    fact.digest !== outcome.commitDigest ||
    commit.parentHead !== outcome.parentHead ||
    commit.head !== outcome.head ||
    commit.mode !== outcome.mode ||
    !isDeepStrictEqual(
      commit.historyAppend.map(
        ({ role, exactText, background, ...metadata }) => ({
          ...playHistoryMetadata(metadata),
          role,
          exactText,
          ...backgroundField(background),
        }),
      ),
      outcome.historyAppend,
    ) ||
    !isDeepStrictEqual(
      commit.nextAdditionalMaterials,
      outcome.nextAdditionalMaterials,
    )
  )
    throw corruptOperationOutcome();
  return commit;
}

async function replaceMaterializedTree(
  root: string,
  files: readonly ContentTreeFile[],
): Promise<void> {
  const next = new Map<string, string>();
  for (const file of files) {
    assertRelativePath(file.path);
    if (next.has(file.path))
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        `Timeline-revision materialization contains a duplicate path: ${file.path}`,
      );
    next.set(file.path, file.contents);
  }
  const current = await readTree(root);
  for (const [path, contents] of next) {
    const existing = current.find((file) => file.path === path)?.contents;
    if (existing !== contents) await publishText(join(root, path), contents);
  }
  for (const file of current) {
    if (next.has(file.path)) continue;
    const path = join(root, file.path);
    await rm(path, { force: true });
  }
}

async function publishText(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, contents, "utf8");
  await rename(temporary, path);
}

function historySurfaceFiles(
  messages: readonly Genesis["history"][number][],
): ContentTreeFile[] {
  return projectFileNativeHistorySurface(messages, (messageId) => {
    throw new FileNativeWorldCreationError(
      "world_corrupt",
      `History-message identity cannot form a materialization path: ${messageId}`,
    );
  });
}

async function writeIdempotentText(
  path: string,
  contents: string,
): Promise<void> {
  try {
    const existing = await readFile(path, "utf8");
    if (existing !== contents)
      throw new FileNativeWorldCreationError(
        "inconsistent_materialization",
        "History-message materialization content conflict",
      );
  } catch (error: unknown) {
    if (!isNodeError(error) || error.code !== "ENOENT") throw error;
    const temporary = `${path}.${randomUUID()}.tmp`;
    await writeFile(temporary, contents, "utf8");
    await rename(temporary, path);
  }
}

function assertSameOperationOutcome(
  outcome: Extract<FileNativeOperationOutcome, { outcome: "committed" }>,
  input: {
    worldId: string;
    parentHead: string;
    historyAppend: Omit<WorldHistoryMessage, "messageId">[];
    nextMaterials: MaterialSelection[];
  },
): void {
  if (
    outcome.worldId !== input.worldId ||
    outcome.parentHead !== input.parentHead ||
    !isDeepStrictEqual(outcome.historyAppend, input.historyAppend) ||
    !isDeepStrictEqual(outcome.nextAdditionalMaterials, input.nextMaterials)
  ) {
    throw new FileNativeWorldCreationError(
      "operation_conflict",
      "The same play operation ID is bound to a different commit payload",
    );
  }
}

function worldNeutralMaterials(
  worldId: string,
  materials: readonly MaterialSelection[],
): MaterialSelection[] {
  const prefix = `${worldId}.`;
  return materials.map((material) => {
    if (material.kind === "history_message") {
      const message = material.message.startsWith(prefix)
        ? material.message.slice(prefix.length)
        : material.message;
      if (
        !/^message\.(?:genesis(?:\.[1-9][0-9]*)?\.(?:player|narrator)|[1-9][0-9]*\.[1-9][0-9]*\.(?:player|narrator))$/u.test(
          message,
        )
      )
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "History material does not name a local immutable message",
        );
      return { ...material, message };
    }
    if (material.kind === "history_commit") {
      const commit = material.commit.startsWith(prefix)
        ? material.commit.slice(prefix.length)
        : material.commit;
      if (!/^(?:genesis|commit:[1-9][0-9]*)$/u.test(commit))
        throw new FileNativeWorldCreationError(
          "operation_conflict",
          "History material does not name a local immutable Authority endpoint",
        );
      return { ...material, commit };
    }
    return structuredClone(material);
  });
}

function authorityCommitMatchesInput(
  commit: WorldTurnCommit,
  input: {
    playContext?: string;
    worldClock?: string;
    parentHead: string;
    historyAppend: Omit<WorldHistoryMessage, "messageId">[];
    nextMaterials: MaterialSelection[];
    stateChanges: FileNativeStateChange[];
    mode: WorldCommitMode;
    narrativeCheckpoint?: NarrativeCheckpointDeclaration;
  },
): boolean {
  const stateChangesMatch =
    commit.stateChanges.length === input.stateChanges.length &&
    commit.stateChanges.every((stored, index) => {
      const candidate = input.stateChanges[index];
      if (candidate === undefined) return false;
      return isDeepStrictEqual(stored, {
        kind: candidate.kind,
        documentId: candidate.documentId,
        stableShortRef: candidate.stableShortRef,
        relativePath: candidate.relativePath,
        codec: candidate.codec,
        expectedPreviousHash: candidate.expectedPreviousHash,
        nextHash: candidate.nextHash,
      });
    });
  const correction = isCorrectionCommit(input.mode);
  const expectedCorrection = correction
    ? input.stateChanges.map(({ documentId }) => documentId)
    : undefined;
  return (
    commit.mode === input.mode &&
    commit.playContext === input.playContext &&
    commit.worldClock === input.worldClock &&
    commit.parentHead === input.parentHead &&
    isDeepStrictEqual(
      commit.historyAppend.map(
        ({ role, exactText, background, ...metadata }) => ({
          ...playHistoryMetadata(metadata),
          role,
          exactText,
          ...backgroundField(background),
        }),
      ),
      input.historyAppend,
    ) &&
    stateChangesMatch &&
    isDeepStrictEqual(commit.nextAdditionalMaterials, input.nextMaterials) &&
    isDeepStrictEqual(commit.narrativeCheckpoint, input.narrativeCheckpoint) &&
    isDeepStrictEqual(commit.correctionTargets, expectedCorrection) &&
    commit.corrects === (correction ? input.parentHead : undefined)
  );
}

/** 读取某个端点失败的错误映射：端点在读取途中被回退丢弃不是损坏，调用方重新取得当前端点即可。 */
function endpointReadError(
  error: unknown,
  head: string | undefined,
): FileNativeWorldCreationError {
  if (error instanceof FileNativeWorldCreationError) return error;
  if (error instanceof WorldTurnLedgerError && error.code === "discarded")
    return new FileNativeWorldCreationError(
      "endpoint_discarded",
      `Authority endpoint was rewound away${head === undefined ? "" : `: ${head}`}`,
      { cause: error },
    );
  if (error instanceof WorldTurnLedgerError && error.code === "read_conflict")
    return new FileNativeWorldCreationError(
      "endpoint_read_conflict",
      error.message,
      { cause: error },
    );
  return new FileNativeWorldCreationError(
    "world_corrupt",
    `Cannot recover immutable Authority endpoint${head === undefined ? "" : `: ${head}`}`,
    error instanceof Error ? { cause: error } : undefined,
  );
}

function headPosition(head: string): number {
  if (head === "genesis") return 0;
  const match = /^commit:([1-9][0-9]*)$/u.exec(head);
  if (match === null) throw new TypeError(`Endpoint is invalid: ${head}`);
  return Number.parseInt(match[1]!, 10);
}

// 分叉复制所选端点需要的文件；前像恢复与身份重分配在暂存区完成。
const forkClosureEntries = [
  "state",
  "control",
  "history",
  join("runtime", "head.json"),
  join("runtime", "turns"),
  join("runtime", "history-backgrounds"),
  join("runtime", "additional-materials.json"),
  join("runtime", "genesis.json"),
  join("runtime", "play-genesis-timeline.json"),
  "artifacts",
  "media",
];

async function copyForkClosure(
  sourceRoot: string,
  target: string,
  shouldCopy: (path: string) => boolean,
): Promise<void> {
  await mkdir(join(target, "runtime"), { recursive: true, mode: 0o700 });
  for (const entry of forkClosureEntries) {
    if (!shouldCopy(entry.split(sep).join("/"))) continue;
    const source = join(sourceRoot, entry);
    try {
      await stat(source);
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT") continue;
      throw error;
    }
    await mkdir(dirname(join(target, entry)), { recursive: true, mode: 0o700 });
    await cp(source, join(target, entry), {
      recursive: true,
      filter: (path) =>
        shouldCopy(relative(sourceRoot, path).split(sep).join("/")),
    });
  }
}

function openWorldDocumentSnapshot(
  files: readonly ContentTreeFile[],
  mediaAssets: readonly MediaAsset[] = [],
): WorldDocumentStore {
  return WorldDocumentStore.open({
    layout: "world_state",
    mediaAssets,
    files: files.map((file) => ({
      path: `state/${file.path}`,
      contents: file.contents,
      ...(file.encoding === undefined ? {} : { encoding: file.encoding }),
    })),
  });
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

async function publishJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeJson(temporary, value);
  await rename(temporary, path);
}

async function readGenesisForFork(
  worldRoot: string,
  worldId: string,
): Promise<Pick<Genesis, "state" | "history" | "additionalMaterials">> {
  const value = await readJson<unknown>(
    join(worldRoot, "runtime", "genesis.json"),
  );
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    value.type !== "file_native_genesis" ||
    value.worldId !== worldId ||
    !Array.isArray(value.state) ||
    !Array.isArray(value.history) ||
    !Array.isArray(value.additionalMaterials)
  )
    throw new FileNativeWorldCreationError(
      "world_corrupt",
      "World genesis projection has an invalid shape",
    );
  const state = value.state.map((file) => {
    if (
      !isRecord(file) ||
      !hasExactKeys(file, ["path", "sha256", "canonicalBytes"]) ||
      typeof file.path !== "string" ||
      typeof file.sha256 !== "string" ||
      typeof file.canonicalBytes !== "string" ||
      sha256(file.canonicalBytes) !== file.sha256
    )
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        "World genesis state projection is corrupt",
      );
    try {
      assertRelativePath(file.path);
    } catch (error: unknown) {
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        "World genesis state path is invalid",
        error instanceof Error ? { cause: error } : undefined,
      );
    }
    return {
      path: file.path,
      sha256: file.sha256,
      canonicalBytes: file.canonicalBytes,
    };
  });
  const prefix = `${worldId}.`;
  const history = value.history.map((message, index) => {
    if (
      !isRecord(message) ||
      !hasRequiredAndOptionalKeys(
        message,
        ["messageId", "role", "exactText"],
        ["background", "action", "textFormat"],
      ) ||
      (message.action !== undefined &&
        !isPlayerActionIdentity(message.action)) ||
      (message.textFormat !== undefined &&
        !isNarrativeTextFormat(message.textFormat)) ||
      (message.background !== undefined &&
        !isHistoryBackground(message.background)) ||
      typeof message.messageId !== "string" ||
      (message.role !== "player" && message.role !== "narrator") ||
      typeof message.exactText !== "string"
    )
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        "World genesis history projection is corrupt",
      );
    const messageId = message.messageId.startsWith(prefix)
      ? message.messageId.slice(prefix.length)
      : message.messageId;
    const role: "player" | "narrator" =
      message.role === "player" ? "player" : "narrator";
    const expected =
      index === 0 && role === "narrator"
        ? "message.genesis.narrator"
        : `message.genesis.${index + 1}.${role}`;
    if (messageId !== expected)
      throw new FileNativeWorldCreationError(
        "world_corrupt",
        "World genesis history identity is invalid",
      );
    return {
      messageId,
      role,
      exactText: message.exactText,
      ...backgroundField(message.background),
      ...playHistoryMetadata(message),
    };
  });
  let additionalMaterials: MaterialSelection[];
  try {
    additionalMaterials = worldNeutralMaterials(
      worldId,
      value.additionalMaterials as MaterialSelection[],
    );
  } catch (error: unknown) {
    throw new FileNativeWorldCreationError(
      "world_corrupt",
      "World genesis material projection is invalid",
      error instanceof Error ? { cause: error } : undefined,
    );
  }
  return { state, history, additionalMaterials };
}

async function readPublicationAt(root: string): Promise<Publication> {
  return readJson<Publication>(join(root, publicationFile));
}

async function readWorldSummaryAt(
  root: string,
  publication?: Publication,
  serializeRebuild?: (
    rebuild: () => Promise<WorldActivity>,
  ) => Promise<WorldActivity>,
): Promise<FileNativeWorldSummary> {
  const published = publication ?? (await readPublicationAt(root));
  const gameplay = await readWorldGameplayAt(root);
  const activity = await readWorldActivity(root, serializeRebuild);
  return {
    ...toSummary(published, gameplay),
    title: await readWorldTitleAt(root, published),
    lastActivityAt: activity.lastActivityAt,
    excerpt: activity.excerpt,
    playerTurns: activity.playerTurns,
    ...(activity.pendingUpgrade === true ? { pendingUpgrade: true } : {}),
  };
}

async function readWorldTitleAt(
  root: string,
  published: Publication,
): Promise<string> {
  const metadata = await readOptionalJson<unknown>(
    join(root, localMetadataFile),
  );
  if (metadata === null) return published.title;
  if (!isWorldLocalMetadata(metadata) || metadata.worldId !== published.worldId)
    throw new FileNativeWorldCreationError(
      "world_corrupt",
      "Local world shell is corrupt",
    );
  return metadata.name;
}

/** Worlds copy the package's gameplay identity with control; its absence means interactive fiction. */
async function readWorldGameplayAt(root: string): Promise<Gameplay> {
  try {
    const files: ContentTreeFile[] = [];
    const entries = await readdir(join(root, "control"), {
      withFileTypes: true,
    }).catch((error: unknown) => {
      if (isNodeError(error) && error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      const path = `control/${entry.name}`;
      if (entry.isFile() && path.toLowerCase() === gameplayPath)
        files.push({
          path,
          contents: await readFile(join(root, path), "utf8"),
        });
    }
    return readGameplay(files);
  } catch (error: unknown) {
    throw new FileNativeWorldCreationError(
      "world_corrupt",
      "World gameplay identity is corrupt",
      { cause: error },
    );
  }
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

function toSummary(
  publication: Publication,
  gameplay: Gameplay,
): Pick<
  FileNativeWorldSummary,
  "worldId" | "title" | "parentEndpoint" | "gameplay"
> {
  return {
    worldId: publication.worldId,
    title: publication.title,
    parentEndpoint: publication.parentEndpoint,
    gameplay,
  };
}

/** World control is a fixed mode and scheme: drafts, revisions and applies may not change either. */
function assertControlGameplayUnchanged(
  current: readonly ContentTreeFile[],
  next: readonly ContentTreeFile[],
): void {
  try {
    assertSameGameplay(
      controlGameplayFiles(current),
      controlGameplayFiles(next),
    );
  } catch (error: unknown) {
    throw new FileNativeWorldCreationError(
      "candidate_validation_failed",
      error instanceof Error ? error.message : "World gameplay is fixed",
      { cause: error },
    );
  }
}

function controlGameplayFiles(
  files: readonly ContentTreeFile[],
): ContentTreeFile[] {
  return files.map((file) => ({ ...file, path: `control/${file.path}` }));
}

const worldNamePattern = new RegExp(
  `^[^\\r\\n]{1,${localDisplayNameLimit}}$`,
  "u",
);

function validWorldName(name: string): boolean {
  return worldNamePattern.test(name);
}

function derivationRequestFingerprint(
  input: FileNativeWorldDerivationInput,
): string {
  return sha256(
    JSON.stringify({
      schema: "narraeon.file-native-derivation-request/v2",
      sourceWorldId: input.sourceWorldId,
      sourceHead: input.sourceHead,
      hostPresetId: input.hostPresetId,
      requestDiscriminator: input.requestDiscriminator ?? null,
      ...(input.retainCompleteTimeline ? { retainCompleteTimeline: true } : {}),
      ...(input.targetName === undefined &&
      input.identityPrefix === undefined &&
      !input.resetPackageScriptPermissions
        ? {}
        : {
            targetName: input.targetName ?? null,
            identityPrefix: input.identityPrefix ?? "derive",
            resetPackageScriptPermissions:
              input.resetPackageScriptPermissions ?? false,
          }),
    }),
  );
}

async function derivationPublicationMatches(
  worldRoot: string,
  publication: Publication,
  input: FileNativeWorldDerivationInput,
  requestFingerprint: string,
): Promise<boolean> {
  if (publication.operationId !== input.operationId) return false;
  if (publication.sourceFingerprint === requestFingerprint) return true;

  // V1 briefly persisted raw provenance inside genesis. It remains readable
  // only so a previously published operation can finish an idempotent retry;
  // newly derived worlds never write or consult this relationship.
  const legacy = await readOptionalJson<LegacyDerivationGenesis>(
    join(worldRoot, "runtime", "genesis.json"),
  );
  return (
    legacy?.derivedFrom?.worldId === input.sourceWorldId &&
    legacy.derivedFrom.head === input.sourceHead &&
    legacy.hostPresetId === input.hostPresetId &&
    input.requestDiscriminator === undefined
  );
}

function isWorldLocalMetadata(value: unknown): value is WorldLocalMetadata {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["schemaVersion", "worldId", "name"]) &&
    value.schemaVersion === 1 &&
    typeof value.worldId === "string" &&
    typeof value.name === "string" &&
    validWorldName(value.name)
  );
}

function assertIdentity(
  value: string,
  label: string,
  ErrorType: new (message: string) => Error = TypeError,
): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(value)) {
    throw new ErrorType(`${label} is invalid`);
  }
}

function assertRelativePath(path: string): void {
  if (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new TypeError("World file path is invalid");
  }
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

import type {
  NarrativeCheckpoint,
  NarrativeCheckpointDeclaration,
} from "../play/PlayContinuity.ts";
import type { WorldDocumentMaintenance } from "../../protocol/worldMaintenance.ts";
import {
  readDocumentMaintenanceFacts,
  type DocumentMaintenanceState,
} from "./WorldDocumentMaintenance.ts";

function backgroundField(background: HistoryBackground | undefined): {
  background?: HistoryBackground;
} {
  return background === undefined ? {} : { background };
}

function playerRevisionIntentPath(worldsRoot: string, worldId: string): string {
  return join(worldsRoot, worldId, "runtime", "player-revision-intent.json");
}

async function readOptionalJsonFile(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as unknown;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function assertWorldMediaIdentities(
  files: readonly ContentTreeFile[],
  media: readonly MediaAsset[],
): void {
  if (!media.length) return;
  const snapshot = openWorldDocumentSnapshot(files, media);
  const conflict = snapshot.diagnostics.find(
    (d) =>
      (d.code === "document_identity_duplicate" ||
        d.code === "document_short_ref_duplicate") &&
      ((d.logicalPath?.startsWith("media/") ?? false) ||
        media.some((a) => a.id === d.documentId || a.ref === d.targetShortRef)),
  );
  if (conflict) throw new Error(conflict.message);
  if (media.some((a) => a.ref.startsWith("dir-")))
    throw new Error("The @dir- prefix is reserved for directory handles");
}
