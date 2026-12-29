import type { MediaIndexUpdate } from "../prompt/MediaIndex.ts";
import type { ModelRetryEvidence } from "../../protocol/modelRetry.ts";
import type { V1PlayerActionIdentity } from "../../protocol/v1.ts";
import { actionModelText } from "../../shared/action-identity.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import { playerInputText } from "../../shared/turn-guide.ts";
import type {
  AnthropicPromptCacheTtl,
  ModelPromptCacheStrategy,
  ModelProviderKind,
  ModelProviderDialect,
  ModelReasoningEffort,
  ModelReasoningSummary,
  ModelThinkingMode,
  ModelAssistantPrefillMode,
} from "../../protocol/modelConnections.ts";
import type {
  ModelUsage as ModelHostUsage,
  ModelUsageField as ModelHostUsageField,
} from "../../protocol/modelUsage.ts";
export type { ModelHostUsage, ModelHostUsageField };
import type { ProviderExchangeState } from "./ProviderExchangeState.ts";
import type { PromptCompilation } from "../prompt/FileNativePromptCompiler.ts";
import type { RuntimeToolDefinitionStrategy } from "../prompt/FileNativeToolRegistry.ts";
import type { AiExchangeDiagnostics } from "./AiFailureLog.ts";

/**
 * Runtime's provider port for an append-only model operation.
 *
 * The compiler owns the bootstrap and prompt-delta contents. A host only
 * transports those already compiled messages and returns provider protocol
 * state; it must not parse play-preset files or invent Runtime tools.
 */
export interface ModelHostToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export type ModelHostCacheStrategy = ModelPromptCacheStrategy;

/**
 * The protocol identity frozen for one logical model operation. Credentials
 * are deliberately absent; rotating a secret does not change this binding.
 */
export interface ModelHostBinding {
  provider: ModelProviderKind;
  endpointFingerprint: string;
  connectionFingerprint?: string;
  modelId: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  protocolConfigFingerprint: string;
  /** Optional only for bindings written before cache policy became visible. */
  cacheStrategy?: ModelHostCacheStrategy;
  /** Nonsecret account binding for the dedicated ChatGPT Responses wire path. */
  chatgptPlanAccountFingerprint?: string;
}

export function compatibleModelHostContinuation(
  left: ModelHostBinding,
  right: ModelHostBinding,
): boolean {
  return (
    left.provider === right.provider &&
    left.chatgptPlanAccountFingerprint === right.chatgptPlanAccountFingerprint
  );
}

export type FrozenConnectionRoute = Pick<
  ModelHostBinding,
  "connectionFingerprint" | "endpointFingerprint"
>;

export function validOptionalConnectionFingerprint(
  value: Record<string, unknown>,
): boolean {
  return (
    value.connectionFingerprint === undefined ||
    (typeof value.connectionFingerprint === "string" &&
      /^[0-9a-f]{64}$/u.test(value.connectionFingerprint))
  );
}

export function validOptionalChatGptPlanFingerprint(
  value: Record<string, unknown>,
): boolean {
  const fingerprint = value.chatgptPlanAccountFingerprint;
  return (
    fingerprint === undefined ||
    (value.provider === "openai_responses" &&
      typeof fingerprint === "string" &&
      /^[0-9a-f]{64}$/u.test(fingerprint))
  );
}

export function equalModelHostBinding(
  left: ModelHostBinding,
  right: ModelHostBinding,
): boolean {
  return (
    compatibleModelHostContinuation(left, right) &&
    left.endpointFingerprint === right.endpointFingerprint &&
    left.modelId === right.modelId &&
    left.contextWindowTokens === right.contextWindowTokens &&
    left.maxOutputTokens === right.maxOutputTokens &&
    left.protocolConfigFingerprint === right.protocolConfigFingerprint &&
    left.cacheStrategy === right.cacheStrategy
  );
}

export type ModelHostAppendItem =
  | {
      /** A mechanical Runtime fact, separate from player originals and author prompts. */
      kind: "runtime_notice";
      notice:
        | "accepted_partial"
        | "checkpoint_rounds"
        | "continuation"
        | "tool_step"
        | "turn_guide"
        | "response_correction"
        | "media_index";
      text: string;
      /** Structured catalogue delta; Provider encoders send only text. */
      mediaIndexUpdate?: MediaIndexUpdate;
      /** Source-separated projections for the current Responses turn guide. */
      responsesInstructions?: { fixed: string; player: string };
    }
  | {
      kind: "prompt_delta";
      /** A followup task for this dispatch only, outside conversation history. */
      requestScoped?: true;
      logicalMessages: PromptCompilation["logicalMessages"];
    }
  | {
      kind: "player";
      text: string;
      /** Locale of the v1 input boundary; absent in released transcripts and requests. */
      inputBoundary?: AppLocale;
      action?: V1PlayerActionIdentity;
    }
  | {
      /** A non-play user turn, such as an authoring conversation message. */
      kind: "user";
      text: string;
    }
  | {
      kind: "assistant";
      text: string;
      reasoningContent?: string;
      providerState?: ProviderExchangeState;
      toolCalls: ModelHostToolCall[];
    }
  | {
      kind: "tool";
      toolCallId: string;
      markdown: string;
      /** Provider-visible failure state; Anthropic encodes this as is_error. */
      isError?: boolean;
      /** Runtime-only provenance for originals sent in a history-read receipt. */
      completeHistoryRefs?: string[];
      /** Runtime-only index entry already communicated in a media_propose receipt. */
      mediaIndexUpdate?: MediaIndexUpdate;
    };

/** Credential-free encoding settings frozen per request, not per context. */
export interface ModelHostRequestConfig {
  provider: ModelProviderKind;
  modelId: string;
  dialect: ModelProviderDialect;
  reasoningEffort: ModelReasoningEffort;
  reasoningSummary: ModelReasoningSummary;
  thinkingMode: ModelThinkingMode;
  thinkingBudgetTokens: number | null;
  contextWindowTokens: number;
  maxOutputTokens: number;
  /** Absent in requests frozen before the transcript breakpoint existed. */
  cacheSuffixBreakpoint?: boolean;
  /** Older Anthropic snapshots omit the field and encode the default 5-minute cache. */
  anthropicPromptCacheTtl?: AnthropicPromptCacheTtl;
  /** Absent from historical Responses snapshots with the original wire encoding. */
  responsesTurnInstructions?: boolean;
  responsesCacheControl?: boolean;
  /** Absent in older snapshots; use the selected connection setting. */
  supportsAllowedTools?: boolean;
  assistantPrefillMode?: ModelAssistantPrefillMode;
  chatgptPlanAccountFingerprint?: string;
  route?: FrozenConnectionRoute;
}

export interface ModelHostExchange {
  /** Explicit incomplete text input, separate from completed native transcript. */
  assistantPrefill?: {
    text: string;
    /** Frozen Runtime instruction for prompt-based continuation. */
    instruction?: string;
    mode: Exclude<ModelAssistantPrefillMode, "disabled"> | "prompt";
  };
  modelConfig?: ModelHostRequestConfig;
  bootstrap: PromptCompilation;
  /** Stable definitions for the complete logical operation. */
  toolUniverse?: PromptCompilation["tools"];
  /** Current Runtime execution gate; providers must not own this decision. */
  allowedTools?: string[];
  /** A stage can constrain tool choice even if it allows the full tool universe. */
  toolCallMode?: "validated" | "required";
  toolStrategy?: RuntimeToolDefinitionStrategy;
  tools: PromptCompilation["tools"];
  appended: ModelHostAppendItem[];
  /** Runtime-validated revision boundaries, indexed into the immutable transcript. */
  worldRevisionBoundaries?: {
    currentEpochId: string;
    entries: {
      itemIndex: number;
      epochId: string;
      baseHead: string;
      markdown: string;
    }[];
  };
  /** Stable request identity for traces and scripted hosts. */
  requestId?: string;
  operationId?: string;
  requestAttempt?: number;
  exchange?: number;
  maxOutputTokens: number;
}

export interface ModelHostResponse {
  text?: string;
  reasoningContent?: string;
  /** Provider-declared terminal status/reason, kept outside narrative. */
  stopReason?: string;
  providerState?: ProviderExchangeState;
  usage?: ModelHostUsage;
  toolCalls?: ModelHostToolCall[];
  /** Ephemeral raw Provider exchange; callers persist it only after failures. */
  diagnostics?: AiExchangeDiagnostics;
}

/**
 * One fragment received from a streaming Provider response. It never becomes
 * world Authority or committed narrative by itself; the production play call
 * chain may project it into its explicit model-call trace.
 */
export interface ModelHostDelta {
  kind: "reasoning" | "text" | "tool";
  text: string;
}

export interface ModelHostExchangeObserver {
  onRetry?: (evidence: ModelRetryEvidence) => Promise<void> | void;
  onDelta?: (delta: ModelHostDelta) => void;
  /** Sanitized evidence for one Google dispatch, updated as it progresses. */
  onGoogleHop?: (evidence: GoogleHopEvidence) => Promise<void> | void;
  /** Dispatch attempt identity; does not alter the frozen provider request. */
  diagnosticAttempt?: number;
  /** Explicit user cancellation for this logical dispatch. */
  signal?: AbortSignal;
  /** A closed extension may retain a complete late response as diagnostics only. */
  retainLateExtensionResponse?: boolean;
}

export interface GoogleHopEvidence {
  exchange: number;
  attempt: number;
  hop: number;
  tokenSupplied: boolean;
  status:
    | "attempted"
    | "completed"
    | "requires_action"
    | "requires_continuation"
    | "failed"
    | "cancelled"
    | "incomplete"
    | "interrupted"
    | "rejected";
  httpStatus?: number;
  usage?: Record<string, number>;
  request?: ModelHostWireRequest;
}

/** Credential-free projection of the exact request body a host will send. */
export interface ModelHostWireRequest {
  provider: ModelProviderKind;
  method: "POST";
  endpointPath: string;
  headerNames: string[];
  body: unknown;
  /** Diagnostic sources merged into a single Google system_instruction. */
  systemInstructionSources?: { promptId?: string; sources: string[] }[];
  redactedProviderContinuation?: true;
  googleHops?: GoogleHopEvidence[];
}

/** The bound connection's local text for compiling a new prompt. */
export interface ModelConnectionPrompt {
  readonly connectionName: string;
  readonly markdown: string;
}

export interface ModelHost {
  modelPrompt?(): ModelConnectionPrompt | undefined;
  requestConfig?(): ModelHostRequestConfig;
  freezeRequest?(request: ModelHostExchange): ModelHostExchange;
  /** Optional credential-free production encoding, used only for request diagnostics. */
  previewRequest?(request: ModelHostExchange): ModelHostWireRequest;
  previewAuthoringRequest?(request: ModelHostExchange): ModelHostWireRequest;
  binding(): ModelHostBinding;
  exchange(
    request: ModelHostExchange,
    observer?: ModelHostExchangeObserver,
  ): Promise<ModelHostResponse>;
}

/** The persisted operation binding is unavailable in the current Runtime. */
export class ModelHostBindingMismatchError extends Error {
  readonly kind = "binding_mismatch" as const;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelHostBindingMismatchError";
  }
}

/** The logical session cannot continue without its provider-native payload. */
export class ModelHostContinuationError extends Error {
  readonly kind = "continuation_unavailable" as const;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelHostContinuationError";
  }
}

/** A deterministic provider failure: the operation may be failed safely. */
export interface ModelHostFailureOptions extends ErrorOptions {
  /** Sanitized Provider fields that diagnostics may persist without reparsing wire bytes. */
  details?: unknown;
}

export class ModelHostFailureError extends Error {
  readonly kind = "failed" as const;
  readonly details?: unknown;

  constructor(message: string, options?: ModelHostFailureOptions) {
    super(message, options);
    this.name = "ModelHostFailureError";
    if (options?.details !== undefined) this.details = options.details;
  }
}

/** Reject provider-confirmed truncation before accepting text or tool calls. */
export function assertModelOutputComplete(stopReason: unknown): void {
  if (
    stopReason === "length" ||
    stopReason === "max_tokens" ||
    stopReason === "max_output_tokens" ||
    stopReason === "incomplete:max_output_tokens"
  ) {
    throw new ModelHostFailureError(
      "The model response reached the output token limit before completion. The request can be resent with a larger output budget.",
      { details: { code: "model_output_limit", stopReason } },
    );
  }
}

/** Classify length-limit diagnostics independently from the ability to replay. */
export function isModelHostTokenLimitFailure(error: unknown): boolean {
  if (!(error instanceof ModelHostFailureError)) return false;
  if (failureDetailStrings(error.details).includes("model_output_limit"))
    return true;
  const evidence = [error.message, ...failureDetailStrings(error.details)]
    .join("\n")
    .toLocaleLowerCase("und");
  return [
    /context[_ -](?:length|window)[_ -](?:exceeded|overflow)/u,
    /maximum context length/u,
    /prompt[_ -](?:is[_ -])?too[_ -]long/u,
    /too many input tokens/u,
    /input (?:is )?too long/u,
  ].some((pattern) => pattern.test(evidence));
}

function failureDetailStrings(
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): string[] {
  if (typeof value === "string" || typeof value === "number")
    return [String(value)];
  if (value === null || typeof value !== "object" || depth >= 4) return [];
  if (seen.has(value)) return [];
  seen.add(value);
  const children = Array.isArray(value) ? value : Object.values(value);
  return children
    .slice(0, 64)
    .flatMap((child) => failureDetailStrings(child, depth + 1, seen));
}

/** The provider outcome cannot be replayed without risking a duplicate response. */
export class ModelHostOutcomeUnknownError extends Error {
  readonly kind = "unknown" as const;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelHostOutcomeUnknownError";
  }
}

/** The player explicitly stopped a dispatched request; it remains non-replayable. */
export class ModelHostCancelledError extends ModelHostOutcomeUnknownError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelHostCancelledError";
  }
}

export type ScriptedModelHostStep =
  | ({ outcome: "response"; continuation?: "available" | "lost" } & Omit<
      ModelHostResponse,
      "providerState"
    > & {
        providerState?: ProviderExchangeState;
        deltas?: ModelHostDelta[];
      })
  | { outcome: "failure"; message: string }
  | { outcome: "unknown"; message: string };

/** Deterministic adapter for exercising the true external ModelHost port. */
/**
 * Deterministic test double. Its synthetic provider state is fixture data, not
 * a production continuation codec; real adapters must retain returned native
 * state and never call scriptedProviderState.
 */
export class ScriptedModelHost implements ModelHost {
  readonly requests: ModelHostExchange[] = [];
  readonly #binding: ModelHostBinding;
  readonly #steps: ScriptedModelHostStep[];
  #responseIndex = 0;

  constructor(input: {
    binding: ModelHostBinding;
    steps: ScriptedModelHostStep[];
  }) {
    this.#binding = structuredClone(input.binding);
    this.#steps = structuredClone(input.steps);
  }

  binding(): ModelHostBinding {
    return structuredClone(this.#binding);
  }

  exchange(
    request: ModelHostExchange,
    observer?: ModelHostExchangeObserver,
  ): Promise<ModelHostResponse> {
    this.requests.push(structuredClone(request));
    const step = this.#steps.shift();
    if (step === undefined)
      return Promise.reject(new Error("scripted ModelHost steps exhausted"));
    if (step.outcome === "failure")
      return Promise.reject(new ModelHostFailureError(step.message));
    if (step.outcome === "unknown")
      return Promise.reject(new ModelHostOutcomeUnknownError(step.message));
    const { outcome: _outcome, continuation, deltas, ...response } = step;
    void _outcome;
    for (const delta of deltas ?? [])
      observer?.onDelta?.(structuredClone(delta));
    const providerState =
      response.providerState ??
      (continuation !== "lost"
        ? scriptedProviderState(
            this.#binding.provider,
            this.#responseIndex,
            response,
          )
        : undefined);
    this.#responseIndex += 1;
    return Promise.resolve({
      ...structuredClone(response),
      ...(providerState === undefined
        ? {}
        : { providerState: structuredClone(providerState) }),
    });
  }
}

function scriptedProviderState(
  provider: ModelProviderKind,
  responseIndex: number,
  response: Omit<ModelHostResponse, "providerState">,
): ProviderExchangeState {
  if (provider === "openai_responses") {
    const output: unknown[] = [];
    if (response.reasoningContent !== undefined)
      output.push({
        type: "reasoning",
        summary: [{ type: "summary_text", text: response.reasoningContent }],
      });
    if (response.text !== undefined)
      output.push({
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: response.text }],
      });
    for (const call of response.toolCalls ?? [])
      output.push({
        type: "function_call",
        call_id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.arguments),
      });
    return {
      protocol: "openai_responses",
      output,
      responseId: `scripted-${responseIndex}`,
    };
  }
  if (provider === "anthropic_messages") {
    const content: unknown[] = [];
    if (response.reasoningContent !== undefined)
      content.push({ type: "thinking", thinking: response.reasoningContent });
    if (response.text !== undefined)
      content.push({ type: "text", text: response.text });
    for (const call of response.toolCalls ?? [])
      content.push({
        type: "tool_use",
        id: call.id,
        name: call.name,
        input: structuredClone(call.arguments),
      });
    return {
      protocol: "anthropic_messages",
      content,
      responseId: `scripted-${responseIndex}`,
    };
  }
  return {
    protocol: "chat_completions",
    assistantMessage: {
      role: "assistant",
      content: response.text ?? null,
      ...(response.reasoningContent === undefined
        ? {}
        : { reasoning_content: response.reasoningContent }),
      ...((response.toolCalls ?? []).length === 0
        ? {}
        : {
            tool_calls: response.toolCalls!.map((call) => ({
              id: call.id,
              type: "function",
              function: {
                name: call.name,
                arguments: JSON.stringify(call.arguments),
              },
            })),
          }),
    },
  };
}

export function worldRevisionSystemBoundaryText(boundary: {
  epochId: string;
  baseHead: string;
}): string {
  return `# Runtime world-revision epoch boundary\n\nThe current epoch is ${boundary.epochId}, based on ${boundary.baseHead}. All prior search cursors and read authorizations are invalid. Re-read before writing, except for materials legitimately preloaded in the current revision.`;
}

/** Encoding and request-context display use the same four-protocol mapping. */
export function worldRevisionBoundaryEncoding(
  protocol: ModelProviderKind,
  markdown: string,
): {
  message: { role: "system" | "developer" | "user"; content: string };
  promoteToSystem: boolean;
} {
  switch (protocol) {
    case "chat_completions":
      return {
        message: { role: "system", content: markdown },
        promoteToSystem: false,
      };
    case "openai_responses":
      return {
        message: { role: "developer", content: markdown },
        promoteToSystem: false,
      };
    case "anthropic_messages":
    case "google_interactions":
      return {
        message: {
          role: "user",
          content: `# Runtime notice: world-revision epoch transition\n\n${markdown}`,
        },
        promoteToSystem: true,
      };
  }
}

/** Preserve released requests without a model-facing projection byte for byte. */
export function modelHostInputText(
  item: Extract<
    ModelHostAppendItem,
    { kind: "player" | "user" | "runtime_notice" }
  >,
): string {
  return item.kind === "player" && item.inputBoundary !== undefined
    ? playerInputText(
        item.inputBoundary,
        actionModelText(item.text, item.action),
      )
    : item.text;
}
