import {
  initialWorldPreloadNotice,
  renderPromptDeltaMessage,
  type PromptCompilation,
} from "../prompt/FileNativePromptCompiler.ts";
import {
  defaultRuntimeToolDefinitionStrategy,
  portableRuntimeToolInputSchema,
  type RuntimeToolDefinitionStrategy,
} from "../prompt/FileNativeToolRegistry.ts";
import { continuationPrompt } from "./AssistantPrefill.ts";
import type { FileNativeModelConnection } from "./FileNativeModelConnection.ts";
import {
  ModelHostContinuationError,
  worldRevisionTransitionText,
  type ModelHostAppendItem,
  type ModelHostExchange,
} from "./ModelHost.ts";

type FrozenModelHostExchange = ModelHostExchange & {
  toolUniverse: NonNullable<ModelHostExchange["toolUniverse"]>;
};

export function isProperToolSubset(
  allowedTools: readonly string[],
  tools: readonly { name: string }[],
): boolean {
  const allowedNames = new Set(allowedTools);
  const toolNames = new Set(tools.map((tool) => tool.name));
  return (
    allowedNames.size > 0 &&
    allowedNames.size < toolNames.size &&
    [...allowedNames].every((name) => toolNames.has(name))
  );
}

/**
 * A frozen policy is present when the caller supplies the logical operation's
 * complete tool universe. All play lifecycles share this one ModelHost seam.
 */
export function hasFrozenToolPolicy(request: ModelHostExchange): boolean {
  return frozenToolPolicy(request) !== null;
}

function frozenToolPolicy(
  request: ModelHostExchange,
): FrozenModelHostExchange | null {
  if (!("toolUniverse" in request && request.toolUniverse !== undefined))
    return null;
  return request as FrozenModelHostExchange;
}

export function providerToolDefinitions(
  request: ModelHostExchange,
): PromptCompilation["tools"] {
  const policy = frozenToolPolicy(request);
  return (policy?.toolUniverse ?? request.tools).map((tool) => {
    if (!hasUnsupportedProviderToolSchemaRoot(tool.inputSchema)) return tool;
    const portableInputSchema = portableRuntimeToolInputSchema(tool.name);
    if (portableInputSchema === null)
      throw new Error(
        `Provider tool ${tool.name} uses oneOf, allOf, or anyOf at the input schema root`,
      );
    if (hasUnsupportedProviderToolSchemaRoot(portableInputSchema))
      throw new Error(
        `Provider tool ${tool.name} has no portable root-object input schema`,
      );
    // Released play contexts freeze their logical tool universe. Migrate only
    // the Provider wire projection of the old root-union schema; Runtime keeps
    // validating the original source-specific contract and the persisted
    // transcript remains untouched.
    return {
      ...tool,
      inputSchema: portableInputSchema,
    };
  });
}

function hasUnsupportedProviderToolSchemaRoot(schema: object): boolean {
  return ["oneOf", "allOf", "anyOf"].some((keyword) =>
    Object.prototype.hasOwnProperty.call(schema, keyword),
  );
}

export function providerAllowedTools(request: ModelHostExchange): string[] {
  const policy = frozenToolPolicy(request);
  if (policy !== null) return [...(policy.allowedTools ?? [])];
  return request.tools.map((tool) => tool.name);
}

export function providerToolStrategy(
  request: ModelHostExchange,
  provider: FileNativeModelConnection["provider"],
): RuntimeToolDefinitionStrategy {
  const policy = frozenToolPolicy(request);
  if (policy?.toolStrategy !== undefined) return policy.toolStrategy;
  return defaultRuntimeToolDefinitionStrategy(provider);
}

/** Synthetic bootstrap only: never manufacture a provider continuation or a story event. */
export function initialWorldContext(request: ModelHostExchange) {
  const preload = request.bootstrap.provider.preload;
  if (preload === undefined) return undefined;
  // Keep the frozen ID canonical. Only the synthetic wire pair can be renamed.
  const used = new Set<string>();
  for (const item of request.appended) {
    if (item.kind === "tool") used.add(item.toolCallId);
    if (item.kind === "assistant")
      for (const call of item.toolCalls) used.add(call.id);
  }
  let callId = preload.callId;
  for (let suffix = 1; used.has(callId); suffix++)
    callId = preload.callId + "_" + suffix;
  return {
    ...preload,
    callId,
    name: "runtime_load_context",
    notice: {
      role: "user",
      content:
        preload.notice ??
        initialWorldPreloadNotice("en", request.bootstrap.provider.protocol),
    },
  };
}

/** Replay the instruction that preceded the untouched native suffix. */
export function continuationInput(
  item: Extract<ModelHostAppendItem, { kind: "assistant" }>,
) {
  const length = item.providerState?.continuedPrefixLength;
  if (length === undefined) return [];
  if (!Number.isSafeInteger(length) || length <= 0 || length > item.text.length)
    throw continuationError("Invalid saved partial response");
  return [
    {
      role: "user",
      content: continuationPrompt(
        item.text.slice(0, length),
        item.providerState?.continuedPrefixInstruction,
      ),
    },
  ];
}

export function continuationError(
  protocol: string,
): ModelHostContinuationError {
  return new ModelHostContinuationError(
    `${protocol} continuation payload is missing or incompatible; start a fresh model context instead of rebuilding it from parsed text, reasoning, or tool calls`,
  );
}

/** Only the revision service's validated durable epoch boundaries may carry
 * Runtime-system instructions into the existing conversation. */
function worldRevisionBoundaryForItem(
  request: ModelHostExchange,
  item: ModelHostAppendItem,
) {
  const boundary = request.worldRevisionBoundaries?.entries.find(
    ({ itemIndex }) => request.appended[itemIndex] === item,
  );
  if (boundary === undefined) return undefined;
  if (item.kind !== "prompt_delta" || item.requestScoped === true)
    throw new Error("Invalid Runtime world-revision epoch boundary");
  const message = item.logicalMessages[0];
  if (
    item.logicalMessages.length !== 1 ||
    message?.role !== "runtime_system" ||
    message.markdown !== boundary.markdown ||
    message.blocks.length !== 1 ||
    message.blocks[0]?.source !==
      `runtime:world-revision-epoch:${boundary.epochId}` ||
    message.blocks[0]?.markdown !== boundary.markdown
  )
    throw new Error("Invalid Runtime world-revision epoch boundary");
  return boundary;
}

export function currentWorldRevisionBoundary(request: ModelHostExchange) {
  const boundaries = request.worldRevisionBoundaries;
  const current = boundaries?.entries.findLast(
    ({ epochId }) => epochId === boundaries.currentEpochId,
  );
  if (current === undefined) return undefined;
  const item = request.appended[current.itemIndex];
  if (item === undefined)
    throw new Error("Invalid Runtime world-revision epoch boundary");
  return worldRevisionBoundaryForItem(request, item);
}

export function worldRevisionDeltaMessage(
  request: ModelHostExchange,
  item: Extract<ModelHostAppendItem, { kind: "prompt_delta" }>,
) {
  const boundary = worldRevisionBoundaryForItem(request, item);
  if (boundary === undefined) return undefined;
  switch (request.bootstrap.provider.protocol) {
    case "chat_completions":
      return { role: "system" as const, content: boundary.markdown };
    case "openai_responses":
      return { role: "developer" as const, content: boundary.markdown };
    case "anthropic_messages":
    case "google_interactions":
      return {
        role: "user" as const,
        content: worldRevisionTransitionText(boundary.markdown),
      };
  }
}

export function promptDeltaProviderMessages(
  request: ModelHostExchange,
  item: Extract<ModelHostAppendItem, { kind: "prompt_delta" }>,
) {
  const boundary = worldRevisionDeltaMessage(request, item);
  if (boundary !== undefined) return [boundary];
  return item.logicalMessages.map((message) => ({
    role: "user" as const,
    content: renderPromptDeltaMessage(message.role, message.markdown),
  }));
}
