import {
  builtinOrchestrationKeys,
  builtinOrchestrationId,
  builtinOrchestrationKeyForId,
  builtinOrchestrationTemplates,
} from "../../shared/builtin-orchestration-templates.ts";
import { preOneUpgradeRequired } from "../shared/preOneUpgradeRequired.ts";
import type { PromptSwitch } from "../../protocol/objectPreferences.ts";
import { isPromptSwitches } from "../config/ObjectPreferencesFile.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import {
  applicationPresetFilesForLocale,
  orchestrationFormat,
  legacyOrchestrationFormat,
  orchestrationManifest,
  defaultPresetMembers,
} from "../../shared/application-preset-files.ts";
import {
  parseDisplayRegex,
  DisplayRegexError,
  type PlayPresetRegexRule,
} from "../../shared/display-regex.ts";
export type {
  PlayPresetRegexRule,
  PlayPresetRegexScope,
  PlayPresetRegexErrorPolicy,
} from "../../shared/display-regex.ts";
import type { PlayPresetArtifactPayloadContract } from "../../shared/artifact-payload-contract.ts";
export { validatePlayPresetArtifactPayload } from "../../shared/artifact-payload-contract.ts";
export type { PlayPresetArtifactPayloadContract } from "../../shared/artifact-payload-contract.ts";
import {
  defaultFollowupItems,
  isBuiltinExtensionFollowupId,
  withBuiltinExtensionFollowups,
  type FollowupItem,
} from "../../shared/ordered-followups.ts";
import { parseFollowupItems } from "./OrderedFollowups.ts";
import {
  builtinAuthorPrompts,
  defaultOrderedAuthorPrompts,
} from "../../shared/ordered-author-prompts.ts";
import {
  parseOrderedPlayPrompts,
  parseReleasedOrderedPrompts,
  releasedPromptRequiredIdentities,
  parsePromptArrangement,
  projectRetainedFramePrompts,
} from "./OrderedPlayPrompts.ts";
import {
  builtinPlayPrompts,
  orderedPromptGroup,
  type OrderedPlayPrompt,
} from "../../shared/ordered-play-prompts.ts";
import {
  promptArrangementKey,
  withModelPrompt,
  retiredBuiltinReplacements,
} from "../../shared/prompt-arrangement.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { parseDocument, visit, isAlias, isSeq } from "yaml";

import {
  defaultPortableContentTreeLimits,
  portableContentTreePathKey,
  type PortableContentTreeLimits,
} from "../../protocol/contentTree.ts";
import {
  appLocales,
  defaultAppLocale,
  type AppLocale,
} from "../../protocol/appPreferences.ts";
import {
  defaultSettingImprovementPromptForLocale,
  defaultSettingImprovementPromptPath,
} from "../../shared/default-setting-improvement-prompt.ts";
import {
  isPlayPresetPromptRole,
  type PlayPresetPromptRole,
} from "../../shared/play-preset-prompt-roles.ts";
import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import { v1Protocol, v1RuntimeRequestBodyLimit } from "../../protocol/v1.ts";
import {
  prepareSillyTavernPresetImport,
  sillyTavernImportReportPath,
} from "../../shared/sillytavern-preset.ts";
import type {
  SillyTavernSource,
  SillyTavernSourceSnapshot,
} from "../../shared/sillytavern-source.ts";
import type { OrchestrationSurface } from "../../protocol/orchestrationSession.ts";
import {
  isOrchestrationProvenanceRecord,
  type OrchestrationEntrySource,
} from "../../protocol/orchestrationProvenance.ts";
import {
  OrchestrationProvenanceStore,
  provenanceVersion,
} from "./OrchestrationProvenanceStore.ts";
import {
  readLegacySillyTavernReport,
  sillyTavernSnapshotFingerprint,
  SillyTavernSourceStore,
} from "./SillyTavernSourceStore.ts";
export type PlayPresetArtifactStrategy =
  "append" | "replace" | "upsert" | "transient" | "hidden";

export type PlayPresetArtifactInvalidation =
  | "new_operation"
  | "head_change"
  | "operation_end"
  | "explicit_clear"
  | "never";

export type PlayPresetRendererMode = "document" | "app";

/**
 * A deliberately small, author-editable JSON contract.  It describes the
 * shape of an artifact payload without exposing Runtime tool schemas or
 * provider protocol details to the preset.
 */

export interface PlayPresetPromptBlock {
  role: PlayPresetPromptRole;
  path: string;
}

export interface PlayPresetArtifactDeclaration {
  displayName?: string;
  purpose?: string;
  /** Stable model-facing output name; the model never chooses the rest. */
  name: string;
  channel: string;
  strategy: PlayPresetArtifactStrategy;
  key?: string;
  contentType:
    "text/plain" | "text/markdown" | "application/json" | "text/html";
  renderer?: string;
  rendererRevision?: string;
  rendererMode?: PlayPresetRendererMode;
  regex?: string;
  scripts?: string[];
  assets?: string[];
  save: "none" | "operation" | "commit";
  invalidation: PlayPresetArtifactInvalidation;
  required: boolean;
  maxEmits: number;
  payloadContract?: PlayPresetArtifactPayloadContract;
}

/**
 * One derived request dispatched after the main call chain settles. Follow-ups
 * run in declared order without data dependencies, have no terminal tool or place in the
 * chain transcript. Each is sent once against the frozen main-chain prefix and
 * may only emit the artifacts it declares.
 */
export interface PlayPresetFollowupDefinition {
  id: string;
  displayName: string;
  prompt: PlayPresetPromptBlock;
  artifacts: PlayPresetArtifactDeclaration[];
  maxArtifactBytes: number;
}

/** Resolved application-owned presentation, retained with each generated artifact. */
export interface FrozenArtifactPresentation {
  declaration: PlayPresetArtifactDeclaration;
  files: Record<string, string>;
  mount: PlayPresetMount["mount"];
}

export function isFrozenArtifactPresentation(
  value: unknown,
): value is FrozenArtifactPresentation {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["declaration", "files", "mount"]) ||
    !isRecord(value.declaration) ||
    !isRecord(value.files) ||
    !Object.values(value.files).every((body) => typeof body === "string")
  )
    return false;
  try {
    const original = value.declaration;
    const parsed = parseArtifacts(
      [
        {
          ...original,
          ...(original.channel === "builtin:summary" ||
          (typeof original.channel === "string" &&
            /^builtin:[a-z-]+:[a-z][a-z0-9._/-]{1,127}$/u.test(
              original.channel,
            ) &&
            isBuiltinExtensionFollowupId(
              original.channel.slice(0, original.channel.lastIndexOf(":")),
            )) ||
          (typeof original.channel === "string" &&
            /^package:[a-z][a-z0-9._/-]{1,127}$/u.test(original.channel))
            ? { channel: "frozen.presentation" }
            : {}),
        },
      ],
      value.files as Record<string, string>,
      "frozen artifact",
    )[0]!;
    parsed.channel = String(original.channel);
    return (
      isDeepStrictEqual(parsed, original) &&
      typeof value.mount === "string" &&
      [
        "story",
        "sidebar",
        "composer_above",
        "composer_below",
        "overlay",
        "debug",
      ].includes(String(value.mount))
    );
  } catch {
    return false;
  }
}

export interface PlayPresetMount {
  channel: string;
  mount:
    | "story"
    | "sidebar"
    | "composer_above"
    | "composer_below"
    | "overlay"
    | "debug";
}

export interface PlayPresetPlayerViewPanelSource {
  kind: "player_view";
  view: string;
  itemIds?: string[];
}

export interface PlayPresetPlayerViewPanelGroup {
  id: string;
  label: string;
  itemIds: string[];
}

export interface PlayPresetPlayerViewPanelConfig {
  title?: string;
  layout: "stack" | "grid";
  theme: string;
  empty: "hide" | "message" | "show";
  emptyMessage: string;
  groups: PlayPresetPlayerViewPanelGroup[];
}

/**
 * A regular author asset that projects an already committed player view.
 * It has no write authority and is deliberately separate from follow-up
 * artifacts, whose lifecycle is tied to a model operation.
 */
export interface PlayPresetPlayerViewPanel {
  id: string;
  source: PlayPresetPlayerViewPanelSource;
  channel: string;
  key: string;
  mount: PlayPresetMount["mount"];
  renderer?: string;
  rendererRevision?: string;
  rendererMode: PlayPresetRendererMode;
  regex?: string;
  scripts?: string[];
  assets?: string[];
  config: PlayPresetPlayerViewPanelConfig;
}

export interface PlayPresetDefinition {
  followupItems?: FollowupItem[];
  statusPanelEnabled?: boolean;
  format:
    | "narraeon.play-preset/v1"
    | "narraeon.play-preset/v2"
    | "narraeon.play-preset/v3"
    | typeof orchestrationFormat
    | typeof legacyOrchestrationFormat;
  playPrompts?: OrderedPlayPrompt[];
  authorPrompts?: OrderedPlayPrompt[];
  mergeConsecutiveMessages?: boolean;
  name: string;
  callChainPath: string;
  /** Optional only so pre-feature v1 presets retain their prior semantics. */
  settingImprovementPrompt?: PlayPresetPromptBlock;
  mounts: PlayPresetMount[];
  playerViewPanels: PlayPresetPlayerViewPanel[];
  extensionRefs: string[];
  /** Author prompt blocks that govern every player-visible narrative. */
  narrativePrompts: PlayPresetPromptBlock[];
  followups: PlayPresetFollowupDefinition[];
  files: Record<string, string>;
}

/**
 * The frame plus its block library, projected in the shape the prompt compiler
 * already consumes. An orchestration owns both halves now: `frame.yaml` decides which
 * blocks are enabled and in what order, while unlisted blocks stay in the tree
 * as an editable library.
 */
export function presetHostBinding(binding: PlayPresetBinding): {
  hostPresetId: string;
  files: Record<string, string>;
} {
  const files: Record<string, string> = {};
  for (const [path, contents] of Object.entries(binding.definition.files))
    if (path === "frame.yaml" || path.startsWith("blocks/"))
      files[path] = contents;
  return { hostPresetId: binding.id, files };
}

/**
 * Structured workbench projection.  It is derived from the same parsed
 * play-preset codec as runtime execution; it is not a second call-chain model.
 * `availableTools` is informational and is never accepted as an executable
 * definition without the normal parser/validator pass.
 */
export interface PlayPresetStructuredEditor {
  followupItems?: FollowupItem[];
  statusPanelEnabled?: boolean;
  playPrompts?: OrderedPlayPrompt[];
  authorPrompts?: OrderedPlayPrompt[];
  mergeConsecutiveMessages?: boolean;
  migrationNotice?: string;
  name: string;
  callChainPath: string;
  settingImprovementPrompt?: PlayPresetPromptBlock;
  mounts: PlayPresetMount[];
  extensionRefs: string[];
  narrativePrompts: PlayPresetPromptBlock[];
  followups: PlayPresetFollowupDefinition[];
}

export interface PlayPresetBinding {
  id: string;
  name: string;
  revision: string;
  definition: PlayPresetDefinition;
  files: Record<string, string>;
  /** Local UI execution switch; not part of the portable revision. */
  scriptsEnabled: boolean;
  promptSwitches?: PromptSwitch[];
}

/** Strict persisted-binding guard shared by every durable play operation. */
export function isPlayPresetBinding(
  value: unknown,
): value is PlayPresetBinding {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "id",
      "name",
      "revision",
      "definition",
      "files",
      "scriptsEnabled",
      ...(value.promptSwitches === undefined ? [] : ["promptSwitches"]),
    ]) ||
    (value.promptSwitches !== undefined &&
      !isPromptSwitches(value.promptSwitches)) ||
    typeof value.id !== "string" ||
    value.id.trim() === "" ||
    value.id !== value.id.trim() ||
    value.id.includes("\0") ||
    typeof value.name !== "string" ||
    !/^[^\r\n]{1,160}$/u.test(value.name) ||
    value.name !== value.name.trim() ||
    value.name.includes("\0") ||
    typeof value.revision !== "string" ||
    !isRecord(value.definition) ||
    !isRecord(value.files) ||
    Object.keys(value.files).length === 0 ||
    !Object.values(value.files).every(
      (contents) => typeof contents === "string",
    ) ||
    typeof value.scriptsEnabled !== "boolean"
  )
    return false;
  const files = value.files as Record<string, string>;
  const parsed = parsePlayPresetFiles(files);
  const builtInDefault =
    value.id === "builtin-default" &&
    value.name === "default" &&
    value.revision === "builtin-default-v1" &&
    value.scriptsEnabled === true;
  // This internal sentinel predates content-hash revisions. Its original
  // snapshot must validate on its own, never against today's seed template.
  return (
    parsed.kind === "valid" &&
    frozenDefinitionMatches(value.definition, parsed.definition, files) &&
    (builtInDefault || value.revision === revisionForPlayPresetFiles(files))
  );
}

/** A frozen overlay binding validates against the catalog identities it captured.
 * Newly shipped defaults belong to new sends, never to a saved request. */
function frozenDefinitionMatches(
  snapshot: Record<string, unknown>,
  current: PlayPresetDefinition,
  files: Record<string, string>,
): boolean {
  if (!isPromptOverlay(current.format))
    return isDeepStrictEqual(normalizedFrozenDefinition(snapshot), current);
  try {
    const path = presetManifest(files);
    const source = readYaml(files, path, path);
    const expected = { ...current };
    const normalizedSnapshot = { ...snapshot };
    for (const key of ["playPrompts", "authorPrompts"] as const) {
      if (source[key] === undefined && snapshot[key] === undefined) continue;
      const author = key === "authorPrompts";
      const catalog = author
        ? builtinAuthorPrompts("en")
        : builtinPlayPrompts("en");
      const raw = snapshot[key];
      if (!Array.isArray(raw)) return false;
      const identities = new Set(
        raw.flatMap((e) =>
          isRecord(e) && e.kind === "builtin" && typeof e.builtin === "string"
            ? (retiredBuiltinReplacements[e.builtin]?.map((r) => r.builtin) ?? [
                e.builtin,
              ])
            : [],
        ),
      );
      // v3's original mandatory identities are part of its validation contract.
      // Later required additions are mandatory only for newly compiled requests.
      const requiredAtRelease = releasedPromptRequiredIdentities(!author);
      const capturedCatalog = catalog.filter(
        (c) => identities.has(c.id) || requiredAtRelease.includes(c.id),
      );
      const captured = parseOrderedPlayPrompts(raw, capturedCatalog, !author);
      const frozenCatalog = captured.flatMap((entry) => {
        if (entry.kind !== "builtin") return [];
        const item = capturedCatalog.find((item) => item.id === entry.builtin);
        return item === undefined
          ? []
          : [{ ...item, defaultEnabled: entry.enabled }];
      });
      if (
        !isDeepStrictEqual(
          captured,
          parsePromptArrangement(source[key], frozenCatalog, !author),
        )
      )
        return false;
      expected[key] = captured;
      normalizedSnapshot[key] = captured;
    }
    return isDeepStrictEqual(normalizedSnapshot, expected);
  } catch {
    return false;
  }
}

/**
 * A frozen definition captured before a builtin was retired still lists the
 * old entry; reading both ordered lists through their respective parsers yields
 * the same successors as the files, so the binding stays consistent.
 */
function normalizedFrozenDefinition(definition: Record<string, unknown>) {
  try {
    return {
      ...definition,
      ...(Array.isArray(definition.playPrompts)
        ? { playPrompts: parseReleasedOrderedPrompts(definition.playPrompts) }
        : {}),
      ...(Array.isArray(definition.authorPrompts)
        ? {
            authorPrompts: parseReleasedOrderedPrompts(
              definition.authorPrompts,
              builtinAuthorPrompts("en"),
              false,
            ),
          }
        : {}),
    };
  } catch {
    return definition;
  }
}

export type PlayPresetValidation =
  | { status: "valid" }
  | { status: "invalid"; code: string; message: string; location: string };

export interface FileNativePlayPresetView {
  id: string;
  name: string;
  revision: string;
  files: Record<string, string>;
  validation: PlayPresetValidation;
  scriptsEnabled: boolean;
  /** A read-only application template; copy to customize. */
  builtinKey?: string;
  /** Other locale releases of the same uncustomized application seed. */
  localeSeedAlternatives?: string[];
  sillyTavernSource?: true;
  structure?: PlayPresetStructuredEditor;
  draft?: {
    revision: string;
    files: Record<string, string>;
    validation: PlayPresetValidation;
    structure?: PlayPresetStructuredEditor;
  };
}

export interface FileNativePlayPresetLibrary {
  schemaVersion: 2;
  presets: FileNativePlayPresetView[];
}

export class FileNativePlayPresetError extends RuntimeDomainError {
  readonly code: string;

  constructor(code: string, message: string) {
    super(
      message,
      code === "store_invalid"
        ? {}
        : {
            receipt: {
              code: "invalid_request",
              commands: [
                "play.create",
                "play.copy",
                "play.save",
                "play.draft.discard",
                "play.rename",
                "play.delete",
                "play.scripts",
                "play.apply",
                "play.export",
                "play.import",
                "play.orchestration.preview",
                "play.sillytavern.source.read",
                "play.orchestration.provenance.read",
                "object-preferences.set",
                "prompt.preview",
                "play.chain.start",
                "play.chain.append",
                "play.chain.revise-player",
                "play.chain.replay-generation",
                "world.play-context.read",
                "setting-improvement.message",
                "setting-improvement.message.edit",
                "setting-improvement.preview",
                "world.revision.message",
                "world.revision.message.edit",
                "world.revision.preview",
              ],
            },
          },
    );
    this.code = code;
    this.name = "FileNativePlayPresetError";
  }
}

export function defaultPlayPresetFilesForLocale(
  locale: AppLocale,
): Record<string, string> {
  return applicationPresetFilesForLocale(locale);
}

export const defaultPlayPresetFiles =
  defaultPlayPresetFilesForLocale(defaultAppLocale);

/**
 * Resolve the author-owned part of setting improvement from a frozen preset.
 * Older v1 presets had no declaration; they keep the shipped behavior without
 * their persisted file tree being silently rewritten.
 */
export function settingImprovementPromptForBinding(
  binding: PlayPresetBinding,
  locale: AppLocale = defaultAppLocale,
): string {
  const reference = binding.definition.settingImprovementPrompt;
  if (reference === undefined)
    return defaultSettingImprovementPromptForLocale(locale);
  const prompt = binding.files[reference.path];
  if (prompt === undefined || prompt.trim() === "")
    throw new FileNativePlayPresetError(
      "setting_improvement_prompt_missing",
      `Setting-improvement prompt block does not exist: ${reference.path}`,
    );
  return prompt;
}

/** Stable built-in binding for direct Runtime seams without a local library. */
export function builtinDefaultPlayPresetBinding(
  locale: AppLocale = defaultAppLocale,
): PlayPresetBinding {
  const files = cloneFiles(defaultPlayPresetFilesForLocale(locale));
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id: "builtin-default",
    name: "default",
    revision: revisionForPlayPresetFiles(files),
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

interface StoredPreset {
  id: string;
  name: string;
  currentRevision: string;
  revisions: Record<string, Record<string, string>>;
  draftRevision?: string;
  currentProvenance?: string;
  draftProvenance?: string;
  /** Rotates when drafts are discarded or applied. */
  draftEpoch?: string;
  draftHead?: string;
  /** Confirms the last prepared editor publication even after a manual save. */
  editorReceipt?: string;
  scriptsEnabled: boolean;
  /** Runtime-owned seed that may track the selected application locale. */
  builtinDefault?: true;
  sillyTavernSource?: true;
  legacySillyTavernRevision?: string;
}

export interface OrchestrationDraftTarget {
  id: string;
  name: string;
  revision: string;
  currentRevision: string;
  epoch: string;
  head: string;
  hasDraft: boolean;
  files: Record<string, string>;
  currentFiles: Record<string, string>;
  editorReceipt?: string;
  provenance?: OrchestrationEntrySource[];
}

interface DraftSourceAnnotation {
  surface: OrchestrationSurface | undefined;
  entryId: string;
  value: unknown;
}

interface DraftProvenance {
  version?: string | undefined;
  rows?: OrchestrationEntrySource[];
}

export class OrchestrationDraftConflict extends RuntimeDomainError {
  constructor(
    target: Pick<OrchestrationDraftTarget, "revision" | "currentRevision">,
  ) {
    super(
      "The orchestration draft changed. Review the current draft before trying again.",
      {
        receipt: {
          code: "orchestration_conflict",
          details: {
            revision: target.revision,
            currentRevision: target.currentRevision,
          },
        },
      },
    );
  }
}

interface StoredDocument {
  schemaVersion: 1 | 2 | 3;
  legacyCurrentPresetId?: string;
  presets: StoredPreset[];
  sillyTavernImports?: Record<
    string,
    { presetId: string; fingerprint: string }
  >;
}

const defaultLimits: PortableContentTreeLimits =
  defaultPortableContentTreeLimits;
const legacyManifest = "preset.yaml";
const legacyLibraryFilename = "file-native-play-presets.json";
const orchestrationLibraryFilename = "file-native-orchestrations.json";
const revisionPattern = /^rev-[0-9a-f]{64}$/u;
const sourceDigestPattern = /^[0-9a-f]{64}$/u;
const namePattern = /^[^\r\n]{1,160}$/u;
export const maxPlayPresetFollowups = 16;
const defaultMaxArtifactBytes = 32_768;
const maxArtifactBytesCeiling = 1_048_576;
const localeSeedRevisions = appLocales.map((locale) =>
  revisionForFiles(defaultPlayPresetFilesForLocale(locale), defaultLimits),
);

/**
 * File-native local library for play presets. Revisions are retained in the
 * local store, while portable files contain only author assets and no local
 * identity or runtime state.
 */
export class FileNativePlayPresetStore {
  readonly #path: string;
  readonly #root: string;
  readonly #limits: PortableContentTreeLimits;
  readonly #locale: () => AppLocale;
  readonly #usedMembers:
    (() => Promise<Map<string, PromptSwitch[]>>) | undefined;
  readonly #reconcileMembers:
    | ((
        members: Map<string, PlayPresetDefinition>,
        previous?: Map<string, PlayPresetDefinition>,
      ) => Promise<void>)
    | undefined;
  readonly #migratePanels:
    | ((
        definitions: Map<string, PlayPresetDefinition>,
        legacyCurrentPresetId?: string,
      ) => Promise<void>)
    | undefined;
  readonly #sillyTavernSources: SillyTavernSourceStore;
  readonly #orchestrationProvenance: OrchestrationProvenanceStore;
  #tail: Promise<void> = Promise.resolve();
  #opening: Promise<StoredDocument> | undefined;
  /**
   * Set when an unreadable library was moved aside on load. Surfaced as a
   * workspace diagnostic so the recovery is never silent.
   */
  recovery: { quarantinedPath: string; message: string } | null = null;

  constructor(
    root: string,
    options: {
      limits?: Partial<PortableContentTreeLimits>;
      locale?: () => AppLocale;
      usedMembers?: () => Promise<Map<string, PromptSwitch[]>>;
      migratePanels?: (
        definitions: Map<string, PlayPresetDefinition>,
        legacyCurrentPresetId?: string,
      ) => Promise<void>;
      reconcileMembers?: (
        members: Map<string, PlayPresetDefinition>,
        previous?: Map<string, PlayPresetDefinition>,
      ) => Promise<void>;
    } = {},
  ) {
    this.#root = root;
    this.#path = join(root, orchestrationLibraryFilename);
    this.#sillyTavernSources = new SillyTavernSourceStore(root);
    this.#orchestrationProvenance = new OrchestrationProvenanceStore(root);
    this.#limits = {
      ...defaultLimits,
      ...options.limits,
    };
    this.#locale = options.locale ?? (() => defaultAppLocale);
    this.#usedMembers = options.usedMembers;
    this.#migratePanels = options.migratePanels;
    this.#reconcileMembers = options.reconcileMembers;
  }

  /**
   * Startup synchronizes the application-owned seed. Reads never write:
   * list, bind and freeze observe the library as it was last saved.
   */
  async initialize(): Promise<void> {
    await this.#change(async () => {
      const document = await this.#read();
      const panelsMigrated = document.schemaVersion !== 3;
      if (panelsMigrated) await this.#migrateLegacyPanels(document);
      const migrated =
        document.schemaVersion === 1
          ? await this.#migrateMembers(document)
          : false;
      document.schemaVersion = 3;
      delete document.legacyCurrentPresetId;
      const changed = this.#synchronizeBuiltinDefault(document);
      const templatesChanged = this.#synchronizeBuiltinTemplates(document);
      if (
        panelsMigrated ||
        migrated ||
        changed ||
        templatesChanged ||
        document.presets.some(
          ({ revisions, draftRevision }) =>
            Object.keys(revisions).length >
            (draftRevision === undefined ? 1 : 2),
        )
      )
        await this.#write(document);
      // Each preference file is an independent publication. Resume reconciliation
      // even if an earlier startup already published the migrated library.
      await this.#reconcileMembers?.(this.#memberDefinitions(document.presets));
      await this.#removeOrphanSources(document);
      await this.#removeOrphanProvenance(document);
    });
  }

  /**
   * Update only the Runtime-owned seed preset. User-created, copied, imported,
   * renamed, or edited presets remain byte-for-byte unchanged.
   */
  async syncBuiltinDefaultLocale(): Promise<void> {
    await this.#change(async () => {
      const document = await this.#read();
      const changed = this.#synchronizeBuiltinDefault(document);
      const templatesChanged = this.#synchronizeBuiltinTemplates(document);
      if (changed || templatesChanged) {
        await this.#write(document);
        await this.#reconcileMembers?.(
          this.#memberDefinitions(document.presets),
        );
      }
    });
  }

  async list(): Promise<FileNativePlayPresetLibrary> {
    await this.#tail;
    const document = await this.#read();
    return {
      schemaVersion: 2,
      presets: document.presets.map((preset) => this.#view(preset)),
    };
  }

  async create(
    name: string,
    files?: Record<string, string>,
  ): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = this.#stored(
        randomUUID(),
        name,
        files ?? defaultPlayPresetFilesForLocale(this.#locale()),
      );
      document.presets.push(stored);
      await this.#write(document);
      return {
        preset: this.#view(stored),
      };
    });
  }

  async copy(id: string): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const source = findStored(document, id);
      const sourceRevision = source.draftRevision ?? source.currentRevision;
      const files = source.revisions[sourceRevision];
      if (files === undefined)
        throw new FileNativePlayPresetError(
          "store_invalid",
          "Orchestration revision is missing",
        );
      const name =
        builtinOrchestrationKeyForId(source.id) === undefined
          ? source.name
          : this.#locale() === "zh-CN"
            ? `${source.name}（副本）`
            : `${source.name} (copy)`;
      const stored = this.#stored(randomUUID(), name, files);
      stored.scriptsEnabled = source.scriptsEnabled;
      const snapshot = await this.#sillyTavernSources.read(source.id);
      if (snapshot !== undefined) stored.sillyTavernSource = true;
      else {
        const legacy = await this.#legacySillyTavernSource(source);
        if (legacy !== undefined) {
          stored.legacySillyTavernRevision = legacy.revision;
          stored.revisions[legacy.revision] = legacy.files;
        }
      }
      document.presets.push(stored);
      const rows = await this.#orchestrationProvenance.read(
        id,
        sourceRevision,
        effectiveProvenance(source),
      );
      const provenance =
        rows.length === 0 ? {} : { version: provenanceVersion(rows), rows };
      if (provenance.version !== undefined)
        stored.currentProvenance = provenance.version;
      await this.#publishWithProvenance(
        stored.id,
        stored.currentRevision,
        provenance,
        () => this.#publishWithSource(document, stored.id, snapshot),
      );
      return {
        preset: this.#view(stored),
      };
    });
  }

  /** Save a draft. Invalid drafts remain inspectable but cannot be selected. */
  async save(input: {
    presetId: string;
    name: string;
    files: Record<string, string>;
    structure?: unknown;
    expectedRevision?: string;
  }): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, input.presetId);
      assertEditableTemplate(stored.id);
      if (input.expectedRevision !== undefined)
        assertExpectedDraft(stored, input.expectedRevision);
      const previousRevision = stored.draftRevision ?? stored.currentRevision;
      delete stored.builtinDefault;
      const files = this.#prepareDraftFiles(stored, input);
      const revision = revisionForFiles(files, this.#limits);
      const name = normalizeName(input.name);
      if (revision !== previousRevision || name !== stored.name)
        stored.draftHead = randomUUID();
      const provenance = await this.#draftProvenance(
        stored,
        revision,
        files,
        "manual",
      );
      stored.name = name;
      setDraft(stored, revision, files, provenance.version);
      await this.#publishWithProvenance(stored.id, revision, provenance, () =>
        this.#write(document),
      );
      return {
        preset: this.#view(stored),
      };
    });
  }

  async readEditorDraft(id: string): Promise<OrchestrationDraftTarget> {
    return this.#change(async () => {
      const document = await this.#read();
      const preset = findStored(document, id);
      const revision = preset.draftRevision ?? preset.currentRevision;
      const provenance = await this.#orchestrationProvenance.read(
        id,
        revision,
        effectiveProvenance(preset),
      );
      return {
        id,
        name: preset.name,
        revision,
        currentRevision: preset.currentRevision,
        epoch: preset.draftEpoch ?? "",
        head: preset.draftHead ?? "",
        hasDraft: preset.draftRevision !== undefined,
        files: cloneFiles(preset.revisions[revision]!),
        currentFiles: cloneFiles(preset.revisions[preset.currentRevision]!),
        ...(provenance.length === 0 ? {} : { provenance }),
        ...(preset.editorReceipt === undefined
          ? {}
          : { editorReceipt: preset.editorReceipt }),
      };
    });
  }

  /** Publish a validated prompt-only draft, with its session journal's identity. */
  async publishEditorDraft(input: {
    presetId: string;
    expectedRevision: string;
    expectedEpoch: string;
    expectedHead: string;
    expectedCurrentRevision: string;
    files: Record<string, string>;
    receiptId: string;
    nextHead: string;
    provenance?: DraftSourceAnnotation[];
    restoreProvenance?: OrchestrationEntrySource[];
  }): Promise<void> {
    await this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, input.presetId);
      assertEditableTemplate(stored.id);
      if (stored.editorReceipt === input.receiptId) return;
      assertExpectedDraft(
        stored,
        input.expectedRevision,
        input.expectedEpoch,
        input.expectedCurrentRevision,
        input.expectedHead,
      );
      const previous = stored.revisions[input.expectedRevision]!;
      const files = { ...previous };
      // This publication port cannot edit the call chain, resources or script grants.
      if (typeof input.files[orchestrationManifest] !== "string")
        throw new Error("The orchestration manifest is missing");
      files[orchestrationManifest] = input.files[orchestrationManifest];
      const next = assertCurrentOrchestration(
        files,
        this.#limits,
        this.#locale(),
      );
      const previousDefinition = assertCurrentOrchestration(
        previous,
        this.#limits,
        this.#locale(),
      );
      if (
        !isDeepStrictEqual(
          nonPromptDefinition(previousDefinition),
          nonPromptDefinition(next),
        )
      )
        throw new Error(
          "The orchestration editor can change only ordered prompts",
        );
      const current = parsePlayPresetFiles(
        stored.revisions[stored.currentRevision]!,
        this.#limits,
      );
      if (current.kind === "valid") {
        const before = toPlayPresetStructuredEditor(current.definition);
        const after = toPlayPresetStructuredEditor(next);
        for (const surface of ["playPrompts", "authorPrompts"] as const)
          assertReadonlyPromptsRetained(
            before[surface] ?? [],
            after[surface] ?? [],
          );
      }
      delete stored.builtinDefault;
      const revision = revisionForFiles(files, this.#limits);
      const provenance = await this.#draftProvenance(
        stored,
        revision,
        files,
        "assistant",
        input.provenance,
        input.restoreProvenance,
      );
      setDraft(stored, revision, files, provenance.version);
      stored.editorReceipt = input.receiptId;
      stored.draftHead = input.nextHead;
      await this.#publishWithProvenance(stored.id, revision, provenance, () =>
        this.#write(document),
      );
    });
  }

  async discardDraft(
    id: string,
    expectedRevision: string,
  ): Promise<FileNativePlayPresetLibrary> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, id);
      assertEditableTemplate(stored.id);
      assertExpectedDraft(stored, expectedRevision);
      if (stored.draftRevision !== undefined) {
        if (
          stored.draftRevision !== stored.currentRevision &&
          stored.draftRevision !== stored.legacySillyTavernRevision
        )
          delete stored.revisions[stored.draftRevision];
        delete stored.draftRevision;
        delete stored.draftProvenance;
      }
      stored.draftEpoch = randomUUID();
      delete stored.draftHead;
      await this.#write(document);
      await this.#removeOrphanProvenance(document);
      return {
        schemaVersion: 2,
        presets: document.presets.map((preset) => this.#view(preset)),
      };
    });
  }

  #prepareDraftFiles(
    stored: StoredPreset,
    input: { files: Record<string, string>; structure?: unknown },
  ): Record<string, string> {
    // v1.0.0 could retain an oversized old endpoint. Its owner may shorten the
    // prompts in the editor and explicitly save a current-format revision.
    let files = cloneFiles(input.files);
    const previous = parsePlayPresetFiles(
      stored.revisions[stored.currentRevision]!,
    );
    if (input.structure !== undefined) {
      if (
        !isDeepStrictEqual(
          input.files,
          stored.revisions[stored.draftRevision ?? stored.currentRevision],
        )
      )
        assertWritableFormat(input.files, this.#locale());
      const structure = parsePlayPresetStructuredEditor(input.structure);
      if (previous.kind === "valid") {
        for (const key of ["playPrompts", "authorPrompts"] as const) {
          if (structure[key] === undefined) continue;
          assertReadonlyPromptsRetained(
            previous.definition[key] ?? [],
            structure[key],
          );
        }
      }
      files = applyPlayPresetStructuredEditor(input.files, structure);
    }
    assertWritableFormat(files, this.#locale());
    files = migratePresetMembers(files, this.#limits);
    const candidate = parsePlayPresetFiles(files, this.#limits);
    if (
      candidate.kind === "valid" &&
      previous.kind === "valid" &&
      previous.definition.playPrompts !== undefined
    ) {
      const definition = assertCurrentOrchestration(
        files,
        this.#limits,
        this.#locale(),
      );
      assertReadonlyPromptsRetained(
        previous.definition.playPrompts,
        definition.playPrompts ?? [],
      );
      if (previous.definition.authorPrompts !== undefined)
        assertReadonlyPromptsRetained(
          previous.definition.authorPrompts,
          definition.authorPrompts ?? [],
        );
    }
    return files;
  }

  async apply(id: string): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, id);
      assertEditableTemplate(stored.id);
      const preset = this.#view(stored);
      const candidateValidation = preset.draft?.validation ?? preset.validation;
      if (candidateValidation.status === "invalid")
        throw new FileNativePlayPresetError(
          "invalid_play_preset",
          `Draft cannot be applied: ${candidateValidation.message}`,
        );
      const previous = this.#memberDefinitions([stored]);
      if (stored.draftRevision !== undefined) {
        await this.#archiveRevision(
          stored.id,
          stored.currentRevision,
          stored.revisions[stored.currentRevision]!,
          stored.currentProvenance,
        );
        stored.currentRevision = stored.draftRevision;
        if (stored.draftProvenance === undefined)
          delete stored.currentProvenance;
        else stored.currentProvenance = stored.draftProvenance;
        delete stored.draftRevision;
        delete stored.draftProvenance;
        stored.draftEpoch = randomUUID();
        delete stored.draftHead;
      }
      await this.#write(document);
      await this.#reconcileMembers?.(
        this.#memberDefinitions([stored]),
        previous,
      );
      return {
        preset: this.#view(stored),
      };
    });
  }

  async bindApplied(id: string): Promise<PlayPresetBinding> {
    await this.#tail;
    const document = await this.#read();
    const stored = findStored(document, id);
    return this.#binding(
      stored,
      stored.currentRevision,
      await this.#revisionFiles(stored, stored.currentRevision),
    );
  }

  async bindRevision(
    id: string,
    revision?: string,
  ): Promise<PlayPresetBinding> {
    await this.#tail;
    const document = await this.#read();
    const stored = findStored(document, id);
    const selectedRevision = revision ?? stored.currentRevision;
    return this.#binding(
      stored,
      selectedRevision,
      await this.#revisionFiles(stored, selectedRevision),
    );
  }

  async bindOrchestrationPreview(input: {
    presetId: string;
    revision: string;
    candidate?: { files: Record<string, string>; structure?: unknown };
  }): Promise<{
    current: PlayPresetBinding;
    selected: PlayPresetBinding;
    selectedKind: "current" | "draft" | "stored" | "candidate";
  }> {
    await this.#tail;
    const document = await this.#read();
    const stored = findStored(document, input.presetId);
    const selectedFiles = await this.#revisionFiles(stored, input.revision);
    const current = this.#binding(
      stored,
      stored.currentRevision,
      stored.revisions[stored.currentRevision]!,
    );
    if (input.candidate !== undefined) {
      const files = this.#prepareDraftFiles(stored, input.candidate);
      const selected = this.#binding(
        stored,
        revisionForFiles(files, this.#limits),
        files,
      );
      return { current, selected, selectedKind: "candidate" };
    }
    return {
      current,
      selected:
        input.revision === current.revision
          ? current
          : this.#binding(stored, input.revision, selectedFiles),
      selectedKind:
        input.revision === stored.currentRevision
          ? "current"
          : input.revision === stored.draftRevision
            ? "draft"
            : "stored",
    };
  }

  async #revisionFiles(
    stored: StoredPreset,
    revision: string,
  ): Promise<Record<string, string>> {
    const files =
      stored.revisions[revision] ??
      (await this.#readArchivedRevision(stored.id, revision));
    if (files === undefined)
      throw new FileNativePlayPresetError(
        "revision_not_found",
        "The requested orchestration revision was not found",
      );
    return files;
  }

  #binding(
    stored: StoredPreset,
    selectedRevision: string,
    files: Record<string, string>,
  ): PlayPresetBinding {
    // A frozen revision may still name a retired composite builtin; the
    // ordered-prompt parser reads it as the blocks that replaced it, so old
    // requests keep a readable preset while the stored bytes stay as written.
    const parsed = parsePlayPresetFiles(files, this.#limits);
    if (parsed.kind === "invalid")
      throw new FileNativePlayPresetError(
        parsed.error.code,
        parsed.error.message,
      );
    return {
      id: stored.id,
      name: stored.name,
      revision: selectedRevision,
      definition: parsed.definition,
      files: cloneFiles(files),
      scriptsEnabled: stored.scriptsEnabled,
    };
  }

  async rename(
    id: string,
    name: string,
  ): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, id);
      assertEditableTemplate(stored.id);
      delete stored.builtinDefault;
      stored.name = normalizeName(name);
      await this.#write(document);
      return {
        preset: this.#view(stored),
      };
    });
  }

  async setScriptsEnabled(
    id: string,
    enabled: boolean,
  ): Promise<{ preset: FileNativePlayPresetView }> {
    return this.#change(async () => {
      const document = await this.#read();
      const stored = findStored(document, id);
      assertEditableTemplate(stored.id);
      stored.scriptsEnabled = enabled;
      await this.#write(document);
      return {
        preset: this.#view(stored),
      };
    });
  }

  async delete(id: string): Promise<{ deleted: true }> {
    return this.#change(async () => {
      const document = await this.#read();
      findStored(document, id);
      assertEditableTemplate(id);
      document.presets = document.presets.filter((preset) => preset.id !== id);
      // The application-owned templates are always available.
      this.#synchronizeBuiltinTemplates(document);
      await this.#write(document);
      await this.#removeOrphanSources(document);
      await this.#removeOrphanProvenance(document);
      return { deleted: true };
    });
  }

  async readRevision(id: string, revision: string): Promise<PlayPresetBinding> {
    return this.bindRevision(id, revision);
  }

  /** Freeze an explicitly selected revision for a model operation. */
  async freeze(input: {
    presetId: string;
    revision?: string;
  }): Promise<PlayPresetBinding> {
    return this.bindRevision(input.presetId, input.revision);
  }

  /** Portable export deliberately contains no id, revision, world, operation or provider state. */
  async exportPortable(id: string): Promise<ContentTreeFile[]> {
    await this.#tail;
    const stored = findStored(await this.#read(), id);
    const files =
      stored.revisions[stored.draftRevision ?? stored.currentRevision]!;
    const locale = this.#locale();
    assertCurrentOrchestration(files, this.#limits, locale);
    const portable = Object.keys(files)
      .sort()
      .map((path) => ({ path, contents: files[path]! }));
    const importRequest = JSON.stringify({
      protocol: v1Protocol,
      request: { type: "play.import", name: stored.name, files: portable },
    });
    if (Buffer.byteLength(importRequest, "utf8") > v1RuntimeRequestBodyLimit)
      throw new FileNativePlayPresetError(
        "orchestration_export_too_large",
        locale === "zh-CN"
          ? "这份编排方案的 JSON 超出导入请求大小上限。请减少资源或提示词的体积，保存后再导出。"
          : "This orchestration's JSON exceeds the import request size limit. Reduce the size of its resources or prompts, then save before exporting.",
      );
    return portable;
  }

  async importPortable(input: {
    name: string;
    files: readonly ContentTreeFile[] | Record<string, string>;
  }): Promise<{ preset: FileNativePlayPresetView }> {
    const files = migratePresetMembers(
      toFileMap(input.files, this.#limits),
      this.#limits,
    );
    assertWritableFormat(files, this.#locale());
    assertCurrentOrchestration(files, this.#limits, this.#locale());
    return this.#change(async () => {
      const document = await this.#read();
      const stored = this.#stored(randomUUID(), input.name, files);
      // Portable assets are untrusted until the local user explicitly opts
      // in. Executable code may be embedded in renderer HTML as well as under
      // scripts/, so every imported identity starts with code disabled.
      stored.scriptsEnabled = false;
      document.presets.push(stored);
      await this.#write(document);
      return {
        preset: this.#view(stored),
      };
    });
  }

  async importSillyTavern(input: {
    name: string;
    files: Record<string, string>;
    snapshot: SillyTavernSourceSnapshot;
    operationId?: string;
  }): Promise<{ preset: FileNativePlayPresetView }> {
    assertCurrentOrchestration(input.files, this.#limits, this.#locale());
    return this.#change(async () => {
      const document = await this.#read();
      const name = normalizeName(input.name);
      const receipt =
        input.operationId === undefined
          ? undefined
          : {
              id: createHash("sha256").update(input.operationId).digest("hex"),
              fingerprint: createHash("sha256")
                .update(
                  JSON.stringify([
                    name,
                    sillyTavernSnapshotFingerprint(input.snapshot),
                  ]),
                )
                .digest("hex"),
            };
      const existing =
        receipt === undefined
          ? undefined
          : document.sillyTavernImports?.[receipt.id];
      if (existing !== undefined) {
        if (existing.fingerprint !== receipt!.fingerprint)
          throw new FileNativePlayPresetError(
            "import_operation_conflict",
            "This SillyTavern import operation was already used with a different selection",
          );
        // A receipt stays valid when its copy has been deliberately deleted.
        // findStored rejects a delayed retry rather than recreating that copy.
        return {
          preset: this.#view(findStored(document, existing.presetId)),
        };
      }
      const stored = this.#stored(randomUUID(), name, input.files);
      stored.scriptsEnabled = false;
      stored.sillyTavernSource = true;
      if (receipt !== undefined) {
        const receipts = (document.sillyTavernImports ??= {});
        receipts[receipt.id] = {
          presetId: stored.id,
          fingerprint: receipt.fingerprint,
        };
      }
      const preset = this.#view(stored);
      document.presets.push(stored);
      await this.#publishWithSource(document, stored.id, input.snapshot);
      return { preset };
    });
  }

  async readSillyTavernSource(presetId: string): Promise<SillyTavernSource> {
    return this.#change(async () => {
      const stored = findStored(await this.#read(), presetId);
      const snapshot = await this.#sillyTavernSources.read(presetId);
      if (snapshot !== undefined) return { kind: "snapshot", snapshot };
      const original = await this.#legacySillyTavernSource(stored);
      if (original === undefined) return { kind: "none" };
      const { groupId, report } = original.report;
      return {
        kind: "legacy",
        ...(groupId === undefined ? {} : { groupId }),
        report,
      };
    });
  }

  async readOrchestrationProvenance(
    presetId: string,
    revision: string,
    target?: "current" | "draft",
  ): Promise<OrchestrationEntrySource[]> {
    return this.#change(async () => {
      const stored = findStored(await this.#read(), presetId);
      const selected =
        target === undefined
          ? await this.#knownProvenance(stored, revision)
          : target === "current" && stored.currentRevision === revision
            ? { version: stored.currentProvenance }
            : target === "draft" && stored.draftRevision === revision
              ? { version: stored.draftProvenance }
              : undefined;
      if (selected === undefined)
        throw new FileNativePlayPresetError(
          "revision_not_found",
          "The requested orchestration revision was not found",
        );
      return this.#orchestrationProvenance.read(
        presetId,
        revision,
        selected.version,
      );
    });
  }

  async #knownProvenance(stored: StoredPreset, revision: string) {
    if (stored.draftRevision === revision)
      return { version: stored.draftProvenance };
    if (stored.currentRevision === revision)
      return { version: stored.currentProvenance };
    if (Object.hasOwn(stored.revisions, revision))
      return { version: undefined };
    const archived = await this.#readArchive(stored.id, revision);
    if (archived !== undefined) return { version: archived.provenance };
  }

  async #draftProvenance(
    stored: StoredPreset,
    revision: string,
    files: Record<string, string>,
    modified: "manual" | "assistant",
    annotations: DraftSourceAnnotation[] = [],
    restored?: OrchestrationEntrySource[],
  ): Promise<DraftProvenance> {
    const known = await this.#knownProvenance(stored, revision);
    const explicit =
      restored !== undefined ||
      annotations.some(
        ({ surface, value }) =>
          surface !== undefined && isOrchestrationProvenanceRecord(value),
      );
    if (known !== undefined && !explicit) return known;
    const rows =
      restored ??
      (await this.#carryProvenance(stored, files, modified, annotations));
    if (known !== undefined) {
      const existing = await this.#orchestrationProvenance.read(
        stored.id,
        revision,
        known.version,
      );
      if (isDeepStrictEqual(existing, rows)) return known;
      // A restore can match the applied version even when an identical-byte
      // draft exposes different provenance. Reuse that exact prior version.
      if (
        stored.currentRevision === revision &&
        known.version !== stored.currentProvenance &&
        isDeepStrictEqual(
          await this.#orchestrationProvenance.read(
            stored.id,
            revision,
            stored.currentProvenance,
          ),
          rows,
        )
      )
        return { version: stored.currentProvenance };
    }
    if (rows.length === 0 && !explicit) return {};
    return { version: provenanceVersion(rows), rows };
  }

  async #carryProvenance(
    stored: StoredPreset,
    nextFiles: Record<string, string>,
    modified: "manual" | "assistant",
    changes: DraftSourceAnnotation[],
  ): Promise<OrchestrationEntrySource[]> {
    const previousRevision = stored.draftRevision ?? stored.currentRevision;
    const previous = await this.#orchestrationProvenance.read(
      stored.id,
      previousRevision,
      effectiveProvenance(stored),
    );
    const rows = new Map(
      previous.map((item) => [`${item.surface}:${item.entryId}`, item]),
    );
    for (const { surface, entryId, value } of changes)
      if (surface !== undefined && isOrchestrationProvenanceRecord(value))
        rows.set(`${surface}:${entryId}`, { surface, entryId, source: value });
    if (rows.size === 0) return [];
    const next = parsePlayPresetFiles(nextFiles, this.#limits);
    if (next.kind === "invalid") return [...rows.values()];
    const old = parsePlayPresetFiles(
      stored.revisions[previousRevision]!,
      this.#limits,
    );
    return [...rows.values()].flatMap((item) => {
      const entry = next.definition[item.surface]?.find(
        ({ id }) => id === item.entryId,
      );
      if (
        entry === undefined ||
        (entry.kind !== "user" && entry.kind !== "tail")
      )
        return [];
      const before =
        old.kind === "valid"
          ? old.definition[item.surface]?.find(({ id }) => id === item.entryId)
          : undefined;
      const source = { ...item.source };
      const bodyHash = createHash("sha256").update(entry.body).digest("hex");
      if (bodyHash === source.extractedBodySha256) delete source.modified;
      else if (
        before === undefined ||
        !("body" in before) ||
        before.body !== entry.body
      )
        source.modified = modified;
      return [{ ...item, source }];
    });
  }

  async #publishWithProvenance(
    presetId: string,
    revision: string,
    { version, rows }: DraftProvenance,
    publish: () => Promise<void>,
  ): Promise<void> {
    if (version === undefined || rows === undefined) return publish();
    const created = await this.#orchestrationProvenance.write(
      presetId,
      revision,
      version,
      rows,
    );
    try {
      await publish();
    } catch (error) {
      if (created)
        await this.#orchestrationProvenance
          .remove(presetId, revision, version)
          .catch(() => undefined);
      throw error;
    }
  }

  async #removeOrphanProvenance(document: StoredDocument): Promise<void> {
    try {
      await this.#orchestrationProvenance.removeOrphans(
        document.presets.map((preset) => ({
          id: preset.id,
          active: [
            {
              revision: preset.currentRevision,
              version: preset.currentProvenance,
            },
            ...(preset.draftRevision === undefined
              ? []
              : [
                  {
                    revision: preset.draftRevision,
                    version: preset.draftProvenance,
                  },
                ]),
          ],
        })),
        (id, revision) => this.#readArchive(id, revision),
      );
    } catch {
      // Records outside the live library stay unreachable. Startup retries cleanup.
    }
  }

  async associateSillyTavernSource(
    presetId: string,
    source: string,
  ): Promise<SillyTavernSource> {
    return this.#change(async () => {
      const stored = findStored(await this.#read(), presetId);
      const original = await this.#legacySillyTavernSource(stored);
      const mismatch = () =>
        new FileNativePlayPresetError(
          "sillytavern_source_mismatch",
          "The file does not match this orchestration’s original SillyTavern import",
        );
      if (original === undefined) throw mismatch();
      const { report, files } = original;
      const { snapshot, conversion } = prepareSillyTavernPresetImport(source, {
        groupId: report.groupId,
        selected: report.prompts.map(({ sourceId }) => sourceId),
        name: stored.name,
        locale: this.#locale(),
      });
      const candidate = readLegacySillyTavernReport(conversion.files);
      // Built-in additions changed the converter's st-N numbering. Match the
      // source fields independently and reuse this import's original targets.
      const sourceFields = (prompts: typeof report.prompts) =>
        prompts.map((prompt) => {
          const fields = { ...prompt };
          delete fields.targetId;
          return fields;
        });
      if (
        candidate === undefined ||
        candidate.groupId !== report.groupId ||
        !isDeepStrictEqual(
          sourceFields(candidate.prompts),
          sourceFields(report.prompts),
        )
      )
        throw mismatch();
      const parsed = parsePlayPresetFiles(files, this.#limits);
      if (parsed.kind !== "valid") throw mismatch();
      const originalPrompts = new Map(
        parsed.definition.playPrompts?.flatMap((entry) =>
          entry.kind === "user" ? [[entry.id, entry.body] as const] : [],
        ),
      );
      const originalTargets = new Map(
        report.prompts.map(({ sourceId, targetId }) => [sourceId, targetId]),
      );
      for (const entry of snapshot.entries) {
        if (entry.content === undefined) continue;
        const targetId = originalTargets.get(entry.id);
        if (
          targetId === undefined ||
          originalPrompts.get(targetId) !== entry.content
        )
          throw mismatch();
        entry.targetEntryId = targetId;
      }
      const existing = await this.#sillyTavernSources.read(presetId);
      if (existing === undefined)
        await this.#sillyTavernSources.save(presetId, snapshot);
      else if (!isDeepStrictEqual(existing, snapshot)) throw mismatch();
      return { kind: "snapshot", snapshot };
    });
  }

  async #legacySillyTavernSource(stored: StoredPreset) {
    const revision =
      stored.legacySillyTavernRevision ?? originalLegacySourceRevision(stored);
    if (revision === undefined) return undefined;
    const files = await this.#revisionFiles(stored, revision);
    const report = readLegacySillyTavernReport(files);
    if (report !== undefined) return { report, files, revision };
  }

  async #publishWithSource(
    document: StoredDocument,
    presetId: string,
    snapshot: SillyTavernSourceSnapshot | undefined,
  ): Promise<void> {
    if (snapshot === undefined) return this.#write(document);
    await this.#sillyTavernSources.save(presetId, snapshot);
    try {
      await this.#write(document);
    } catch (error) {
      await this.#sillyTavernSources.delete(presetId).catch(() => undefined);
      throw error;
    }
  }

  async #removeOrphanSources(document: StoredDocument): Promise<void> {
    // The committed library makes orphaned sources unreachable. Startup
    // retries cleanup after an interrupted publication or deletion.
    await this.#sillyTavernSources
      .removeOrphans(document.presets.map(({ id }) => id))
      .catch(() => undefined);
  }

  async #change<T>(work: () => Promise<T>): Promise<T> {
    const prior = this.#tail;
    let done!: () => void;
    this.#tail = new Promise((resolve) => {
      done = resolve;
    });
    await prior;
    try {
      return await work();
    } finally {
      done();
    }
  }

  /**
   * Read the library, or recover from one that cannot be parsed at all.
   *
   * A preset the current schema rejects is an ordinary invalid preset: it
   * loads, reports why, and can be deleted from the UI. But a library file
   * that will not parse — bad JSON, a mismatched content hash, a hand-edited
   * record — used to fail startup outright, which left the user with no
   * surface to fix it from. The damaged file is preserved under a new name
   * instead, so nothing is lost and the workspace can still open.
   */
  #validated: { raw: string; document: StoredDocument } | undefined;

  async #read(): Promise<StoredDocument> {
    let raw: string;
    try {
      raw = await readFile(this.#path, "utf8");
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.#opening ??= this.#openMissingLibrary().finally(() => {
        this.#opening = undefined;
      });
      return structuredClone(await this.#opening);
    }
    try {
      // Validation checks the structure and hash of every stored revision, so a library
      // whose bytes were already validated is served from that result. Each
      // caller gets its own copy because callers edit what they read.
      if (this.#validated !== undefined && raw === this.#validated.raw)
        return structuredClone(this.#validated.document);
      const document = parseStoredDocument(JSON.parse(raw), this.#limits);
      this.#validated = { raw, document: structuredClone(document) };
      return document;
    } catch (error: unknown) {
      await this.#quarantine(error);
      const document = this.#defaultDocument();
      await this.#write(document);
      return document;
    }
  }

  async #openMissingLibrary(): Promise<StoredDocument> {
    // v1.0.0 leaves this file beside the new library after a successful upgrade.
    // Only its presence without the published library indicates a skipped upgrade.
    try {
      await lstat(join(this.#root, legacyLibraryFilename));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const document = this.#defaultDocument();
      await this.#write(document);
      return document;
    }
    throw preOneUpgradeRequired(this.#locale());
  }

  /**
   * Move the unreadable library aside rather than overwriting it. The user
   * keeps the original bytes and can hand-repair or discard them.
   */
  async #quarantine(error: unknown): Promise<void> {
    const target = join(
      this.#root,
      `${orchestrationLibraryFilename.slice(0, -5)}.unreadable-${Date.now()}-${randomUUID()}.json`,
    );
    await rename(this.#path, target);
    this.recovery = {
      quarantinedPath: target,
      message:
        error instanceof Error
          ? error.message
          : "The orchestration library could not be parsed",
    };
  }

  #memberDefinitions(
    presets: StoredPreset[],
  ): Map<string, PlayPresetDefinition> {
    const definitions = new Map<string, PlayPresetDefinition>();
    for (const preset of presets) {
      const parsed = parsePlayPresetFiles(
        preset.revisions[preset.currentRevision]!,
        this.#limits,
      );
      if (parsed.kind === "valid")
        definitions.set(preset.id, parsed.definition);
    }
    return definitions;
  }

  async #migrateLegacyPanels(document: StoredDocument): Promise<void> {
    const definitions = this.#memberDefinitions(document.presets);
    await this.#migratePanels?.(definitions, document.legacyCurrentPresetId);
    for (const stored of document.presets) {
      for (const field of ["currentRevision", "draftRevision"] as const) {
        const previous = stored[field];
        if (previous === undefined) continue;
        const files = stored.revisions[previous]!;
        const manifestPath = presetManifest(files);
        const manifest = parseDocument(files[manifestPath] ?? "");
        if (manifest.errors.length || !manifest.has("playerViewPanels"))
          continue;
        const panels = manifest.get("playerViewPanels", true);
        if (!isSeq(panels) || panels.items.length !== 0) {
          const folder = join(
            this.#root,
            "migration-backups",
            "player-view-panels",
            stored.id,
          );
          await mkdir(folder, { recursive: true, mode: 0o700 });
          const backup = join(folder, previous + ".json");
          const temporary = backup + "." + randomUUID() + ".tmp";
          try {
            await writeFile(
              temporary,
              JSON.stringify(
                Object.entries(files).map(([path, contents]) => ({
                  path,
                  contents,
                })),
                null,
                2,
              ) + "\n",
              { mode: 0o600, flag: "wx" },
            );
            await rename(temporary, backup);
          } finally {
            await rm(temporary, { force: true });
          }
        }
        manifest.delete("playerViewPanels");
        const converted = { ...files, [manifestPath]: manifest.toString() };
        const revision = revisionForFiles(converted, this.#limits);
        const provenanceField =
          field === "currentRevision" ? "currentProvenance" : "draftProvenance";
        const provenance = stored[provenanceField];
        const rows = await this.#orchestrationProvenance.read(
          stored.id,
          previous,
          provenance,
        );
        await this.#archiveRevision(stored.id, previous, files, provenance);
        if (rows.length && provenance !== undefined)
          await this.#orchestrationProvenance.write(
            stored.id,
            revision,
            provenance,
            rows,
          );
        stored.revisions[revision] = converted;
        stored[field] = revision;
      }
      if (
        stored.draftRevision === stored.currentRevision &&
        stored.draftProvenance === stored.currentProvenance
      ) {
        delete stored.draftRevision;
        delete stored.draftProvenance;
      }
    }
  }

  async #migrateMembers(document: StoredDocument): Promise<boolean> {
    const usage = await this.#usedMembers?.();
    for (const stored of document.presets) {
      // Official templates are replaced by the application-owned version.
      if (builtinOrchestrationKeyForId(stored.id) !== undefined) continue;
      // Capture each published version independently; keep historic bytes.
      for (const field of ["currentRevision", "draftRevision"] as const) {
        const previous = stored[field];
        if (previous === undefined) continue;
        const files = stored.revisions[previous]!;
        const converted = migratePresetMembers(
          files,
          this.#limits,
          usage?.get(stored.id),
        );
        if (converted === files) continue;
        const revision = revisionForFiles(converted, this.#limits);
        const provenanceField =
          field === "currentRevision" ? "currentProvenance" : "draftProvenance";
        const provenance = stored[provenanceField];
        const rows = await this.#orchestrationProvenance.read(
          stored.id,
          previous,
          provenance,
        );
        await this.#archiveRevision(stored.id, previous, files, provenance);
        if (rows.length > 0 && provenance !== undefined)
          await this.#orchestrationProvenance.write(
            stored.id,
            revision,
            provenance,
            rows,
          );
        stored.revisions[revision] = converted;
        stored[field] = revision;
      }
      // A legacy local seed with an explicitly used member outside the
      // new default scope is already a user-customized solution, even if
      // its shared asset has not been edited. Keep its members on upgrade.
      if (
        stored.builtinDefault &&
        usage?.get(stored.id)?.some((item) => {
          if (!item.enabled) return false;
          const defaults = defaultPresetMembers();
          return !(
            item.surface === "play"
              ? defaults.playPrompts
              : defaults.authorPrompts
          ).some((entry) => promptArrangementKey(entry) === item.entry);
        })
      )
        delete stored.builtinDefault;
      if (
        stored.draftRevision === stored.currentRevision &&
        stored.draftProvenance === stored.currentProvenance
      ) {
        delete stored.draftRevision;
        delete stored.draftProvenance;
      }
    }
    document.schemaVersion = 2;
    return true;
  }

  #defaultDocument(): StoredDocument {
    const stored = this.#stored(
      randomUUID(),
      "default",
      defaultPlayPresetFilesForLocale(this.#locale()),
    );
    stored.builtinDefault = true;
    const document: StoredDocument = {
      schemaVersion: 3,
      presets: [stored],
    };
    this.#synchronizeBuiltinTemplates(document);
    return document;
  }

  #synchronizeBuiltinTemplates(document: StoredDocument): boolean {
    let changed = false;
    const locale = this.#locale();
    for (const key of builtinOrchestrationKeys) {
      const id = builtinOrchestrationId(key);
      const template = builtinOrchestrationTemplates[key];
      const files = template.files(locale);
      const name = template.labels[locale];
      const existing = document.presets.find((preset) => preset.id === id);
      if (existing === undefined) {
        document.presets.push(this.#stored(id, name, files));
        changed = true;
        continue;
      }
      const revision = revisionForFiles(files, this.#limits);
      if (existing.name !== name || existing.currentRevision !== revision) {
        existing.name = name;
        existing.revisions[revision] = cloneFiles(files);
        existing.currentRevision = revision;
        changed = true;
      }
    }
    return changed;
  }

  #synchronizeBuiltinDefault(document: StoredDocument): boolean {
    const preset = document.presets.find(
      ({ builtinDefault }) => builtinDefault === true,
    );
    if (preset === undefined || preset.draftRevision !== undefined)
      return false;
    // The marker, not equality with this build's defaults, identifies the
    // Runtime-owned seed. A prior application version necessarily carries a
    // different file revision after shipped prompts change. Every user edit or
    // rename clears the marker before saving, so those presets remain intact.
    const desired = defaultPlayPresetFilesForLocale(this.#locale());
    const revision = revisionForFiles(desired, this.#limits);
    if (preset.currentRevision === revision) return false;
    preset.revisions[revision] = cloneFiles(desired);
    preset.currentRevision = revision;
    return true;
  }

  #stored(
    id: string,
    rawName: string,
    files: Record<string, string>,
  ): StoredPreset {
    const name = normalizeName(rawName);
    files = migratePresetMembers(files, this.#limits);
    assertWritableFormat(files, this.#locale());
    const revision = revisionForFiles(files, this.#limits);
    return {
      id,
      name,
      currentRevision: revision,
      revisions: { [revision]: cloneFiles(files) },
      scriptsEnabled: true,
    };
  }

  #view(stored: StoredPreset): FileNativePlayPresetView {
    const files = stored.revisions[stored.currentRevision];
    if (files === undefined)
      throw new FileNativePlayPresetError(
        "store_invalid",
        "The current orchestration revision does not exist",
      );
    const builtinKey = builtinOrchestrationKeyForId(stored.id);
    const view: FileNativePlayPresetView = {
      id: stored.id,
      name: stored.name,
      revision: stored.currentRevision,
      files: cloneFiles(files),
      ...editorProjection(files, this.#limits, this.#locale()),
      scriptsEnabled: stored.scriptsEnabled,
      ...(builtinKey === undefined ? {} : { builtinKey }),
      ...(stored.builtinDefault === true &&
      stored.draftRevision === undefined &&
      localeSeedRevisions.includes(stored.currentRevision)
        ? {
            localeSeedAlternatives: localeSeedRevisions.filter(
              (revision) => revision !== stored.currentRevision,
            ),
          }
        : {}),
      ...(stored.sillyTavernSource ||
      stored.legacySillyTavernRevision !== undefined ||
      Object.values(stored.revisions).some((revision) =>
        Object.hasOwn(revision, sillyTavernImportReportPath),
      )
        ? { sillyTavernSource: true as const }
        : {}),
    };
    if (stored.draftRevision !== undefined) {
      const draftFiles = stored.revisions[stored.draftRevision];
      if (draftFiles === undefined)
        throw new FileNativePlayPresetError(
          "store_invalid",
          "The orchestration draft revision does not exist",
        );
      view.draft = {
        revision: stored.draftRevision,
        files: cloneFiles(draftFiles),
        ...editorProjection(draftFiles, this.#limits, this.#locale()),
      };
    }
    return view;
  }

  #archivePath(id: string, revision?: string): string {
    const directory = join(
      this.#root,
      "orchestration-revisions",
      createHash("sha256").update(id).digest("hex"),
    );
    return revision === undefined
      ? directory
      : join(directory, `${revision}.json`);
  }

  async #readArchivedRevision(
    id: string,
    revision: string,
  ): Promise<Record<string, string> | undefined> {
    return (await this.#readArchive(id, revision))?.files;
  }

  async #readArchive(
    id: string,
    revision: string,
  ): Promise<
    | {
        files: Record<string, string>;
        provenance?: string;
      }
    | undefined
  > {
    if (!revisionPattern.test(revision)) return undefined;
    try {
      const raw: unknown = JSON.parse(
        await readFile(this.#archivePath(id, revision), "utf8"),
      );
      const wrapped = isRecord(raw) && raw.schemaVersion === 1;
      const files = wrapped ? raw.files : raw;
      const provenance = wrapped ? raw.provenance : undefined;
      if (
        (wrapped &&
          (!hasExactKeys(raw, ["schemaVersion", "files", "provenance"]) ||
            typeof provenance !== "string" ||
            !sourceDigestPattern.test(provenance))) ||
        !isRecord(files) ||
        Object.values(files).some((value) => typeof value !== "string") ||
        revisionForFiles(files as Record<string, string>, this.#limits) !==
          revision
      )
        throw new FileNativePlayPresetError(
          "store_invalid",
          "Archived orchestration revision does not match its identity",
        );
      return {
        files: files as Record<string, string>,
        ...(typeof provenance === "string" ? { provenance } : {}),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async #archiveRevision(
    id: string,
    revision: string,
    files: Record<string, string>,
    provenance?: string,
  ): Promise<void> {
    if ((await this.#readArchive(id, revision)) !== undefined) return;
    await mkdir(this.#archivePath(id), { mode: 0o700, recursive: true });
    const path = this.#archivePath(id, revision);
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      await writeFile(
        temporary,
        JSON.stringify(
          provenance === undefined
            ? files
            : { schemaVersion: 1, files, provenance },
        ),
        { mode: 0o600, flag: "wx" },
      );
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  async #archiveHistoricRevisions(preset: StoredPreset): Promise<void> {
    for (const [revision, files] of Object.entries(preset.revisions)) {
      if (
        revision === preset.currentRevision ||
        revision === preset.draftRevision
      )
        continue;
      await this.#archiveRevision(preset.id, revision, files);
      delete preset.revisions[revision];
    }
  }

  async #write(document: StoredDocument): Promise<void> {
    document.schemaVersion = 2;
    for (const preset of document.presets) {
      if (preset.legacySillyTavernRevision === undefined) {
        const revision = originalLegacySourceRevision(preset);
        if (revision !== undefined) preset.legacySillyTavernRevision = revision;
      }
      await this.#archiveHistoricRevisions(preset);
    }
    await mkdir(this.#root, { recursive: true, mode: 0o700 });
    const temporary = `${this.#path}.${randomUUID()}.tmp`;
    const raw = `${JSON.stringify(
      {
        schemaVersion: 3,
        orchestrations: document.presets,
        sillyTavernImports: document.sillyTavernImports,
      },
      null,
      2,
    )}\n`;
    try {
      await writeFile(temporary, raw, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      await rename(temporary, this.#path);
      this.#validated = { raw, document: structuredClone(document) };
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}

export function validatePlayPresetFiles(
  files: Record<string, string>,
  limits: Partial<PortableContentTreeLimits> = {},
): PlayPresetValidation {
  try {
    const parsed = parsePlayPresetFiles(files, { ...defaultLimits, ...limits });
    if (parsed.kind === "invalid") throw parsed.error;
    return { status: "valid" };
  } catch (error: unknown) {
    if (error instanceof FileNativePlayPresetError)
      return {
        status: "invalid",
        code: error.code,
        message: error.message,
        location: locatePlayPresetError(error.message),
      };
    return {
      status: "invalid",
      code: "play_preset_invalid",
      message:
        error instanceof Error ? error.message : "Orchestration is invalid",
      location: presetManifest(files),
    };
  }
}

function editorProjection(
  files: Record<string, string>,
  limits: PortableContentTreeLimits,
  locale: AppLocale,
): Pick<FileNativePlayPresetView, "validation" | "structure"> {
  const validation = validatePlayPresetFiles(files, limits);
  if (validation.status === "invalid") return { validation };
  const parsed = parsePlayPresetFiles(files, limits);
  if (parsed.kind === "invalid") return { validation };
  try {
    const structure = toPlayPresetStructuredEditor(parsed.definition);
    if (parsed.definition.format === "narraeon.play-preset/v1")
      structure.migrationNotice = legacyOrchestrationMigrationNotice(locale);
    return { validation, structure };
  } catch (error: unknown) {
    return {
      validation: {
        status: "invalid",
        code: "legacy_preset_migration_invalid",
        location: "frame.yaml",
        message:
          error instanceof Error
            ? error.message
            : "Legacy orchestration cannot be migrated",
      },
    };
  }
}

export function toPlayPresetStructuredEditor(
  definition: PlayPresetDefinition,
): PlayPresetStructuredEditor {
  return {
    name: definition.name,
    mergeConsecutiveMessages: definition.mergeConsecutiveMessages ?? true,
    authorPrompts: structuredClone(
      definition.authorPrompts === undefined
        ? legacyAuthorPrompts(definition)
        : definition.format === orchestrationFormat
          ? definition.authorPrompts
          : withModelPrompt(definition.authorPrompts, "author"),
    ),
    playPrompts: structuredClone(
      definition.playPrompts === undefined
        ? projectRetainedFramePrompts(
            definition.files,
            definition.narrativePrompts,
            [
              definition.settingImprovementPrompt?.path ??
                defaultSettingImprovementPromptPath,
              ...definition.followups.map((followup) => followup.prompt.path),
            ],
          )
        : definition.format === orchestrationFormat
          ? definition.playPrompts
          : withModelPrompt(definition.playPrompts, "play"),
    ),
    callChainPath: definition.callChainPath,
    ...(definition.settingImprovementPrompt === undefined
      ? {}
      : {
          settingImprovementPrompt: structuredClone(
            definition.settingImprovementPrompt,
          ),
        }),
    mounts: structuredClone(definition.mounts),
    extensionRefs: [...definition.extensionRefs],
    narrativePrompts: structuredClone(definition.narrativePrompts),
    followups: structuredClone(definition.followups),
    followupItems: structuredClone(
      withBuiltinExtensionFollowups(
        definition.followupItems ?? defaultFollowupItems(definition.followups),
      ),
    ),
    statusPanelEnabled: definition.statusPanelEnabled ?? false,
  };
}

/**
 * Apply a structured workbench edit to the portable file tree.  The result
 * still has to pass `parsePlayPresetFiles`; this function only serializes the
 * public structure and never bypasses the normal codec.
 */
export function applyPlayPresetStructuredEditor(
  files: Record<string, string>,
  input: PlayPresetStructuredEditor,
): Record<string, string> {
  const next = cloneFiles(files);
  const path = presetManifest(next);
  const presetSource = next[path];
  const callChainSource = next[input.callChainPath];
  if (presetSource === undefined || callChainSource === undefined)
    throw new FileNativePlayPresetError(
      "structured_editor_missing_file",
      `Structured editing could not find ${path} or call-chain.yaml`,
    );
  const preset = parseDocument(presetSource, {
    schema: "core",
    uniqueKeys: true,
    strict: true,
  });
  const callChain = parseDocument(callChainSource, {
    schema: "core",
    uniqueKeys: true,
    strict: true,
  });
  if (preset.errors.length > 0 || callChain.errors.length > 0)
    throw new FileNativePlayPresetError(
      "structured_editor_yaml_invalid",
      "Structured editing requires parseable orchestration and call-chain YAML",
    );
  preset.set("name", input.name);
  if (input.mergeConsecutiveMessages !== undefined)
    preset.set(
      "mergeConsecutiveMessages",
      parseMessageMerging(input.mergeConsecutiveMessages),
    );
  if (input.authorPrompts !== undefined)
    preset.set("authorPrompts", parseOrderedAuthorPrompts(input.authorPrompts));
  if (input.playPrompts !== undefined) {
    preset.set("format", orchestrationFormat);
    preset.set("playPrompts", parseOrderedPlayPrompts(input.playPrompts));
  }
  preset.set("callChain", input.callChainPath);
  if (input.settingImprovementPrompt === undefined)
    preset.delete("settingImprovement");
  else
    preset.set("settingImprovement", {
      role: input.settingImprovementPrompt.role,
      markdown: input.settingImprovementPrompt.path,
    });
  preset.set(
    "mounts",
    input.mounts.map(({ channel, mount }) => ({ channel, mount })),
  );
  preset.set("extensions", [...input.extensionRefs]);
  if (input.statusPanelEnabled !== undefined) {
    if (parseStatusPanelEnabled(input.statusPanelEnabled))
      preset.set("statusPanelEnabled", true);
    else preset.delete("statusPanelEnabled");
  }
  preset.delete("playerViewPanels");
  callChain.set(
    "narrative",
    input.narrativePrompts.map(({ role, path }) => ({
      role,
      markdown: path,
    })),
  );
  if (input.followupItems !== undefined) {
    callChain.set("format", "narraeon.play-call-chain/v2");
    callChain.set(
      "followupItems",
      parseFollowupItems(input.followupItems, input.followups),
    );
  }
  callChain.set(
    "followups",
    input.followups.map((followup) => ({
      id: followup.id,
      displayName: followup.displayName,
      prompt: {
        role: followup.prompt.role,
        markdown: followup.prompt.path,
      },
      artifacts: structuredClone(followup.artifacts),
      maxArtifactBytes: followup.maxArtifactBytes,
    })),
  );
  delete next[legacyManifest];
  next[orchestrationManifest] = String(preset);
  next[input.callChainPath] = String(callChain);
  return next;
}

export function parsePlayPresetStructuredEditor(
  value: unknown,
): PlayPresetStructuredEditor {
  if (!isRecord(value))
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play editing must be a map",
    );
  const strings = (key: string): string[] => {
    const entries = value[key];
    if (
      !Array.isArray(entries) ||
      entries.some((entry) => typeof entry !== "string")
    )
      throw new FileNativePlayPresetError(
        "structured_editor_invalid",
        `Structured play field ${key} must be an array of strings`,
      );
    return (entries as string[]).map((entry) => entry.trim());
  };
  const rawNarrative = value.narrativePrompts;
  const rawFollowups = value.followups ?? [];
  const rawMounts = value.mounts;
  if (
    !Array.isArray(rawNarrative) ||
    !Array.isArray(rawFollowups) ||
    !Array.isArray(rawMounts)
  )
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play editing must include narrativePrompts, followups, and mounts arrays",
    );
  if (typeof value.name !== "string" || typeof value.callChainPath !== "string")
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play name/callChainPath is invalid",
    );
  if (
    !namePattern.test(value.name.trim()) ||
    value.name.includes(String.fromCharCode(0)) ||
    value.callChainPath !== "call-chain.yaml"
  )
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play name/callChainPath is invalid",
    );
  const mounts = rawMounts.map((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.channel !== "string" ||
      !/^[a-z][a-z0-9._/-]{1,127}$/u.test(entry.channel.trim()) ||
      ![
        "story",
        "sidebar",
        "composer_above",
        "composer_below",
        "overlay",
        "debug",
      ].includes(String(entry.mount))
    )
      throw new FileNativePlayPresetError(
        "structured_editor_invalid",
        "Structured play mount is invalid",
      );
    return {
      channel: entry.channel.trim(),
      mount: entry.mount as PlayPresetMount["mount"],
    };
  });
  if (new Set(mounts.map(({ channel }) => channel)).size !== mounts.length)
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play mount channels cannot be duplicated",
    );
  const promptBlock = (entry: unknown): { role: unknown; path: unknown } =>
    isRecord(entry)
      ? { role: entry.role, path: entry.path }
      : {
          role: "invalid",
          path: "",
        };
  const narrativePrompts = rawNarrative.map(promptBlock);
  const settingImprovementPrompt =
    value.settingImprovementPrompt === undefined
      ? undefined
      : promptBlock(value.settingImprovementPrompt);
  const followups = rawFollowups.map((entry) => {
    if (!isRecord(entry))
      throw new FileNativePlayPresetError(
        "structured_editor_invalid",
        "Structured play followup is invalid",
      );
    return {
      ...entry,
      prompt: promptBlock(entry.prompt),
      artifacts: Array.isArray(entry.artifacts) ? entry.artifacts : [],
    } as unknown as PlayPresetFollowupDefinition;
  });
  if (
    new Set(followups.map(({ id }) => id)).size !== followups.length ||
    followups.some(({ id }) => typeof id !== "string")
  )
    throw new FileNativePlayPresetError(
      "structured_editor_invalid",
      "Structured play follow-up id is invalid or duplicated",
    );
  return {
    ...(value.followupItems === undefined
      ? {}
      : { followupItems: parseFollowupItems(value.followupItems, followups) }),
    ...(value.statusPanelEnabled === undefined
      ? {}
      : {
          statusPanelEnabled: parseStatusPanelEnabled(value.statusPanelEnabled),
        }),
    name: value.name,
    ...(value.mergeConsecutiveMessages === undefined
      ? {}
      : {
          mergeConsecutiveMessages: parseMessageMerging(
            value.mergeConsecutiveMessages,
          ),
        }),
    ...(value.authorPrompts === undefined
      ? {}
      : { authorPrompts: parseOrderedAuthorPrompts(value.authorPrompts) }),
    ...(value.playPrompts === undefined
      ? {}
      : { playPrompts: parseOrderedPlayPrompts(value.playPrompts) }),
    callChainPath: value.callChainPath,
    ...(settingImprovementPrompt === undefined
      ? {}
      : {
          settingImprovementPrompt:
            settingImprovementPrompt as PlayPresetPromptBlock,
        }),
    mounts,
    extensionRefs: strings("extensionRefs"),
    narrativePrompts: narrativePrompts as PlayPresetPromptBlock[],
    followups,
  };
}

function parseExplicitPromptMembers(
  value: unknown,
  catalog: ReturnType<typeof builtinPlayPrompts>,
  worldRequired = true,
): OrderedPlayPrompt[] {
  // Explicit lists do not run the old retired-reference expansion. Such
  // references can only enter v2 after one-time legacy conversion.
  if (
    Array.isArray(value) &&
    value.some(
      (entry: unknown) =>
        isRecord(entry) &&
        entry.kind === "builtin" &&
        !catalog.some(({ id }) => id === entry.builtin),
    )
  )
    throw new Error(
      "An orchestration member is not in the current prompt catalog",
    );
  const entries = parseOrderedPlayPrompts(value, catalog, worldRequired);
  const groups = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === "world" || !entry.enabled) continue;
    const group = orderedPromptGroup(entry, catalog);
    if (group === undefined) continue;
    if (groups.has(group))
      throw new Error("Only one member of each prompt group may be enabled");
    groups.add(group);
  }
  return entries;
}

/** Convert an active released overlay once. The original files remain in the
 * revision archive; explicit v2 lists never use the legacy resolver. */
function migratePresetMembers(
  files: Record<string, string>,
  limits: Partial<PortableContentTreeLimits>,
  used: readonly PromptSwitch[] = [],
): Record<string, string> {
  const source = files[orchestrationManifest];
  if (source === undefined) return files;
  const document = parseDocument(source);
  const panels = document.get("playerViewPanels", true);
  if (
    document.errors.length === 0 &&
    isSeq(panels) &&
    panels.items.length === 0
  ) {
    document.delete("playerViewPanels");
    files = { ...files, [orchestrationManifest]: document.toString() };
  }
  if (document.get("format") !== legacyOrchestrationFormat) return files;
  const parsed = parsePlayPresetFiles(files, limits);
  // An invalid draft remains inspectable. Do not invent an effective state.
  if (parsed.kind !== "valid") return files;
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  for (const surface of ["play", "author"] as const) {
    const key = surface === "play" ? "playPrompts" : "authorPrompts";
    const catalog =
      surface === "play"
        ? builtinPlayPrompts("en")
        : builtinAuthorPrompts("en");
    // yaml.get returns AST nodes; use toJS to inspect the authored overlay.
    const manifest: unknown = document.toJS();
    const overlay =
      isRecord(manifest) && isRecord(manifest[key]) ? manifest[key] : {};
    const customized = new Set(
      Array.isArray(overlay.overrides)
        ? overlay.overrides.flatMap((item) =>
            isRecord(item) && typeof item.builtin === "string"
              ? [item.builtin]
              : [],
          )
        : [],
    );
    const order = Array.isArray(overlay.order)
      ? (overlay.order as unknown[]).filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    const positions = new Map(
      catalog.map((item, index) => ["builtin:" + item.id, index]),
    );
    // Only inversions are explicit order customizations, not every catalog
    // neighbor serialized in the old order array.
    for (let i = 0; i < order.length; i++) {
      const a = positions.get(order[i]!);
      if (a === undefined) continue;
      for (let j = i + 1; j < order.length; j++) {
        const b = positions.get(order[j]!);
        if (b !== undefined && a > b) {
          customized.add(String(order[i]).slice(8));
          customized.add(String(order[j]).slice(8));
        }
      }
    }
    const entries = (structure[key] ?? []).filter(
      (entry) =>
        entry.kind !== "builtin" ||
        entry.enabled ||
        customized.has(entry.builtin) ||
        catalog.find((item) => item.id === entry.builtin)?.required === true ||
        used.some(
          (item) =>
            item.surface === surface &&
            item.entry === promptArrangementKey(entry) &&
            item.enabled,
        ),
    );
    // Old advanced arrangements could enable multiple incompatible
    // alternatives. Preserve all their candidate identities and order,
    // and retain only the first enabled alternative as the new default.
    const groups = new Set<string>();
    for (const entry of entries) {
      if (entry.kind !== "builtin" || !entry.enabled) continue;
      const group = catalog.find(({ id }) => id === entry.builtin)?.group;
      if (group === undefined) continue;
      if (groups.has(group)) entry.enabled = false;
      else groups.add(group);
    }
    document.set(key, entries);
  }
  document.set("format", orchestrationFormat);
  const next = { ...files, [orchestrationManifest]: document.toString() };
  const verified = parsePlayPresetFiles(next, limits);
  return verified.kind === "valid" ? next : files;
}

export function parsePlayPresetFiles(
  files: Record<string, string>,
  limits: Partial<PortableContentTreeLimits> = {},
):
  | { kind: "valid"; definition: PlayPresetDefinition }
  | { kind: "invalid"; error: FileNativePlayPresetError } {
  try {
    const normalizedLimits = { ...defaultLimits, ...limits };
    validateFileTree(files, normalizedLimits);
    const path = presetManifest(files);
    assertRequiredPresetFiles(files, path);
    const preset = readYaml(files, path, path);
    assertNoEditableMechanics(preset, path);
    assertKnownKeys(
      preset,
      [
        "format",
        "name",
        "callChain",
        "settingImprovement",
        "playPrompts",
        "authorPrompts",
        "mergeConsecutiveMessages",
        "mounts",
        "playerViewPanels",
        "statusPanelEnabled",
        "extensions",
      ],
      path,
    );
    const callChainPath = stringValue(preset.callChain);
    if (callChainPath !== "call-chain.yaml")
      invalid(
        "call_chain_path_invalid",
        "Entry callChain must be call-chain.yaml",
        path,
      );
    if (
      (preset.format !== orchestrationFormat &&
        preset.format !== legacyOrchestrationFormat &&
        preset.format !== "narraeon.play-preset/v1" &&
        preset.format !== "narraeon.play-preset/v2" &&
        preset.format !== "narraeon.play-preset/v3") ||
      (path === orchestrationManifest) !==
        (preset.format === orchestrationFormat ||
          preset.format === legacyOrchestrationFormat)
    )
      invalid(
        "preset_format_invalid",
        `Unsupported orchestration format in ${path}. Use ${orchestrationFormat}`,
        path,
      );
    if (
      preset.format === "narraeon.play-preset/v1" &&
      (preset.playPrompts !== undefined ||
        preset.authorPrompts !== undefined ||
        preset.mergeConsecutiveMessages !== undefined)
    )
      invalid("preset_format_invalid", "Ordered prompts require v2", path);
    const name = stringValue(preset.name);
    if (!namePattern.test(name.trim()) || name.includes(String.fromCharCode(0)))
      invalid(
        "invalid_name",
        "Orchestration name must contain 1 to 160 characters",
        path,
      );
    const callChain = readYaml(files, callChainPath, "call-chain.yaml");
    assertNoEditableMechanics(callChain, callChainPath);
    assertKnownKeys(
      callChain,
      ["format", "narrative", "followups", "followupItems"],
      callChainPath,
    );
    if (
      callChain.format !== "narraeon.play-call-chain/v1" &&
      callChain.format !== "narraeon.play-call-chain/v2"
    )
      invalid(
        "call_chain_format_invalid",
        "call-chain.yaml format must be narraeon.play-call-chain/v2",
        callChainPath,
      );
    // The host preset already carries the general narrative criteria, so a
    // preset that adds nothing of its own is legitimate.
    const narrativePrompts = parsePromptBlocks(
      callChain.narrative,
      files,
      "call-chain.yaml#narrative",
      true,
    );
    const settingImprovementPrompt =
      preset.settingImprovement === undefined
        ? undefined
        : parsePromptBlocks(
            [preset.settingImprovement],
            files,
            `${path}#settingImprovement`,
          )[0];
    const followups = parseFollowups(callChain.followups, files);
    if (
      callChain.format === "narraeon.play-call-chain/v1" &&
      callChain.followupItems !== undefined
    )
      invalid(
        "followups_invalid",
        "Ordered followups require call-chain v2",
        callChainPath,
      );
    const followupItems =
      callChain.format === "narraeon.play-call-chain/v2"
        ? parseFollowupItems(callChain.followupItems, followups)
        : undefined;
    const mounts = parseMounts(preset.mounts);
    const playerViewPanels = parsePlayerViewPanels(
      preset.playerViewPanels,
      files,
    );
    validatePanelChannels(followups, playerViewPanels);
    const extensionRefs = validatePresetReferences(preset, files);
    validateArtifactExtensionReferences(followups, extensionRefs);
    return {
      kind: "valid",
      definition: {
        ...(followupItems === undefined ? {} : { followupItems }),
        ...(preset.statusPanelEnabled === undefined
          ? {}
          : {
              statusPanelEnabled: parseStatusPanelEnabled(
                preset.statusPanelEnabled,
              ),
            }),
        format: preset.format,
        ...(preset.mergeConsecutiveMessages === undefined
          ? {}
          : {
              mergeConsecutiveMessages: parseMessageMerging(
                preset.mergeConsecutiveMessages,
              ),
            }),
        ...(preset.format !== "narraeon.play-preset/v1"
          ? {
              playPrompts: isPromptOverlay(preset.format)
                ? parsePromptArrangement(preset.playPrompts)
                : preset.format === orchestrationFormat
                  ? parseExplicitPromptMembers(
                      preset.playPrompts,
                      builtinPlayPrompts("en"),
                    )
                  : parseReleasedOrderedPrompts(preset.playPrompts),
            }
          : {}),
        ...(preset.authorPrompts === undefined &&
        preset.format !== orchestrationFormat
          ? {}
          : {
              authorPrompts: isPromptOverlay(preset.format)
                ? parsePromptArrangement(
                    preset.authorPrompts,
                    builtinAuthorPrompts("en"),
                    false,
                  )
                : preset.format === orchestrationFormat
                  ? parseExplicitPromptMembers(
                      preset.authorPrompts,
                      builtinAuthorPrompts("en"),
                      false,
                    )
                  : parseReleasedOrderedPrompts(
                      preset.authorPrompts,
                      builtinAuthorPrompts("en"),
                      false,
                    ),
            }),
        name: name.trim(),
        callChainPath,
        ...(settingImprovementPrompt === undefined
          ? {}
          : { settingImprovementPrompt }),
        mounts,
        playerViewPanels,
        extensionRefs,
        narrativePrompts,
        followups,
        files: cloneFiles(files),
      },
    };
  } catch (error: unknown) {
    if (error instanceof FileNativePlayPresetError)
      return { kind: "invalid", error };
    return {
      kind: "invalid",
      error: new FileNativePlayPresetError(
        "play_preset_invalid",
        error instanceof Error ? error.message : "Orchestration is invalid",
      ),
    };
  }
}

function parseStatusPanelEnabled(value: unknown): boolean {
  if (typeof value !== "boolean")
    invalid(
      "status_panel_invalid",
      "statusPanelEnabled must be a boolean",
      "orchestration.yaml#statusPanelEnabled",
    );
  return value;
}

function parsePromptBlocks(
  value: unknown,
  files: Record<string, string>,
  location: string,
  allowEmpty = false,
): PlayPresetPromptBlock[] {
  if (allowEmpty && (value === undefined || value === null)) return [];
  if (!Array.isArray(value) || (value.length === 0 && !allowEmpty))
    invalid(
      "prompts_missing",
      "At least one Markdown prompt block is required",
      location,
    );
  return (value as unknown[]).map((raw, index) => {
    const promptLocation = `${location}#prompts[${index}]`;
    if (!isRecord(raw))
      invalid(
        "prompt_ref_invalid",
        "A prompt-block reference must be a map containing markdown",
        promptLocation,
      );
    const entry = raw;
    assertKnownKeys(entry, ["role", "markdown"], promptLocation);
    // author_instruction is the only role a preset may contribute, so an
    // omitted role is the normal spelling rather than a missing field.
    const role = entry.role ?? "author_instruction";
    if (!isPlayPresetPromptRole(role))
      invalid(
        "prompt_role_invalid",
        "A play prompt block may use only the author_instruction role",
        promptLocation,
      );
    const path = stringValue(entry.markdown).trim();
    if (!/^prompts\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/u.test(path))
      invalid(
        "prompt_path_invalid",
        "A prompt block must reference prompts/*.md",
        promptLocation,
      );
    const body = files[path];
    if (body === undefined || body.trim() === "")
      invalid("prompt_missing", `Prompt block does not exist: ${path}`, path);
    return { role, path };
  });
}

/**
 * User definitions retain their resources independently of order and enablement. The parser needs each request's
 * identity, its single author prompt, and the artifacts it may emit.
 */
export function parseFollowups(
  value: unknown,
  files: Record<string, string>,
): PlayPresetFollowupDefinition[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value))
    invalid(
      "followups_invalid",
      "callChain.followups must be an array",
      "call-chain.yaml",
    );
  if (value.length > maxPlayPresetFollowups)
    invalid(
      "followups_invalid",
      `callChain.followups cannot exceed ${maxPlayPresetFollowups} items`,
      "call-chain.yaml",
    );
  const followups = (value as unknown[]).map((raw, index) => {
    const location = `call-chain.yaml#followups[${index}]`;
    if (!isRecord(raw))
      invalid(
        "followup_invalid",
        "A follow-up request must be a map",
        location,
      );
    const id = stringValue(raw.id).trim();
    assertKnownKeys(
      raw,
      ["id", "displayName", "prompt", "artifacts", "maxArtifactBytes"],
      location,
    );
    const displayName = stringValue(raw.displayName).trim();
    if (!/^[a-z][a-z0-9_-]{1,63}$/u.test(id))
      invalid(
        "followup_id_invalid",
        "A follow-up request id must be a stable lowercase ASCII identifier",
        location,
      );
    if (!namePattern.test(displayName))
      invalid(
        "followup_name_invalid",
        "Follow-up request display name is invalid",
        location,
      );
    const prompts = parsePromptBlocks([raw.prompt], files, location);
    if (prompts.length !== 1)
      invalid(
        "followup_prompt_invalid",
        "A follow-up request must declare exactly one prompt block",
        location,
      );
    const artifacts = parseArtifacts(raw.artifacts ?? [], files, location);
    if (artifacts.length === 0)
      invalid(
        "followup_artifact_missing",
        "A follow-up request must declare at least one artifact",
        location,
      );
    if (
      artifacts.some(
        (artifact) =>
          artifact.strategy === "upsert" && artifact.key === undefined,
      )
    )
      invalid(
        "upsert_key_missing",
        "An upsert channel must declare a key",
        location,
      );
    return {
      id,
      displayName,
      prompt: prompts[0]!,
      artifacts,
      maxArtifactBytes: parseMaxArtifactBytes(raw.maxArtifactBytes, location),
    } satisfies PlayPresetFollowupDefinition;
  });
  if (new Set(followups.map(({ id }) => id)).size !== followups.length)
    invalid(
      "duplicate_followup_id",
      "Follow-up request id is duplicated",
      "call-chain.yaml",
    );
  // One channel has one projection meaning. Two followups writing the same
  // channel with different strategies would make the visible set depend on
  // dispatch order; ordering must not create a data dependency.
  const strategies = new Map<string, string>();
  for (const { artifacts } of followups)
    for (const { channel, strategy } of artifacts) {
      const known = strategies.get(channel);
      if (known !== undefined && known !== strategy)
        invalid(
          "channel_strategy_conflict",
          `One channel cannot declare conflicting projection policies: ${channel}`,
          "call-chain.yaml",
        );
      strategies.set(channel, strategy);
    }
  return followups;
}

function parseMaxArtifactBytes(value: unknown, location: string): number {
  if (value === undefined) return defaultMaxArtifactBytes;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0 ||
    value > maxArtifactBytesCeiling
  )
    invalid(
      "followup_bytes_invalid",
      `maxArtifactBytes must be an integer from 1 to ${maxArtifactBytesCeiling}`,
      location,
    );
  return value;
}

function parseArtifacts(
  value: unknown,
  files: Record<string, string>,
  location: string,
): PlayPresetArtifactDeclaration[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value))
    invalid(
      "artifacts_invalid",
      "Follow-up request artifacts must be an array",
      location,
    );
  const names = new Set<string>();
  return (value as unknown[]).map((raw, index) => {
    const artifactLocation = `${location}#artifacts[${index}]`;
    if (!isRecord(raw))
      invalid(
        "artifact_invalid",
        "An artifact declaration must be a map",
        artifactLocation,
      );
    assertKnownKeys(
      raw,
      [
        "name",
        "channel",
        "strategy",
        "key",
        "contentType",
        "renderer",
        "rendererRevision",
        "rendererMode",
        "regex",
        "scripts",
        "assets",
        "save",
        "invalidation",
        "required",
        "maxEmits",
        "payloadContract",
        "displayName",
        "purpose",
      ],
      artifactLocation,
    );
    for (const [field, limit] of [
      ["displayName", 160],
      ["purpose", 16000],
    ] as const) {
      if (
        raw[field] !== undefined &&
        (typeof raw[field] !== "string" ||
          raw[field].length > limit ||
          raw[field].includes("\0"))
      )
        invalid(
          "artifact_metadata_invalid",
          `${field} must be text of at most ${limit} characters`,
          artifactLocation,
        );
    }
    const name = stringValue(raw.name).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(name))
      invalid(
        "artifact_output_name_invalid",
        "An artifact must declare a stable lowercase output name",
        artifactLocation,
      );
    if (names.has(name))
      invalid(
        "duplicate_artifact_output_name",
        `Artifact name is duplicated: ${name}`,
        artifactLocation,
      );
    names.add(name);
    const channel = stringValue(raw.channel).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(channel))
      invalid(
        "channel_invalid",
        "Artifact channel must be a stable lowercase address",
        artifactLocation,
      );
    const strategy = raw.strategy;
    if (
      typeof strategy !== "string" ||
      !["append", "replace", "upsert", "transient", "hidden"].includes(
        String(strategy),
      )
    )
      invalid(
        "channel_strategy_invalid",
        "Artifact channel policy is invalid",
        artifactLocation,
      );
    const contentType = raw.contentType ?? "text/plain";
    if (
      typeof contentType !== "string" ||
      ![
        "text/plain",
        "text/markdown",
        "application/json",
        "text/html",
      ].includes(contentType)
    )
      invalid(
        "artifact_content_type_invalid",
        "Artifact contentType is invalid",
        artifactLocation,
      );
    const save = raw.save ?? "operation";
    if (
      typeof save !== "string" ||
      !["none", "operation", "commit"].includes(save)
    )
      invalid(
        "artifact_save_invalid",
        "Artifact retention policy is invalid",
        artifactLocation,
      );
    const renderer =
      raw.renderer === undefined ? undefined : stringValue(raw.renderer).trim();
    if (
      renderer !== undefined &&
      !/^renderers\/[A-Za-z0-9][A-Za-z0-9._-]*\.html$/u.test(renderer)
    )
      invalid(
        "renderer_path_invalid",
        "renderer must reference renderers/*.html",
        artifactLocation,
      );
    if (renderer !== undefined && files[renderer] === undefined)
      invalid(
        "renderer_missing",
        `Renderer does not exist: ${renderer}`,
        renderer,
      );
    const rendererRevision =
      raw.rendererRevision === undefined
        ? undefined
        : stringValue(raw.rendererRevision).trim();
    if (renderer !== undefined && !rendererRevision)
      invalid(
        "renderer_revision_missing",
        "renderer must also declare a content revision",
        artifactLocation,
      );
    if (renderer === undefined && rendererRevision !== undefined)
      invalid(
        "renderer_revision_without_path",
        "rendererRevision cannot be declared without a renderer path",
        artifactLocation,
      );
    const rendererModeValue = raw.rendererMode ?? "document";
    if (rendererModeValue !== "document" && rendererModeValue !== "app")
      invalid(
        "renderer_mode_invalid",
        "rendererMode must be document or app",
        artifactLocation,
      );
    if (rendererModeValue === "app" && renderer === undefined)
      invalid(
        "renderer_mode_renderer_missing",
        "An app renderer must declare a custom renderer",
        artifactLocation,
      );
    const regex =
      raw.regex === undefined ? undefined : stringValue(raw.regex).trim();
    if (
      regex !== undefined &&
      !/^regex\/[A-Za-z0-9][A-Za-z0-9._-]*\.yaml$/u.test(regex)
    )
      invalid(
        "regex_path_invalid",
        "regex must reference regex/*.yaml",
        artifactLocation,
      );
    if (regex !== undefined && files[regex] === undefined)
      invalid(
        "regex_missing",
        `Regex resource does not exist: ${regex}`,
        regex,
      );
    const scripts = parseExtensionPaths(
      raw.scripts,
      /^scripts\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u,
      "script",
      artifactLocation,
      files,
      16,
    );
    const assets = parseExtensionPaths(
      raw.assets,
      /^assets\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u,
      "asset",
      artifactLocation,
      files,
      64,
    );
    const key = raw.key === undefined ? undefined : stringValue(raw.key).trim();
    if (key !== undefined && !/^[a-z][a-z0-9._/-]{0,127}$/u.test(key))
      invalid(
        "artifact_key_invalid",
        "Artifact key is invalid",
        artifactLocation,
      );
    const invalidationValue =
      raw.invalidation ??
      (save === "commit"
        ? "head_change"
        : save === "operation"
          ? "operation_end"
          : "explicit_clear");
    if (
      typeof invalidationValue !== "string" ||
      ![
        "new_operation",
        "head_change",
        "operation_end",
        "explicit_clear",
        "never",
      ].includes(invalidationValue)
    )
      invalid(
        "artifact_invalidation_invalid",
        "Artifact invalidation policy is invalid",
        artifactLocation,
      );
    const required = raw.required ?? false;
    if (typeof required !== "boolean")
      invalid(
        "artifact_required_invalid",
        "Artifact required must be a boolean",
        artifactLocation,
      );
    const maxEmits = finiteInteger(raw.maxEmits ?? 1);
    if (maxEmits === null || maxEmits < 1 || maxEmits > 128)
      invalid(
        "artifact_emit_budget_invalid",
        "Artifact maxEmits must be a bounded integer from 1 to 128",
        artifactLocation,
      );
    const payloadContract = parseArtifactPayloadContract(
      raw.payloadContract,
      `${artifactLocation}#payloadContract`,
    );
    if (payloadContract !== undefined && contentType !== "application/json")
      invalid(
        "artifact_payload_contract_type_invalid",
        "A structured payload contract can be used only with an application/json artifact",
        artifactLocation,
      );
    return {
      name,
      ...(raw.displayName === undefined
        ? {}
        : { displayName: raw.displayName as string }),
      ...(raw.purpose === undefined ? {} : { purpose: raw.purpose as string }),
      channel,
      strategy: strategy as PlayPresetArtifactStrategy,
      ...(key === undefined ? {} : { key }),
      contentType: contentType as PlayPresetArtifactDeclaration["contentType"],
      ...(renderer === undefined ? {} : { renderer }),
      ...(rendererRevision === undefined ? {} : { rendererRevision }),
      rendererMode: rendererModeValue === "app" ? "app" : "document",
      ...(regex === undefined ? {} : { regex }),
      ...(scripts === undefined ? {} : { scripts }),
      ...(assets === undefined ? {} : { assets }),
      save: save as PlayPresetArtifactDeclaration["save"],
      invalidation: invalidationValue as PlayPresetArtifactInvalidation,
      required,
      maxEmits,
      ...(payloadContract === undefined ? {} : { payloadContract }),
    };
  });
}

function parseArtifactPayloadContract(
  value: unknown,
  location: string,
  state: { nodes: number } = { nodes: 0 },
  depth = 0,
): PlayPresetArtifactPayloadContract | undefined {
  if (value === undefined) return undefined;
  state.nodes += 1;
  if (depth > 32)
    invalid(
      "artifact_payload_contract_too_deep",
      "payloadContract nesting exceeds 32 levels",
      location,
    );
  if (state.nodes > 512)
    invalid(
      "artifact_payload_contract_too_complex",
      "payloadContract contains more than 512 nodes",
      location,
    );
  if (!isRecord(value))
    invalid(
      "artifact_payload_contract_invalid",
      "payloadContract must be a map",
      location,
    );
  assertKnownKeys(
    value,
    [
      "type",
      "properties",
      "required",
      "additionalProperties",
      "items",
      "minItems",
      "maxItems",
      "minLength",
      "maxLength",
      "uniqueBy",
      "maxBytes",
    ],
    location,
  );
  const type = value.type;
  if (
    type !== "object" &&
    type !== "array" &&
    type !== "string" &&
    type !== "number" &&
    type !== "integer" &&
    type !== "boolean" &&
    type !== "null"
  )
    invalid(
      "artifact_payload_contract_type_invalid",
      "payloadContract.type is invalid",
      location,
    );
  const propertiesValue = value.properties;
  let properties: Record<string, PlayPresetArtifactPayloadContract> | undefined;
  if (propertiesValue !== undefined) {
    if (!isRecord(propertiesValue))
      invalid(
        "artifact_payload_contract_properties_invalid",
        "payloadContract.properties must be a map",
        location,
      );
    properties = {};
    for (const [key, child] of Object.entries(propertiesValue)) {
      if (!/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/u.test(key))
        invalid(
          "artifact_payload_contract_property_invalid",
          `payloadContract property name is invalid: ${key}`,
          location,
        );
      properties[key] = parseArtifactPayloadContract(
        child,
        `${location}.properties.${key}`,
        state,
        depth + 1,
      )!;
    }
  }
  const requiredValue = value.required;
  let required: string[] | undefined;
  if (requiredValue !== undefined) {
    if (
      !Array.isArray(requiredValue) ||
      requiredValue.some((entry) => typeof entry !== "string")
    )
      invalid(
        "artifact_payload_contract_required_invalid",
        "payloadContract.required must be an array of strings",
        location,
      );
    required = (requiredValue as string[]).map((entry) => entry.trim());
    if (
      required.some((entry) => entry === "") ||
      new Set(required).size !== required.length
    )
      invalid(
        "artifact_payload_contract_required_invalid",
        "payloadContract.required cannot contain empty or duplicate fields",
        location,
      );
    if (
      properties !== undefined &&
      required.some((entry) => properties?.[entry] === undefined)
    )
      invalid(
        "artifact_payload_contract_required_invalid",
        "payloadContract.required must reference fields in properties",
        location,
      );
  }
  const itemsValue = value.items;
  const items =
    itemsValue === undefined
      ? undefined
      : parseArtifactPayloadContract(
          itemsValue,
          `${location}.items`,
          state,
          depth + 1,
        );
  if (type === "object" && properties === undefined)
    invalid(
      "artifact_payload_contract_properties_invalid",
      "An object payloadContract must declare properties",
      location,
    );
  if (type === "array" && items === undefined)
    invalid(
      "artifact_payload_contract_items_invalid",
      "An array payloadContract must declare items",
      location,
    );
  if (type !== "object" && (properties !== undefined || required !== undefined))
    invalid(
      "artifact_payload_contract_shape_invalid",
      "Only an object payloadContract may declare properties/required",
      location,
    );
  if (
    type !== "array" &&
    (items !== undefined ||
      value.minItems !== undefined ||
      value.maxItems !== undefined ||
      value.uniqueBy !== undefined)
  )
    invalid(
      "artifact_payload_contract_shape_invalid",
      "Only an array payloadContract may declare items/minItems/maxItems/uniqueBy",
      location,
    );
  const minItems = boundedContractInteger(value.minItems, location, "minItems");
  const maxItems = boundedContractInteger(value.maxItems, location, "maxItems");
  const minLength = boundedContractInteger(
    value.minLength,
    location,
    "minLength",
  );
  const maxLength = boundedContractInteger(
    value.maxLength,
    location,
    "maxLength",
  );
  const maxBytes = boundedContractInteger(value.maxBytes, location, "maxBytes");
  if (minItems !== undefined && maxItems !== undefined && minItems > maxItems)
    invalid(
      "artifact_payload_contract_bounds_invalid",
      "payloadContract.minItems cannot exceed maxItems",
      location,
    );
  if (
    minLength !== undefined &&
    maxLength !== undefined &&
    minLength > maxLength
  )
    invalid(
      "artifact_payload_contract_bounds_invalid",
      "payloadContract.minLength cannot exceed maxLength",
      location,
    );
  if (type !== "string" && (minLength !== undefined || maxLength !== undefined))
    invalid(
      "artifact_payload_contract_shape_invalid",
      "Only a string payloadContract may declare length bounds",
      location,
    );
  if (value.uniqueBy !== undefined) {
    if (typeof value.uniqueBy !== "string" || value.uniqueBy.trim() === "")
      invalid(
        "artifact_payload_contract_unique_invalid",
        "payloadContract.uniqueBy must be a non-empty field name",
        location,
      );
    if (type !== "array" || items?.type !== "object")
      invalid(
        "artifact_payload_contract_unique_invalid",
        "payloadContract.uniqueBy can be used only for an array of object items",
        location,
      );
    if (items.properties?.[value.uniqueBy.trim()] === undefined)
      invalid(
        "artifact_payload_contract_unique_invalid",
        "payloadContract.uniqueBy must reference an item properties field",
        location,
      );
  }
  if (value.additionalProperties !== undefined && type !== "object")
    invalid(
      "artifact_payload_contract_shape_invalid",
      "Only an object payloadContract may declare additionalProperties",
      location,
    );
  return {
    type,
    ...(properties === undefined ? {} : { properties }),
    ...(required === undefined ? {} : { required }),
    ...(value.additionalProperties === undefined
      ? {}
      : {
          additionalProperties: booleanValue(
            value.additionalProperties,
            location,
          ),
        }),
    ...(items === undefined ? {} : { items }),
    ...(minItems === undefined ? {} : { minItems }),
    ...(maxItems === undefined ? {} : { maxItems }),
    ...(minLength === undefined ? {} : { minLength }),
    ...(maxLength === undefined ? {} : { maxLength }),
    ...(value.uniqueBy === undefined
      ? {}
      : { uniqueBy: value.uniqueBy.trim() }),
    ...(maxBytes === undefined ? {} : { maxBytes }),
  };
}

function boundedContractInteger(
  value: unknown,
  location: string,
  field: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 0 ||
    (value as number) > 4 * 1024 * 1024
  )
    invalid(
      "artifact_payload_contract_bounds_invalid",
      `payloadContract.${field} must be a bounded non-negative integer`,
      location,
    );
  return value as number;
}

function booleanValue(value: unknown, location: string): boolean {
  if (typeof value !== "boolean")
    invalid(
      "artifact_payload_contract_boolean_invalid",
      "payloadContract.additionalProperties must be a boolean",
      location,
    );
  return value;
}

function parseMounts(value: unknown): PlayPresetMount[] {
  if (value === undefined || value === null) return [];
  const entries: { channel: unknown; mount: unknown }[] = Array.isArray(value)
    ? (value as unknown[]).map((entry) =>
        isRecord(entry)
          ? { channel: entry.channel, mount: entry.mount }
          : { channel: undefined, mount: undefined },
      )
    : isRecord(value)
      ? Object.entries(value).map(([channel, mount]) => ({ channel, mount }))
      : [];
  if (!Array.isArray(value) && !isRecord(value))
    invalid(
      "mounts_invalid",
      "preset.mounts must be a map or array",
      "preset.yaml",
    );
  const channels = new Set<string>();
  return entries.map(({ channel, mount }, index) => {
    const location = `preset.yaml#mounts[${index}]`;
    const normalizedChannel = stringValue(channel).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(normalizedChannel))
      invalid(
        "mount_channel_invalid",
        "Channel mount channel is invalid",
        location,
      );
    if (channels.has(normalizedChannel))
      invalid(
        "duplicate_mount_channel",
        `Channel mount is duplicated: ${normalizedChannel}`,
        location,
      );
    channels.add(normalizedChannel);
    if (
      ![
        "story",
        "sidebar",
        "composer_above",
        "composer_below",
        "overlay",
        "debug",
      ].includes(String(mount))
    )
      invalid(
        "mount_invalid",
        "A channel mount must use a supported standard mount point",
        location,
      );
    return {
      channel: normalizedChannel,
      mount: mount as PlayPresetMount["mount"],
    };
  });
}

function parsePlayerViewPanels(
  value: unknown,
  files: Record<string, string>,
): PlayPresetPlayerViewPanel[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value))
    invalid(
      "player_view_panels_invalid",
      "preset.playerViewPanels must be an array",
      "preset.yaml",
    );
  const ids = new Set<string>();
  const channelKeys = new Set<string>();
  return (value as unknown[]).map((raw, index) => {
    const location = `preset.yaml#playerViewPanels[${index}]`;
    if (!isRecord(raw))
      invalid(
        "player_view_panel_invalid",
        "A player-view panel must be a map",
        location,
      );
    assertKnownKeys(
      raw,
      [
        "id",
        "source",
        "channel",
        "key",
        "mount",
        "renderer",
        "rendererRevision",
        "rendererMode",
        "regex",
        "scripts",
        "assets",
        "config",
      ],
      location,
    );
    const id = stringValue(raw.id).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(id))
      invalid(
        "player_view_panel_id_invalid",
        "A player-view panel id must be a stable lowercase identifier",
        location,
      );
    if (ids.has(id))
      invalid(
        "duplicate_player_view_panel_id",
        `Player-view panel id is duplicated: ${id}`,
        location,
      );
    ids.add(id);

    const sourceValue = raw.source;
    if (!isRecord(sourceValue) || sourceValue.kind !== "player_view")
      invalid(
        "player_view_panel_source_invalid",
        "A player-view panel source must declare kind: player_view",
        location,
      );
    assertKnownKeys(sourceValue, ["kind", "view", "itemIds"], location);
    const view = stringValue(sourceValue.view).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(view))
      invalid(
        "player_view_panel_view_invalid",
        "A player-view panel must reference a stable view id",
        location,
      );
    const rawItemIds = sourceValue.itemIds;
    let itemIds: string[] | undefined;
    if (rawItemIds !== undefined) {
      if (
        !Array.isArray(rawItemIds) ||
        rawItemIds.length > 128 ||
        rawItemIds.some(
          (item) =>
            typeof item !== "string" ||
            !/^[a-z][a-z0-9._/-]{0,127}$/u.test(item.trim()),
        )
      )
        invalid(
          "player_view_panel_items_invalid",
          "Player-view panel itemIds must be a bounded array of stable ids",
          location,
        );
      itemIds = (rawItemIds as string[]).map((item) => item.trim());
      if (new Set(itemIds).size !== itemIds.length)
        invalid(
          "duplicate_player_view_panel_item",
          "Player-view panel itemIds cannot be duplicated",
          location,
        );
    }

    const channel = stringValue(raw.channel).trim();
    if (!/^[a-z][a-z0-9._/-]{1,127}$/u.test(channel))
      invalid(
        "player_view_panel_channel_invalid",
        "A player-view panel channel must be a stable lowercase address",
        location,
      );
    const key = stringValue(raw.key).trim();
    if (!/^[a-z][a-z0-9._/-]{0,127}$/u.test(key))
      invalid(
        "player_view_panel_key_invalid",
        "A player-view panel upsert must declare a stable key",
        location,
      );
    const channelKey = `${channel}\0${key}`;
    if (channelKeys.has(channelKey))
      invalid(
        "duplicate_player_view_panel_key",
        `Player-view panel channel/key cannot be duplicated: ${channel}/${key}`,
        location,
      );
    channelKeys.add(channelKey);
    const mount = raw.mount;
    if (
      ![
        "story",
        "sidebar",
        "composer_above",
        "composer_below",
        "overlay",
        "debug",
      ].includes(String(mount))
    )
      invalid(
        "player_view_panel_mount_invalid",
        "A player-view panel mount must use a supported standard mount point",
        location,
      );

    const renderer =
      raw.renderer === undefined ? undefined : stringValue(raw.renderer).trim();
    if (
      renderer !== undefined &&
      !/^renderers\/[A-Za-z0-9][A-Za-z0-9._-]*\.html$/u.test(renderer)
    )
      invalid(
        "player_view_panel_renderer_invalid",
        "A player-view panel renderer must reference renderers/*.html",
        location,
      );
    if (renderer !== undefined && files[renderer] === undefined)
      invalid(
        "player_view_panel_renderer_missing",
        `Renderer does not exist: ${renderer}`,
        renderer,
      );
    const rendererRevision =
      raw.rendererRevision === undefined
        ? undefined
        : stringValue(raw.rendererRevision).trim();
    if (renderer !== undefined && !rendererRevision)
      invalid(
        "player_view_panel_renderer_revision_missing",
        "A player-view panel renderer must also declare a content revision",
        location,
      );
    if (renderer === undefined && rendererRevision !== undefined)
      invalid(
        "player_view_panel_renderer_revision_without_path",
        "rendererRevision cannot be declared without a renderer path",
        location,
      );
    const rendererModeValue =
      raw.rendererMode ?? (renderer === undefined ? "document" : "app");
    if (rendererModeValue !== "document" && rendererModeValue !== "app")
      invalid(
        "player_view_panel_renderer_mode_invalid",
        "Player-view panel rendererMode must be document or app",
        location,
      );
    if (rendererModeValue === "app" && renderer === undefined)
      invalid(
        "player_view_panel_renderer_missing",
        "An app player-view panel must declare a renderer",
        location,
      );
    const regex =
      raw.regex === undefined ? undefined : stringValue(raw.regex).trim();
    if (
      regex !== undefined &&
      !/^regex\/[A-Za-z0-9][A-Za-z0-9._-]*\.yaml$/u.test(regex)
    )
      invalid(
        "player_view_panel_regex_invalid",
        "Player-view panel regex must reference regex/*.yaml",
        location,
      );
    if (regex !== undefined && files[regex] === undefined)
      invalid(
        "player_view_panel_regex_missing",
        `Regex does not exist: ${regex}`,
        regex,
      );
    const scripts = parseExtensionPaths(
      raw.scripts,
      /^scripts\/[A-Za-z0-9][A-Za-z0-9._-]*\.js$/u,
      "script",
      location,
      files,
      16,
    );
    const assets = parseExtensionPaths(
      raw.assets,
      /^assets\/[A-Za-z0-9][A-Za-z0-9._/-]*$/u,
      "asset",
      location,
      files,
      64,
    );
    const config = parsePlayerViewPanelConfig(raw.config, location);
    if (itemIds !== undefined) {
      const sourceItemIds = new Set(itemIds);
      for (const group of config.groups)
        if (group.itemIds.some((itemId) => !sourceItemIds.has(itemId)))
          invalid(
            "player_view_panel_group_outside_source",
            "Player-view panel group itemIds must be within source.itemIds",
            location,
          );
    }
    return {
      id,
      source: {
        kind: "player_view",
        view,
        ...(itemIds === undefined ? {} : { itemIds }),
      },
      channel,
      key,
      mount: mount as PlayPresetMount["mount"],
      ...(renderer === undefined ? {} : { renderer }),
      ...(rendererRevision === undefined ? {} : { rendererRevision }),
      rendererMode: rendererModeValue === "app" ? "app" : "document",
      ...(regex === undefined ? {} : { regex }),
      ...(scripts === undefined ? {} : { scripts }),
      ...(assets === undefined ? {} : { assets }),
      config,
    };
  });
}

function parsePlayerViewPanelConfig(
  value: unknown,
  location: string,
): PlayPresetPlayerViewPanelConfig {
  if (value !== undefined && !isRecord(value))
    invalid(
      "player_view_panel_config_invalid",
      "Player-view panel config must be a map",
      location,
    );
  const config = value ?? {};
  assertKnownKeys(
    config,
    ["title", "layout", "theme", "empty", "emptyMessage", "groups"],
    location,
  );
  const title =
    config.title === undefined ? undefined : stringValue(config.title).trim();
  if (title !== undefined && !namePattern.test(title))
    invalid(
      "player_view_panel_title_invalid",
      "Player-view panel title is invalid",
      location,
    );
  const layout = config.layout ?? "stack";
  if (layout !== "stack" && layout !== "grid")
    invalid(
      "player_view_panel_layout_invalid",
      "Player-view panel layout must be stack or grid",
      location,
    );
  const theme =
    config.theme === undefined ? "default" : stringValue(config.theme).trim();
  if (!/^[a-z][a-z0-9._/-]{0,63}$/u.test(theme))
    invalid(
      "player_view_panel_theme_invalid",
      "Player-view panel theme must be a stable identifier",
      location,
    );
  const empty = config.empty ?? "message";
  if (empty !== "hide" && empty !== "message" && empty !== "show")
    invalid(
      "player_view_panel_empty_invalid",
      "Player-view panel empty must be hide, message, or show",
      location,
    );
  const emptyMessage =
    config.emptyMessage === undefined
      ? "There is no content to display."
      : stringValue(config.emptyMessage);
  if (emptyMessage.length > 256)
    invalid(
      "player_view_panel_empty_message_invalid",
      "Player-view panel emptyMessage is too long",
      location,
    );
  const rawGroups = config.groups;
  if (rawGroups !== undefined && !Array.isArray(rawGroups))
    invalid(
      "player_view_panel_groups_invalid",
      "Player-view panel groups must be an array",
      location,
    );
  const groups: PlayPresetPlayerViewPanelGroup[] = [];
  const groupIds = new Set<string>();
  for (const [index, rawGroup] of (rawGroups ?? []).entries()) {
    const groupLocation = `${location}#config.groups[${index}]`;
    if (!isRecord(rawGroup))
      invalid(
        "player_view_panel_group_invalid",
        "A player-view panel group must be a map",
        groupLocation,
      );
    assertKnownKeys(rawGroup, ["id", "label", "itemIds"], groupLocation);
    const id = stringValue(rawGroup.id).trim();
    const label = stringValue(rawGroup.label).trim();
    if (!/^[a-z][a-z0-9._/-]{1,63}$/u.test(id) || !namePattern.test(label))
      invalid(
        "player_view_panel_group_invalid",
        "Player-view panel group id/label is invalid",
        groupLocation,
      );
    if (groupIds.has(id))
      invalid(
        "duplicate_player_view_panel_group",
        `Player-view panel group is duplicated: ${id}`,
        groupLocation,
      );
    groupIds.add(id);
    const rawItems = rawGroup.itemIds ?? [];
    if (
      !Array.isArray(rawItems) ||
      rawItems.length > 128 ||
      rawItems.some(
        (item) =>
          typeof item !== "string" ||
          !/^[a-z][a-z0-9._/-]{0,127}$/u.test(item.trim()),
      )
    )
      invalid(
        "player_view_panel_group_items_invalid",
        "Player-view panel group itemIds are invalid",
        groupLocation,
      );
    const itemIds = (rawItems as string[]).map((item) => item.trim());
    if (new Set(itemIds).size !== itemIds.length)
      invalid(
        "duplicate_player_view_panel_group_item",
        "Player-view panel group itemIds cannot be duplicated",
        groupLocation,
      );
    groups.push({ id, label, itemIds });
  }
  return {
    ...(title === undefined ? {} : { title }),
    layout,
    theme,
    empty,
    emptyMessage,
    groups,
  };
}

function validatePanelChannels(
  followups: PlayPresetFollowupDefinition[],
  panels: PlayPresetPlayerViewPanel[],
): void {
  const artifactChannels = new Set(
    followups.flatMap(({ artifacts }) =>
      artifacts.map(({ channel }) => channel),
    ),
  );
  for (const panel of panels)
    if (artifactChannels.has(panel.channel))
      invalid(
        "player_view_panel_channel_conflict",
        `A player-view panel channel cannot be shared with a follow-up artifact: ${panel.channel}`,
        "preset.yaml",
      );
}

function parseExtensionPaths(
  value: unknown,
  pattern: RegExp,
  kind: "script" | "asset",
  location: string,
  files: Record<string, string>,
  max: number,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value))
    invalid(
      `${kind}_refs_invalid`,
      `${kind} must be an array of resource paths`,
      location,
    );
  if (value.length > max)
    invalid(
      `${kind}_refs_too_many`,
      `${kind} count exceeds the limit of ${max}`,
      location,
    );
  const paths = (value as unknown[]).map((raw, index) => {
    const path = stringValue(raw).trim();
    const itemLocation = `${location}#${kind}s[${index}]`;
    if (!pattern.test(path))
      invalid(`${kind}_path_invalid`, `${kind} path is invalid`, itemLocation);
    if (files[path] === undefined)
      invalid(
        `${kind}_missing`,
        `${kind} resource does not exist: ${path}`,
        path,
      );
    return path;
  });
  if (new Set(paths).size !== paths.length)
    invalid(
      `${kind}_duplicate`,
      `${kind} resources cannot be duplicated`,
      location,
    );
  return paths;
}

function validatePresetReferences(
  preset: Record<string, unknown>,
  files: Record<string, string>,
): string[] {
  const extensions = preset.extensions;
  if (extensions === undefined) return [];
  if (!Array.isArray(extensions))
    invalid(
      "extensions_invalid",
      "preset.extensions must be an array of references",
      "preset.yaml",
    );
  const paths: string[] = [];
  for (const raw of extensions as unknown[]) {
    const path = raw;
    if (
      typeof path !== "string" ||
      !/^(?:regex\/[^/]+\.yaml|renderers\/[^/]+\.html|scripts\/[^/]+\.js|assets\/.+)$/u.test(
        path,
      )
    )
      invalid(
        "extension_ref_invalid",
        "An extension reference must be a regex, renderer, script, or asset path",
        "preset.yaml",
      );
    if (files[path] === undefined)
      invalid(
        "extension_ref_missing",
        `Extension resource does not exist: ${path}`,
        path,
      );
    if (paths.includes(path))
      invalid(
        "duplicate_extension_ref",
        `Extension resource reference is duplicated: ${path}`,
        path,
      );
    paths.push(path);
    if (path.startsWith("regex/")) validateRegexAsset(files[path], path);
  }
  return paths;
}

export function parsePlayPresetRegexAsset(
  source: string,
  path = "regex/inline.yaml",
): PlayPresetRegexRule[] {
  try {
    return parseDisplayRegex(source, path);
  } catch (error) {
    if (error instanceof DisplayRegexError)
      throw new FileNativePlayPresetError(error.code, error.message);
    throw error;
  }
}

function validateRegexAsset(source: string, path: string): void {
  parsePlayPresetRegexAsset(source, path);
}

function validateArtifactExtensionReferences(
  followups: PlayPresetFollowupDefinition[],
  extensionRefs: string[],
): void {
  const refs = new Set(extensionRefs);
  for (const followup of followups)
    for (const artifact of followup.artifacts) {
      const paths = [
        artifact.regex,
        artifact.renderer,
        ...(artifact.scripts ?? []),
        ...(artifact.assets ?? []),
      ].filter((path): path is string => path !== undefined);
      for (const path of paths)
        if (!refs.has(path))
          invalid(
            "artifact_extension_ref_missing",
            `Artifact resource must also be listed in preset.extensions: ${path}`,
            path,
          );
    }
}

function assertNoEditableMechanics(value: unknown, location: string): void {
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      assertNoEditableMechanics(entry, `${location}[${index}]`),
    );
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (
      /^(?:inputSchema|toolSchema|toolDefinitions|toolResults|providerState|cacheKey|cache|operation|operationId|worldId|worldState|modelId|hostPresetId|currentPresetId|machinePath|localPath)$/u.test(
        key,
      )
    )
      invalid(
        "editable_mechanics_forbidden",
        `An orchestration cannot store Runtime tool schemas or results: ${key}`,
        location,
      );
    assertNoEditableMechanics(child, `${location}.${key}`);
  }
}

function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  location: string,
): void {
  const known = new Set(allowed);
  const unknown = Object.keys(value).find((key) => !known.has(key));
  if (unknown !== undefined)
    invalid(
      "unsupported_field",
      `The current play format does not support field: ${unknown}`,
      location,
    );
}

function validateFileTree(
  files: Record<string, string>,
  limits: PortableContentTreeLimits,
): void {
  const entries = Object.entries(files);
  if (entries.length > limits.maxFiles)
    invalid(
      "too_many_files",
      "Orchestration file count exceeds the safety limit",
      "preset.yaml",
    );
  let total = 0;
  const keys = new Set<string>();
  for (const [path, contents] of entries) {
    validatePath(path);
    if (typeof contents !== "string")
      invalid(
        "text_encoding_invalid",
        `An orchestration file must be UTF-8 text: ${path}`,
        path,
      );
    if (Buffer.from(contents, "utf8").toString("utf8") !== contents)
      invalid(
        "text_encoding_invalid",
        `An orchestration file is not valid UTF-8 text: ${path}`,
        path,
      );
    const bytes = Buffer.byteLength(contents, "utf8");
    if (bytes > limits.maxFileBytes)
      invalid(
        "file_too_large",
        `Orchestration file is too large: ${path}`,
        path,
      );
    total += bytes;
    if (total > limits.maxTotalBytes)
      invalid(
        "total_too_large",
        "Total orchestration size exceeds the safety limit",
        "preset.yaml",
      );
    const key = portableContentTreePathKey(path);
    if (keys.has(key))
      invalid(
        "duplicate_path",
        `Orchestration path is duplicated: ${path}`,
        path,
      );
    keys.add(key);
  }
}

/**
 * Schema completeness, checked only when a tree is parsed as a preset.
 *
 * This is deliberately not part of `validateFileTree`: a revision id is a
 * content hash, and hashing a tree must not depend on whether the current
 * schema accepts it. Invalid revisions remain inspectable so the user can
 * delete them through the library surface.
 */
function presetManifest(
  files: Record<string, string>,
): typeof orchestrationManifest | typeof legacyManifest {
  return files[orchestrationManifest] === undefined &&
    files[legacyManifest] !== undefined
    ? legacyManifest
    : orchestrationManifest;
}

function isPromptOverlay(format: unknown): boolean {
  return (
    format === legacyOrchestrationFormat || format === "narraeon.play-preset/v3"
  );
}

function assertRequiredPresetFiles(
  files: Record<string, string>,
  path: string,
): void {
  if (files[path] === undefined)
    invalid("preset_missing", `Orchestration is missing ${path}`, path);
  if (
    files[orchestrationManifest] !== undefined &&
    files[legacyManifest] !== undefined
  )
    invalid(
      "duplicate_manifest",
      "An orchestration can only contain one manifest",
      orchestrationManifest,
    );
  if (files["call-chain.yaml"] === undefined)
    invalid(
      "call_chain_missing",
      "Orchestration is missing call-chain.yaml",
      "call-chain.yaml",
    );
  if (files["frame.yaml"] === undefined)
    invalid(
      "frame_missing",
      "Orchestration is missing frame.yaml",
      "frame.yaml",
    );
}

function validatePath(path: string): void {
  if (
    !path ||
    path.includes("\\") ||
    path.includes("\u0000") ||
    path.startsWith("/") ||
    /^[A-Za-z]:/u.test(path) ||
    path
      .split("/")
      .some((segment) => segment === "" || segment === "." || segment === "..")
  )
    invalid(
      "path_invalid",
      `Orchestration path is unsafe: ${path}`,
      path || orchestrationManifest,
    );
  if (
    path !== orchestrationManifest &&
    path !== legacyManifest &&
    path !== "call-chain.yaml" &&
    path !== "frame.yaml" &&
    !/^(?:blocks\/[^/]+\.md|prompts\/[^/]+\.md|regex\/[^/]+\.yaml|renderers\/[^/]+\.html|scripts\/[^/]+\.js|assets\/[^/]+(?:\/[^/]+)*)$/u.test(
      path,
    )
  )
    invalid(
      "path_invalid",
      `Orchestration does not support file path: ${path}`,
      path,
    );
}

function readYaml(
  files: Record<string, string>,
  path: string,
  location: string,
): Record<string, unknown> {
  const source = files[path];
  if (source === undefined || source.trim() === "")
    invalid(
      "required_file_missing",
      `Orchestration file does not exist: ${path}`,
      location,
    );
  const document = parseDocument(source, {
    schema: "core",
    uniqueKeys: true,
    strict: true,
  });
  if (document.errors.length > 0 || document.warnings.length > 0)
    invalid("unsafe_yaml", `Orchestration YAML is invalid: ${path}`, location);
  visit(document, {
    Node(_, node) {
      if (isAlias(node) || ("anchor" in node && node.anchor) || node.tag)
        invalid(
          "unsafe_yaml",
          `Orchestration YAML uses forbidden anchors, aliases or tags: ${path}`,
          location,
        );
    },
    Pair(_, pair) {
      if (String(pair.key) === "<<")
        invalid(
          "unsafe_yaml",
          `Orchestration YAML uses forbidden merge keys: ${path}`,
          location,
        );
    },
  });
  const value: unknown = document.toJS({ maxAliasCount: 0 });
  if (!isRecord(value))
    invalid(
      "yaml_shape_invalid",
      `Top-level orchestration YAML must be a map: ${path}`,
      location,
    );
  return value;
}

function revisionForFiles(
  files: Record<string, string>,
  limits: PortableContentTreeLimits,
): string {
  validateFileTree(files, limits);
  const canonical = JSON.stringify(
    Object.keys(files)
      .sort()
      .map((path) => [path, files[path]]),
  );
  return `rev-${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

export function revisionForPlayPresetFiles(
  files: Record<string, string>,
): string {
  return revisionForFiles(files, defaultLimits);
}

function toFileMap(
  input: readonly ContentTreeFile[] | Record<string, string>,
  limits: PortableContentTreeLimits,
): Record<string, string> {
  if (!Array.isArray(input)) return cloneFiles(input as Record<string, string>);
  const files: Record<string, string> = {};
  for (const file of input as readonly ContentTreeFile[]) {
    if (file.encoding !== undefined)
      invalid(
        "text_encoding_invalid",
        `Orchestrations accept only UTF-8 text: ${file.path}`,
        file.path,
      );
    if (files[file.path] !== undefined)
      invalid(
        "duplicate_path",
        `Orchestration path is duplicated: ${file.path}`,
        file.path,
      );
    files[file.path] = file.contents;
  }
  validateFileTree(files, limits);
  return files;
}

function legacyOrchestrationMigrationNotice(locale: AppLocale): string {
  return locale === "zh-CN"
    ? "这份旧编排方案需要整理后才能复制或导出。请打开「游玩」或「设定完善」，缩短较长的提示词，保存并应用。原文可在「高级文件」查看。"
    : "This legacy orchestration needs editing before it can be copied or exported. In Play or Setting improvement, shorten the longest prompts, then save and apply. The original text is available in Advanced files.";
}

function assertCurrentOrchestration(
  files: Record<string, string>,
  limits: PortableContentTreeLimits,
  locale: AppLocale,
): PlayPresetDefinition {
  const parsed = parsePlayPresetFiles(files, limits);
  if (parsed.kind === "invalid") throw parsed.error;
  if (
    parsed.definition.format !== orchestrationFormat ||
    parsed.definition.followupItems === undefined
  )
    throw new FileNativePlayPresetError(
      "orchestration_migration_required",
      legacyOrchestrationMigrationNotice(locale),
    );
  return parsed.definition;
}

/** Frozen bindings and archived revisions retain their original bytes. New
 * inputs must use the orchestration manifest and the ordered followup format. */
function assertWritableFormat(
  files: Record<string, string>,
  locale: AppLocale,
): void {
  if (Object.hasOwn(files, legacyManifest)) throw preOneUpgradeRequired(locale);
  const manifest = files[orchestrationManifest];
  const legacyPanels =
    manifest === undefined
      ? undefined
      : parseDocument(manifest).get("playerViewPanels", true);
  if (
    legacyPanels !== undefined &&
    (!isSeq(legacyPanels) || legacyPanels.items.length !== 0)
  )
    throw new FileNativePlayPresetError(
      "player_view_migration_required",
      locale === "zh-CN"
        ? "玩家视图呈现已移入世界包或世界的玩家视图。请在该对象中配置，旧编排不能再绑定具体视图。"
        : "Player-view presentation now belongs to the package or world. Configure it on that view, not in an orchestration.",
    );

  const source = files["call-chain.yaml"];
  if (
    source !== undefined &&
    parseDocument(source).get("format") === "narraeon.play-call-chain/v1"
  )
    throw preOneUpgradeRequired(locale);
}

function parseStoredDocument(
  value: unknown,
  limits: PortableContentTreeLimits = defaultLimits,
): StoredDocument {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ["schemaVersion", "orchestrations"],
      [
        "sillyTavernImports",
        ...(value.schemaVersion === 1 ? ["currentOrchestrationId"] : []),
      ],
    ) ||
    (value.schemaVersion !== 1 &&
      value.schemaVersion !== 2 &&
      value.schemaVersion !== 3)
  )
    throw new FileNativePlayPresetError(
      "store_invalid",
      "File-native orchestration library has an invalid or unsupported schema",
    );
  const legacy = value.schemaVersion === 1;
  const records = value.orchestrations;
  if (!Array.isArray(records) || records.length === 0)
    throw new FileNativePlayPresetError(
      "store_invalid",
      "File-native orchestration library has an invalid selection or list",
    );
  const ids = new Set<string>();
  const presets = records.map((raw) => {
    if (
      !isRecord(raw) ||
      !hasExactKeys(
        raw,
        [
          "id",
          "name",
          "currentRevision",
          "revisions",
          "scriptsEnabled",
          ...(legacy ? ["enabled"] : []),
        ],
        [
          "draftRevision",
          "currentProvenance",
          "draftProvenance",
          "builtinDefault",
          "draftEpoch",
          "draftHead",
          "editorReceipt",
          "sillyTavernSource",
          "legacySillyTavernRevision",
        ],
      ) ||
      typeof raw.id !== "string" ||
      typeof raw.name !== "string" ||
      typeof raw.currentRevision !== "string" ||
      !isRecord(raw.revisions) ||
      raw.id.trim() === "" ||
      raw.id !== raw.id.trim() ||
      raw.id.includes(String.fromCharCode(0)) ||
      !namePattern.test(raw.name) ||
      raw.name !== raw.name.trim() ||
      raw.name.includes(String.fromCharCode(0)) ||
      (legacy && typeof raw.enabled !== "boolean") ||
      typeof raw.scriptsEnabled !== "boolean" ||
      (raw.currentProvenance !== undefined &&
        (typeof raw.currentProvenance !== "string" ||
          !sourceDigestPattern.test(raw.currentProvenance))) ||
      (raw.draftProvenance !== undefined &&
        (raw.draftRevision === undefined ||
          typeof raw.draftProvenance !== "string" ||
          !sourceDigestPattern.test(raw.draftProvenance))) ||
      (raw.sillyTavernSource !== undefined && raw.sillyTavernSource !== true) ||
      (raw.legacySillyTavernRevision !== undefined &&
        (typeof raw.legacySillyTavernRevision !== "string" ||
          !revisionPattern.test(raw.legacySillyTavernRevision))) ||
      (raw.builtinDefault !== undefined && raw.builtinDefault !== true) ||
      (raw.draftEpoch !== undefined && typeof raw.draftEpoch !== "string") ||
      (raw.draftHead !== undefined && typeof raw.draftHead !== "string") ||
      (raw.editorReceipt !== undefined && typeof raw.editorReceipt !== "string")
    )
      throw new FileNativePlayPresetError(
        "store_invalid",
        "File-native orchestration record is invalid",
      );
    if (ids.has(raw.id))
      throw new FileNativePlayPresetError(
        "store_invalid",
        "File-native orchestration identity is duplicated",
      );
    ids.add(raw.id);
    const revisions: Record<string, Record<string, string>> = {};
    if (Object.keys(raw.revisions).length === 0)
      throw new FileNativePlayPresetError(
        "store_invalid",
        "Orchestration has no revision snapshot",
      );
    for (const [revision, files] of Object.entries(raw.revisions)) {
      if (
        !revisionPattern.test(revision) ||
        !isRecord(files) ||
        Object.keys(files).length === 0 ||
        Object.values(files).some((contents) => typeof contents !== "string")
      )
        throw new FileNativePlayPresetError(
          "store_invalid",
          "Orchestration revision snapshot is invalid",
        );
      const clone = cloneFiles(files as Record<string, string>);
      let expectedRevision: string;
      try {
        expectedRevision = revisionForFiles(clone, limits);
      } catch {
        throw new FileNativePlayPresetError(
          "store_invalid",
          "Orchestration revision file tree is invalid",
        );
      }
      if (expectedRevision !== revision)
        throw new FileNativePlayPresetError(
          "store_invalid",
          "Orchestration revision content hash does not match",
        );
      revisions[revision] = clone;
    }
    if (revisions[raw.currentRevision] === undefined)
      throw new FileNativePlayPresetError(
        "store_invalid",
        "Current orchestration revision is missing",
      );
    if (
      raw.draftRevision !== undefined &&
      (typeof raw.draftRevision !== "string" ||
        !revisionPattern.test(raw.draftRevision) ||
        revisions[raw.draftRevision] === undefined ||
        (raw.draftRevision === raw.currentRevision &&
          raw.draftProvenance === raw.currentProvenance))
    )
      throw new FileNativePlayPresetError(
        "store_invalid",
        "Orchestration draft revision is invalid",
      );
    return {
      id: raw.id,
      name: raw.name,
      currentRevision: raw.currentRevision,
      revisions,
      scriptsEnabled: raw.scriptsEnabled,
      ...(raw.draftEpoch === undefined ? {} : { draftEpoch: raw.draftEpoch }),
      ...(raw.draftHead === undefined ? {} : { draftHead: raw.draftHead }),
      ...(raw.editorReceipt === undefined
        ? {}
        : { editorReceipt: raw.editorReceipt }),
      ...(raw.builtinDefault === true ? { builtinDefault: true as const } : {}),
      ...(raw.legacySillyTavernRevision === undefined
        ? {}
        : { legacySillyTavernRevision: raw.legacySillyTavernRevision }),
      ...(raw.sillyTavernSource === true
        ? { sillyTavernSource: true as const }
        : {}),
      ...(raw.draftRevision === undefined
        ? {}
        : { draftRevision: raw.draftRevision }),
      ...(raw.currentProvenance === undefined
        ? {}
        : { currentProvenance: raw.currentProvenance }),
      ...(raw.draftProvenance === undefined
        ? {}
        : { draftProvenance: raw.draftProvenance }),
    };
  });
  const document: StoredDocument = {
    schemaVersion: value.schemaVersion,
    ...(value.schemaVersion === 1 &&
    typeof value.currentOrchestrationId === "string"
      ? { legacyCurrentPresetId: value.currentOrchestrationId }
      : {}),
    presets,
  };
  if (value.sillyTavernImports !== undefined) {
    const operations = value.sillyTavernImports;
    if (!isRecord(operations))
      throw new FileNativePlayPresetError(
        "store_invalid",
        "SillyTavern import receipts are invalid",
      );
    document.sillyTavernImports = {};
    for (const [operation, receipt] of Object.entries(operations)) {
      if (
        !sourceDigestPattern.test(operation) ||
        !isRecord(receipt) ||
        !hasExactKeys(receipt, ["presetId", "fingerprint"]) ||
        typeof receipt.presetId !== "string" ||
        typeof receipt.fingerprint !== "string" ||
        !sourceDigestPattern.test(receipt.fingerprint)
      )
        throw new FileNativePlayPresetError(
          "store_invalid",
          "SillyTavern import receipt is invalid",
        );
      document.sillyTavernImports[operation] = {
        presetId: receipt.presetId,
        fingerprint: receipt.fingerprint,
      };
    }
  }
  return document;
}

function findStored(document: StoredDocument, id: string): StoredPreset {
  const preset = document.presets.find(({ id: candidate }) => candidate === id);
  if (preset === undefined)
    throw new FileNativePlayPresetError(
      "not_found",
      "Requested orchestration was not found",
    );
  return preset;
}

function originalLegacySourceRevision(
  stored: StoredPreset,
): string | undefined {
  return Object.entries(stored.revisions).find(
    ([, files]) => readLegacySillyTavernReport(files) !== undefined,
  )?.[0];
}

function nonPromptDefinition(definition: PlayPresetDefinition) {
  return Object.fromEntries(
    Object.entries(definition).filter(
      ([field]) =>
        field !== "files" &&
        field !== "playPrompts" &&
        field !== "authorPrompts",
    ),
  );
}

function assertExpectedDraft(
  stored: StoredPreset,
  expectedRevision: string,
  expectedEpoch?: string,
  expectedCurrentRevision?: string,
  expectedHead?: string,
): void {
  const revision = stored.draftRevision ?? stored.currentRevision;
  if (
    revision !== expectedRevision ||
    (expectedEpoch !== undefined &&
      expectedEpoch !== (stored.draftEpoch ?? "")) ||
    (expectedCurrentRevision !== undefined &&
      expectedCurrentRevision !== stored.currentRevision) ||
    (expectedHead !== undefined && expectedHead !== (stored.draftHead ?? ""))
  )
    throw new OrchestrationDraftConflict({
      revision,
      currentRevision: stored.currentRevision,
    });
}

function setDraft(
  stored: StoredPreset,
  revision: string,
  files: Record<string, string>,
  provenance: string | undefined,
): void {
  if (
    stored.draftRevision !== undefined &&
    stored.draftRevision !== revision &&
    stored.draftRevision !== stored.currentRevision &&
    stored.draftRevision !== stored.legacySillyTavernRevision
  )
    delete stored.revisions[stored.draftRevision];
  stored.revisions[revision] = cloneFiles(files);
  if (
    revision === stored.currentRevision &&
    provenance === stored.currentProvenance
  ) {
    delete stored.draftRevision;
    delete stored.draftProvenance;
  } else {
    stored.draftRevision = revision;
    if (provenance === undefined) delete stored.draftProvenance;
    else stored.draftProvenance = provenance;
  }
}

function effectiveProvenance(stored: StoredPreset): string | undefined {
  return stored.draftRevision === undefined
    ? stored.currentProvenance
    : stored.draftProvenance;
}

function assertReadonlyPromptsRetained(
  previous: readonly OrderedPlayPrompt[],
  candidate: readonly OrderedPlayPrompt[],
): void {
  for (const entry of previous) {
    if (
      entry.kind !== "world" &&
      (entry.kind !== "builtin" ||
        ![...builtinPlayPrompts("en"), ...builtinAuthorPrompts("en")].find(
          (item) => item.id === entry.builtin,
        )?.required)
    )
      continue;
    const retained = candidate.find((item) => item.id === entry.id);
    if (
      retained?.kind !== entry.kind ||
      (entry.kind === "builtin" &&
        retained.kind === "builtin" &&
        retained.builtin !== entry.builtin)
    )
      throw new FileNativePlayPresetError(
        "readonly_prompt_removed",
        "Required prompts and the world placeholder cannot be deleted or replaced",
      );
  }
}

function normalizeName(raw: string): string {
  const name = raw.trim();
  if (!namePattern.test(name) || name.includes(String.fromCharCode(0)))
    throw new FileNativePlayPresetError(
      "invalid_name",
      "Orchestration name must contain 1 to 160 characters",
    );
  return name;
}

function locatePlayPresetError(message: string): string {
  const match =
    /(?:blocks|prompts|regex|renderers|scripts|assets)\/[^：\s]+|call-chain\.yaml|orchestration\.yaml|preset\.yaml|frame\.yaml/u.exec(
      message,
    );
  return match?.[0] ?? "call-chain.yaml";
}

function finiteInteger(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) >= 0
    ? (value as number)
    : null;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function cloneFiles(files: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, contents]) => [path, contents]),
  );
}

function invalid(code: string, message: string, location: string): never {
  void location;
  throw new FileNativePlayPresetError(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

export function parseOrderedAuthorPrompts(value: unknown): OrderedPlayPrompt[] {
  return parseOrderedPlayPrompts(value, builtinAuthorPrompts("en"), false);
}

export function legacyAuthorPrompts(
  definition: PlayPresetDefinition,
): OrderedPlayPrompt[] {
  const entries = defaultOrderedAuthorPrompts();
  const path = definition.settingImprovementPrompt?.path;
  if (path !== undefined)
    entries.splice(
      entries.findIndex(({ id }) => id === "author.guidance"),
      1,
      {
        id: "author.guidance",
        kind: "builtin",
        builtin: "author.guidance",
        enabled: false,
      },
      {
        id: "legacy-author",
        kind: "user",
        name: "Authoring",
        body: definition.files[path]!,
        enabled: true,
      },
    );
  return entries;
}

function parseMessageMerging(value: unknown): boolean {
  if (typeof value !== "boolean")
    throw new FileNativePlayPresetError(
      "message_merging_invalid",
      "mergeConsecutiveMessages must be a boolean",
    );
  return value;
}

function assertEditableTemplate(id: string): void {
  if (builtinOrchestrationKeyForId(id) !== undefined)
    throw new FileNativePlayPresetError(
      "invalid_play_preset",
      "Copy this built-in template before editing it",
    );
}
