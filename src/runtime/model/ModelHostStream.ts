import {
  assertModelOutputComplete,
  ModelHostFailureError,
  type ModelHostDelta,
} from "./ModelHost.ts";
import { providerStreamEvents, providerStreamJson } from "./ProviderStream.ts";

export type ModelHostDeltaSink = (delta: ModelHostDelta) => void;

export interface ChatModelStreamResult {
  content: string;
  reasoningContent: string;
  assistantMessage: Record<string, unknown>;
  toolCalls: { id: string; name: string; arguments: string }[];
  usage: unknown;
  stopReason?: string;
}

export function chatOutputRefusal(
  finishReason: unknown,
  refusal: unknown,
): ModelHostFailureError | undefined {
  if (
    finishReason !== "content_filter" &&
    (!isPresent(refusal) || refusal === "")
  )
    return undefined;
  return new ModelHostFailureError("Chat Completions refused the response", {
    details: {
      provider: "chat_completions",
      code: finishReason === "content_filter" ? "content_filter" : "refusal",
    },
  });
}

/** Preserve recovery evidence for native fields outside the ordinary text and tool projections. */
export function observeChatExtensionFields(
  fields: Record<string, unknown>,
  onDelta?: ModelHostDeltaSink,
): void {
  if (isPresent(fields.function_call)) onDelta?.({ kind: "tool", text: "" });
  if (
    Object.keys(fields).some(
      (key) =>
        ![
          "role",
          "content",
          "tool_calls",
          "function_call",
          "reasoning_content",
        ].includes(key),
    )
  )
    onDelta?.({ kind: "reasoning", text: "" });
}

export async function aggregateChatModelStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: ModelHostDeltaSink,
  signal?: AbortSignal,
): Promise<ChatModelStreamResult> {
  let content = "";
  let reasoningContent = "";
  let usage: unknown;
  let stopReason: string | undefined;
  let completed = false;
  let sawPayload = false;
  const providerMessage: Record<string, unknown> = { role: "assistant" };
  const calls = new Map<
    number,
    { id: string; name: string; type: string; arguments: string }
  >();

  for await (const event of providerStreamEvents(body, {
    completeOnDisconnect: () => completed && !signal?.aborted,
  })) {
    if (event.data === "[DONE]") {
      completed = true;
      break;
    }
    if (completed) {
      // A successful choice may be followed by a usage-only chunk. Its loss
      // or a gateway error while closing the stream cannot undo that choice.
      const trailer = providerStreamJson(event.data);
      if (
        isRecord(trailer) &&
        !isPresent(trailer.error) &&
        Array.isArray(trailer.choices)
      ) {
        if (trailer.choices.length > 0)
          throw new Error("Chat SSE received another choice after stop");
        if (isRecord(trailer.usage)) usage = trailer.usage;
      }
      break;
    }
    const payload = streamRecord(event.data);
    sawPayload = true;
    if (isPresent(payload.error))
      throw providerSseFailure(
        "chat_completions",
        "Chat Completions",
        event.event ?? "error",
        payload,
        payload.error,
      );
    if (!Array.isArray(payload.choices))
      throw new Error("Chat SSE choices are invalid");
    if (payload.choices.length > 1)
      throw new Error("Chat SSE returned multiple choices");
    if (payload.usage !== undefined) usage = payload.usage;

    for (const choiceValue of payload.choices) {
      if (!isRecord(choiceValue) || !isRecord(choiceValue.delta))
        throw new Error("Chat SSE choice delta is invalid");
      if (choiceValue.index !== undefined && choiceValue.index !== 0)
        throw new Error("Chat SSE choice index is invalid");
      if (
        choiceValue.finish_reason !== undefined &&
        choiceValue.finish_reason !== null &&
        typeof choiceValue.finish_reason !== "string"
      )
        throw new Error("Chat SSE finish_reason is invalid");
      if (typeof choiceValue.finish_reason === "string")
        stopReason = choiceValue.finish_reason;
      const delta = choiceValue.delta;
      observeChatExtensionFields(delta, onDelta);
      if (delta.role !== undefined && delta.role !== "assistant")
        throw new Error("Chat SSE assistant role is invalid");
      mergeChatProviderDelta(providerMessage, delta);
      if (
        delta.content !== undefined &&
        delta.content !== null &&
        typeof delta.content !== "string"
      )
        throw new Error("Chat SSE content delta is invalid");
      if (typeof delta.content === "string" && delta.content !== "") {
        content += delta.content;
        onDelta?.({ kind: "text", text: delta.content });
      }
      if (
        delta.reasoning_content !== undefined &&
        delta.reasoning_content !== null &&
        typeof delta.reasoning_content !== "string"
      )
        throw new Error("Chat SSE reasoning delta is invalid");
      if (
        typeof delta.reasoning_content === "string" &&
        delta.reasoning_content !== ""
      ) {
        reasoningContent += delta.reasoning_content;
        onDelta?.({ kind: "reasoning", text: delta.reasoning_content });
      }
      // Gateways in front of a Chat Completions Model often write `null` where
      // the protocol omits a field, both for the whole tool-call list and for
      // individual fragment fields. A null carries no continuation content.
      const fragments = delta.tool_calls ?? [];
      if (!Array.isArray(fragments)) {
        onDelta?.({ kind: "tool", text: "" });
        throw new Error("Chat SSE tool_calls delta is invalid");
      }
      for (const [position, fragmentValue] of fragments.entries()) {
        onDelta?.({ kind: "tool", text: "" });
        if (!isRecord(fragmentValue))
          throw new Error("Chat SSE tool-call fragment is invalid");
        const index =
          typeof fragmentValue.index === "number"
            ? fragmentValue.index
            : position;
        if (!Number.isSafeInteger(index) || index < 0)
          throw new Error("Chat SSE tool-call index is invalid");
        const current = calls.get(index) ?? {
          id: "",
          name: "",
          type: "function",
          arguments: "",
        };
        if (isPresent(fragmentValue.id)) {
          if (typeof fragmentValue.id !== "string")
            throw new Error("Chat SSE tool-call id is invalid");
          current.id += fragmentValue.id;
        }
        if (isPresent(fragmentValue.type)) {
          if (fragmentValue.type !== "function")
            throw new Error("Chat SSE tool-call type is invalid");
          current.type = fragmentValue.type;
        }
        if (isPresent(fragmentValue.function)) {
          if (!isRecord(fragmentValue.function))
            throw new Error("Chat SSE tool-call function is invalid");
          const function_ = fragmentValue.function;
          if (isPresent(function_.name)) {
            if (typeof function_.name !== "string")
              throw new Error("Chat SSE tool-call name is invalid");
            current.name += function_.name;
          }
          if (isPresent(function_.arguments)) {
            if (typeof function_.arguments !== "string")
              throw new Error("Chat SSE tool-call arguments are invalid");
            current.arguments += function_.arguments;
            if (function_.arguments !== "")
              onDelta?.({ kind: "tool", text: function_.arguments });
          }
        }
        calls.set(index, current);
      }
      if (
        (choiceValue.finish_reason === "tool_calls" ||
          choiceValue.finish_reason === "function_call") &&
        calls.size === 0
      )
        onDelta?.({ kind: "tool", text: "" });
      const refusal = chatOutputRefusal(
        choiceValue.finish_reason,
        providerMessage.refusal,
      );
      if (refusal) throw refusal;
      assertModelOutputComplete(choiceValue.finish_reason);
      completed =
        choiceValue.finish_reason === "stop" &&
        content.trim().length > 0 &&
        calls.size === 0 &&
        !isPresent(providerMessage.function_call);
    }
  }

  signal?.throwIfAborted();
  if (!completed || !sawPayload)
    throw new Error("Chat SSE ended before a complete response");
  if (
    isPresent(providerMessage.function_call) ||
    stopReason === "function_call" ||
    (stopReason === "tool_calls" && calls.size === 0)
  )
    throw new Error("Chat SSE did not return a supported tool call");
  const toolCalls = [...calls.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, call]) => {
      if (call.id === "" || call.name === "" || call.type !== "function")
        throw new Error("Chat SSE tool call is incomplete");
      return { id: call.id, name: call.name, arguments: call.arguments };
    });
  const assistantMessage: Record<string, unknown> = {
    ...providerMessage,
    role: "assistant",
    content: content === "" ? null : content,
    ...(reasoningContent === "" ? {} : { reasoning_content: reasoningContent }),
    ...(toolCalls.length === 0
      ? {}
      : {
          tool_calls: toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: call.arguments },
          })),
        }),
  };
  return {
    content,
    reasoningContent,
    assistantMessage,
    toolCalls,
    usage,
    ...(stopReason === undefined ? {} : { stopReason }),
  };
}

/**
 * Preserve compatibility fields carried by Chat SSE deltas without pretending
 * they are part of the Runtime projection. Known fields are rebuilt below from
 * their protocol-defined fragment rules; unknown fields stay opaque here.
 */
function mergeChatProviderDelta(
  target: Record<string, unknown>,
  delta: Record<string, unknown>,
): void {
  for (const [key, value] of Object.entries(delta)) {
    if (
      key === "role" ||
      key === "content" ||
      key === "reasoning_content" ||
      key === "tool_calls" ||
      value === undefined
    )
      continue;
    target[key] = mergeOpaqueDelta(target[key], value);
  }
}

function mergeOpaqueDelta(current: unknown, fragment: unknown): unknown {
  if (fragment === null) return current ?? null;
  if (typeof fragment === "string")
    return typeof current === "string" ? current + fragment : fragment;
  if (Array.isArray(fragment)) {
    const result = Array.isArray(current) ? structuredClone(current) : [];
    for (const item of fragment) {
      if (isRecord(item) && Number.isSafeInteger(item.index)) {
        const index = Number(item.index);
        result[index] = mergeOpaqueDelta(result[index], item);
      } else result.push(structuredClone(item));
    }
    return result;
  }
  if (isRecord(fragment)) {
    const result = isRecord(current) ? structuredClone(current) : {};
    for (const [key, value] of Object.entries(fragment))
      result[key] = mergeOpaqueDelta(result[key], value);
    return result;
  }
  return structuredClone(fragment);
}

export interface AnthropicModelStreamResult {
  content: Record<string, unknown>[];
  text: string;
  reasoningContent: string;
  toolCalls: { id: string; name: string; arguments: unknown }[];
  usage: unknown;
  responseId?: string;
  model?: string;
  stopReason?: string | null;
}

interface AnthropicBlock {
  value: Record<string, unknown>;
  partialJson: string;
  stopped: boolean;
}

export async function aggregateAnthropicModelStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: ModelHostDeltaSink,
): Promise<AnthropicModelStreamResult> {
  const blocks = new Map<number, AnthropicBlock>();
  const usage: Record<string, unknown> = {};
  let started = false;
  let stopped = false;
  let responseId: string | undefined;
  let model: string | undefined;
  let stopReason: string | null | undefined;

  stream: for await (const event of modelHostEvents(body)) {
    const payload = streamRecord(event.data);
    if (typeof payload.type !== "string")
      throw new Error("Anthropic SSE type is invalid");
    if (event.event !== null && event.event !== payload.type)
      throw new Error("Anthropic SSE event and payload type do not match");
    switch (payload.type) {
      case "message_start": {
        if (started || !isRecord(payload.message))
          throw new Error("Anthropic SSE message_start is invalid");
        if (
          payload.message.role !== "assistant" ||
          !Array.isArray(payload.message.content) ||
          payload.message.content.length !== 0
        )
          throw new Error("Anthropic SSE initial message is invalid");
        started = true;
        responseId = stringOrUndefined(payload.message.id);
        model = stringOrUndefined(payload.message.model);
        mergeUsage(usage, payload.message.usage);
        break;
      }
      case "content_block_start": {
        const index = streamIndex(payload.index);
        if (!isRecord(payload.content_block) || blocks.has(index))
          throw new Error("Anthropic SSE content block start is invalid");
        if (payload.content_block.type !== "text")
          onDelta?.({
            kind:
              payload.content_block.type === "tool_use" ? "tool" : "reasoning",
            text: "",
          });
        if (
          payload.content_block.type === "text" &&
          typeof payload.content_block.text === "string" &&
          payload.content_block.text !== ""
        )
          onDelta?.({ kind: "text", text: payload.content_block.text });
        blocks.set(index, {
          value: structuredClone(payload.content_block),
          partialJson: "",
          stopped: false,
        });
        break;
      }
      case "content_block_delta": {
        const block = blocks.get(streamIndex(payload.index));
        if (block === undefined || block.stopped || !isRecord(payload.delta))
          throw new Error("Anthropic SSE content block delta is invalid");
        const delta = payload.delta;
        if (delta.type === "text_delta" && typeof delta.text === "string") {
          appendBlockString(block.value, "text", delta.text, "text");
          if (delta.text !== "") onDelta?.({ kind: "text", text: delta.text });
          break;
        }
        if (
          delta.type === "thinking_delta" &&
          typeof delta.thinking === "string"
        ) {
          appendBlockString(
            block.value,
            "thinking",
            delta.thinking,
            "thinking",
          );
          if (delta.thinking !== "")
            onDelta?.({ kind: "reasoning", text: delta.thinking });
          break;
        }
        if (
          delta.type === "signature_delta" &&
          typeof delta.signature === "string"
        ) {
          appendBlockString(
            block.value,
            "signature",
            delta.signature,
            "thinking",
          );
          break;
        }
        if (
          delta.type === "input_json_delta" &&
          typeof delta.partial_json === "string" &&
          block.value.type === "tool_use"
        ) {
          block.partialJson += delta.partial_json;
          if (delta.partial_json !== "")
            onDelta?.({ kind: "tool", text: delta.partial_json });
          break;
        }
        throw new Error("Anthropic SSE delta type is not supported");
      }
      case "content_block_stop": {
        const block = blocks.get(streamIndex(payload.index));
        if (block === undefined || block.stopped)
          throw new Error("Anthropic SSE content block stop is invalid");
        block.stopped = true;
        break;
      }
      case "message_delta": {
        if (!isRecord(payload.delta))
          throw new Error("Anthropic SSE message_delta is invalid");
        if (
          payload.delta.stop_reason !== undefined &&
          payload.delta.stop_reason !== null &&
          typeof payload.delta.stop_reason !== "string"
        )
          throw new Error("Anthropic SSE stop_reason is invalid");
        stopReason = payload.delta.stop_reason;
        mergeUsage(usage, payload.usage);
        break;
      }
      case "message_stop":
        stopped = true;
        break stream;
      case "ping":
        break;
      case "error":
        throw providerSseFailure(
          "anthropic_messages",
          "Anthropic",
          payload.type,
          payload,
          payload.error,
        );
      default:
        // Anthropic may add top-level event types. Unknown events do not alter
        // the content blocks that form the final continuation.
        break;
    }
  }

  if (!started || !stopped)
    throw new Error("Anthropic SSE ended before a complete response");
  assertModelOutputComplete(stopReason);
  const content = [...blocks.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, block]) => {
      if (!block.stopped)
        throw new Error("Anthropic SSE content block did not end");
      if (block.value.type === "tool_use" && block.partialJson !== "")
        block.value.input = parseStreamJson(block.partialJson);
      return block.value;
    });
  const text = content
    .flatMap((block) =>
      block.type === "text" && typeof block.text === "string"
        ? [block.text]
        : [],
    )
    .join("");
  const reasoningContent = content
    .flatMap((block) =>
      block.type === "thinking" && typeof block.thinking === "string"
        ? [block.thinking]
        : [],
    )
    .join("");
  const toolCalls = content.flatMap((block) => {
    if (block.type !== "tool_use") return [];
    if (
      typeof block.id !== "string" ||
      block.id === "" ||
      typeof block.name !== "string" ||
      block.name === "" ||
      !isRecord(block.input)
    )
      throw new Error("Anthropic SSE tool call is incomplete");
    return [{ id: block.id, name: block.name, arguments: block.input }];
  });
  return {
    content,
    text,
    reasoningContent,
    toolCalls,
    usage,
    ...(responseId === undefined ? {} : { responseId }),
    ...(model === undefined ? {} : { model }),
    ...(stopReason === undefined ? {} : { stopReason }),
  };
}

type ResponsesStreamParseStage =
  | "sse_event_json"
  | "sse_event_shape"
  | "sse_event_type"
  | "sse_event_mismatch"
  | "sse_delta_shape"
  | "sse_completed_shape"
  | "sse_completed_status"
  | "sse_end_before_completed";

export class ResponsesStreamParseError extends Error {
  readonly stage: ResponsesStreamParseStage;

  constructor(stage: ResponsesStreamParseStage, message: string) {
    super(message);
    this.stage = stage;
  }
}

export async function aggregateResponsesModelStream(
  body: ReadableStream<Uint8Array>,
  onDelta?: ModelHostDeltaSink,
  options?: {
    terminalFailure?: (payload: Record<string, unknown>) => Error;
    strictMaxBytes?: number;
  },
): Promise<Record<string, unknown>> {
  let completed: Record<string, unknown> | null = null;
  let observedText = "";
  const strictMaxBytes = options?.strictMaxBytes;
  const strict = strictMaxBytes !== undefined;
  const framing = strict ? { strictMaxBytes } : undefined;
  for await (const event of providerStreamEvents(body, framing)) {
    if (strict) {
      if (event.event === "ping" || event.event === "keepalive") continue;
      if (event.event === null || event.event === "message") {
        if (event.data.trim() === "[DONE]") break;
        if (event.data.trim() === "") continue;
      }
    }
    let payload: unknown;
    try {
      payload = parseStreamJson(event.data);
    } catch {
      throw new ResponsesStreamParseError(
        "sse_event_json",
        "Provider SSE data is not valid JSON",
      );
    }
    if (!isRecord(payload))
      throw new ResponsesStreamParseError(
        "sse_event_shape",
        "Provider SSE data is not an object",
      );
    if (
      options?.terminalFailure !== undefined &&
      payload.type === undefined &&
      (event.event === "error" || isRecord(payload.error))
    )
      throw options.terminalFailure({ ...payload, type: "error" });
    if (typeof payload.type !== "string")
      throw new ResponsesStreamParseError(
        "sse_event_type",
        "Responses SSE type is invalid",
      );
    if (
      event.event !== null &&
      event.event !== payload.type &&
      !(strict && event.event === "message")
    )
      throw new ResponsesStreamParseError(
        "sse_event_mismatch",
        "Responses SSE event and payload type do not match",
      );
    if (
      (payload.type === "response.output_text.delta" ||
        payload.type === "response.reasoning_text.delta" ||
        payload.type === "response.reasoning_summary_text.delta" ||
        payload.type === "response.function_call_arguments.delta" ||
        payload.type === "response.custom_tool_call_input.delta") &&
      typeof payload.delta !== "string"
    )
      throw new ResponsesStreamParseError(
        "sse_delta_shape",
        "Responses SSE delta is invalid",
      );
    if (
      payload.type === "response.output_item.added" &&
      isRecord(payload.item) &&
      payload.item.type !== "message"
    )
      onDelta?.({
        kind:
          payload.item.type === "function_call" ||
          payload.item.type === "custom_tool_call"
            ? "tool"
            : "reasoning",
        text: "",
      });
    if (
      payload.type === "response.output_item.added" &&
      isRecord(payload.item) &&
      payload.item.type === "message" &&
      Array.isArray(payload.item.content)
    ) {
      const initial = responseOutputText([payload.item]);
      if (initial !== "") {
        observedText += initial;
        onDelta?.({ kind: "text", text: initial });
      }
    }
    if (payload.type === "response.output_text.delta" && payload.delta !== "") {
      observedText += payload.delta as string;
      onDelta?.({ kind: "text", text: payload.delta as string });
    } else if (
      (payload.type === "response.reasoning_text.delta" ||
        payload.type === "response.reasoning_summary_text.delta") &&
      payload.delta !== ""
    )
      onDelta?.({ kind: "reasoning", text: payload.delta as string });
    else if (
      (payload.type === "response.function_call_arguments.delta" ||
        payload.type === "response.custom_tool_call_input.delta") &&
      payload.delta !== ""
    )
      onDelta?.({ kind: "tool", text: payload.delta as string });
    else if (payload.type === "response.completed") {
      if (completed !== null || !isRecord(payload.response))
        throw new ResponsesStreamParseError(
          "sse_completed_shape",
          "Responses SSE completed event is invalid",
        );
      if (
        payload.response.status !== undefined &&
        payload.response.status !== "completed"
      )
        throw new ResponsesStreamParseError(
          "sse_completed_status",
          "Responses SSE completed response status is invalid",
        );
      completed = structuredClone(payload.response);
      break;
    } else if (
      payload.type === "response.failed" ||
      payload.type === "response.incomplete" ||
      payload.type === "response.cancelled" ||
      payload.type === "error"
    ) {
      if (options?.terminalFailure !== undefined)
        throw options.terminalFailure(payload);
      if (
        payload.type === "response.incomplete" &&
        isRecord(payload.response)
      ) {
        const output = payload.response.output;
        if (Array.isArray(output)) {
          for (const item of output) {
            if (!isRecord(item) || item.type !== "message")
              onDelta?.({
                kind:
                  isRecord(item) && item.type === "function_call"
                    ? "tool"
                    : "reasoning",
                text: "",
              });
            else if (
              !Array.isArray(item.content) ||
              item.content.some(
                (part: unknown) =>
                  !isRecord(part) || part.type !== "output_text",
              )
            )
              onDelta?.({ kind: "reasoning", text: "" });
          }
          const text = responseOutputText(output);
          if (text.startsWith(observedText)) {
            const suffix = text.slice(observedText.length);
            if (suffix !== "") onDelta?.({ kind: "text", text: suffix });
          } else onDelta?.({ kind: "tool", text: "" }); // Conflicting terminal text cannot supply a reliable prefix.
        }
        const details = payload.response.incomplete_details;
        if (isRecord(details)) assertModelOutputComplete(details.reason);
      }
      const response = isRecord(payload.response) ? payload.response : {};
      const incomplete = isRecord(response.incomplete_details)
        ? response.incomplete_details
        : {};
      throw providerSseFailure(
        "openai_responses",
        "Responses",
        payload.type,
        payload,
        response.error ??
          payload.error ?? { code: payload.code, message: payload.message },
        {
          status: response.status,
          reason: incomplete.reason,
          requestId: response.request_id,
        },
      );
    }
  }
  if (completed === null)
    throw new ResponsesStreamParseError(
      "sse_end_before_completed",
      "Responses SSE ended before response.completed",
    );
  return completed;
}

function modelHostEvents(body: ReadableStream<Uint8Array>) {
  return providerStreamEvents(body);
}

function streamRecord(data: string): Record<string, unknown> {
  const value = parseStreamJson(data);
  if (!isRecord(value)) throw new Error("Provider SSE data is not an object");
  return value;
}

function parseStreamJson(source: string): unknown {
  try {
    return JSON.parse(source) as unknown;
  } catch {
    throw new Error("Provider SSE data is not valid JSON");
  }
}

function providerSseFailure(
  provider: "chat_completions" | "anthropic_messages" | "openai_responses",
  label: string,
  eventType: string,
  payload: Record<string, unknown>,
  errorValue: unknown,
  response: { status?: unknown; reason?: unknown; requestId?: unknown } = {},
): ModelHostFailureError {
  const error = isRecord(errorValue) ? errorValue : {};
  const type = boundedNonEmptyString(error.type, 256);
  const code = boundedStringOrNumber(error.code, 256);
  const message =
    boundedNonEmptyString(error.message, 4096) ??
    boundedNonEmptyString(payload.message, 4096) ??
    boundedStringOrNumber(errorValue, 4096);
  const requestId =
    boundedNonEmptyString(payload.request_id, 256) ??
    boundedNonEmptyString(error.request_id, 256) ??
    boundedNonEmptyString(response.requestId, 256);
  const status = boundedNonEmptyString(response.status, 256);
  const reason = boundedNonEmptyString(response.reason, 256);
  const identity = [...new Set([type, code].filter(isDefined))].join("/");
  const summary =
    identity !== "" && message !== undefined
      ? `${identity}: ${message}`
      : identity !== ""
        ? identity
        : message;
  const details = {
    provider,
    eventType,
    ...(type === undefined ? {} : { type }),
    ...(code === undefined ? {} : { code }),
    ...(message === undefined ? {} : { message }),
    ...(requestId === undefined ? {} : { requestId }),
    ...(status === undefined ? {} : { status }),
    ...(reason === undefined ? {} : { reason }),
  };
  const requestSuffix =
    requestId === undefined ? "" : ` (request_id: ${requestId})`;
  const terminal =
    provider === "openai_responses"
      ? ` (${[eventType, status, reason].filter(isDefined).join("; ")})`
      : "";
  return new ModelHostFailureError(
    summary === undefined
      ? `${label} SSE returned an explicit error${terminal}${requestSuffix}`
      : `${label} SSE error: ${summary}${terminal}${requestSuffix}`,
    { details },
  );
}

function streamIndex(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new Error("Provider SSE content index is invalid");
  return value as number;
}

function appendBlockString(
  block: Record<string, unknown>,
  field: string,
  delta: string,
  expectedType: string,
): void {
  // Some streams introduce the signature only in signature_delta. Retain
  // exactly that returned value; do not require an empty start placeholder.
  const firstSignature = field === "signature" && block[field] === undefined;
  if (
    block.type !== expectedType ||
    (typeof block[field] !== "string" && !firstSignature)
  )
    throw new Error("Anthropic SSE content block does not match its delta");
  block[field] = firstSignature ? delta : String(block[field]) + delta;
}

function mergeUsage(target: Record<string, unknown>, value: unknown): void {
  if (!isRecord(value)) return;
  for (const field of [
    "input_tokens",
    "output_tokens",
    "cache_read_input_tokens",
    "cache_creation_input_tokens",
    "thinking_tokens",
  ]) {
    if (value[field] !== undefined) target[field] = value[field];
  }
  // Anthropic reports the billed thinking subset only on the final
  // message_delta. Preserve the nested object so the shared usage normalizer
  // sees the same shape for streaming and non-streaming responses.
  if (isRecord(value.output_tokens_details))
    target.output_tokens_details = {
      ...(isRecord(target.output_tokens_details)
        ? target.output_tokens_details
        : {}),
      ...structuredClone(value.output_tokens_details),
    };
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function boundedNonEmptyString(
  value: unknown,
  maximumLength: number,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed.slice(0, maximumLength);
}

function boundedStringOrNumber(
  value: unknown,
  maximumLength: number,
): string | undefined {
  if (typeof value === "number" && Number.isFinite(value))
    return String(value).slice(0, maximumLength);
  return boundedNonEmptyString(value, maximumLength);
}

function isDefined<Value>(value: Value | undefined): value is Value {
  return value !== undefined;
}

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseOutputText(output: unknown[]): string {
  return output
    .flatMap((item) =>
      isRecord(item) && item.type === "message" && Array.isArray(item.content)
        ? item.content.flatMap((part: unknown) =>
            isRecord(part) &&
            part.type === "output_text" &&
            typeof part.text === "string"
              ? [part.text]
              : [],
          )
        : [],
    )
    .join("");
}
