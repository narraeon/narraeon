import { validOptionalConnectionFingerprint } from "../model/ModelHost.ts";
import { isAppLocale } from "../../protocol/appPreferences.ts";
import {
  validPartialAuthoringResponse,
  type PartialAuthoringResponse,
} from "../model/AssistantPrefill.ts";
import { validLogicalMessages } from "../prompt/PromptCompilationCodec.ts";
import { upgradeLegacyEpochs } from "./LegacyWorldRevisionEpochUpgrade.ts";
import { isPackageFollowupControlPath } from "../content/PackageFollowups.ts";
import {
  validAuthoringRequests,
  type AuthoringRequestSnapshot,
} from "../authoring/AuthoringRequestSnapshot.ts";
import { createHash, randomUUID } from "node:crypto";
import { readGoogleHops, writeGoogleHop } from "../model/GoogleHopJournal.ts";
import {
  validOptionalChatGptPlanFingerprint,
  type GoogleHopEvidence,
} from "../model/ModelHost.ts";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import type { AppLocale } from "../../protocol/appPreferences.ts";
import { gameplayPath } from "../../protocol/gameplay.ts";
import type { ModelUsage } from "../../protocol/modelUsage.ts";
import { validGoogleInteractionsSteps } from "../model/ProviderExchangeState.ts";
import {
  hasDamagedGoogleSteps,
  withoutDamagedGoogleSteps,
} from "../authoring/DamagedGoogleContinuation.ts";
import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import { contentTreeFingerprint } from "../content/ContentTreeFingerprint.ts";
import type {
  ModelHostAppendItem,
  ModelHostBinding,
} from "../model/ModelHost.ts";
import {
  isPlayPresetBinding,
  type PlayPresetBinding,
} from "../play/FileNativePlayPresetStore.ts";
import type { PromptCompilation } from "../prompt/FileNativePromptCompiler.ts";
import type {
  SettingAuthoringAuthorization,
  SettingAuthoringDiff,
  SettingAuthoringToolResult,
} from "../setting/SettingAuthoringTransaction.ts";

export type WorldRevisionChangeSource = "manual" | "ai" | "rollback";

export interface StoredWorldRevisionChangeSet {
  changeSetId: string;
  source: WorldRevisionChangeSource;
  createdAt: number;
  changes: SettingAuthoringDiff[];
}

export interface StoredWorldRevisionApply {
  operationId: string;
  expectedRevision: string;
  /** `committed`：应用的 revision_apply 轮（含 state 与 control）已发布为端点。 */
  phase: "prepared" | "committed";
  committedHead: string | null;
}

export interface StoredWorldRevisionEpoch {
  schemaVersion: 1;
  epochId: string;
  worldId: string;
  lifecycle: "active" | "applying" | "applied" | "discarded";
  baseHead: string;
  baseControlFingerprint: string;
  baseFiles: ContentTreeFile[];
  files: ContentTreeFile[];
  revision: string;
  changes: StoredWorldRevisionChangeSet[];
  apply: StoredWorldRevisionApply | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export type StoredWorldRevisionModelItem =
  | Exclude<ModelHostAppendItem, { kind: "tool" }>
  | (Extract<ModelHostAppendItem, { kind: "tool" }> & {
      changes: SettingAuthoringDiff[];
      changeSetId: string | null;
    });

export interface StoredWorldRevisionToolResult extends SettingAuthoringToolResult {
  changeSetId: string | null;
}

export type StoredWorldRevisionPendingSettlement =
  | {
      phase: "response_confirmed";
      assistantItemIndex: number;
      epochId: string;
      beforeRevision: string;
    }
  | {
      phase: "publication_prepared";
      assistantItemIndex: number;
      epochId: string;
      beforeRevision: string;
      afterRevision: string;
      afterFiles: ContentTreeFile[];
      toolResults: StoredWorldRevisionToolResult[];
      authorization: SettingAuthoringAuthorization;
    };

export interface StoredWorldRevisionSession {
  /** Discovery-only marker; never saved or sent to a provider. */
  damagedContinuation?: true;
  schemaVersion: 1 | 2 | 3 | 4;
  editReceipts?: {
    requestId: string;
    messageId: string;
    message: string;
    filePolicy: "keep" | "revert";
  }[];
  partialResponse?: PartialAuthoringResponse;
  settlementConflict?: true;
  retryDispatch?: {
    requestId: string;
    exchange: number;
    modelItemCount: number;
    state: "dispatching" | "retryable" | "blocked";
  };
  requests?: AuthoringRequestSnapshot[];
  sessionId: string;
  worldId: string;
  worldTitle: string;
  epochId: string;
  locale: AppLocale;
  runStatus: "ready" | "running" | "paused" | "interrupted";
  createdAt: number;
  updatedAt: number;
  creationRequestId: string;
  bootstrap: PromptCompilation;
  modelBinding: ModelHostBinding;
  playPreset: PlayPresetBinding;
  modelItems: StoredWorldRevisionModelItem[];
  messages: {
    id: string;
    role: "user" | "assistant";
    text: string;
    createdAt: number;
  }[];
  usage: ModelUsage;
  exchange: number;
  toolCalls: number;
  activeRequestId: string | null;
  completedRequestIds: string[];
  lastFailure: string | null;
  googleOutcomeUnknown?: boolean;
  authorization: SettingAuthoringAuthorization | null;
  pendingSettlement: StoredWorldRevisionPendingSettlement | null;
}

const uuidV4Pattern =
  "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const epochIdPattern = new RegExp(`^revision-${uuidV4Pattern}$`, "u");
const sessionIdPattern = new RegExp(`^world-session-${uuidV4Pattern}$`, "u");
const changeSetIdPattern = new RegExp(`^change-set:${uuidV4Pattern}$`, "u");
const fingerprintPattern = /^sha256:[0-9a-f]{64}$/u;
const treeRevisionPattern = /^[0-9a-f]{64}$/u;
const epochName = new RegExp(`^revision-${uuidV4Pattern}\\.json$`, "u");
const sessionName = new RegExp(`^world-session-${uuidV4Pattern}\\.json$`, "u");

/**
 * A world holds an apply that v0.7.4 interrupted after its state commit but
 * before control was published. Current code cannot finish it without replaying
 * the operation, so the world must be opened once with v0.7.4.
 */
export class UnsupportedLegacyWorldRevisionError extends Error {
  readonly code = "unsupported_legacy_world_revision";

  constructor(worldId: string) {
    super(
      `World ${worldId} has a world-revision apply interrupted by v0.7.4; open it once with v0.7.4 to finish the apply`,
    );
    this.name = "UnsupportedLegacyWorldRevisionError";
  }
}

/** File-native persistence for revision worktrees and their conversations. */
export class FileNativeWorldRevisionStore {
  readonly #epochsRoot: string;
  readonly #sessionsRoot: string;
  #mutationTail: Promise<void> = Promise.resolve();
  /** Epoch ID → world ID for v0.7.4 epochs that cannot be upgraded here. */
  #legacyUpgrade: Promise<Map<string, string>> | null = null;

  constructor(dataRoot: string) {
    const root = join(resolve(dataRoot), "world-revisions");
    this.#epochsRoot = join(root, "epochs");
    this.#sessionsRoot = join(root, "sessions");
  }

  get sessionScope(): string {
    return this.#sessionsRoot;
  }

  createEpochId(): string {
    return `revision-${randomUUID()}`;
  }

  createSessionId(): string {
    return `world-session-${randomUUID()}`;
  }

  recordGoogleHop(
    sessionId: string,
    requestId: string,
    hop: GoogleHopEvidence,
  ): Promise<void> {
    assertSessionId(sessionId);
    return writeGoogleHop(
      join(this.#sessionsRoot, ".google-hops", sessionId),
      requestId,
      hop,
      () =>
        stat(this.#sessionPath(sessionId)).then(
          () => true,
          () => false,
        ),
    );
  }

  createChangeSetId(): string {
    return `change-set:${randomUUID()}`;
  }

  readEpoch(epochId: string): Promise<StoredWorldRevisionEpoch> {
    return this.#afterMutations(async () => {
      const blocked = (await this.#upgradeLegacyEpochs()).get(epochId);
      if (blocked !== undefined)
        throw new UnsupportedLegacyWorldRevisionError(blocked);
      return this.#readEpoch(epochId);
    });
  }

  async readEpochIfPresent(
    epochId: string,
  ): Promise<StoredWorldRevisionEpoch | null> {
    try {
      return await this.readEpoch(epochId);
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === "ENOENT") return null;
      throw error;
    }
  }

  saveEpoch(epoch: StoredWorldRevisionEpoch): Promise<void> {
    return this.#mutate(async () => {
      validateEpoch(epoch);
      await publishJson(this.#epochPath(epoch.epochId), epoch);
    });
  }

  async listEpochs(worldId: string): Promise<StoredWorldRevisionEpoch[]> {
    return this.#afterMutations(async () => {
      if ([...(await this.#upgradeLegacyEpochs()).values()].includes(worldId))
        throw new UnsupportedLegacyWorldRevisionError(worldId);
      const epochs: StoredWorldRevisionEpoch[] = [];
      for (const epochId of await epochIds(this.#epochsRoot)) {
        // Only this world's epochs are validated, so a damaged epoch elsewhere does not fail it.
        const value = JSON.parse(
          await readFile(this.#epochPath(epochId), "utf8"),
        ) as unknown;
        if (!isRecord(value) || value.worldId !== worldId) continue;
        epochs.push(epochFromValue(epochId, value));
      }
      return epochs.sort(compareUpdated);
    });
  }

  readSession(sessionId: string): Promise<StoredWorldRevisionSession> {
    return this.#afterMutations(async () => {
      try {
        const session = await this.#readSession(sessionId);
        if (
          hasDamagedGoogleSteps(session) &&
          (await this.#damagedSession(sessionId))
        )
          throw new Error(
            "The historical conversation has damaged Google continuation; start a fresh model context",
          );
        return session;
      } catch (error) {
        if (await this.#damagedSession(sessionId))
          throw new Error(
            "The historical conversation has damaged Google continuation; start a fresh model context",
            { cause: error },
          );
        throw error;
      }
    });
  }

  saveSession(session: StoredWorldRevisionSession): Promise<void> {
    return this.#mutate(async () => {
      validateSession(session);
      const path = this.#sessionPath(session.sessionId);
      {
        const source = await readFile(path).catch((error: unknown) => {
          if (isNodeError(error) && error.code === "ENOENT") return null;
          throw error;
        });
        if (source !== null) {
          const old = validateSession(
            JSON.parse(source.toString("utf8")) as unknown,
          );
          if (old.schemaVersion > session.schemaVersion)
            throw new Error(
              "Cannot downgrade a migrated world-revision session",
            );
          if (
            old.schemaVersion <= 2 ||
            old.schemaVersion !== session.schemaVersion
          ) {
            const backup = join(
              this.#sessionsRoot,
              ".legacy",
              old.schemaVersion <= 2
                ? `${session.sessionId}.json`
                : `${session.sessionId}.schema-v${old.schemaVersion}.json`,
            );
            // Session saves are serialized in the single Runtime. Publish the
            // complete backup atomically and keep any previously published copy.
            const existingBackup = await lstat(backup).catch(
              (error: unknown) => {
                if (isNodeError(error) && error.code === "ENOENT") return null;
                throw error;
              },
            );
            if (existingBackup === null) await publishFile(backup, source);
            else if (!(await readFile(backup)).equals(source))
              throw new Error(
                "World-revision legacy source backup does not match the original bytes",
              );
            if (session.schemaVersion <= 2) session.schemaVersion = 3;
            validateSession(session);
          }
        }
      }
      await publishJson(path, session);
    });
  }

  async prepareEdit(input: {
    beforeRevision: string;
    epoch: StoredWorldRevisionEpoch;
    session: StoredWorldRevisionSession;
  }): Promise<void> {
    validateEpoch(input.epoch);
    validateSession(input.session);
    if (
      input.epoch.worldId !== input.session.worldId ||
      input.epoch.epochId !== input.session.epochId ||
      !treeRevisionPattern.test(input.beforeRevision)
    )
      throw new Error("Invalid world-revision edit intent");
    await publishJson(this.#editPath(input.epoch.epochId), input);
  }

  async readEdit(epochId: string): Promise<{
    beforeRevision: string;
    epoch: StoredWorldRevisionEpoch;
    session: StoredWorldRevisionSession;
  } | null> {
    let value: unknown;
    try {
      value = JSON.parse(
        await readFile(this.#editPath(epochId), "utf8"),
      ) as unknown;
    } catch (error) {
      if (isNodeError(error) && error.code === "ENOENT") return null;
      throw error;
    }
    if (
      !isRecord(value) ||
      !hasExactKeys(value, ["beforeRevision", "epoch", "session"]) ||
      typeof value.beforeRevision !== "string" ||
      !treeRevisionPattern.test(value.beforeRevision)
    )
      throw new Error("Invalid world-revision edit intent");
    const epoch = validateEpoch(value.epoch);
    const session = validateSession(value.session);
    if (
      epoch.epochId !== epochId ||
      epoch.worldId !== session.worldId ||
      epoch.epochId !== session.epochId ||
      epoch.lifecycle !== "active"
    )
      throw new Error("Invalid world-revision edit identity");
    return { beforeRevision: value.beforeRevision, epoch, session };
  }

  async removeEdit(epochId: string): Promise<void> {
    await rm(this.#editPath(epochId), { force: true });
  }

  #editPath(epochId: string): string {
    assertEpochId(epochId);
    return join(this.#epochsRoot, `.edit-${epochId}.json`);
  }

  async listSessions(worldId: string): Promise<StoredWorldRevisionSession[]> {
    return this.#afterMutations(async () => {
      const entries = await readdir(this.#sessionsRoot, {
        withFileTypes: true,
      }).catch((error: unknown) => {
        if (isNodeError(error) && error.code === "ENOENT") return [];
        throw error;
      });
      const sessions: StoredWorldRevisionSession[] = [];
      for (const entry of entries) {
        if (!entry.isFile() || !sessionName.test(entry.name)) continue;
        const sessionId = entry.name.slice(0, -5);
        let session: StoredWorldRevisionSession;
        try {
          session = await this.#readSession(sessionId);
          if (hasDamagedGoogleSteps(session))
            session = (await this.#damagedSession(sessionId)) ?? session;
        } catch (error) {
          const damaged = await this.#damagedSession(sessionId);
          if (damaged === null) throw error;
          session = damaged;
        }
        if (session.worldId === worldId) sessions.push(session);
      }
      return sessions.sort(compareUpdated);
    });
  }

  async findByCreationRequest(
    worldId: string,
    requestId: string,
  ): Promise<StoredWorldRevisionSession | null> {
    const match = (await this.listSessions(worldId)).find(
      ({ creationRequestId }) => creationRequestId === requestId,
    );
    if (match?.damagedContinuation)
      throw new Error(
        "The historical conversation has damaged Google continuation; start a fresh model context with a new request ID",
      );
    return match ?? null;
  }

  deleteSession(worldId: string, sessionId: string): Promise<void> {
    return this.#mutate(async () => {
      const session = await this.#readSession(sessionId);
      if (session.worldId !== worldId)
        throw new Error("World-revision conversation belongs to another world");
      await rm(this.#sessionPath(sessionId));
      await rm(join(this.#sessionsRoot, ".google-hops", sessionId), {
        recursive: true,
        force: true,
      });
    });
  }

  async #readEpoch(epochId: string): Promise<StoredWorldRevisionEpoch> {
    assertEpochId(epochId);
    const value = JSON.parse(
      await readFile(this.#epochPath(epochId), "utf8"),
    ) as unknown;
    return epochFromValue(epochId, value);
  }

  /**
   * Runs once per store before its first epoch read or list, and is shared
   * after that. Every v0.7.4 epoch is upgraded in place; others are untouched.
   */
  #upgradeLegacyEpochs(): Promise<Map<string, string>> {
    this.#legacyUpgrade ??= this.#mutate(async () =>
      upgradeLegacyEpochs({
        epochsRoot: this.#epochsRoot,
        epochIds: await epochIds(this.#epochsRoot),
        validate: validateEpoch,
        publish: publishJson,
      }),
    ).catch((error: unknown) => {
      this.#legacyUpgrade = null;
      throw error;
    });
    return this.#legacyUpgrade;
  }

  async #readSession(sessionId: string): Promise<StoredWorldRevisionSession> {
    assertSessionId(sessionId);
    const value = JSON.parse(
      await readFile(this.#sessionPath(sessionId), "utf8"),
    ) as unknown;
    const session = validateSession(value);
    if (session.sessionId !== sessionId)
      throw new Error(
        "World-revision conversation identity does not match its file",
      );
    for (const request of session.requests ?? []) {
      if (request.wireRequest !== undefined)
        request.wireRequest = await readGoogleHops(
          join(this.#sessionsRoot, ".google-hops", sessionId),
          request.requestId,
          request.wireRequest,
        );
      for (const attempt of request.retryAttempts ?? [])
        if (attempt.wireRequest !== undefined)
          attempt.wireRequest = await readGoogleHops(
            join(this.#sessionsRoot, ".google-hops", sessionId),
            attempt.requestId,
            attempt.wireRequest,
          );
    }
    return session;
  }

  async #damagedSession(
    sessionId: string,
  ): Promise<StoredWorldRevisionSession | null> {
    const raw: unknown = JSON.parse(
      await readFile(this.#sessionPath(sessionId), "utf8"),
    );
    const copy = withoutDamagedGoogleSteps(raw);
    if (copy === null) {
      if (hasDamagedGoogleSteps(raw))
        throw new Error(
          "Cannot safely identify the damaged historical conversation; settlement or identity is unverified",
        );
      return null;
    }
    const session = validateSession(copy);
    if (
      session.sessionId !== sessionId ||
      session.requests?.[0]?.requestId !== session.creationRequestId ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(session.creationRequestId)
    )
      throw new Error(
        "Cannot safely identify the damaged historical conversation; its creation identity is unverified",
      );
    const epoch = await this.#readEpoch(session.epochId);
    if (epoch.worldId !== session.worldId)
      throw new Error(
        "Cannot safely identify the damaged historical conversation; its world is inconsistent",
      );
    return {
      ...session,
      damagedContinuation: true,
      runStatus: "interrupted",
      lastFailure:
        "Google continuation is damaged; start a fresh model context.",
    };
  }

  async #afterMutations<T>(read: () => Promise<T>): Promise<T> {
    await this.#mutationTail;
    return read();
  }

  async #mutate<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.#mutationTail;
    let release: () => void = () => undefined;
    this.#mutationTail = new Promise<void>((resolveMutation) => {
      release = resolveMutation;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  #epochPath(epochId: string): string {
    assertEpochId(epochId);
    return join(this.#epochsRoot, `${epochId}.json`);
  }

  #sessionPath(sessionId: string): string {
    assertSessionId(sessionId);
    return join(this.#sessionsRoot, `${sessionId}.json`);
  }
}

async function epochIds(epochsRoot: string): Promise<string[]> {
  const entries = await readdir(epochsRoot, { withFileTypes: true }).catch(
    (error: unknown) => {
      if (isNodeError(error) && error.code === "ENOENT") return [];
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isFile() && epochName.test(entry.name))
    .map((entry) => entry.name.slice(0, -5));
}

function epochFromValue(
  epochId: string,
  value: unknown,
): StoredWorldRevisionEpoch {
  const epoch = validateEpoch(value);
  if (epoch.epochId !== epochId)
    throw new Error("World-revision epoch identity does not match its file");
  return epoch;
}

function validateEpoch(value: unknown): StoredWorldRevisionEpoch {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "schemaVersion",
      "epochId",
      "worldId",
      "lifecycle",
      "baseHead",
      "baseControlFingerprint",
      "baseFiles",
      "files",
      "revision",
      "changes",
      "apply",
      "createdAt",
      "updatedAt",
      "finishedAt",
    ]) ||
    value.schemaVersion !== 1 ||
    typeof value.epochId !== "string" ||
    !nonEmptyString(value.worldId) ||
    !["active", "applying", "applied", "discarded"].includes(
      String(value.lifecycle),
    ) ||
    !nonEmptyString(value.baseHead) ||
    typeof value.baseControlFingerprint !== "string" ||
    !fingerprintPattern.test(value.baseControlFingerprint) ||
    !validFiles(value.baseFiles) ||
    revisionControlFingerprint(value.baseFiles) !==
      value.baseControlFingerprint ||
    !validFiles(value.files) ||
    typeof value.revision !== "string" ||
    !treeRevisionPattern.test(value.revision) ||
    contentTreeFingerprint(value.files) !== value.revision ||
    !Array.isArray(value.changes) ||
    !value.changes.every(validChangeSet) ||
    new Set(
      value.changes.flatMap((change) =>
        isRecord(change) && typeof change.changeSetId === "string"
          ? [change.changeSetId]
          : [],
      ),
    ).size !== value.changes.length ||
    !validApply(value.apply) ||
    !finite(value.createdAt) ||
    !finite(value.updatedAt) ||
    value.updatedAt < value.createdAt ||
    (value.finishedAt !== null &&
      (!finite(value.finishedAt) || value.finishedAt < value.createdAt)) ||
    !validEpochLifecycle(value)
  )
    throw new Error("World-revision epoch does not match its durable schema");
  assertEpochId(value.epochId);
  return structuredClone(value) as unknown as StoredWorldRevisionEpoch;
}

function validateSession(value: unknown): StoredWorldRevisionSession {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      [
        "schemaVersion",
        "sessionId",
        "worldId",
        "worldTitle",
        "epochId",
        "locale",
        "runStatus",
        "createdAt",
        "updatedAt",
        "creationRequestId",
        "bootstrap",
        "modelBinding",
        "playPreset",
        "modelItems",
        "messages",
        "usage",
        "exchange",
        "toolCalls",
        "activeRequestId",
        "completedRequestIds",
        "lastFailure",
        "authorization",
        "pendingSettlement",
      ],
      [
        "requests",
        "googleOutcomeUnknown",
        "partialResponse",
        "settlementConflict",
        ...(value.schemaVersion === 3 || value.schemaVersion === 4
          ? ["retryDispatch", "editReceipts"]
          : []),
      ],
    ) ||
    (value.schemaVersion !== 1 &&
      value.schemaVersion !== 2 &&
      value.schemaVersion !== 3 &&
      value.schemaVersion !== 4) ||
    (value.editReceipts !== undefined &&
      !validEditReceipts(value.editReceipts)) ||
    (value.settlementConflict !== undefined &&
      value.settlementConflict !== true) ||
    (value.partialResponse !== undefined &&
      (!Array.isArray(value.modelItems) ||
        !validPartialAuthoringResponse(
          value.partialResponse,
          value.modelItems.length,
          value.modelItems,
        ))) ||
    (value.retryDispatch !== undefined &&
      (!isRecord(value.retryDispatch) ||
        !hasExactKeys(value.retryDispatch, [
          "requestId",
          "exchange",
          "modelItemCount",
          "state",
        ]) ||
        !nonEmptyString(value.retryDispatch.requestId) ||
        !count(value.retryDispatch.exchange) ||
        !count(value.retryDispatch.modelItemCount) ||
        !Array.isArray(value.requests) ||
        !isRecord(value.requests.at(-1)) ||
        (value.requests.at(-1) as Record<string, unknown>).requestId !==
          value.retryDispatch.requestId ||
        (value.runStatus !== "running" && value.runStatus !== "interrupted") ||
        (value.schemaVersion === 3 &&
          value.retryDispatch.state === "retryable" &&
          (!isRecord(value.modelBinding) ||
            value.modelBinding.provider === "google_interactions")) ||
        value.pendingSettlement !== null ||
        !count(value.exchange) ||
        (value.retryDispatch.exchange !== value.exchange &&
          value.retryDispatch.exchange !== value.exchange + 1) ||
        value.retryDispatch.modelItemCount !==
          (Array.isArray(value.modelItems) ? value.modelItems.length : -1) ||
        !["dispatching", "retryable", "blocked"].includes(
          String(value.retryDispatch.state),
        ))) ||
    (value.schemaVersion === 1
      ? value.requests !== undefined
      : value.schemaVersion >= 3 && value.requests === undefined
        ? value.retryDispatch !== undefined
        : !validAuthoringRequests(value.requests, validPromptCompilation, {
            modelItems: value.modelItems,
            activeRequestId: value.activeRequestId,
            completedRequestIds: value.completedRequestIds,
            extended: value.schemaVersion === 4,
          })) ||
    typeof value.sessionId !== "string" ||
    !nonEmptyString(value.worldId) ||
    typeof value.worldTitle !== "string" ||
    value.worldTitle.trim().length === 0 ||
    /[\r\n\0]/u.test(value.worldTitle) ||
    typeof value.epochId !== "string" ||
    (value.locale !== "en" && value.locale !== "zh-CN") ||
    !["ready", "running", "paused", "interrupted"].includes(
      String(value.runStatus),
    ) ||
    !finite(value.createdAt) ||
    !finite(value.updatedAt) ||
    value.updatedAt < value.createdAt ||
    !nonEmptyString(value.creationRequestId) ||
    !validPromptCompilation(value.bootstrap) ||
    !validModelBinding(value.modelBinding) ||
    !isPlayPresetBinding(value.playPreset) ||
    !Array.isArray(value.modelItems) ||
    !value.modelItems.every(validModelItem) ||
    !Array.isArray(value.messages) ||
    !value.messages.every(validMessage) ||
    !validModelUsage(value.usage) ||
    !count(value.exchange) ||
    !count(value.toolCalls) ||
    (value.activeRequestId !== null &&
      typeof value.activeRequestId !== "string") ||
    (value.runStatus === "running") !== (value.activeRequestId !== null) ||
    !Array.isArray(value.completedRequestIds) ||
    !value.completedRequestIds.every((item) => typeof item === "string") ||
    (value.lastFailure !== null && typeof value.lastFailure !== "string") ||
    (value.googleOutcomeUnknown !== undefined &&
      (typeof value.googleOutcomeUnknown !== "boolean" ||
        !isRecord(value.modelBinding) ||
        value.modelBinding.provider !== "google_interactions")) ||
    !validAuthorization(value.authorization) ||
    !validPendingSettlement(value.pendingSettlement) ||
    !validPendingForSession(
      value.pendingSettlement,
      value.epochId,
      value.runStatus,
    ) ||
    !validPendingAssistant(value.pendingSettlement, value.modelItems)
  )
    throw new Error(
      "World-revision conversation does not match its durable schema",
    );
  assertSessionId(value.sessionId);
  assertEpochId(value.epochId);
  return structuredClone(value) as unknown as StoredWorldRevisionSession;
}

function validEditReceipts(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((entry: unknown) => {
    if (
      !isRecord(entry) ||
      !hasExactKeys(entry, [
        "requestId",
        "messageId",
        "message",
        "filePolicy",
      ]) ||
      typeof entry.requestId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/u.test(entry.requestId) ||
      ids.has(entry.requestId) ||
      !nonEmptyString(entry.messageId) ||
      typeof entry.message !== "string" ||
      entry.message.trim().length === 0 ||
      entry.message.length > 64 * 1024 ||
      (entry.filePolicy !== "keep" && entry.filePolicy !== "revert")
    )
      return false;
    ids.add(entry.requestId);
    return true;
  });
}

function validFiles(value: unknown): value is ContentTreeFile[] {
  if (!Array.isArray(value)) return false;
  const paths = new Set<string>();
  for (const file of value) {
    if (
      !isRecord(file) ||
      !hasExactKeys(file, ["path", "contents"], ["encoding"]) ||
      typeof file.path !== "string" ||
      !validRevisionPath(file.path) ||
      typeof file.contents !== "string" ||
      file.encoding !== undefined
    )
      return false;
    const portablePath = file.path.normalize("NFC").toLocaleLowerCase("en-US");
    if (paths.has(portablePath)) return false;
    paths.add(portablePath);
  }
  return true;
}

function validChangeSet(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["changeSetId", "source", "createdAt", "changes"]) &&
    typeof value.changeSetId === "string" &&
    changeSetIdPattern.test(value.changeSetId) &&
    (value.source === "manual" ||
      value.source === "ai" ||
      value.source === "rollback") &&
    finite(value.createdAt) &&
    Array.isArray(value.changes) &&
    value.changes.length > 0 &&
    value.changes.every(validDiff)
  );
}

function validApply(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      hasExactKeys(value, [
        "operationId",
        "expectedRevision",
        "phase",
        "committedHead",
      ]) &&
      nonEmptyString(value.operationId) &&
      typeof value.expectedRevision === "string" &&
      treeRevisionPattern.test(value.expectedRevision) &&
      (value.phase === "prepared" || value.phase === "committed") &&
      (value.phase === "prepared"
        ? value.committedHead === null
        : nonEmptyString(value.committedHead)))
  );
}

function validEpochLifecycle(value: Record<string, unknown>): boolean {
  if (value.lifecycle === "active")
    return value.apply === null && value.finishedAt === null;
  if (value.lifecycle === "applying")
    return (
      value.apply !== null &&
      value.finishedAt === null &&
      isRecord(value.apply) &&
      value.apply.expectedRevision === value.revision
    );
  if (value.lifecycle === "applied")
    return (
      isRecord(value.apply) &&
      value.apply.phase === "committed" &&
      value.apply.expectedRevision === value.revision &&
      value.finishedAt !== null
    );
  return (
    value.lifecycle === "discarded" &&
    value.apply === null &&
    value.finishedAt !== null
  );
}

function validDiff(value: unknown): boolean {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["path", "kind", "before", "after"]) ||
    typeof value.path !== "string" ||
    !validRevisionPath(value.path) ||
    (value.before !== null && typeof value.before !== "string") ||
    (value.after !== null && typeof value.after !== "string")
  )
    return false;
  if (value.kind === "create")
    return value.before === null && typeof value.after === "string";
  if (value.kind === "delete")
    return typeof value.before === "string" && value.after === null;
  return (
    value.kind === "modify" &&
    typeof value.before === "string" &&
    typeof value.after === "string" &&
    value.before !== value.after
  );
}

function validMessage(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["id", "role", "text", "createdAt"]) &&
    nonEmptyString(value.id) &&
    (value.role === "user" || value.role === "assistant") &&
    typeof value.text === "string" &&
    finite(value.createdAt)
  );
}

function validModelItem(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (value.kind === "runtime_notice")
    return (
      hasExactKeys(value, ["kind", "notice", "text"]) &&
      value.notice === "response_correction" &&
      typeof value.text === "string"
    );
  if (value.kind === "prompt_delta")
    return (
      hasExactKeys(value, ["kind", "logicalMessages"]) &&
      validLogicalMessages(value.logicalMessages)
    );
  if (value.kind === "player" || value.kind === "user")
    return (
      hasExactKeys(value, ["kind", "text"]) && typeof value.text === "string"
    );
  if (value.kind === "assistant")
    return (
      hasExactKeys(
        value,
        ["kind", "text", "providerState", "toolCalls"],
        ["reasoningContent"],
      ) &&
      typeof value.text === "string" &&
      (value.reasoningContent === undefined ||
        typeof value.reasoningContent === "string") &&
      validProviderState(value.providerState, value.text) &&
      Array.isArray(value.toolCalls) &&
      value.toolCalls.every(validModelToolCall)
    );
  return (
    value.kind === "tool" &&
    hasExactKeys(
      value,
      ["kind", "toolCallId", "markdown", "changes", "changeSetId"],
      ["isError"],
    ) &&
    nonEmptyString(value.toolCallId) &&
    typeof value.markdown === "string" &&
    (value.isError === undefined || typeof value.isError === "boolean") &&
    Array.isArray(value.changes) &&
    value.changes.every(validDiff) &&
    (value.changeSetId === null ||
      (typeof value.changeSetId === "string" &&
        changeSetIdPattern.test(value.changeSetId))) &&
    (value.isError === true
      ? value.changes.length === 0 && value.changeSetId === null
      : value.changes.length === 0
        ? value.changeSetId === null
        : typeof value.changeSetId === "string")
  );
}

function validModelToolCall(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["id", "name", "arguments"]) &&
    nonEmptyString(value.id) &&
    nonEmptyString(value.name)
  );
}

function validProviderState(state: unknown, text: string): boolean {
  if (!isRecord(state)) return false;
  const { continuedPrefixLength, continuedPrefixInstruction, ...value } = state;
  if (
    continuedPrefixInstruction !== undefined &&
    (typeof continuedPrefixInstruction !== "string" ||
      continuedPrefixLength === undefined)
  )
    return false;
  if (
    continuedPrefixLength !== undefined &&
    (typeof continuedPrefixLength !== "number" ||
      !Number.isSafeInteger(continuedPrefixLength) ||
      continuedPrefixLength <= 0 ||
      continuedPrefixLength > text.length)
  )
    return false;
  if (value.protocol === "google_interactions")
    return (
      hasExactKeys(value, ["protocol", "steps"]) &&
      validGoogleInteractionsSteps(value.steps)
    );
  if (value.protocol === "chat_completions")
    return hasExactKeys(value, ["protocol", "assistantMessage"]);
  if (value.protocol === "openai_responses")
    return (
      hasExactKeys(value, ["protocol", "output"], ["responseId"]) &&
      Array.isArray(value.output) &&
      (value.responseId === undefined || typeof value.responseId === "string")
    );
  return (
    value.protocol === "anthropic_messages" &&
    hasExactKeys(
      value,
      ["protocol", "content"],
      ["responseId", "model", "stopReason"],
    ) &&
    Array.isArray(value.content) &&
    (value.responseId === undefined || typeof value.responseId === "string") &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.stopReason === undefined ||
      value.stopReason === null ||
      typeof value.stopReason === "string")
  );
}

function validPromptCompilation(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(
      value,
      [
        "logicalMessages",
        "provider",
        "tools",
        "toolUniverse",
        "toolStrategy",
        "coverage",
        "budget",
        "cache",
      ],
      ["locale"],
    ) &&
    (value.locale === undefined || isAppLocale(value.locale)) &&
    validLogicalMessages(value.logicalMessages) &&
    isRecord(value.provider) &&
    validToolDefinitions(value.tools) &&
    validToolDefinitions(value.toolUniverse) &&
    (value.toolStrategy === "native_allowed_subset" ||
      value.toolStrategy === "runtime_gate") &&
    Array.isArray(value.coverage) &&
    isRecord(value.budget) &&
    isRecord(value.cache)
  );
}

function validToolDefinitions(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (tool) =>
        isRecord(tool) &&
        hasExactKeys(tool, ["name", "description", "inputSchema"]) &&
        nonEmptyString(tool.name) &&
        typeof tool.description === "string" &&
        isRecord(tool.inputSchema),
    )
  );
}

function validModelBinding(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(
      value,
      [
        "provider",
        "endpointFingerprint",
        "modelId",
        "contextWindowTokens",
        "maxOutputTokens",
        "protocolConfigFingerprint",
      ],
      [
        "cacheStrategy",
        "chatgptPlanAccountFingerprint",
        "connectionFingerprint",
      ],
    ) &&
    (value.provider === "chat_completions" ||
      value.provider === "openai_responses" ||
      value.provider === "anthropic_messages" ||
      value.provider === "google_interactions") &&
    typeof value.endpointFingerprint === "string" &&
    typeof value.modelId === "string" &&
    count(value.contextWindowTokens) &&
    count(value.maxOutputTokens) &&
    typeof value.protocolConfigFingerprint === "string" &&
    validOptionalChatGptPlanFingerprint(value) &&
    validOptionalConnectionFingerprint(value) &&
    (value.cacheStrategy === undefined ||
      value.cacheStrategy === "explicit_anthropic_blocks" ||
      value.cacheStrategy === "explicit_cliproxyapi_message" ||
      value.cacheStrategy === "provider_managed")
  );
}

function validModelUsage(value: unknown): boolean {
  const fields = [
    "inputTokens",
    "uncachedInputTokens",
    "cacheReadTokens",
    "cacheWriteTokens",
    "reasoningTokens",
    "outputTokens",
    "totalTokens",
  ];
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      [...fields, "provenance"],
      ["providerRaw", "accounting"],
    ) ||
    (value.providerRaw !== undefined && !isRecord(value.providerRaw)) ||
    (value.accounting !== undefined &&
      value.accounting !== "google_interactions") ||
    !fields.every((field) => value[field] === null || count(value[field])) ||
    !isRecord(value.provenance) ||
    !hasExactKeys(value.provenance, fields)
  )
    return false;
  return fields.every((field) =>
    ["provider", "unavailable", "derived_provider_fields"].includes(
      String((value.provenance as Record<string, unknown>)[field]),
    ),
  );
}

function validAuthorization(value: unknown): boolean {
  return (
    value === null ||
    (isRecord(value) &&
      hasExactKeys(value, [
        "revision",
        "readWorldDocumentIds",
        "readableDamagedWorldPaths",
        "readOpaquePaths",
      ]) &&
      typeof value.revision === "string" &&
      treeRevisionPattern.test(value.revision) &&
      validStringArray(value.readWorldDocumentIds) &&
      validStringArray(value.readableDamagedWorldPaths) &&
      validStringArray(value.readOpaquePaths))
  );
}

function validPendingSettlement(value: unknown): boolean {
  if (value === null) return true;
  if (
    !isRecord(value) ||
    !count(value.assistantItemIndex) ||
    typeof value.epochId !== "string" ||
    !epochIdPattern.test(value.epochId) ||
    typeof value.beforeRevision !== "string" ||
    !treeRevisionPattern.test(value.beforeRevision)
  )
    return false;
  if (value.phase === "response_confirmed")
    return hasExactKeys(value, [
      "phase",
      "assistantItemIndex",
      "epochId",
      "beforeRevision",
    ]);
  return (
    value.phase === "publication_prepared" &&
    hasExactKeys(value, [
      "phase",
      "assistantItemIndex",
      "epochId",
      "beforeRevision",
      "afterRevision",
      "afterFiles",
      "toolResults",
      "authorization",
    ]) &&
    typeof value.afterRevision === "string" &&
    treeRevisionPattern.test(value.afterRevision) &&
    validFiles(value.afterFiles) &&
    contentTreeFingerprint(value.afterFiles) === value.afterRevision &&
    Array.isArray(value.toolResults) &&
    value.toolResults.every(validToolResult) &&
    validAuthorization(value.authorization) &&
    isRecord(value.authorization) &&
    value.authorization.revision === value.afterRevision
  );
}

function validPendingForSession(
  pending: unknown,
  epochId: string,
  runStatus: unknown,
): boolean {
  return (
    pending === null ||
    (isRecord(pending) &&
      (runStatus === "running" || runStatus === "interrupted") &&
      pending.epochId === epochId)
  );
}

function validToolResult(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasExactKeys(value, [
      "toolCallId",
      "markdown",
      "isError",
      "changes",
      "changeSetId",
    ]) &&
    nonEmptyString(value.toolCallId) &&
    typeof value.markdown === "string" &&
    typeof value.isError === "boolean" &&
    Array.isArray(value.changes) &&
    value.changes.every(validDiff) &&
    (value.changeSetId === null ||
      (typeof value.changeSetId === "string" &&
        changeSetIdPattern.test(value.changeSetId))) &&
    (value.isError
      ? value.changes.length === 0 && value.changeSetId === null
      : value.changes.length === 0
        ? value.changeSetId === null
        : typeof value.changeSetId === "string")
  );
}

function validPendingAssistant(pending: unknown, items: unknown[]): boolean {
  if (pending === null || !isRecord(pending)) return true;
  const index = pending.assistantItemIndex;
  if (!count(index)) return false;
  const assistant = items[index];
  return (
    isRecord(assistant) &&
    assistant.kind === "assistant" &&
    Array.isArray(assistant.toolCalls) &&
    assistant.toolCalls.length > 0
  );
}

function validStringArray(value: unknown): boolean {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function validRevisionPath(path: string): boolean {
  const safe =
    path.length > 0 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path
      .split("/")
      .every(
        (segment) => segment.length > 0 && segment !== "." && segment !== "..",
      );
  return (
    safe &&
    (isPackageFollowupControlPath(path) ||
      /^state\/.+\.(?:ya?ml|md)$/u.test(path) ||
      path === gameplayPath ||
      path === "control/frame.yaml" ||
      path === "control/player-views.yaml" ||
      /^control\/blocks\/.+\.md$/u.test(path))
  );
}

function revisionControlFingerprint(files: readonly ContentTreeFile[]): string {
  const hash = createHash("sha256");
  for (const file of files
    .filter(({ path }) => path.startsWith("control/"))
    .map((file) => ({ ...file, path: file.path.slice("control/".length) }))
    .sort((left, right) => left.path.localeCompare(right.path)))
    hash.update(file.path).update("\0").update(file.contents).update("\0");
  return `sha256:${hash.digest("hex")}`;
}

function compareUpdated(
  left: { updatedAt: number; createdAt: number },
  right: { updatedAt: number; createdAt: number },
): number {
  return right.updatedAt - left.updatedAt || right.createdAt - left.createdAt;
}

function assertEpochId(value: string): void {
  if (!epochIdPattern.test(value))
    throw new Error("Invalid world-revision epoch ID");
}

function assertSessionId(value: string): void {
  if (!sessionIdPattern.test(value))
    throw new Error("Invalid world-revision conversation ID");
}

async function publishJson(path: string, value: unknown): Promise<void> {
  await publishFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function publishFile(
  path: string,
  contents: string | Buffer,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(contents);
    } finally {
      await handle.close();
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

function count(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !value.includes("\0");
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

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}
