import { mayChangeUserState } from "../protocol/requestEffect.ts";
import {
  observeConversation,
  conversationTargetQuery,
} from "./ConversationObserver.ts";
import type {
  ConversationState,
  ConversationTarget,
} from "../protocol/conversationObservation.ts";
import type { V1Request } from "../protocol/v1.ts";
import { v1Protocol } from "../protocol/v1Version.ts";
import { getWebLocale, uiText } from "./i18n.ts";
import { runtimeConnectionErrorText } from "./RuntimeErrorText.ts";
import {
  RuntimeRequestError,
  httpResponseError,
  isResponseRecord,
  rpcResponseError,
  rpcResponseDiagnostic,
} from "./RuntimeResponse.ts";

export { RuntimeRequestError } from "./RuntimeResponse.ts";

function requestFailure(
  request: V1Request,
  error: RuntimeRequestError,
): RuntimeRequestError {
  if (!mayChangeUserState(request.type) || error.kind === "runtime")
    return error;
  // A lost response (including an intermediary's HTTP error) cannot establish a rejected write.
  const reason =
    error.kind === "unreadable_response"
      ? (error.reason === undefined
          ? getWebLocale() === "en"
            ? "Unreadable service response"
            : "服务响应无法读取"
          : rpcResponseDiagnostic(
              error.reason,
              request.type,
              error.requestId,
            )) + (error.status === undefined ? "" : ` (HTTP ${error.status})`)
      : error.message;
  const message =
    getWebLocale() === "en"
      ? `Could not confirm the outcome. Check the current record before submitting again. ${reason}`
      : `尚无法确认这次操作的结果。请先核对当前记录，再决定是否重新提交。${reason}`;
  return new RuntimeRequestError(message, {
    kind: error.kind,
    ...(error.status === undefined ? {} : { status: error.status }),
    ...(error.reason === undefined ? {} : { reason: error.reason }),
    ...(error.requestType === undefined
      ? {}
      : { requestType: error.requestType }),
    ...(error.requestId === undefined ? {} : { requestId: error.requestId }),
    cause: error,
  });
}

export class RuntimeClient {
  readonly observeConversation = observeConversation;
  async readConversation(
    target: ConversationTarget,
  ): Promise<ConversationState> {
    const result = await exchangeAt(
      `/api/runtime/v1/observation?${conversationTargetQuery(target)}`,
      `${target.kind}.observe`,
      { method: "POST" },
    );
    if (!isResponseRecord(result) || result.kind !== target.kind)
      throw new RuntimeRequestError(
        uiText("Narraeon 服务版本与页面不匹配，请刷新页面。"),
        { kind: "protocol" },
      );
    return result as ConversationState;
  }
  async request<T = unknown>(request: V1Request): Promise<T> {
    try {
      return (await exchange(request)) as T;
    } catch (error) {
      if (error instanceof RuntimeRequestError)
        throw requestFailure(request, error);
      throw error;
    }
  }
}

async function exchange(request: V1Request): Promise<unknown> {
  const body = JSON.stringify({ protocol: v1Protocol, request });
  return exchangeAt("/api/runtime/v1", request.type, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

async function exchangeAt(
  url: string,
  requestType: string,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (cause) {
    throw new RuntimeRequestError(runtimeConnectionErrorText(), {
      kind: "connection",
      requestType: requestType,
      cause,
    });
  }
  let text: string;
  try {
    text = await response.text();
  } catch (cause) {
    throw rpcResponseError(response, requestType, "body_interrupted", cause);
  }
  if (text.trim() === "")
    throw rpcResponseError(response, requestType, "empty_body");
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (cause) {
    const reason =
      /^\s*</.test(text) ||
      response.headers.get("content-type")?.toLowerCase().includes("text/html")
        ? "html_body"
        : "invalid_json";
    throw rpcResponseError(response, requestType, reason, cause);
  }
  if (!response.ok)
    throw httpResponseError(response.status, payload, {
      runtimeEnvelope:
        isResponseRecord(payload) && payload.protocol === v1Protocol,
    });
  if (!isResponseRecord(payload) || typeof payload.protocol !== "string")
    throw rpcResponseError(response, requestType, "invalid_envelope");
  if (payload.protocol !== v1Protocol)
    throw new RuntimeRequestError(
      uiText("Narraeon 服务版本与页面不匹配，请刷新页面。"),
      { kind: "protocol", status: response.status },
    );
  if (!Object.hasOwn(payload, "result") || "error" in payload)
    throw rpcResponseError(response, requestType, "invalid_envelope");
  return payload.result;
}
