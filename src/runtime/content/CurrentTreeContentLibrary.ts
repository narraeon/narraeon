import { maxMediaIndexBytes } from "../../protocol/media.ts";
import { defaultOrchestrationKey } from "../../shared/builtin-orchestration-templates.ts";
import {
  packageOrchestrationPath,
  packageOrchestrationRecommendationFile,
  readPackageOrchestrationRecommendation,
} from "../../shared/package-orchestration.ts";
import { preOneUpgradeRequired } from "../shared/preOneUpgradeRequired.ts";
import type { ObjectPreferences } from "../../protocol/objectPreferences.ts";
import {
  readObjectPreferences,
  writeObjectPreferences,
} from "../config/ObjectPreferencesFile.ts";
import {
  RuntimeDomainError,
  type RuntimeDomainErrorOptions,
} from "../RuntimeDomainError.ts";
import { PackageScriptPermissions } from "../extension/PackageScriptPermissions.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  open,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises";
import { linkExclusive } from "../FileNativeExclusiveLink.ts";
import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";
import { basename, dirname, isAbsolute, join, posix, win32 } from "node:path";
import {
  defaultAppLocale,
  type AppLocale,
} from "../../protocol/appPreferences.ts";
import {
  derivedDisplayName,
  localDisplayNameLimit,
} from "../DerivedDisplayName.ts";

import { portableContentTreePathKey } from "../../protocol/contentTree.ts";
import {
  assertSameGameplay,
  fictionGameplay,
  gameplayFile,
  gameplayPath,
  readGameplay,
  type Gameplay,
  type ResolutionScheme,
} from "../../protocol/gameplay.ts";
import {
  defaultContentWorkspaceLimits,
  type ContentWorkspaceLimits,
} from "./ContentLimits.ts";
import type { ContentTreeFile } from "./ContentTreeFile.ts";
import {
  type FileNativeContentDocument,
  type FileNativeContentInspection,
  type FileNativeContentIssue,
  inspectContentPackageCurrentTree,
  isContentPackageWorldDocumentPath,
  worldDocumentTextRequirement,
} from "./FileNativeContentTree.ts";

import {
  backgroundFolder,
  describeBackground,
  isBackgroundPath,
  portableFileLimit,
  validateBackgroundBytes,
} from "../image/BackgroundFiles.ts";

import type { MediaAsset } from "../../protocol/media.ts";
import {
  MediaStore,
  isManagedMediaFile,
  isMediaPath,
  maxMediaBytes,
  maxMediaAssets,
  mediaIndexPath,
} from "../image/MediaStore.ts";
import { maxImageBytes } from "../image/ImageBytes.ts";

const localIdPattern =
  /^package-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const localMetadataFileName = "local.json";
const currentTreeFileName = "current-tree.json";
const currentTreePreviousFileName = ".current-tree.previous.json";
const copyReceiptFileName = "copy-receipt.json";
const defaultLimits = defaultContentWorkspaceLimits;

interface StoredLocalMetadata {
  schemaVersion: 2;
  localId: string;
  title: string;
}

interface StoredCurrentTree {
  schemaVersion: 1;
  files: ContentTreeFile[];
  /** Local authoring context boundary (not part of the portable tree). */
  resolutionRevision?: string;
}

export interface EditableContentPackageSummary {
  gameplay: Gameplay;
  localId: string;
  title: string;
  status: "usable" | "needs_repair";
  documentCount: number;
  issueCount: number;
}

export interface EditableContentPackageDetail extends EditableContentPackageSummary {
  /** Digest of the editable files. Display-only backgrounds use independent operations. */
  treeRevision: string;
  /** Changes only when the package owner changes its resolution tools. */
  resolutionRevision?: string;
  files: ContentTreeFile[];
  documents: FileNativeContentDocument[];
  mediaAssets?: readonly MediaAsset[];
  issues: FileNativeContentIssue[];
  opening: FileNativeContentInspection["opening"];
  control: FileNativeContentInspection["control"];
}

export interface CurrentTreeContentLibraryOptions {
  limits?: Partial<ContentWorkspaceLimits>;
  beforePackagePublish?: () => void | Promise<void>;
  beforeCurrentTreeReplace?: () => void | Promise<void>;
}

export interface CurrentTreeMutationOptions {
  signal?: AbortSignal;
  waitForLease?: boolean;
}

export interface CurrentTreeReplaceOptions extends CurrentTreeMutationOptions {
  /** The `treeRevision` the caller's draft was opened from. */
  baseTreeRevision: string;
}

export interface CurrentTreeContentPackageOperationLease {
  package: EditableContentPackageDetail;
  replace(
    files: readonly ContentTreeFile[],
    options?: CurrentTreeMutationOptions,
  ): Promise<EditableContentPackageDetail>;
  mediaOperation<T>(
    operation: (
      store: MediaStore,
      files: readonly ContentTreeFile[],
    ) => Promise<T>,
  ): Promise<T>;
  release(): void;
}

export class CurrentTreeContentPackageNotFoundError extends Error {
  constructor() {
    super("The requested content package was not found");
    this.name = "CurrentTreeContentPackageNotFoundError";
  }
}

export class CurrentTreeContentLibraryError extends RuntimeDomainError {
  constructor(message: string, options?: RuntimeDomainErrorOptions) {
    super(message, options);
    this.name = "CurrentTreeContentLibraryError";
  }
}

export class CurrentTreeContentPackageBusyError extends CurrentTreeContentLibraryError {
  constructor() {
    super("Another source-package save or model operation is still running");
    this.name = "CurrentTreeContentPackageBusyError";
  }
}

/**
 * The current tree changed after the caller's base revision. Nothing was
 * written; `current` is the tree the caller must reload before saving again.
 */
export class ContentTreeConflictError extends CurrentTreeContentLibraryError {
  readonly current: EditableContentPackageDetail;

  constructor(current: EditableContentPackageDetail) {
    super(
      "The content package changed after this draft was opened; load the latest tree before saving",
      {
        receipt: {
          code: "content_conflict",
          commands: ["content.replace"],
          details: { current },
        },
      },
    );
    this.name = "ContentTreeConflictError";
    this.current = current;
  }
}

export class InvalidContentTreeError extends RuntimeDomainError {
  constructor(message: string) {
    super(message, {
      receipt: {
        code: "invalid_request",
        commands: [
          "content.gameplay.set",
          "content.replace",
          "content.import",
          "content.backgrounds.add",
          "content.backgrounds.remove",
        ],
      },
    });
    this.name = "InvalidContentTreeError";
  }
}

/**
 * Persists one logical current tree per local package. The tree is stored as a
 * single replaceable envelope so saving cannot expose half of two file sets.
 */
export class CurrentTreeContentLibrary {
  readonly #packagesRoot: string;
  readonly #mediaReady = new Set<string>();
  readonly #stagingRoot: string;
  readonly #limits: ContentWorkspaceLimits;
  readonly #beforePackagePublish: (() => void | Promise<void>) | undefined;
  readonly #beforeCurrentTreeReplace: (() => void | Promise<void>) | undefined;
  #mutationTail: Promise<void> = Promise.resolve();
  #beforeLease:
    | ((
        localId: string,
        lease: CurrentTreeContentPackageOperationLease,
      ) => Promise<void>)
    | undefined;

  setBeforeLease(
    hook: (
      localId: string,
      lease: CurrentTreeContentPackageOperationLease,
    ) => Promise<void>,
  ): void {
    this.#beforeLease = hook;
  }

  constructor(
    dataRoot: string,
    options: CurrentTreeContentLibraryOptions = {},
  ) {
    this.#packagesRoot = join(dataRoot, "content", "packages");
    this.#stagingRoot = join(dataRoot, "content", ".package-staging");
    this.#limits = normalizeLimits(options.limits);
    this.#beforePackagePublish = options.beforePackagePublish;
    this.#beforeCurrentTreeReplace = options.beforeCurrentTreeReplace;
  }

  createPackage(input: {
    title: string;
    files?: readonly ContentTreeFile[];
  }): Promise<EditableContentPackageSummary> {
    return this.#mutate(async () => {
      const title = normalizePackageTitle(input.title);
      const normalized = normalizeCurrentContentTreeFiles(
        input.files ?? [],
        this.#limits,
      );
      const package_ = await this.#publishNewPackage(normalized, title);
      return summarizeContentPackage(package_);
    });
  }

  importPackage(
    input: {
      title: string;
      files: readonly ContentTreeFile[];
      mediaSource?: MediaStore;
    },
    options: CurrentTreeMutationOptions = {},
  ): Promise<EditableContentPackageDetail> {
    return this.#mutate(async () => {
      options.signal?.throwIfAborted();
      const title = normalizePackageTitle(input.title);
      const normalized = normalizeCurrentContentTreeFiles(
        input.files,
        this.#limits,
      );
      return this.#publishNewPackage(
        normalized,
        title,
        options.signal,
        undefined,
        undefined,
        input.mediaSource,
      );
    });
  }

  copyPackage(
    localId: string,
    options: CurrentTreeMutationOptions & {
      locale?: AppLocale;
      operationId?: string;
    } = {},
  ): Promise<EditableContentPackageDetail> {
    return this.#mutate(async () => {
      options.signal?.throwIfAborted();
      const copy =
        options.operationId === undefined
          ? undefined
          : {
              localId: copyPackageId(options.operationId),
              receipt: serialize({
                operationId: options.operationId,
                sourceId: localId,
              }),
            };
      if (copy !== undefined) {
        const receipt = await readFile(
          join(this.#packageRoot(copy.localId), copyReceiptFileName),
          "utf8",
        ).catch((error: unknown) => {
          if (isNodeErrorCode(error, "ENOENT")) return undefined;
          throw error;
        });
        if (receipt !== undefined) {
          if (receipt !== copy.receipt)
            throw new CurrentTreeContentLibraryError(
              "The content-package copy operation was already used for a different source",
              {
                receipt: {
                  code: "operation_conflict",
                  commands: ["content.copy"],
                },
              },
            );
          return this.readPackage(copy.localId);
        }
      }
      return this.mediaOperation(localId, async (media, _files, source) => {
        options.signal?.throwIfAborted();
        const titles = [];
        for (const id of await this.#listPackageIds()) {
          titles.push((await this.#readPackageMetadata(id)).title);
        }
        return this.#publishNewPackage(
          source.files,
          derivedDisplayName(
            source.title,
            "copy",
            options.locale ?? defaultAppLocale,
            titles,
          ),
          options.signal,
          copy,
          await this.readPreferences(localId),
          media,
        );
      });
    });
  }

  deletePackage(
    localId: string,
    options: CurrentTreeMutationOptions = {},
  ): Promise<void> {
    return this.#mutate(async () => {
      const lease = await this.acquireOperationLease(localId, {
        wait: options.waitForLease !== false,
      });
      try {
        options.signal?.throwIfAborted();
        await mkdir(this.#stagingRoot, { recursive: true, mode: 0o700 });
        const tombstonePath = join(
          this.#stagingRoot,
          `.deleted-${localId}-${randomUUID()}`,
        );
        try {
          options.signal?.throwIfAborted();
          await rename(this.#packageRoot(localId), tombstonePath);
        } catch (error: unknown) {
          if (isAbortError(error)) throw error;
          throw new CurrentTreeContentLibraryError(
            "Unable to delete the content package atomically",
            {
              cause: error,
            },
          );
        }
        await rm(tombstonePath, { force: true, recursive: true }).catch(
          () => undefined,
        );
      } finally {
        lease.release();
      }
    });
  }

  async listPackages(): Promise<EditableContentPackageSummary[]> {
    const packages: EditableContentPackageSummary[] = [];
    for (const id of await this.#listPackageIds()) {
      packages.push(summarizeContentPackage(await this.readPackage(id)));
    }
    return packages;
  }

  listPreferencePackageIds(): Promise<string[]> {
    return this.#listPackageIds();
  }

  async #listPackageIds(): Promise<string[]> {
    let entries;
    try {
      entries = await readdir(this.#packagesRoot, { withFileTypes: true });
    } catch (error: unknown) {
      if (isNodeErrorCode(error, "ENOENT")) {
        return [];
      }
      throw new CurrentTreeContentLibraryError(
        "Unable to list content packages",
        {
          cause: error,
        },
      );
    }
    const ids: string[] = [];
    for (const entry of entries.sort((left, right) =>
      compareStrings(left.name, right.name),
    )) {
      const isPackageId = localIdPattern.test(entry.name);
      if (entry.isFile() && !isPackageId) continue;
      if (!entry.isDirectory() || !isPackageId) {
        throw new CurrentTreeContentLibraryError(
          "The content-package library contains an unrecognized entry",
        );
      }
      ids.push(entry.name);
    }
    return ids;
  }

  async readScriptGrants(localId: string): Promise<string[]> {
    await this.readPackage(localId);
    return PackageScriptPermissions.read(this.#packageRoot(localId));
  }

  async scriptPermissions(
    localId: string,
    enabled?: boolean,
  ): Promise<{ enabled: boolean }> {
    const lease = await this.#acquirePackageLease(localId, {
      wait: true,
      reading: enabled === undefined,
    });
    try {
      const root = this.#packageRoot(localId);
      if (enabled !== undefined)
        await PackageScriptPermissions.write(
          root,
          enabled
            ? PackageScriptPermissions.currentGrants(lease.package.files)
            : [],
        );
      return PackageScriptPermissions.status(
        lease.package.files,
        await PackageScriptPermissions.read(root),
      );
    } finally {
      lease.release();
    }
  }

  /** Maintenance only: inspect the local file before opening an unrelated package. */
  readPreferenceFile(localId: string): Promise<ObjectPreferences> {
    return readObjectPreferences(this.#packageRoot(localId));
  }

  async readPreferences(localId: string): Promise<ObjectPreferences> {
    await this.#readPackageMetadata(localId);
    return this.readPreferenceFile(localId);
  }

  async readPreferencesGameplay(localId: string): Promise<Gameplay> {
    return (await this.#readPackageSnapshot(localId, false)).gameplay;
  }

  async readPreferencesOrchestration(localId: string) {
    // The authoring call chain can hold a package lease while binding prompts.
    // Read the published snapshot, just as gameplay preferences already do.
    const detail = await this.#readPackageSnapshot(localId, false);
    const recommended = readPackageOrchestrationRecommendation(detail.files);
    return {
      gameplay: detail.gameplay,
      ...(recommended === undefined ? {} : { recommended }),
    };
  }

  updatePreferences(
    localId: string,
    update: (current: ObjectPreferences) => Promise<ObjectPreferences>,
  ) {
    return this.#mutate(async () => {
      const next = await update(await this.readPreferences(localId));
      await writeObjectPreferences(this.#packageRoot(localId), next);
    });
  }

  async readPackage(
    localId: string,
    includeBackgrounds = false,
  ): Promise<EditableContentPackageDetail> {
    const lease = await this.#acquirePackageLease(localId, {
      wait: true,
      reading: true,
      includeBackgrounds,
    });
    try {
      return lease.package;
    } finally {
      lease.release();
    }
  }

  async #readPackageSnapshot(
    localId: string,
    includeBackgrounds = false,
  ): Promise<EditableContentPackageDetail> {
    const packageRoot = this.#packageRoot(localId);
    const metadata = await this.#readPackageMetadata(localId);
    const storedTree = await readJsonFile(
      join(packageRoot, currentTreeFileName),
      () =>
        new CurrentTreeContentLibraryError(
          "The content package has no current tree",
        ),
      "The content package's current tree is damaged",
    );
    if (!isStoredCurrentTree(storedTree)) {
      throw new CurrentTreeContentLibraryError(
        "The content package's current tree is damaged",
      );
    }
    let files: ContentTreeFile[];
    try {
      const input = storedTree.files.filter(
        (file) =>
          typeof file?.path !== "string" || !isManagedMediaFile(file.path),
      );
      files = normalizeCurrentContentTreeFiles(input, this.#limits);
    } catch (error: unknown) {
      throw new CurrentTreeContentLibraryError(
        "The content package's current tree is damaged",
        {
          cause: error,
        },
      );
    }
    const media = new MediaStore(packageRoot);
    const mediaAssets = (await media.read()).assets;
    const inspection = inspectContentPackageCurrentTree(files, { mediaAssets });
    if (includeBackgrounds) files.push(...(await media.exportFiles()));
    return detail(
      localId,
      metadata.title,
      files,
      inspection,
      storedTree.resolutionRevision,
      mediaAssets,
    );
  }

  async #migrateLegacyMedia(localId: string): Promise<void> {
    if (this.#mediaReady.has(localId)) return;
    const root = this.#packageRoot(localId);
    const source = await readJsonFile(
      join(root, currentTreeFileName),
      () => new CurrentTreeContentPackageNotFoundError(),
      "The content package's current tree is damaged",
    );
    if (!isStoredCurrentTree(source))
      throw new CurrentTreeContentLibraryError(
        "The content package's current tree is damaged",
      );
    if (
      !source.files.some(
        (f) => typeof f?.path === "string" && isManagedMediaFile(f.path),
      )
    ) {
      this.#mediaReady.add(localId);
      return;
    }
    const normalized = normalizeCurrentContentTreeFiles(
      source.files,
      this.#limits,
    );
    const store = new MediaStore(root);
    const text = normalized.filter((f) => !isManagedMediaFile(f.path));
    await store.importFiles(normalized);
    await store.migrateLegacy(normalized, (assets) =>
      assertMediaDocumentIdentities(text, assets),
    );
    const temporary = join(root, `.media-migration-${randomUUID()}.tmp`);
    try {
      await writeDurableNewFile(
        temporary,
        serializeCurrentTree(text, source.resolutionRevision),
      );
      await rename(temporary, join(root, currentTreeFileName));
      this.#mediaReady.add(localId);
    } finally {
      await rm(temporary, { force: true });
    }
  }

  /** Metadata/asset reads never parse the package text tree after migration. */
  async readMedia<T>(
    localId: string,
    read: (store: MediaStore) => Promise<T>,
  ): Promise<T> {
    if (!this.#mediaReady.has(localId)) await this.readPackage(localId);
    await this.#readPackageMetadata(localId);
    return read(new MediaStore(this.#packageRoot(localId)));
  }

  async mediaOperation<T>(
    localId: string,
    operation: (
      store: MediaStore,
      files: readonly ContentTreeFile[],
      package_: EditableContentPackageDetail,
    ) => Promise<T>,
  ): Promise<T> {
    const lease = await this.acquireOperationLease(localId, { wait: true });
    try {
      return await operation(
        new MediaStore(this.#packageRoot(localId)),
        lease.package.files,
        lease.package,
      );
    } finally {
      lease.release();
    }
  }

  async #readPackageMetadata(localId: string): Promise<StoredLocalMetadata> {
    const metadata = await readJsonFile(
      join(this.#packageRoot(localId), localMetadataFileName),
      () => new CurrentTreeContentPackageNotFoundError(),
      "The local content-package envelope is damaged",
    );
    if (isPlainObject(metadata) && metadata.schemaVersion === 1)
      throw preOneUpgradeRequired();
    if (!isStoredLocalMetadata(metadata) || metadata.localId !== localId)
      throw new CurrentTreeContentLibraryError(
        "The local content-package envelope is damaged",
      );
    return metadata;
  }

  /**
   * Title a package in the local library. The title lives in the package's own
   * local shell, not in its content, so renaming never touches a document the
   * runtime reads during play.
   */
  renamePackage(
    localId: string,
    title: string,
    options: CurrentTreeMutationOptions & { expectedTitle?: string } = {},
  ): Promise<EditableContentPackageSummary> {
    return this.#mutate(async () => {
      const normalizedTitle = normalizePackageTitle(title);
      const lease = await this.acquireOperationLease(localId, {
        wait: options.waitForLease !== false,
      });
      try {
        options.signal?.throwIfAborted();
        if (options.expectedTitle !== undefined) {
          if (lease.package.title === normalizedTitle)
            return summarizeContentPackage(lease.package);
          if (lease.package.title !== options.expectedTitle)
            throw new CurrentTreeContentLibraryError(
              "The content-package title changed before confirmation",
              {
                receipt: {
                  code: "operation_conflict",
                  commands: ["content.rename"],
                },
              },
            );
        }
        const packageRoot = this.#packageRoot(localId);
        await writeStoredLocalMetadata(packageRoot, {
          schemaVersion: 2,
          localId,
          title: normalizedTitle,
        });
        return summarizeContentPackage({
          ...lease.package,
          title: normalizedTitle,
        });
      } finally {
        lease.release();
      }
    });
  }

  /**
   * Replace the whole tree only if it is still the revision the draft was
   * based on. The comparison runs under the package lease, so a publish that
   * landed after the draft opened cannot be overwritten.
   */
  replaceCurrentTree(
    localId: string,
    files: readonly ContentTreeFile[],
    options: CurrentTreeReplaceOptions,
  ): Promise<EditableContentPackageDetail> {
    return this.#mutate(async () => {
      const lease = await this.acquireOperationLease(localId, {
        wait: options.waitForLease !== false,
      });
      try {
        if (lease.package.treeRevision !== options.baseTreeRevision)
          throw new ContentTreeConflictError(lease.package);
        return await lease.replace(files, options);
      } finally {
        lease.release();
      }
    });
  }

  /**
   * The explicit package-owner operation is the only path that can change
   * resolution identity. Publish the new tools, old implicit recommendation
   * (if needed), and the authoring context boundary in the same tree envelope.
   */
  setGameplayScheme(
    localId: string,
    scheme: ResolutionScheme | null,
    options: CurrentTreeMutationOptions = {},
  ): Promise<EditableContentPackageDetail> {
    return this.#mutate(async () => {
      const lease = await this.acquireOperationLease(localId, {
        wait: options.waitForLease === true,
      });
      try {
        options.signal?.throwIfAborted();
        const current = lease.package;
        if (
          (current.gameplay.mode === "interactive-fiction" &&
            scheme === null) ||
          (current.gameplay.mode === "tabletop" &&
            current.gameplay.scheme === scheme)
        )
          return copyPackageDetail(current);
        const next: Gameplay =
          scheme === null ? fictionGameplay : { mode: "tabletop", scheme };
        // Pending authoring-edit recovery uses its usual text-only lease. Read
        // the full authoritative tree under that same lease for publication.
        const full = await this.#readPackageSnapshot(localId);
        const files = full.files.filter(({ path }) => path !== gameplayPath);
        if (next.mode === "tabletop") files.push(gameplayFile(next));
        // Existing packages without a portable recommendation relied on the
        // previous identity's legacy fallback. Make that same recommendation
        // explicit before changing the identity; local bindings and switches
        // are not touched.
        if (readPackageOrchestrationRecommendation(current.files) === undefined)
          files.push(
            packageOrchestrationRecommendationFile(
              defaultOrchestrationKey(current.gameplay),
            ),
          );
        const normalized = normalizeCurrentContentTreeFiles(
          files,
          this.#limits,
        );
        return copyPackageDetail(
          await this.#replaceNormalizedCurrentTree(
            localId,
            current.title,
            normalized,
            options.signal,
            randomUUID(),
          ),
        );
      } finally {
        lease.release();
      }
    });
  }

  setOrchestrationRecommendation(
    localId: string,
    key: string | null,
  ): Promise<EditableContentPackageDetail> {
    return this.#mutate(async () => {
      const lease = await this.acquireOperationLease(localId, { wait: true });
      try {
        const files = lease.package.files.filter(
          ({ path }) => path.toLowerCase() !== packageOrchestrationPath,
        );
        if (key !== null)
          files.push(packageOrchestrationRecommendationFile(key));
        return await lease.replace(files, {});
      } finally {
        lease.release();
      }
    });
  }

  async acquireOperationLease(
    localId: string,
    options: { wait?: boolean; includeBackgrounds?: boolean } = {},
  ): Promise<CurrentTreeContentPackageOperationLease> {
    return this.#acquirePackageLease(localId, {
      ...options,
      wait: options.wait === true,
    });
  }

  async #acquirePackageLease(
    localId: string,
    options: {
      wait?: boolean;
      reading?: boolean;
      includeBackgrounds?: boolean;
    },
  ): Promise<CurrentTreeContentPackageOperationLease> {
    const packageRoot = this.#packageRoot(localId);
    await acquireInProcessPackageLease(
      packageRoot,
      options.wait === true,
      options.reading === true,
    );

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releaseInProcessPackageLease(packageRoot);
    };
    try {
      const includeBackgrounds = options.includeBackgrounds === true;
      await this.#migrateLegacyMedia(localId);
      let package_ = await this.#readPackageSnapshot(
        localId,
        includeBackgrounds,
      );
      const lease: CurrentTreeContentPackageOperationLease = {
        get package() {
          return copyPackageDetail(package_, includeBackgrounds);
        },
        replace: async (files, options = {}) => {
          if (released) throw new CurrentTreeContentPackageBusyError();
          options.signal?.throwIfAborted();
          if (
            files.some(
              (file) =>
                typeof file?.path === "string" &&
                isManagedMediaFile(normalizeContentTreePath(file.path)),
            )
          )
            throw new InvalidContentTreeError(
              "Please use the media gallery to edit images",
            );
          const normalized = normalizeCurrentContentTreeFiles(
            files,
            this.#limits,
          );
          assertMediaDocumentIdentities(
            normalized,
            (await new MediaStore(packageRoot).read()).assets,
          );
          assertGameplayUnchanged(package_.files, normalized);
          const previousRecommendation =
            readPackageOrchestrationRecommendation(package_.files) ??
            defaultOrchestrationKey(package_.gameplay);
          const nextRecommendation =
            readPackageOrchestrationRecommendation(normalized) ??
            defaultOrchestrationKey(package_.gameplay);
          const preferences =
            previousRecommendation === nextRecommendation
              ? undefined
              : await readObjectPreferences(packageRoot);
          package_ = await this.#replaceNormalizedCurrentTree(
            localId,
            package_.title,
            normalized,
            options.signal,
            package_.resolutionRevision,
          );
          if (
            preferences !== undefined &&
            preferences.presetId === undefined &&
            (preferences.promptOverride !== undefined ||
              preferences.prompts !== undefined)
          ) {
            // A portable recommendation change is a change of the effective
            // binding for a package without an explicit local selection.
            delete preferences.prompts;
            delete preferences.promptOverride;
            await writeObjectPreferences(packageRoot, preferences);
          }
          return copyPackageDetail(package_, includeBackgrounds);
        },
        mediaOperation: async (operation) => {
          if (released) throw new CurrentTreeContentPackageBusyError();
          const store = new MediaStore(packageRoot);
          const result = await operation(store, package_.files);
          package_ = { ...package_, mediaAssets: (await store.read()).assets };
          return result;
        },
        release,
      };
      await this.#beforeLease?.(localId, lease);
      return lease;
    } catch (error: unknown) {
      release();
      throw error;
    }
  }

  async #replaceNormalizedCurrentTree(
    localId: string,
    title: string,
    normalized: ContentTreeFile[],
    signal?: AbortSignal,
    resolutionRevision?: string,
  ): Promise<EditableContentPackageDetail> {
    const packageRoot = this.#packageRoot(localId);
    const temporaryPath = join(
      packageRoot,
      `.current-tree-${randomUUID()}.tmp`,
    );
    const previousPath = join(packageRoot, currentTreePreviousFileName);
    try {
      signal?.throwIfAborted();
      await writeDurableNewFile(
        temporaryPath,
        serializeCurrentTree(normalized, resolutionRevision),
      );
      signal?.throwIfAborted();
      await this.#beforeCurrentTreeReplace?.();
      signal?.throwIfAborted();
      await unlink(previousPath).catch((error: unknown) => {
        if (!isNodeErrorCode(error, "ENOENT")) throw error;
      });
      await linkExclusive(join(packageRoot, currentTreeFileName), previousPath);
      await rename(temporaryPath, join(packageRoot, currentTreeFileName));
      await unlink(previousPath).catch(() => undefined);
    } catch (error: unknown) {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
      let rollbackFailure: unknown;
      if (await pathExists(previousPath).catch(() => false)) {
        try {
          await rename(previousPath, join(packageRoot, currentTreeFileName));
        } catch (rollbackError: unknown) {
          rollbackFailure = rollbackError;
        }
      }
      if (rollbackFailure !== undefined) {
        throw new CurrentTreeContentLibraryError(
          "Unable to restore the content package's previous current tree",
          {
            cause:
              rollbackFailure instanceof Error ? rollbackFailure : undefined,
          },
        );
      }
      if (error instanceof InvalidContentTreeError || isAbortError(error)) {
        throw error;
      }
      throw new CurrentTreeContentLibraryError(
        error instanceof Error
          ? error.message
          : "Unable to replace the content package's current tree atomically",
        { cause: error },
      );
    }
    const mediaAssets = (await new MediaStore(packageRoot).read()).assets;
    return detail(
      localId,
      title,
      normalized,
      inspectContentPackageCurrentTree(normalized, { mediaAssets }),
      resolutionRevision,
      mediaAssets,
    );
  }

  async #publishNewPackage(
    normalized: ContentTreeFile[],
    title: string,
    signal?: AbortSignal,
    copy?: { localId: string; receipt: string },
    preferences?: ObjectPreferences,
    mediaSource?: MediaStore,
  ): Promise<EditableContentPackageDetail> {
    const localId = copy?.localId ?? `package-${randomUUID()}`;
    const stagingPath = join(this.#stagingRoot, randomUUID());
    const finalPath = join(this.#packagesRoot, localId);
    const textFiles = normalized.filter((f) => !isManagedMediaFile(f.path));
    let mediaAssets: readonly MediaAsset[];
    await Promise.all([
      mkdir(this.#packagesRoot, { recursive: true, mode: 0o700 }),
      mkdir(this.#stagingRoot, { recursive: true, mode: 0o700 }),
    ]);
    try {
      signal?.throwIfAborted();
      await mkdir(stagingPath, { mode: 0o700 });
      await writeDurableNewFile(
        join(stagingPath, localMetadataFileName),
        serialize({
          schemaVersion: 2,
          localId,
          title,
        } satisfies StoredLocalMetadata),
      );
      const media = new MediaStore(stagingPath);
      if (mediaSource) await mediaSource.copyTo(stagingPath);
      else await media.importFiles(normalized);
      await media.migrateLegacy(normalized, (assets) =>
        assertMediaDocumentIdentities(textFiles, assets),
      );
      mediaAssets = (await media.read()).assets;
      assertMediaDocumentIdentities(textFiles, mediaAssets);
      await writeDurableNewFile(
        join(stagingPath, currentTreeFileName),
        serializeCurrentTree(textFiles),
      );
      if (copy !== undefined)
        await writeDurableNewFile(
          join(stagingPath, copyReceiptFileName),
          copy.receipt,
        );
      signal?.throwIfAborted();
      await this.#beforePackagePublish?.();
      signal?.throwIfAborted();
      if (preferences !== undefined)
        await writeObjectPreferences(stagingPath, preferences);
      await rename(stagingPath, finalPath);
    } catch (error: unknown) {
      await rm(stagingPath, { force: true, recursive: true }).catch(
        () => undefined,
      );
      if (isAbortError(error)) throw error;
      throw new CurrentTreeContentLibraryError(
        "Unable to publish the content package atomically",
        {
          cause: error,
        },
      );
    }
    return copyPackageDetail(
      detail(
        localId,
        title,
        textFiles,
        inspectContentPackageCurrentTree(textFiles, { mediaAssets }),
        undefined,
        mediaAssets,
      ),
    );
  }

  #packageRoot(localId: string): string {
    if (!localIdPattern.test(localId)) {
      throw new CurrentTreeContentPackageNotFoundError();
    }
    return join(this.#packagesRoot, localId);
  }

  async #mutate<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.#mutationTail;
    let release: () => void = () => undefined;
    this.#mutationTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }
}

/** Keep the existing package ID format while making a copy addressable on retry. */
function copyPackageId(operationId: string): string {
  const hash = createHash("sha256")
    .update(`content.copy:${operationId}`)
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x40;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `package-${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function detail(
  localId: string,
  title: string,
  files: readonly ContentTreeFile[],
  inspection: FileNativeContentInspection,
  resolutionRevision?: string,
  mediaAssets: readonly MediaAsset[] = [],
): EditableContentPackageDetail {
  return {
    ...summary(localId, title, readGameplay(files), inspection),
    ...(resolutionRevision === undefined ? {} : { resolutionRevision }),
    treeRevision: treeRevisionOf(
      files.filter((file) => !isManagedMediaFile(file.path)),
    ),
    files: files.map((file) => ({ ...file })),
    ...(mediaAssets.length
      ? { mediaAssets: structuredClone(mediaAssets) }
      : {}),
    documents: structuredClone(inspection.documents),
    issues: structuredClone(inspection.issues),
    opening: inspection.opening,
    control: structuredClone(inspection.control),
  };
}

function copyPackageDetail(
  { files, ...detail }: EditableContentPackageDetail,
  includeBackgrounds = false,
): EditableContentPackageDetail {
  // The file records contain only strings. Copying their objects isolates lease
  // callers without allocating another copy of the document text.
  return {
    ...structuredClone(detail),
    files: files
      .filter((file) => includeBackgrounds || !isManagedMediaFile(file.path))
      .map((file) => ({ ...file })),
  };
}

/**
 * Digest of every file's path, encoding and contents, independent of file
 * order. Equal trees always share a revision; a tree that returns to earlier
 * content is equal to it, so a draft based on that content loses nothing.
 */
function treeRevisionOf(files: readonly ContentTreeFile[]): string {
  const hash = createHash("sha256");
  for (const file of [...files].sort((left, right) =>
    compareStrings(left.path, right.path),
  )) {
    hash.update(
      JSON.stringify([file.path, file.encoding ?? null, file.contents]),
    );
  }
  return hash.digest("hex");
}

function summary(
  localId: string,
  title: string,
  gameplay: Gameplay,
  inspection: FileNativeContentInspection,
): EditableContentPackageSummary {
  return {
    gameplay: { ...gameplay },
    localId,
    title,
    status: inspection.status,
    documentCount: inspection.documents.length,
    issueCount: inspection.issues.length,
  };
}

export function summarizeContentPackage(
  package_: EditableContentPackageDetail,
): EditableContentPackageSummary {
  return {
    gameplay: { ...package_.gameplay },
    localId: package_.localId,
    title: package_.title,
    status: package_.status,
    documentCount: package_.documentCount,
    issueCount: package_.issueCount,
  };
}

export function normalizeCurrentContentTreeFiles(
  files: readonly ContentTreeFile[],
  limits: ContentWorkspaceLimits = defaultLimits,
): ContentTreeFile[] {
  if (files.length > limits.maxFiles + maxMediaAssets + 1) {
    throw new InvalidContentTreeError(
      "The content package exceeds the file-count limit",
    );
  }
  const normalized: ContentTreeFile[] = [];
  const portableKeys = new Set<string>();
  const backgroundIds = new Set<string>();
  let totalBytes = 0;
  let totalMediaBytes = 0;
  let textCount = 0;
  for (const file of files) {
    if (
      typeof file !== "object" ||
      file === null ||
      typeof file.path !== "string" ||
      typeof file.contents !== "string" ||
      (file.encoding !== undefined && file.encoding !== "base64")
    ) {
      throw new InvalidContentTreeError(
        "Every content-package file must contain a path and text content",
      );
    }
    const path = normalizeContentTreePath(file.path);
    if (path.toLowerCase().startsWith("media/") && !isMediaPath(path))
      throw new InvalidContentTreeError("Unrecognized managed media file");
    if (
      isContentPackageWorldDocumentPath(path) &&
      file.encoding !== undefined
    ) {
      throw new InvalidContentTreeError(worldDocumentTextRequirement(path));
    }
    const leaf = basename(path).toLocaleLowerCase("en-US");
    if (leaf === "manifest.json" || leaf.endsWith(".package.json")) {
      throw new InvalidContentTreeError(
        `The current content tree does not allow manifest files: ${path}`,
      );
    }
    const portableKey = portableContentTreePathKey(path);
    if (portableKeys.has(portableKey)) {
      throw new InvalidContentTreeError(
        `The content tree contains a duplicate normalized path: ${path}`,
      );
    }
    portableKeys.add(portableKey);
    const media = isManagedMediaFile(path);
    if (!media && ++textCount > limits.maxFiles)
      throw new InvalidContentTreeError(
        "The content package exceeds the file-count limit",
      );
    const limit =
      path === mediaIndexPath
        ? maxMediaIndexBytes
        : media
          ? maxImageBytes
          : portableFileLimit(path, limits);
    if (
      file.encoding === "base64" &&
      file.contents.length > 4 * Math.ceil(limit / 3)
    )
      throw new InvalidContentTreeError(
        `A content-package file exceeds the size limit: ${path}`,
      );
    const decoded =
      file.encoding === "base64"
        ? decodeCanonicalBase64(file.contents, path)
        : undefined;
    const bytes =
      decoded?.byteLength ?? Buffer.byteLength(file.contents, "utf8");
    if (bytes > limit) {
      throw new InvalidContentTreeError(
        `A content-package file exceeds the size limit: ${path}`,
      );
    }
    if (isBackgroundPath(portableKey)) {
      try {
        const background = describeBackground(path);
        if (!decoded || backgroundIds.has(background.id))
          throw new Error(
            "背景图片必须是独立的二进制图片，且内容标识不可重复。",
          );
        validateBackgroundBytes(background, decoded);
        backgroundIds.add(background.id);
      } catch (error) {
        throw new InvalidContentTreeError(
          error instanceof Error ? error.message : "无效的背景图片。",
        );
      }
    }
    if (media) totalMediaBytes += bytes;
    else totalBytes += bytes;
    if (totalBytes > limits.maxTotalBytes || totalMediaBytes > maxMediaBytes) {
      throw new InvalidContentTreeError(
        "The content package exceeds the total-size limit / 内容包总量超过上限，请移除大文件或缩小背景图片。",
      );
    }
    normalized.push({
      path,
      contents: file.contents,
      ...(file.encoding === undefined ? {} : { encoding: file.encoding }),
    });
  }
  if (backgroundIds.size && portableKeys.has(backgroundFolder))
    throw new InvalidContentTreeError(
      "已有名为 control/backgrounds 的普通文件，请先调整该文件的位置。",
    );
  try {
    readGameplay(normalized);
  } catch (error: unknown) {
    throw new InvalidContentTreeError(
      error instanceof Error ? error.message : "Invalid gameplay identity",
    );
  }
  return normalized.sort((left, right) =>
    compareStrings(left.path, right.path),
  );
}

function assertGameplayUnchanged(
  before: readonly ContentTreeFile[],
  after: readonly ContentTreeFile[],
): void {
  try {
    assertSameGameplay(before, after);
  } catch (error: unknown) {
    throw new InvalidContentTreeError(
      error instanceof Error
        ? error.message
        : "Resolution tools can only be changed by the package owner",
    );
  }
}

function decodeCanonicalBase64(contents: string, path: string): Buffer {
  // Re-encoding below validates alphabet, padding and discarded bits in one pass.
  // A repeated four-character regex can exhaust the regex stack on large images.
  if (contents.length % 4 !== 0) {
    throw new InvalidContentTreeError(
      `A binary content-package asset is not canonical Base64: ${path}`,
    );
  }
  const decoded = Buffer.from(contents, "base64");
  if (decoded.toString("base64") !== contents) {
    throw new InvalidContentTreeError(
      `A binary content-package asset is not canonical Base64: ${path}`,
    );
  }
  return decoded;
}

function normalizeContentTreePath(value: string): string {
  if (
    value.length === 0 ||
    [...value].length > 512 ||
    value.includes("\\") ||
    value.includes("\0") ||
    isAbsolute(value) ||
    win32.isAbsolute(value)
  ) {
    throw new InvalidContentTreeError(`Invalid content-tree path: ${value}`);
  }
  const normalized = posix.normalize(value.normalize("NFC"));
  const segments = normalized.split("/");
  if (
    normalized === "." ||
    normalized.startsWith("../") ||
    Buffer.byteLength(normalized, "utf8") > 240 ||
    segments.length > 16 ||
    segments.some(
      (segment) =>
        segment.length === 0 ||
        segment === "." ||
        segment === ".." ||
        Buffer.byteLength(segment, "utf8") > 80 ||
        containsControlCharacter(segment),
    )
  ) {
    throw new InvalidContentTreeError(`Invalid content-tree path: ${value}`);
  }
  return normalized;
}

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
}

function normalizeLimits(
  input: Partial<ContentWorkspaceLimits> | undefined,
): ContentWorkspaceLimits {
  const limits = { ...defaultLimits, ...input };
  for (const [name, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError(`${name} must be a positive safe integer`);
    }
  }
  if (limits.maxFileBytes > limits.maxTotalBytes) {
    throw new TypeError("maxFileBytes must not exceed maxTotalBytes");
  }
  return limits;
}

async function writeStoredLocalMetadata(
  packageRoot: string,
  metadata: StoredLocalMetadata,
): Promise<void> {
  const temporaryPath = join(packageRoot, `.local-${randomUUID()}.tmp`);
  try {
    await writeDurableNewFile(temporaryPath, serialize(metadata));
    await rename(temporaryPath, join(packageRoot, localMetadataFileName));
  } catch (error: unknown) {
    await rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

function* serializeCurrentTree(
  files: readonly ContentTreeFile[],
  resolutionRevision?: string,
): Iterable<string> {
  // Encode one file at a time so staging never needs a second whole-tree string
  // or its UTF-8 buffer. Readers still see the same JSON envelope.
  yield '{"schemaVersion":1,"files":[';
  let separator = "";
  for (const file of files) {
    yield separator + JSON.stringify(file);
    separator = ",";
  }
  yield resolutionRevision === undefined
    ? "]}\n"
    : `],"resolutionRevision":${JSON.stringify(resolutionRevision)}}\n`;
}

async function writeDurableNewFile(
  path: string,
  contents: string | Iterable<string>,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const handle = await open(path, "wx", 0o600);
  try {
    await handle.writeFile(contents, "utf8");
  } finally {
    await handle.close();
  }
}

async function readJsonFile(
  path: string,
  missing: () => Error,
  invalidMessage: string,
): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error: unknown) {
    if (isNodeErrorCode(error, "ENOENT")) {
      throw missing();
    }
    throw new CurrentTreeContentLibraryError(invalidMessage, { cause: error });
  }
}

function isStoredLocalMetadata(value: unknown): value is StoredLocalMetadata {
  return (
    isPlainObject(value) &&
    Object.keys(value).length === 3 &&
    value.schemaVersion === 2 &&
    typeof value.localId === "string" &&
    localIdPattern.test(value.localId) &&
    typeof value.title === "string" &&
    validPackageTitle(value.title)
  );
}

const packageTitlePattern = new RegExp(
  `^[^\\r\\n]{1,${localDisplayNameLimit}}$`,
  "u",
);

function validPackageTitle(title: string): boolean {
  return packageTitlePattern.test(title);
}

function normalizePackageTitle(title: string): string {
  const normalized = title.trim();
  if (!validPackageTitle(normalized))
    throw new RuntimeRequestRejection(
      "A content-package title must contain 1 to 160 characters and no line breaks",
    );
  return normalized;
}

function isStoredCurrentTree(value: unknown): value is StoredCurrentTree {
  return (
    isPlainObject(value) &&
    Object.keys(value).every(
      (key) =>
        key === "schemaVersion" ||
        key === "files" ||
        key === "resolutionRevision",
    ) &&
    (value.resolutionRevision === undefined ||
      typeof value.resolutionRevision === "string") &&
    value.schemaVersion === 1 &&
    Array.isArray(value.files)
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function serialize(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const packageLeaseWaitMs = 10_000;

/**
 * Package leases held by this process, keyed by package root. A key is present
 * while its lease is held; its queue keeps waiters in arrival order, and a
 * release hands the lease straight to the first of them.
 */
const heldPackageLeases = new Map<
  string,
  {
    reading: boolean;
    queue: PackageLeaseWaiter[];
  }
>();

interface PackageLeaseWaiter {
  reading: boolean;
  grant(): void;
}

async function acquireInProcessPackageLease(
  packageRoot: string,
  wait: boolean,
  reading: boolean,
): Promise<void> {
  const held = heldPackageLeases.get(packageRoot);
  if (held === undefined) {
    heldPackageLeases.set(packageRoot, { reading, queue: [] });
    return;
  }
  // A projection read must finish before the next operation, but an active or
  // already queued writer remains a real conflict for a non-waiting caller.
  if (!wait && (!held.reading || held.queue.some((waiter) => !waiter.reading)))
    throw new CurrentTreeContentPackageBusyError();
  const queue = held.queue;
  await new Promise<void>((resolve, reject) => {
    const waiter: PackageLeaseWaiter = {
      reading,
      grant: () => {
        clearTimeout(timer);
        held.reading = reading;
        resolve();
      },
    };
    const timer = setTimeout(() => {
      const index = queue.indexOf(waiter);
      if (index === -1) return;
      queue.splice(index, 1);
      reject(new CurrentTreeContentPackageBusyError());
    }, packageLeaseWaitMs);
    queue.push(waiter);
  });
}

function releaseInProcessPackageLease(packageRoot: string): void {
  const held = heldPackageLeases.get(packageRoot);
  if (held === undefined) return;
  const next = held.queue.shift();
  if (next === undefined) heldPackageLeases.delete(packageRoot);
  else next.grant();
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error: unknown) {
    if (isNodeErrorCode(error, "ENOENT")) return false;
    throw error;
  }
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code
  );
}

function isAbortError(error: unknown): error is Error {
  return error instanceof Error && error.name === "AbortError";
}

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Reserve media IDs and short references against the ordinary document namespace. */
export function assertMediaDocumentIdentities(
  files: readonly ContentTreeFile[],
  media: readonly MediaAsset[],
): void {
  if (!media.length) return;
  const inspection = inspectContentPackageCurrentTree(
    files.filter((f) => !isManagedMediaFile(f.path)),
    { mediaAssets: media },
  );
  const conflict = inspection.worldDocumentSnapshot.diagnostics.find(
    (d) =>
      (d.code === "document_identity_duplicate" ||
        d.code === "document_short_ref_duplicate") &&
      ((d.logicalPath?.startsWith("media/") ?? false) ||
        media.some((a) => a.id === d.documentId || a.ref === d.targetShortRef)),
  );
  if (conflict) throw new InvalidContentTreeError(conflict.message);
  if (media.some((a) => a.ref.startsWith("dir-")))
    throw new InvalidContentTreeError(
      "The @dir- prefix is reserved for directory handles",
    );
}
