import {
  applyConversationUpdate,
  type ConversationState,
  type ConversationTarget,
  type ConversationUpdate,
} from "../protocol/conversationObservation.ts";
import { v1Protocol } from "../protocol/v1Version.ts";
import { uiText } from "./i18n.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";

export type ConversationConnection =
  | "connected"
  | "reconnecting"
  | "failed"
  | "projection_failed"
  | "synchronized";
export type ObserveConversation = (
  target: ConversationTarget,
  receive: (
    state: ConversationState,
    durableChanged: boolean,
    isCurrent?: () => boolean,
  ) => void | Promise<void>,
  connection?: (state: ConversationConnection, message?: string) => void,
) => () => void;

const initialSnapshotRetryDelay = 200;
const maxSnapshotRetryDelay = 5_000;
// The server emits a named heartbeat every 15s even when the model is silent.
const connectionTimeout = 45_000;

export function conversationTargetQuery(target: ConversationTarget): string {
  const query = new URLSearchParams({ kind: target.kind, id: target.id });
  if ("sessionId" in target && target.sessionId !== undefined)
    query.set("sessionId", target.sessionId);
  return query.toString();
}

/** One first-party observation connection owns the live text baseline.
 * Each read-only reconnect starts with a full snapshot; it never reissues
 * the observed model command or cancels its independent invocation.
 */
export const observeConversation: ObserveConversation = (
  target,
  receive,
  connection,
) => {
  let disposed = false;
  let terminal = false;
  let source: AbortController | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = initialSnapshotRetryDelay;
  let projectionFailure: string | null = null;

  function closeSource(): void {
    clearTimeout(heartbeatTimer);
    heartbeatTimer = undefined;
    const old = source;
    source = undefined;
    old?.abort();
  }

  function reconnect(): void {
    if (disposed || terminal || retryTimer !== undefined) return;
    closeSource();
    connection?.("reconnecting");
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, maxSnapshotRetryDelay);
  }

  function fail(message?: string): void {
    terminal = true;
    closeSource();
    clearTimeout(retryTimer);
    retryTimer = undefined;
    connection?.("failed", message);
  }

  function connect(): void {
    if (disposed || terminal) return;
    closeSource();
    const current = new AbortController();
    source = current;
    let epoch = "";
    let sequence = 0;
    let state: ConversationState | null = null;
    let deliveredRevision: string | undefined;
    let delivery = 0;
    const alive = () => !disposed && source === current;
    const armTimeout = () => {
      clearTimeout(heartbeatTimer);
      heartbeatTimer = setTimeout(() => {
        if (alive()) reconnect();
      }, connectionTimeout);
    };

    const onFrame = (frame: string): void => {
      if (!alive()) return;
      armTimeout();
      let event = "";
      let id = "";
      const data: string[] = [];
      for (const line of frame.split(/\r?\n/)) {
        if (line.startsWith("event:")) event = line.slice(6).trimStart();
        else if (line.startsWith("id:")) id = line.slice(3).trimStart();
        else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
      if (event === "failure") {
        fail(observationFailureMessage(data.join("\n")));
        return;
      }
      // Comments and heartbeat frames have no business meaning.
      if (event !== "observation") return;
      try {
        const match = /^(.*):(\d+)$/.exec(id);
        const payload = JSON.parse(data.join("\n")) as {
          protocol: string;
          update: ConversationUpdate;
        };
        if (
          match === null ||
          payload.protocol !== v1Protocol ||
          !payload.update
        )
          throw new Error("Incompatible conversation observation");
        const nextEpoch = match[1]!;
        const nextSequence = Number(match[2]);
        if (nextEpoch === epoch && nextSequence <= sequence) return;
        if (
          (nextEpoch !== epoch || nextSequence !== sequence + 1) &&
          payload.update.kind !== "snapshot"
        ) {
          reconnect();
          return;
        }
        const first = state === null;
        if (nextEpoch !== epoch) deliveredRevision = undefined;
        state = applyConversationUpdate(state, payload.update);
        if (state.kind !== target.kind)
          throw new Error("Conversation target changed unexpectedly");
        epoch = nextEpoch;
        sequence = nextSequence;
        if (payload.update.kind === "snapshot")
          retryDelay = initialSnapshotRetryDelay;
        if (first) connection?.("connected");

        const next = state;
        const version = ++delivery;
        const isCurrent = () => alive() && version === delivery;
        const revision = next.kind === "play" ? undefined : next.value.revision;
        const changed =
          revision === undefined || revision !== deliveredRevision;
        deliveredRevision = revision;

        // Apply each live observation immediately. Secondary business reads
        // must never delay later deltas; consumers scope their own reads to
        // the target/revision and this delivery identity.
        const failed = (error: unknown) => {
          if (!isCurrent()) return;
          deliveredRevision = undefined;
          projectionFailure =
            error instanceof Error
              ? error.message
              : "Conversation could not be displayed";
          connection?.("projection_failed", projectionFailure);
        };
        try {
          void Promise.resolve(receive(next, changed, isCurrent)).then(() => {
            if (isCurrent() && projectionFailure !== null) {
              projectionFailure = null;
              connection?.("synchronized");
            }
          }, failed);
        } catch (error: unknown) {
          failed(error);
        }
      } catch (error: unknown) {
        fail(
          error instanceof Error
            ? error.message
            : "Invalid conversation observation",
        );
      }
    };

    async function pump(): Promise<void> {
      try {
        const response = await fetch(
          `/api/runtime/v1/events?${conversationTargetQuery(target)}`,
          {
            method: "POST",
            headers: { Accept: "text/event-stream" },
            signal: current.signal,
          },
        );
        if (!alive()) return;
        if (response.status >= 400 && response.status < 500) {
          const message = observationFailureMessage(await response.text());
          if (alive()) fail(message ?? `HTTP ${response.status}`);
          return;
        }
        if (!response.ok) {
          reconnect();
          return;
        }
        if (
          response.body === null ||
          !response.headers.get("content-type")?.includes("text/event-stream")
        ) {
          fail("Incompatible conversation observation");
          return;
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        try {
          armTimeout();
          while (alive()) {
            const { done, value } = await reader.read();
            if (done || !alive()) break;
            buffer += decoder.decode(value, { stream: true });
            for (;;) {
              const boundary = /\r?\n\r?\n/.exec(buffer);
              if (boundary === null) break;
              const frame = buffer.slice(0, boundary.index);
              buffer = buffer.slice(boundary.index + boundary[0].length);
              onFrame(frame);
              if (!alive()) break;
            }
          }
        } finally {
          // Aborting fetch invalidates the connection and releases the stream.
          // Releasing the reader also lets a completed stream be collected.
          reader.releaseLock();
        }
        if (alive()) reconnect();
      } catch {
        if (alive()) reconnect();
      }
    }
    armTimeout();
    void pump();
  }

  const resume = (): void => {
    if (disposed || terminal) return;
    clearTimeout(retryTimer);
    retryTimer = undefined;
    closeSource();
    retryDelay = initialSnapshotRetryDelay;
    connection?.("reconnecting");
    connect();
  };
  let wasHidden = document.visibilityState === "hidden";
  const visibilityChanged = (): void => {
    const hidden = document.visibilityState === "hidden";
    if (wasHidden && !hidden) resume();
    wasHidden = hidden;
  };
  const pageShown = (event: PageTransitionEvent): void => {
    if (event.persisted) resume();
  };
  document.addEventListener("visibilitychange", visibilityChanged);
  window.addEventListener("pageshow", pageShown);
  window.addEventListener("online", resume);
  connect();
  return () => {
    disposed = true;
    clearTimeout(retryTimer);
    closeSource();
    document.removeEventListener("visibilitychange", visibilityChanged);
    window.removeEventListener("pageshow", pageShown);
    window.removeEventListener("online", resume);
  };
};

/** Player-facing status line for an observed conversation's connection. */
export function conversationConnectionText(
  state: ConversationConnection,
  message?: string,
): string | null {
  if (state === "connected" || state === "synchronized") return null;
  if (state === "projection_failed")
    return uiText("无法刷新对话内容：{message}", { message: message ?? "" });
  if (state === "reconnecting") return uiText("对话连接已断开，正在重新连接…");
  return message === undefined || message.trim() === ""
    ? uiText("对话同步失败，请重新打开此页面。")
    : uiText("对话同步失败：{message}　请重新打开此页面。", { message });
}

function observationFailureMessage(data: string): string | undefined {
  try {
    const payload = JSON.parse(data) as { message?: unknown };
    return typeof payload.message === "string"
      ? runtimeErrorText(payload.message)
      : undefined;
  } catch {
    return undefined;
  }
}
