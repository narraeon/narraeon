import { invalidToolArgumentsProblem } from "../model/ToolArgumentDiagnostics.ts";
import type { ModelRetryEvidence } from "../../protocol/modelRetry.ts";
import type { WorldExtensionRequests } from "../extension/WorldExtensionRequests.ts";
import type { FrozenArtifactPresentation } from "./FileNativePlayPresetStore.ts";
import type {
  ArtifactExtensionSummary,
  ArtifactOperationContext,
  ArtifactStore,
} from "../artifact/FileNativeArtifactStore.ts";
import type {
  ModelHost,
  ModelHostAppendItem,
  ModelHostDelta,
  ModelHostToolCall,
  ModelHostExchange,
  GoogleHopEvidence,
} from "../model/ModelHost.ts";
import { ModelHostCancelledError } from "../model/ModelHost.ts";
import type { ModelUsage } from "../../protocol/modelUsage.ts";
import {
  errorDescription,
  type AiExchangeDiagnostics,
  type AiFailureRecorder,
} from "../model/AiFailureLog.ts";
import type {
  PlayFollowupCompilation,
  PromptCompilation,
} from "../prompt/FileNativePromptCompiler.ts";

/** One completed followup request, projected for the player-visible trace. */
export interface PlayFollowupOutcome {
  id: string;
  displayName: string;
  text: string;
  reasoning?: string;
  usage?: ModelUsage;
  toolCalls: {
    callId: string;
    name: string;
    arguments: unknown;
    ok: boolean;
    markdown: string;
  }[];
  failure?: string;
  retries?: ModelRetryEvidence[];
  requestPreviewStatus?: "attempted" | "completed" | "cancelled";
  requestPreviewRecorded?: boolean;
}

export interface PlayFollowupRun {
  outcomes: PlayFollowupOutcome[];
  extension?: ArtifactExtensionSummary;
}

export interface PlayFollowupObserver {
  onRetry?: (evidence: ModelRetryEvidence) => Promise<void> | void;
  onRequest?: (id: string, request: ModelHostExchange) => Promise<boolean>;
  onGoogleHop?: (id: string, evidence: GoogleHopEvidence) => Promise<void>;
  onProviderDispatch?: (
    id: string,
    name: string,
    request: ModelHostExchange,
    prefix: ModelHostAppendItem[],
  ) => void | Promise<void>;
  onProviderDelta?: (delta: ModelHostDelta) => void;
  onProviderSettled?: () => void;
  onOutcome?: (outcome: PlayFollowupOutcome) => void | Promise<void>;
}

export interface PlayFollowupInput {
  controls?: WorldExtensionRequests;
  presentations?: Record<string, Record<string, FrozenArtifactPresentation>>;
  artifacts: ArtifactStore;
  modelHost: ModelHost;
  followups: readonly PlayFollowupCompilation[];
  /**
   * The frozen main-chain prefix every request is dispatched against. It is
   * captured once, before the first request, so no request can observe another
   * one's prompt or output.
   */
  bootstrap: PromptCompilation;
  prefix: readonly ModelHostAppendItem[];
  toolStrategy: PromptCompilation["toolStrategy"];
  context: ArtifactOperationContext;
  /** Authority endpoint the main model exchange settled on. */
  head: string;
  maxOutputTokens: number;
  failureLog?: AiFailureRecorder;
  observer?: PlayFollowupObserver;
  signal?: AbortSignal;
}

/**
 * Run every follow-up declared by the frozen play preset exactly once after the
 * main model exchange has fully settled.
 *
 * Each request is `prefix + its own prompt` — the prompt replaces rather than
 * appends, so all requests share one identical stable prefix (the main chain
 * itself) and stay invisible to each other. Results only reach the artifact
 * store; nothing here is written back into the chain transcript, so the next
 * player message follows the narrative directly.
 *
 * Follow-ups run strictly after Authority has accepted the exchange. A failure
 * is recorded and the chain returns with the committed story. ChatGPT plan
 * failures stop the remaining follow-ups for this turn.
 */
export async function runPlayFollowupRequests(
  input: PlayFollowupInput,
): Promise<PlayFollowupRun> {
  if (input.followups.length === 0) return { outcomes: [] };

  await input.artifacts.beginOperation(input.context);
  await input.artifacts.markCoreCommitted(input.context, input.head);
  await input.artifacts.beginExtension(input.context);

  const prefix = structuredClone(input.prefix) as ModelHostAppendItem[];
  const outcomes: PlayFollowupOutcome[] = [];
  const completed: string[] = [];
  const chatgptPlan =
    input.modelHost.binding().chatgptPlanAccountFingerprint !== undefined;
  let failure: string | undefined;

  for (const followup of input.followups) {
    if (signalWasAborted(input.signal)) {
      failure ??= "The follow-up request was cancelled.";
      break;
    }
    const lease = await input.controls?.acquire(
      input.context.worldId,
      {
        playPresetId: input.context.playPresetId,
        requestId: followup.id,
        ...(followup.extensionControl === undefined
          ? {}
          : { extensionControl: followup.extensionControl }),
      },
      input.signal,
    );
    if (lease?.signal.aborted) {
      lease.release();
      continue;
    }
    let outcome: PlayFollowupOutcome;
    try {
      outcome = await runOne(
        input,
        followup,
        prefix,
        lease?.signal ?? input.signal,
      );
    } finally {
      lease?.release();
    }
    if (signalWasAborted(input.signal)) {
      failure ??= "The follow-up request was cancelled.";
      outcomes.push(outcome);
      await input.observer?.onOutcome?.(outcome);
      break;
    }
    outcomes.push(outcome);
    await input.observer?.onOutcome?.(outcome);
    if (outcome.failure === undefined) completed.push(followup.id);
    else {
      failure ??= outcome.failure;
      // A failed plan request ends the automatic sequence, leaving the
      // committed main story intact.
      if (chatgptPlan) break;
    }
  }

  const extension =
    failure === undefined
      ? await input.artifacts.completeExtension(
          input.context.worldId,
          input.context.operationId,
          completed,
        )
      : await input.artifacts.failExtension(
          input.context.worldId,
          input.context.operationId,
          "recovery_required",
          failure,
          completed,
        );
  return { outcomes, extension };
}

async function runOne(
  input: PlayFollowupInput,
  followup: PlayFollowupCompilation,
  prefix: ModelHostAppendItem[],
  requestSignal?: AbortSignal,
): Promise<PlayFollowupOutcome> {
  const frozenPresentations =
    input.presentations?.[followup.id] ?? followup.frozenPresentations;
  const outcome: PlayFollowupOutcome = {
    id: followup.id,
    displayName: followup.displayName,
    text: "",
    toolCalls: [],
  };
  const requestContext = {
    ...input.context,
    ...(followup.extensionControl === undefined
      ? {}
      : { extensionControl: structuredClone(followup.extensionControl) }),
    ...(frozenPresentations === undefined ? {} : { frozenPresentations }),
    requestId: followup.id,
    displayName: followup.displayName,
    requestAttempt: 1,
    maxArtifactBytes: followup.maxArtifactBytes,
    declarations: structuredClone(followup.artifacts),
    ...(followup.frozenResources === undefined
      ? {}
      : { frozenResources: structuredClone(followup.frozenResources) }),
  };
  let responseDiagnostics: AiExchangeDiagnostics | undefined;
  try {
    await input.artifacts.beginRequestAttempt(requestContext);
    requestSignal?.throwIfAborted();
    let response: Awaited<ReturnType<ModelHost["exchange"]>>;
    try {
      const request: ModelHostExchange = {
        bootstrap: structuredClone(input.bootstrap),
        tools: structuredClone(followup.tools),
        // Old snapshots froze only main-chain tools. Preserve their original
        // followup wire request rather than inventing a new frozen universe.
        toolUniverse: structuredClone(
          followup.allowedTools.every((name) =>
            input.bootstrap.toolUniverse.some((tool) => tool.name === name),
          )
            ? input.bootstrap.toolUniverse
            : followup.tools,
        ),
        allowedTools: [...followup.allowedTools],
        ...(input.bootstrap.provider.protocol === "google_interactions"
          ? {
              toolCallMode: followup.artifacts.some(({ required }) => required)
                ? "required"
                : "validated",
            }
          : {}),
        toolStrategy: input.toolStrategy,
        // The prompt replaces the previous followup's prompt instead of being
        // appended after it: every request sees exactly the main-chain prefix.
        appended: [
          ...structuredClone(prefix),
          {
            kind: "prompt_delta",
            ...(input.bootstrap.provider.protocol === "openai_responses"
              ? { requestScoped: true as const }
              : {}),
            logicalMessages: structuredClone(followup.logicalMessages),
          },
        ],
        requestId: followup.id,
        operationId: input.context.operationId,
        requestAttempt: 1,
        exchange: 1,
        maxOutputTokens: input.maxOutputTokens,
      };
      try {
        outcome.requestPreviewRecorded =
          (await input.observer?.onRequest?.(followup.id, request)) ?? false;
      } catch {
        // Diagnostic recording must not change the provider request.
      }
      requestSignal?.throwIfAborted();
      outcome.requestPreviewStatus = "attempted";
      await input.observer?.onProviderDispatch?.(
        followup.id,
        followup.displayName,
        request,
        prefix,
      );
      response = await input.modelHost.exchange(request, {
        ...(requestSignal === undefined ? {} : { signal: requestSignal }),
        onRetry: async (evidence) => {
          (outcome.retries ??= [])[evidence.retry - 1] = evidence;
          await input.observer?.onRetry?.(evidence);
        },
        onGoogleHop: (evidence) =>
          input.observer?.onGoogleHop?.(followup.id, evidence),
        ...(input.controls !== undefined
          ? { retainLateExtensionResponse: true }
          : {}),
        onDelta: (delta) => input.observer?.onProviderDelta?.(delta),
      });
      if (input.signal?.aborted === true)
        throw new ModelHostCancelledError(
          "The player cancelled the follow-up model request; its response was not committed.",
        );
    } finally {
      input.observer?.onProviderSettled?.();
    }
    outcome.requestPreviewStatus = "completed";
    responseDiagnostics = response.diagnostics;
    if (response.diagnostics !== undefined)
      await input.failureLog?.recordExchangeIfActive(response.diagnostics);
    outcome.text = response.text ?? "";
    if (response.reasoningContent !== undefined)
      outcome.reasoning = response.reasoningContent;
    if (response.usage !== undefined)
      outcome.usage = structuredClone(response.usage);
    // One request, one pass: tool results are recorded for the trace but never
    // fed back for another exchange.
    for (const call of response.toolCalls ?? []) {
      const result = await executeArtifactCall(input, requestContext, call);
      outcome.toolCalls.push({
        callId: call.id,
        name: call.name,
        arguments: structuredClone(call.arguments),
        ok: result.ok,
        markdown: result.markdown,
      });
    }
    const failedTools = outcome.toolCalls.filter(({ ok }) => !ok);
    if (failedTools.length > 0)
      outcome.failure = `Follow-up request ${followup.id} could not save its artifacts.`;
    if (failedTools.length > 0 && response.diagnostics !== undefined)
      await input.failureLog?.recordFailure({
        exchange: response.diagnostics,
        failures: [
          {
            kind: "tool_execution",
            message: `The artifact tool for follow-up request ${followup.id} was rejected.`,
            details: { calls: structuredClone(failedTools) },
          },
        ],
      });
    const missing = followup.artifacts
      .filter(({ required }) => required)
      .filter(
        ({ name }) =>
          !outcome.toolCalls.some(
            ({ ok, name: toolName, arguments: args }) =>
              ok &&
              toolName === "artifact_emit" &&
              (args as { output?: unknown })?.output === name,
          ),
      )
      .map(({ name }) => name);
    if (missing.length > 0) {
      outcome.failure = `Follow-up request ${followup.id} did not submit required artifacts: ${missing.join(", ")}`;
      if (response.diagnostics !== undefined)
        await input.failureLog?.recordFailure({
          exchange: response.diagnostics,
          failures: [
            {
              kind: "format_validation",
              message: outcome.failure,
              details: { missing },
            },
          ],
        });
    } else if (failedTools.length === 0 && response.diagnostics !== undefined)
      await input.failureLog?.resolve({
        exchange: response.diagnostics,
        message: `Follow-up request ${followup.id} recovered during a later model exchange.`,
      });
  } catch (error: unknown) {
    if (
      outcome.requestPreviewStatus !== undefined &&
      (requestSignal?.aborted || error instanceof ModelHostCancelledError)
    )
      outcome.requestPreviewStatus = "cancelled";
    outcome.failure =
      error instanceof Error
        ? error.message
        : `Follow-up request ${followup.id} failed.`;
    if (responseDiagnostics !== undefined)
      await input.failureLog?.recordFailure({
        exchange: responseDiagnostics,
        failures: [
          {
            kind: "runtime_post_processing",
            message: outcome.failure,
            error: errorDescription(error),
          },
        ],
      });
  }
  await input.artifacts.finishRequest?.(
    requestContext,
    outcome.failure !== undefined,
  );
  return outcome;
}

function signalWasAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function executeArtifactCall(
  input: PlayFollowupInput,
  context: {
    requestId: string;
    requestAttempt: number;
    maxArtifactBytes: number;
    declarations: PlayFollowupCompilation["artifacts"];
  } & ArtifactOperationContext,
  call: ModelHostToolCall,
): Promise<{ ok: boolean; markdown: string }> {
  if (call.name !== "artifact_emit" && call.name !== "artifact_clear")
    return {
      ok: false,
      markdown: `# Runtime tool rejected\n\nThe follow-up request did not provide ${call.name}.`,
    };
  const args = call.arguments;
  const invalidJson = invalidToolArgumentsProblem(
    args,
    input.bootstrap.locale ?? "en",
  );
  if (invalidJson !== null) return { ok: false, markdown: invalidJson };
  if (
    typeof args !== "object" ||
    args === null ||
    Array.isArray(args) ||
    typeof (args as { output?: unknown }).output !== "string"
  )
    return {
      ok: false,
      markdown:
        "# Runtime argument error\n\nThe artifact tool requires an output name.",
    };
  const output = (args as { output: string }).output;
  return call.name === "artifact_emit"
    ? input.artifacts.emit({
        context,
        output,
        payload: (args as { payload?: unknown }).payload,
        toolCallId: call.id,
      })
    : input.artifacts.clear({ context, output, toolCallId: call.id });
}
