import type { V1PlayCallChainEvent } from "../../protocol/v1.ts";
import { retargetFrozenCompilation } from "../prompt/FileNativePromptCompiler.ts";
import { isDeepStrictEqual } from "node:util";
import {
  validPromptCompilation,
  validPromptTools,
} from "../prompt/PromptCompilationCodec.ts";
import {
  isAnthropicPromptCacheTtl,
  type ModelAssistantPrefillMode,
} from "../../protocol/modelConnections.ts";
import type {
  ModelHost,
  ModelHostExchange,
  ModelHostRequestConfig,
  ModelHostResponse,
} from "./ModelHost.ts";
import { validOptionalChatGptPlanFingerprint } from "./ModelHost.ts";

const continuationInstructions = {
  en: "Runtime: The previous response was interrupted. Continue the following response exactly where it ended. Return only the subsequent text, without repeating the prefix or adding a preamble.",
  "zh-CN":
    "Runtime：上一条响应已中断。请从下方正文中断的位置接着写，只返回后续正文，不要重复已写部分或添加开场说明。",
};

export type AssistantPrefill = NonNullable<
  ModelHostExchange["assistantPrefill"]
>;

/** Capability is explicit; sharing a wire shape never establishes support. */
export function assistantPrefillMode(
  config: ModelHostRequestConfig | undefined,
): ModelAssistantPrefillMode {
  const mode = config?.assistantPrefillMode ?? "disabled";
  if (!config || mode === "disabled") return "disabled";
  if (config.provider === "chat_completions")
    return ["assistant", "prefix", "mistral_prefix", "partial"].includes(mode)
      ? mode
      : "disabled";
  if (config.provider === "openai_responses")
    return mode === "assistant" || mode === "partial" ? mode : "disabled";
  if (
    config.provider !== "anthropic_messages" ||
    mode !== "assistant" ||
    config.thinkingMode !== "disabled"
  )
    return "disabled";
  // Only known model families predating Claude 4.6. Unknown aliases fail closed.
  return /^claude-(?:(?:opus|sonnet)-4(?:-[15])?|(?:haiku-4-5)|3(?:-[57])?-(?:opus|sonnet|haiku))(?:-\d{8})?$/u.test(
    config.modelId,
  )
    ? mode
    : "disabled";
}

export function prefillFor(
  request: ModelHostExchange,
  text: string,
): AssistantPrefill | null {
  const mode = assistantPrefillMode(request.modelConfig);
  if (
    !request.modelConfig ||
    request.modelConfig.chatgptPlanAccountFingerprint !== undefined ||
    text.length === 0
  )
    return null;
  // Anthropic rejects a final assistant message ending in whitespace. Do not alter it.
  if (
    mode === "disabled" ||
    (request.modelConfig.provider === "anthropic_messages" && /\s$/u.test(text))
  )
    return {
      text,
      mode: "prompt",
      ...(request.bootstrap.locale === undefined
        ? {}
        : { instruction: continuationInstructions[request.bootstrap.locale] }),
    };
  return { text, mode };
}

export function assertAssistantPrefill(request: ModelHostExchange): void {
  const prefix = request.assistantPrefill;
  if (prefix === undefined) return;
  const supported = prefillFor(request, prefix.text);
  if (prefix.mode !== supported?.mode)
    throw new Error(
      "This request does not support exact assistant prefilling; resend or use a compatible connection.",
    );
}

/** The instruction exists only on the wire, never as a player or author turn. */
export function continuationPrompt(
  text: string,
  instruction = continuationInstructions.en,
): string {
  return `${instruction}\n\n${text}`;
}

export function prefillMessage(
  request: ModelHostExchange,
  anthropic = false,
): Record<string, unknown>[] {
  assertAssistantPrefill(request);
  const prefix = request.assistantPrefill;
  if (prefix === undefined) return [];
  if (prefix.mode === "prompt")
    return [
      {
        role: "user",
        content: continuationPrompt(prefix.text, prefix.instruction),
      },
    ];
  return [
    {
      role: "assistant",
      content: anthropic ? [{ type: "text", text: prefix.text }] : prefix.text,
      ...(prefix.mode === "prefix" || prefix.mode === "mistral_prefix"
        ? { prefix: true }
        : {}),
      ...(prefix.mode === "partial" ? { partial: true } : {}),
    },
  ];
}

/** Merge only the native text of a complete response. Opaque blocks remain untouched. */
export function completeAssistantPrefill(
  request: ModelHostExchange,
  response: ModelHostResponse,
): ModelHostResponse {
  const prefix = request.assistantPrefill;
  if (prefix === undefined) return response;
  const text = response.text ?? "";
  if (prefix.mode === "mistral_prefix" && !text.startsWith(prefix.text))
    throw new Error(
      "The provider did not return the exact assistant prefix required by this connection's prefill mode.",
    );
  const combined = prefix.mode === "mistral_prefix" ? text : prefix.text + text;
  if (combined === prefix.text && (response.toolCalls?.length ?? 0) === 0)
    throw new Error("The model returned an empty continuation.");
  const state = structuredClone(response.providerState);
  if (prefix.mode === "prompt" && state !== undefined) {
    // Reproduce the Runtime instruction on later turns so signed native output
    // (including Google thought steps) is replayed byte-for-byte as received.
    state.continuedPrefixLength = prefix.text.length;
    if (prefix.instruction !== undefined)
      state.continuedPrefixInstruction = prefix.instruction;
  } else if (state?.protocol === "chat_completions") {
    if (
      typeof state.assistantMessage !== "object" ||
      state.assistantMessage === null
    )
      throw new Error("Missing native assistant message");
    (state.assistantMessage as Record<string, unknown>).content = combined;
  } else if (state?.protocol === "anthropic_messages") {
    const part = state.content[0];
    const first =
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "text"
        ? (part as Record<string, unknown>)
        : undefined;
    if (typeof first?.text === "string") first.text = prefix.text + first.text;
    else state.content.unshift({ type: "text", text: prefix.text });
  } else if (state?.protocol === "openai_responses") {
    const first = state.output[0];
    const content: unknown[] | null =
      typeof first === "object" &&
      first !== null &&
      "type" in first &&
      first.type === "message" &&
      "content" in first &&
      Array.isArray(first.content)
        ? first.content
        : null;
    const part = content?.[0];
    if (
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "output_text" &&
      "text" in part &&
      typeof part.text === "string"
    )
      part.text = prefix.text + part.text;
    else
      state.output.unshift({
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: prefix.text }],
      });
  } else
    throw new Error(
      "A complete native response is required before accepting an assistant prefill.",
    );
  return { ...response, text: combined, providerState: state };
}

/** Strip Mistral's echoed prefix from deltas, while verifying every received byte. */
export function assistantPrefillDelta(
  request: ModelHostExchange,
  sink:
    | ((delta: { kind: "text" | "reasoning" | "tool"; text: string }) => void)
    | undefined,
) {
  let remaining =
    request.assistantPrefill?.mode === "mistral_prefix"
      ? request.assistantPrefill.text
      : "";
  return (delta: {
    kind: "text" | "reasoning" | "tool";
    text: string;
  }): void => {
    if (delta.kind !== "text" || remaining === "") {
      sink?.(delta);
      return;
    }
    const size = Math.min(remaining.length, delta.text.length);
    if (delta.text.slice(0, size) !== remaining.slice(0, size)) {
      sink?.({ kind: "tool", text: "" });
      throw new Error(
        "The provider's streamed assistant prefix does not match the saved text.",
      );
    }
    remaining = remaining.slice(size);
    if (delta.text.length > size)
      sink?.({ ...delta, text: delta.text.slice(size) });
  };
}

/** An explicit resend uses the selected connection while retaining the saved conversation. */
export function retargetRequestForRetry(
  original: ModelHostExchange,
  host: ModelHost,
): ModelHostExchange {
  const binding = host.binding();
  const request = structuredClone(original);
  delete request.modelConfig;
  delete request.assistantPrefill;
  request.maxOutputTokens = binding.maxOutputTokens;
  request.bootstrap = retargetFrozenCompilation(original.bootstrap, binding);
  return host.freezeRequest?.(request) ?? request;
}

export function continuePartialRequest(
  original: ModelHostExchange,
  text: string,
  host: ModelHost,
): ModelHostExchange {
  if (host.binding().provider !== original.modelConfig?.provider)
    throw new Error(
      "The selected connection uses an incompatible continuation protocol.",
    );
  const current =
    original.modelConfig?.route === undefined
      ? retargetRequestForRetry(original, host)
      : structuredClone(original);
  const prefix = prefillFor(current, text);
  if (prefix === null)
    throw new Error(
      "The current connection cannot encode the saved response prefix.",
    );
  current.assistantPrefill = prefix;
  return current;
}

interface InterruptedPlayContext {
  status: string;
  canRetry?: boolean;
  freshContextReason?: string;
  importedFromArchive?: true;
  events: V1PlayCallChainEvent[];
  lastRequest: ModelHostExchange | null;
  lastRequestAttempt: number;
}

/** Both player recovery actions use only a matching, whole saved prose prefix. */
function interruptedPlayProse(context: InterruptedPlayContext) {
  if (
    context.status !== "interrupted" ||
    context.importedFromArchive ||
    !context.lastRequest
  )
    return null;
  const last = context.events.findLast((event) => event.kind === "assistant");
  return matchesInterruptedPlayProse(
    last,
    context.lastRequest.exchange,
    context.lastRequestAttempt,
  )
    ? last
    : null;
}

export function matchesInterruptedPlayProse(
  event: V1PlayCallChainEvent | undefined,
  exchange: number | undefined,
  attempt: number,
): event is Extract<V1PlayCallChainEvent, { kind: "assistant" }> {
  return (
    event?.kind === "assistant" &&
    event.status === "interrupted" &&
    event.responseKind === "pending" &&
    event.exchange === exchange &&
    event.attempt === attempt &&
    event.toolFragment === undefined
  );
}

export function playAssistantPrefill(
  context: InterruptedPlayContext,
): AssistantPrefill | null {
  const event = interruptedPlayProse(context);
  return context.lastRequest && event
    ? prefillFor(context.lastRequest, event.text)
    : null;
}

/** A refused draft is reference material for a new response, not an accepted
 * assistant prefix. Ordinary interrupted prose retains exact-prefix recovery. */
export function playAssistantRecovery(
  context: InterruptedPlayContext,
): { kind: "exact" | "regenerate"; text: string } | null {
  const prefix = playAssistantPrefill(context);
  if (prefix !== null) return { kind: "exact", text: prefix.text };
  const request = context.lastRequest;
  if (
    context.status !== "interrupted" ||
    context.canRetry !== true ||
    context.freshContextReason !== undefined ||
    context.importedFromArchive ||
    request?.modelConfig?.provider !== "chat_completions" ||
    request.modelConfig.chatgptPlanAccountFingerprint !== undefined
  )
    return null;
  const event = context.events.findLast((item) => item.kind === "assistant");
  if (
    event?.kind !== "assistant" ||
    event.status !== "interrupted" ||
    event.responseKind !== "empty" ||
    event.providerRefused !== true ||
    event.exchange !== request.exchange ||
    event.attempt !== context.lastRequestAttempt ||
    event.toolFragment !== undefined ||
    !event.text.trim()
  )
    return null;
  return { kind: "regenerate", text: event.text };
}

/** Local acceptance can preserve ordinary prose even on connections without prefill. */
export function acceptablePlayPartial(
  context: InterruptedPlayContext & { lastFailureKind?: string },
) {
  if (!canAcceptPlayEnding(context.lastFailureKind, context.events.at(-1)))
    return undefined;
  const event = interruptedPlayProse(context);
  return event?.text.trim() ? event : undefined;
}

export function canAcceptPlayEnding(
  kind: string | undefined,
  last: V1PlayCallChainEvent | undefined,
) {
  return (
    kind === "outcome_unknown" ||
    kind === "retryable" ||
    kind === "provider_error" ||
    kind === "output_limit" ||
    (kind === undefined && last?.kind === "cancellation")
  );
}

export interface PartialAuthoringResponse {
  request: ModelHostExchange;
  text: string;
  modelItemCount: number;
}

/** Validate new optional persisted recovery evidence without promoting it to native history. */
export function validPartialAuthoringResponse(
  value: unknown,
  itemCount: number,
  items?: unknown[],
): value is PartialAuthoringResponse {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).some(
      (key) => !["request", "text", "modelItemCount"].includes(key),
    ) ||
    typeof v.text !== "string" ||
    v.modelItemCount !== itemCount ||
    typeof v.request !== "object" ||
    v.request === null
  )
    return false;
  const request = v.request as ModelHostExchange;
  return (
    Object.keys(request).every((key) =>
      [
        "bootstrap",
        "toolUniverse",
        "allowedTools",
        "toolCallMode",
        "toolStrategy",
        "tools",
        "appended",
        "worldRevisionBoundaries",
        "requestId",
        "operationId",
        "requestAttempt",
        "exchange",
        "maxOutputTokens",
        "modelConfig",
        "assistantPrefill",
      ].includes(key),
    ) &&
    validPromptCompilation(request.bootstrap) &&
    Array.isArray(request.appended) &&
    request.appended.length === itemCount &&
    (items === undefined || isDeepStrictEqual(request.appended, items)) &&
    request.worldRevisionBoundaries === undefined &&
    validPromptTools(request.tools) &&
    (request.toolUniverse === undefined ||
      validPromptTools(request.toolUniverse)) &&
    (request.allowedTools === undefined ||
      (Array.isArray(request.allowedTools) &&
        request.allowedTools.every((name) => typeof name === "string"))) &&
    (request.toolCallMode === undefined ||
      request.toolCallMode === "validated" ||
      request.toolCallMode === "required") &&
    Number.isSafeInteger(request.exchange) &&
    Number(request.exchange) >= 1 &&
    typeof request.requestId === "string" &&
    Number.isSafeInteger(request.maxOutputTokens) &&
    request.maxOutputTokens > 0 &&
    validModelHostRequestConfig(request.modelConfig) &&
    prefillFor(request, v.text) !== null
  );
}

export function canContinueAuthoringPartial(session: {
  runStatus: string;
  pendingSettlement: unknown;
  modelItems: unknown[];
  exchange: number;
  partialResponse?: PartialAuthoringResponse;
}): boolean {
  const partial = session.partialResponse;
  return (
    session.runStatus === "interrupted" &&
    session.pendingSettlement === null &&
    partial !== undefined &&
    validPartialAuthoringResponse(partial, session.modelItems.length) &&
    partial.request.exchange === session.exchange &&
    isDeepStrictEqual(partial.request.appended, session.modelItems)
  );
}

export function prepareAuthoringPartial(
  session: Parameters<typeof canContinueAuthoringPartial>[0],
  host: ModelHost,
): void {
  if (!canContinueAuthoringPartial(session))
    throw new Error(
      "This interrupted response has no supported text prefix to continue.",
    );
  const partial = session.partialResponse!;
  partial.request = continuePartialRequest(partial.request, partial.text, host);
}

export function validModelHostRequestConfig(
  config: unknown,
): config is ModelHostRequestConfig {
  if (typeof config !== "object" || config === null || Array.isArray(config))
    return false;
  const c = config as Record<string, unknown>;
  return (
    Object.keys(c).every((key) =>
      [
        "provider",
        "modelId",
        "dialect",
        "reasoningEffort",
        "reasoningSummary",
        "thinkingMode",
        "thinkingBudgetTokens",
        "contextWindowTokens",
        "maxOutputTokens",
        "cacheSuffixBreakpoint",
        "anthropicPromptCacheTtl",
        "responsesTurnInstructions",
        "responsesCacheControl",
        "supportsAllowedTools",
        "assistantPrefillMode",
        "chatgptPlanAccountFingerprint",
        "route",
      ].includes(key),
    ) &&
    [
      "chat_completions",
      "anthropic_messages",
      "openai_responses",
      "google_interactions",
    ].includes(String(c.provider)) &&
    typeof c.modelId === "string" &&
    ["standard", "cliproxyapi"].includes(String(c.dialect)) &&
    [
      "provider_default",
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ].includes(String(c.reasoningEffort)) &&
    ["provider_default", "auto", "concise", "detailed", "none"].includes(
      String(c.reasoningSummary),
    ) &&
    ["provider_default", "adaptive", "enabled", "disabled"].includes(
      String(c.thinkingMode),
    ) &&
    (c.thinkingBudgetTokens === null ||
      (Number.isSafeInteger(c.thinkingBudgetTokens) &&
        Number(c.thinkingBudgetTokens) >= 0)) &&
    Number.isSafeInteger(c.contextWindowTokens) &&
    Number(c.contextWindowTokens) > 0 &&
    Number.isSafeInteger(c.maxOutputTokens) &&
    Number(c.maxOutputTokens) > 0 &&
    validOptionalChatGptPlanFingerprint(c) &&
    (c.route === undefined || validFrozenRoute(c.route)) &&
    (c.responsesTurnInstructions === undefined ||
      (c.provider === "openai_responses" &&
        typeof c.responsesTurnInstructions === "boolean")) &&
    (c.responsesCacheControl === undefined ||
      (c.provider === "openai_responses" &&
        c.dialect === "cliproxyapi" &&
        typeof c.responsesTurnInstructions === "boolean" &&
        typeof c.responsesCacheControl === "boolean")) &&
    (c.cacheSuffixBreakpoint === undefined ||
      typeof c.cacheSuffixBreakpoint === "boolean") &&
    (c.anthropicPromptCacheTtl === undefined ||
      (c.provider === "anthropic_messages" &&
        isAnthropicPromptCacheTtl(c.anthropicPromptCacheTtl))) &&
    (c.supportsAllowedTools === undefined ||
      typeof c.supportsAllowedTools === "boolean") &&
    (c.assistantPrefillMode === undefined ||
      (typeof c.assistantPrefillMode === "string" &&
        [
          "disabled",
          "assistant",
          "prefix",
          "mistral_prefix",
          "partial",
        ].includes(c.assistantPrefillMode)))
  );
}

function validFrozenRoute(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 2 &&
    "connectionFingerprint" in value &&
    typeof value.connectionFingerprint === "string" &&
    /^[0-9a-f]{64}$/u.test(value.connectionFingerprint) &&
    "endpointFingerprint" in value &&
    typeof value.endpointFingerprint === "string" &&
    /^[0-9a-f]{64}$/u.test(value.endpointFingerprint)
  );
}
