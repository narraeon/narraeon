import { uiText } from "./i18n.ts";
import {
  runtimeErrorText,
  runtimeUnreadableResponseText,
} from "./RuntimeErrorText.ts";

export type ResponseFailureReason =
  | "body_interrupted"
  | "empty_body"
  | "html_body"
  | "invalid_json"
  | "invalid_envelope";

type RuntimeFailureKind =
  "connection" | "unreadable_response" | "protocol" | "http" | "runtime";

/** The kind describes what the browser received, independently of what Runtime committed. */
export class RuntimeRequestError extends Error {
  readonly kind: RuntimeFailureKind;
  readonly status: number | undefined;
  readonly protocolCode: string | undefined;
  readonly details: unknown;
  readonly reason: ResponseFailureReason | undefined;
  readonly requestType: string | undefined;
  readonly requestId: string | undefined;

  constructor(
    message: string,
    options: {
      kind?: RuntimeFailureKind;
      status?: number;
      protocolCode?: string | undefined;
      details?: unknown;
      cause?: unknown;
      reason?: ResponseFailureReason;
      requestType?: string;
      requestId?: string;
    } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "RuntimeRequestError";
    this.kind =
      options.kind ?? (options.protocolCode === undefined ? "http" : "runtime");
    this.status = options.status;
    this.protocolCode = options.protocolCode;
    this.details = options.details;
    this.reason = options.reason;
    this.requestType = options.requestType;
    this.requestId = options.requestId;
  }
}

export function isResponseRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function unreadableResponse(
  status: number,
  cause?: unknown,
): RuntimeRequestError {
  return new RuntimeRequestError(runtimeUnreadableResponseText(status), {
    kind: "unreadable_response",
    status,
    cause,
  });
}

/** Both archive and RPC endpoints return structured Runtime errors; Fastify also has a plain HTTP error shape. */
export function httpResponseError(
  status: number,
  payload: unknown,
  options: { runtimeEnvelope: boolean; fallback?: string },
): RuntimeRequestError {
  const body = isResponseRecord(payload) ? payload : {};
  const failure = isResponseRecord(body.error) ? body.error : {};
  const message =
    typeof failure.message === "string"
      ? runtimeErrorText(failure.message)
      : (options.fallback ??
        (typeof body.message === "string"
          ? runtimeErrorText(body.message)
          : uiText("Narraeon 服务请求失败（HTTP {status}）。", { status })));
  return new RuntimeRequestError(message, {
    status,
    protocolCode:
      options.runtimeEnvelope && typeof failure.code === "string"
        ? failure.code
        : undefined,
    details: failure.details,
  });
}

/** Only bounded transport metadata is shown; never include response contents or input. */
export function rpcResponseError(
  response: Response,
  requestType: string,
  reason: ResponseFailureReason,
  cause?: unknown,
): RuntimeRequestError {
  const rawId = response.headers.get("x-narraeon-request-id");
  const requestId =
    rawId !== null && /^[a-zA-Z0-9_-]{1,80}$/.test(rawId) ? rawId : undefined;
  const summary =
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
      ? runtimeUnreadableResponseText(response.status)
      : uiText("Narraeon 服务响应无法读取（HTTP {status}），请稍后重试。", {
          status: response.status,
        });
  return new RuntimeRequestError(
    `${summary} ${rpcResponseDiagnostic(reason, requestType, requestId)}`,
    {
      kind: "unreadable_response",
      status: response.status,
      reason,
      requestType,
      ...(requestId === undefined ? {} : { requestId }),
      cause,
    },
  );
}

/** Neutral diagnostics can accompany an unknown command outcome without suggesting replay. */
export function rpcResponseDiagnostic(
  reason: ResponseFailureReason,
  requestType: string,
  requestId?: string,
): string {
  const explanations: Record<ResponseFailureReason, string> = {
    body_interrupted: uiText("响应正文传输中断"),
    empty_body: uiText("响应正文为空"),
    html_body: uiText("响应正文是 HTML"),
    invalid_json: uiText("响应正文不是有效 JSON"),
    invalid_envelope: uiText("响应缺少有效协议字段"),
  };
  const receipt =
    requestId === undefined
      ? ""
      : ` · ${uiText("请求编号：{id}", { id: requestId })}`;
  return `${explanations[reason]} · ${uiText("操作：{type}", { type: requestType })}${receipt}`;
}
