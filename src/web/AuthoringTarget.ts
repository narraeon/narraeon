import type { PlayRequestContext } from "../protocol/playRequestContext.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../protocol/conversationObservation.ts";
import type {
  ContentTreeFile,
  V1Request,
  V1AuthoringRequestPreview,
  V1SettingImprovementOverview,
  V1SettingImprovementView,
  V1SettingImprovementRollbackResult,
  V1SettingPromptPreview,
  V1WorldRevisionOverview,
} from "../protocol/v1.ts";
import { uiText } from "./i18n.ts";
import { RuntimeRequestError } from "./runtimeClient.ts";

/** Shared authoring display state; package-only legacy history is optional. */
export type AuthoringConversationView = Omit<
  V1SettingImprovementView,
  "packageId" | "legacyDraft"
> & {
  legacyDraft?: V1SettingImprovementView["legacyDraft"];
};

export function confirmsAuthoringRequest(
  view: AuthoringConversationView | null,
  requestId: string,
): boolean {
  // A legacy bootstrap can identify session creation before any message was accepted.
  return (
    view?.confirmedRequestIds?.includes(requestId) === true ||
    view?.requestPreviews?.some(
      (preview) => !preview.legacyBootstrap && preview.requestId === requestId,
    ) === true
  );
}

export type AuthoringObservation = Extract<
  ConversationState,
  { kind: "setting" | "revision" }
>;

export interface AuthoringClient {
  request(request: V1Request): Promise<unknown>;
  readConversation?(target: ConversationTarget): Promise<ConversationState>;
}
export interface AuthoringPackageDetail {
  localId: string;
  title: string;
  gameplay: Gameplay;
  status: "usable" | "needs_repair";
  treeRevision: string;
  files: ContentTreeFile[];
  issues: { code: string; path: string; message: string }[];
}
/** What a draft was opened from: the saved files, and the package tree revision when there is one. */
export interface AuthoringDraftBase {
  files: ContentTreeFile[];
  treeRevision: string | null;
}
/** The saved tree changed under the draft. Nothing was written; `latest` is the tree Runtime now holds. */
export class AuthoringConflictError extends Error {
  readonly latest: AuthoringTargetSnapshot;

  constructor(latest: AuthoringTargetSnapshot) {
    super("The content package changed after this draft was opened");
    this.name = "AuthoringConflictError";
    this.latest = latest;
  }
}
export interface AuthoringTargetSnapshot extends Omit<
  V1SettingImprovementOverview,
  "latest" | "conversationRevision"
> {
  latest: AuthoringConversationView | null;
  files: ContentTreeFile[];
  packageDetail?: AuthoringPackageDetail;
  observationRevision?: string;
  /** Which core tree revision the confirmed files describe. */
  fileRevision?: string;
  latestSessionId?: string | null;
  revision?: V1WorldRevisionOverview;
}
export interface AuthoringTargetMessages {
  deleted: string;
  saved: string;
  reset: string | null;
  rolledBack: string;
  alreadyRolledBack: string;
}
const contentPackageMessages: AuthoringTargetMessages = {
  deleted: "对话历史已删除；内容包当前树没有回滚。",
  saved: "内容包当前树已整批保存。",
  reset: "已放弃未保存修改；内容包当前树未改变。",
  rolledBack: "已回滚这个文件；对话历史仍然保留。",
  alreadyRolledBack: "当前文件已是修改前版本。",
};
const worldRevisionMessages: AuthoringTargetMessages = {
  deleted: "对话历史已删除；修订工作树中的改动没有回滚。",
  saved: "手动修改已保存到修订工作树，可以继续编辑或回滚。",
  reset: null,
  rolledBack: "已回滚所选文件；其他修订保持不变。",
  alreadyRolledBack: "这个文件已经是该次修改前的版本。",
};
export interface AuthoringTarget {
  messages: AuthoringTargetMessages;
  kind: "setting" | "revision";
  id: string;
  read(): Promise<AuthoringTargetSnapshot>;
  readCore?(sessionId?: string): Promise<AuthoringObservation>;
  readFiles?(observation: AuthoringObservation): Promise<{
    files: ContentTreeFile[];
    packageDetail?: AuthoringPackageDetail;
  }>;
  readSession(sessionId: string): Promise<AuthoringConversationView>;
  send(
    message: string,
    sessionId: string | null,
    requestId: string,
  ): Promise<AuthoringConversationView>;
  editMessage?(
    sessionId: string,
    messageId: string,
    message: string,
    filePolicy: "keep" | "revert",
    requestId: string,
  ): Promise<AuthoringConversationView>;
  cancel(sessionId: string): Promise<AuthoringConversationView>;
  resume(
    sessionId: string,
    requestId: string,
    recovery?: "continue_partial",
  ): Promise<AuthoringConversationView>;
  deleteSession(
    sessionId: string,
  ): Promise<Pick<AuthoringTargetSnapshot, "latest" | "history" | "revision">>;
  beginEdit(
    snapshot: AuthoringTargetSnapshot,
  ): Promise<AuthoringTargetSnapshot> | null;
  save(
    files: ContentTreeFile[],
    base: AuthoringDraftBase,
    snapshot: AuthoringTargetSnapshot,
  ): Promise<AuthoringTargetSnapshot>;
  rollback(
    sessionId: string,
    changeSetId: string,
    path: string,
    snapshot: AuthoringTargetSnapshot,
  ): Promise<V1SettingImprovementRollbackResult>;
  callContext?(sessionId: string, callId: string): Promise<PlayRequestContext>;
  requestPreview?(
    sessionId: string,
    requestId: string,
  ): Promise<V1AuthoringRequestPreview | null>;
  preview(
    sessionId: string | null,
  ): Promise<V1SettingPromptPreview["compilation"]>;
  finish?(
    action: "apply" | "discard",
    snapshot: AuthoringTargetSnapshot,
  ): Promise<void>;
}

async function request<T>(
  client: AuthoringClient,
  input: V1Request,
): Promise<T> {
  return (await client.request(input)) as T;
}
export function sameAuthoringFiles(
  left: readonly ContentTreeFile[],
  right: readonly ContentTreeFile[],
): boolean {
  const byPath = new Map(right.map((file) => [file.path, file]));
  return (
    left.length === right.length &&
    left.every((file) => {
      const other = byPath.get(file.path);
      return (
        other?.contents === file.contents && other?.encoding === file.encoding
      );
    })
  );
}

/** The current package detail a rejected save carries, or null for any other failure. */
function conflictingPackageDetail(
  error: unknown,
): AuthoringPackageDetail | null {
  if (
    !(error instanceof RuntimeRequestError) ||
    error.protocolCode !== "content_conflict"
  )
    return null;
  const details = error.details as
    { current?: AuthoringPackageDetail } | undefined;
  return details?.current ?? null;
}

export function contentPackageTarget(
  client: AuthoringClient,
  id: string,
): AuthoringTarget {
  const read = async (): Promise<AuthoringTargetSnapshot> => {
    const { conversationRevision, ...overview } =
      await request<V1SettingImprovementOverview>(client, {
        type: "setting-improvement.overview",
        packageId: id,
      });
    const detail = await request<AuthoringPackageDetail>(client, {
      type: "content.read",
      packageId: id,
    });
    return {
      ...overview,
      files: detail.files,
      packageDetail: detail,
      ...(conversationRevision === undefined
        ? {}
        : {
            observationRevision: `${conversationRevision}:${detail.treeRevision}`,
          }),
    };
  };
  return {
    kind: "setting",
    messages: contentPackageMessages,
    id,
    read,
    ...(client.readConversation === undefined
      ? {}
      : {
          readCore: async (sessionId?: string) => {
            const observation = await client.readConversation!({
              kind: "setting",
              id,
              ...(sessionId === undefined ? {} : { sessionId }),
            });
            if (
              observation.kind !== "setting" ||
              observation.value.workspace === undefined
            )
              throw new Error(
                "The setting workspace observation is unavailable",
              );
            return observation;
          },
          readFiles: async (observation: AuthoringObservation) => {
            if (observation.kind !== "setting")
              throw new Error("Wrong authoring target");
            const detail = await request<AuthoringPackageDetail>(client, {
              type: "content.read",
              packageId: id,
            });
            if (
              detail.treeRevision !== observation.value.workspace?.treeRevision
            )
              throw new Error("The setting file tree has changed");
            return { files: detail.files, packageDetail: detail };
          },
        }),
    readSession: (sessionId) =>
      request(client, {
        type: "setting-improvement.session.read",
        packageId: id,
        sessionId,
      }),
    send: (message, sessionId, requestId) =>
      request(client, {
        type: "setting-improvement.message",
        packageId: id,
        message,
        requestId,
        continuation: continuation(sessionId),
      }),
    editMessage: async (
      sessionId,
      messageId,
      message,
      filePolicy,
      requestId,
    ) => {
      try {
        return await request(client, {
          type: "setting-improvement.message.edit",
          packageId: id,
          sessionId,
          messageId,
          message,
          filePolicy,
          requestId,
        });
      } catch (error: unknown) {
        if (
          error instanceof RuntimeRequestError &&
          typeof error.details === "object" &&
          error.details !== null &&
          "kind" in error.details &&
          error.details.kind === "setting_message_edit" &&
          "reason" in error.details &&
          "paths" in error.details &&
          Array.isArray(error.details.paths) &&
          error.details.paths.every((path: unknown) => typeof path === "string")
        ) {
          const paths = error.details.paths.join(", ");
          if (error.details.reason === "conflict")
            throw new Error(
              uiText(
                "以下文件后来发生变化，无法撤回：{paths}。文件和对话未改变，修改稿已保留。",
                { paths },
              ),
              { cause: error },
            );
          if (error.details.reason === "invalid_tree")
            throw new Error(
              uiText(
                "撤回会使内容包无效：{paths}。文件和对话未改变，修改稿已保留。",
                { paths },
              ),
              { cause: error },
            );
          if (error.details.reason === "unattributed")
            throw new Error(
              uiText(
                "旧会话的文件改动无法可靠关联到这条消息，不能自动撤回：{paths}。文件和对话未改变，修改稿已保留。",
                { paths },
              ),
              { cause: error },
            );
        }
        throw error;
      }
    },
    cancel: (sessionId) =>
      request(client, { type: "setting-improvement.cancel", sessionId }),
    resume: (sessionId, requestId, recovery) =>
      request(client, {
        type: "setting-improvement.resume",
        ...(recovery === undefined ? {} : { recovery }),
        packageId: id,
        sessionId,
        requestId,
      }),
    deleteSession: (sessionId) =>
      request<V1SettingImprovementOverview>(client, {
        type: "setting-improvement.session.delete",
        packageId: id,
        sessionId,
      }),
    beginEdit: () => null,
    save: async (files, base, snapshot) => {
      if (base.treeRevision === null)
        throw new Error(uiText("内容包版本缺失，请重新加载后再保存。"));
      let detail: AuthoringPackageDetail;
      try {
        detail = await request<AuthoringPackageDetail>(client, {
          type: "content.replace",
          packageId: id,
          files,
          baseTreeRevision: base.treeRevision,
        });
      } catch (error: unknown) {
        const current = conflictingPackageDetail(error);
        if (current === null) throw error;
        throw new AuthoringConflictError({
          ...snapshot,
          files: current.files,
          packageDetail: current,
        });
      }
      return {
        ...snapshot,
        files: detail.files,
        packageDetail: detail,
        fileRevision: detail.treeRevision,
      };
    },
    rollback: (sessionId, changeSetId, path) =>
      request(client, {
        type: "setting-improvement.rollback",
        packageId: id,
        sessionId,
        changeSetId,
        path,
      }),
    callContext: (sessionId, callId) =>
      request(client, {
        type: "setting-improvement.call.context",
        packageId: id,
        sessionId,
        callId,
      }),
    requestPreview: (sessionId, requestId) =>
      request(client, {
        type: "setting-improvement.request.preview",
        packageId: id,
        sessionId,
        requestId,
      }),
    preview: (sessionId) =>
      request(client, {
        type: "setting-improvement.preview",
        packageId: id,
        ...(sessionId === null ? {} : { sessionId }),
      }),
  };
}

export function worldRevisionTarget(
  client: AuthoringClient,
  id: string,
): AuthoringTarget {
  const snapshot = async (
    overview: V1WorldRevisionOverview,
  ): Promise<AuthoringTargetSnapshot> => {
    const files =
      (overview.epoch?.locked ? overview.epoch.files : null) ??
      (await request<ContentTreeFile[]>(client, {
        type: "world.surface.read",
        worldId: id,
        surface: "revision",
      }));
    return {
      files,
      latest: overview.latest,
      history: overview.history,
      revision: overview,
      ...(overview.epoch?.locked
        ? {
            fileRevision: `epoch:${overview.epoch.epochId}:${overview.epoch.revision}`,
          }
        : {}),
    };
  };
  const activeEpoch = (current: AuthoringTargetSnapshot) => {
    const epoch = current.revision?.epoch;
    if (!epoch?.locked)
      throw new Error("The world-revision epoch is no longer active");
    return epoch;
  };
  return {
    kind: "revision",
    messages: worldRevisionMessages,
    id,
    read: async () =>
      snapshot(
        await request(client, { type: "world.revision.overview", worldId: id }),
      ),
    ...(client.readConversation === undefined
      ? {}
      : {
          readCore: async (sessionId?: string) => {
            const observation = await client.readConversation!({
              kind: "revision",
              id,
              ...(sessionId === undefined ? {} : { sessionId }),
            });
            if (
              observation.kind !== "revision" ||
              observation.value.workspace === undefined
            )
              throw new Error(
                "The revision workspace observation is unavailable",
              );
            return observation;
          },
          readFiles: async (observation: AuthoringObservation) => {
            if (
              observation.kind !== "revision" ||
              observation.value.workspace === undefined
            )
              throw new Error("Wrong authoring target");
            const { epoch, worldHead } = observation.value.workspace;
            if (epoch?.locked) {
              const current = await request<V1WorldRevisionOverview>(client, {
                type: "world.revision.overview",
                worldId: id,
              });
              if (
                !current.epoch?.locked ||
                current.epoch.epochId !== epoch.epochId ||
                current.epoch.revision !== epoch.revision
              )
                throw new Error("The revision file tree has changed");
              return { files: current.epoch.files };
            }
            return {
              files: await request<ContentTreeFile[]>(client, {
                type: "world.surface.read",
                worldId: id,
                surface: "revision",
                head: worldHead,
              }),
            };
          },
        }),
    readSession: async (sessionId) =>
      request(client, {
        type: "world.revision.session.read",
        worldId: id,
        sessionId,
      }),
    send: async (message, sessionId, requestId) =>
      request(client, {
        type: "world.revision.message",
        worldId: id,
        message,
        requestId,
        continuation: continuation(sessionId),
      }),
    editMessage: async (
      sessionId,
      messageId,
      message,
      filePolicy,
      requestId,
    ) => {
      try {
        return await request(client, {
          type: "world.revision.message.edit",
          worldId: id,
          sessionId,
          messageId,
          message,
          filePolicy,
          requestId,
        });
      } catch (error: unknown) {
        if (
          error instanceof RuntimeRequestError &&
          typeof error.details === "object" &&
          error.details !== null &&
          "kind" in error.details &&
          error.details.kind === "world_revision_message_edit" &&
          "reason" in error.details &&
          "paths" in error.details &&
          Array.isArray(error.details.paths) &&
          error.details.paths.every((path: unknown) => typeof path === "string")
        ) {
          const paths = error.details.paths.join(", ");
          if (error.details.reason === "sealed")
            throw new Error(
              uiText(
                "已封存修订的文件改动无法撤回；可以保留当前文件继续。修改稿已保留。",
              ),
              { cause: error },
            );
          if (error.details.reason === "conflict")
            throw new Error(
              uiText(
                "以下文件后来发生变化，无法撤回：{paths}。文件和对话未改变，修改稿已保留。",
                { paths },
              ),
              { cause: error },
            );
          if (error.details.reason === "invalid_tree")
            throw new Error(
              uiText(
                "撤回会使世界修订无效：{paths}。文件和对话未改变，修改稿已保留。",
                { paths },
              ),
              { cause: error },
            );
        }
        throw error;
      }
    },
    cancel: async (sessionId) =>
      request(client, { type: "world.revision.cancel", sessionId }),
    resume: async (sessionId, requestId, recovery) =>
      request(client, {
        type: "world.revision.resume",
        ...(recovery === undefined ? {} : { recovery }),
        worldId: id,
        sessionId,
        requestId,
      }),
    deleteSession: async (sessionId) => {
      const revision = await request<V1WorldRevisionOverview>(client, {
        type: "world.revision.session.delete",
        worldId: id,
        sessionId,
      });
      return { latest: revision.latest, history: revision.history, revision };
    },
    beginEdit: (current) =>
      current.revision?.epoch?.locked
        ? null
        : request<V1WorldRevisionOverview>(client, {
            type: "world.revision.open",
            worldId: id,
          }).then(snapshot),
    save: async (files, base, current) => {
      const epoch = activeEpoch(current);
      if (!sameAuthoringFiles(base.files, epoch.files))
        throw new Error(
          uiText("世界已在浏览期间发生变化；请重置草稿并重新编辑。"),
        );
      return snapshot(
        await request(client, {
          type: "world.revision.files.replace",
          worldId: id,
          epochId: epoch.epochId,
          expectedRevision: epoch.revision,
          files,
        }),
      );
    },
    rollback: (_sessionId, changeSetId, path, current) =>
      request(client, {
        type: "world.revision.rollback",
        worldId: id,
        epochId: activeEpoch(current).epochId,
        changeSetId,
        path,
      }),
    callContext: (sessionId, callId) =>
      request(client, {
        type: "world.revision.call.context",
        worldId: id,
        sessionId,
        callId,
      }),
    requestPreview: (sessionId, requestId) =>
      request(client, {
        type: "world.revision.request.preview",
        worldId: id,
        sessionId,
        requestId,
      }),
    preview: (sessionId) =>
      request(client, {
        type: "world.revision.preview",
        worldId: id,
        ...(sessionId === null ? {} : { sessionId }),
      }),
    finish: async (action, current) => {
      const epoch = activeEpoch(current);
      await client.request(
        action === "apply"
          ? {
              type: "world.revision.apply",
              worldId: id,
              epochId: epoch.epochId,
              expectedRevision: epoch.revision,
            }
          : {
              type: "world.revision.discard",
              worldId: id,
              epochId: epoch.epochId,
              expectedRevision: epoch.revision,
            },
      );
    },
  };
}
function continuation(sessionId: string | null) {
  return sessionId === null
    ? { kind: "fresh_context" as const }
    : { kind: "continue_context" as const, sessionId };
}
