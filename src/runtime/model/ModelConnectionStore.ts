import type { FrozenConnectionRoute } from "./ModelHost.ts";
import { RuntimeDomainError } from "../RuntimeDomainError.ts";
import { createHash, randomUUID } from "node:crypto";
import {
  chmod,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";

import { chatGptPlanBaseUrl } from "../../protocol/chatGptAuth.ts";
import { ChatGptAuthError, type ChatGptAuth } from "./ChatGptAuth.ts";

import type { AppLocale } from "../../protocol/appPreferences.ts";
import {
  anthropicConnectionCacheSettings,
  hasCLIProxyThinkingSuffix,
  isSameModelServiceOrigin,
  modelReasoningPolicyIssue,
  modelProviderPresets,
  responsesConnectionCapabilities,
  supportsUnauthenticatedModelConnection,
  type ResponsesConnectionCapabilities,
  type CopyModelConnectionResult,
  type ListProviderModelsInput,
  type ModelConnectionLibraryView,
  type SaveModelConnectionResult,
  type ModelConnectionAuthMode,
  type ModelConnectionView,
  type ModelAssistantPrefillMode,
  type ModelProviderDialect,
  type ModelProviderKind,
  type ModelProviderPresetId,
  type ModelReasoningEffort,
  type ModelReasoningSummary,
  type ModelThinkingMode,
  type SaveModelConnectionInput,
  type TestModelConnectionInput,
  type TestModelConnectionResult,
} from "../../protocol/modelConnections.ts";
import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";
import {
  FileNativeModelHost,
  type FileNativeModelConnection,
} from "./FileNativeModelAdapters.ts";
import {
  ModelHostBindingMismatchError,
  type ModelHostBinding,
} from "./ModelHost.ts";
import { fetchModelService } from "./fetchModelService.ts";
import { testModelConnection } from "./ModelConnectionTest.ts";
import {
  providerRejectionText,
  readProviderRejectionBody,
} from "./ProviderRejection.ts";

const libraryFileName = "model-connections-v1.json";
const maxModelListBytes = 1024 * 1024;
const maxStoredConnections = 64;

interface StoredModelConnection
  extends
    Omit<
      FileNativeModelConnection,
      "modelPrompt" | "apiKey" | "authMode" | "chatgptPlan"
    >,
    ResponsesConnectionCapabilities {
  authMode: ModelConnectionAuthMode;
  apiKey?: string;
  chatGptAccountId?: string;
  modelPrompt: string;
  id: string;
  name: string;
  presetId: ModelProviderPresetId;
  dialect: ModelProviderDialect;
  reasoningEffort: ModelReasoningEffort;
  reasoningSummary: ModelReasoningSummary;
  thinkingMode: ModelThinkingMode;
  thinkingBudgetTokens: number | null;
  supportsAllowedTools: boolean;
  assistantPrefillMode: ModelAssistantPrefillMode;
}

interface ModelConnectionDocument {
  schemaVersion: 1;
  activeConnectionId: string | null;
  connections: StoredModelConnection[];
}

export class ModelConnectionUnavailableError extends RuntimeDomainError {
  constructor(connectionId?: string) {
    super(
      connectionId === undefined
        ? "No V1 model connection is enabled"
        : `The specified model connection (${connectionId}) is missing. Choose an existing connection or follow the workspace default.`,
      {
        receipt: {
          code: "invalid_request",
          commands: [
            "play.chain.start",
            "play.chain.append",
            "orchestration.message",
            "play.chain.revise-player",
            "play.chain.replay-generation",
            "play.chain.regenerate-narrative",
            "prompt.preview",
            "setting-improvement.message",
            "setting-improvement.message.edit",
            "setting-improvement.resume",
            "setting-improvement.preview",
            "world.revision.message",
            "world.revision.message.edit",
            "world.revision.resume",
            "world.revision.preview",
          ],
        },
      },
    );
    this.name = "ModelConnectionUnavailableError";
  }
}

export class ModelConnectionStore {
  readonly #configRoot: string;
  readonly #path: string;
  readonly #fetch: typeof fetch;
  readonly #chatGptAuth: (() => ChatGptAuth | undefined) | undefined;
  #mutationTail: Promise<void> = Promise.resolve();

  constructor(
    configRoot: string,
    fetchImplementation: typeof fetch = fetch,
    chatGptAuth?: () => ChatGptAuth | undefined,
  ) {
    this.#configRoot = configRoot;
    this.#path = join(configRoot, libraryFileName);
    this.#fetch = fetchImplementation;
    this.#chatGptAuth = chatGptAuth;
  }

  async view(): Promise<ModelConnectionLibraryView> {
    await this.#mutationTail;
    const document = await this.#readDocument();
    return this.#viewDocument(document);
  }

  save(
    input: SaveModelConnectionInput,
    activate?: boolean,
  ): Promise<SaveModelConnectionResult> {
    return this.#mutate(async () => {
      const document = await this.#readDocument();
      const shouldActivate = activate ?? document.connections.length === 0;
      const index =
        input.connectionId === undefined
          ? -1
          : document.connections.findIndex(
              ({ id }) => id === input.connectionId,
            );
      if (input.connectionId !== undefined && index < 0)
        throw new RuntimeRequestRejection(
          "The model configuration to edit was not found",
        );
      if (index < 0 && document.connections.length >= maxStoredConnections)
        throw new RuntimeRequestRejection(
          "The model configuration limit has been reached",
        );
      const existing = index < 0 ? undefined : document.connections[index];
      const saved: StoredModelConnection = {
        id: existing?.id ?? randomUUID(),
        ...validateConnectionInput(() => normalizeSaveInput(input, existing)),
      };
      if (saved.chatGptAccountId !== undefined) {
        const models = await this.requireChatGpt().listModels(
          saved.chatGptAccountId,
        );
        if (!models.some(({ id }) => id === saved.modelId))
          throw new RuntimeRequestRejection(
            "Choose a model available to the selected ChatGPT account",
          );
      }
      if (index < 0) document.connections.push(saved);
      else document.connections[index] = saved;
      if (shouldActivate) document.activeConnectionId = saved.id;
      await this.#writeDocument(document);
      return {
        ...(await this.#viewDocument(document)),
        savedConnectionId: saved.id,
      };
    });
  }

  copy(connectionId: string, name: string): Promise<CopyModelConnectionResult> {
    return this.#mutate(async () => {
      const document = await this.#readDocument();
      const source = document.connections.find(({ id }) => id === connectionId);
      if (source === undefined)
        throw new RuntimeRequestRejection(
          "The model configuration to copy was not found",
        );
      if (document.connections.length >= maxStoredConnections)
        throw new RuntimeRequestRejection(
          "The model configuration limit has been reached",
        );
      if (source.chatGptAccountId !== undefined) this.requireChatGpt();
      const copied: StoredModelConnection = {
        ...structuredClone(source),
        id: randomUUID(),
        name: validateConnectionInput(() =>
          requiredTrimmed(name, "Configuration name", 160),
        ),
      };
      document.connections.push(copied);
      await this.#writeDocument(document);
      return {
        library: await this.#viewDocument(document),
        copiedConnectionId: copied.id,
      };
    });
  }

  select(connectionId: string): Promise<ModelConnectionLibraryView> {
    return this.#mutate(async () => {
      const document = await this.#readDocument();
      const selected = document.connections.find(
        ({ id }) => id === connectionId,
      );
      if (selected === undefined)
        throw new RuntimeRequestRejection(
          "The model configuration to enable was not found",
        );
      if (selected.chatGptAccountId !== undefined)
        await this.#requirePlanAccount(selected.chatGptAccountId);
      document.activeConnectionId = connectionId;
      await this.#writeDocument(document);
      return this.#viewDocument(document);
    });
  }

  delete(connectionId: string): Promise<ModelConnectionLibraryView> {
    return this.#mutate(async () => {
      const document = await this.#readDocument();
      const index = document.connections.findIndex(
        ({ id }) => id === connectionId,
      );
      if (index < 0)
        throw new RuntimeRequestRejection(
          "The model configuration to delete was not found",
        );
      if (
        document.activeConnectionId === connectionId &&
        document.connections.length > 1
      )
        throw new RuntimeRequestRejection(
          "Switch to another model configuration before deleting the current one",
        );
      document.connections.splice(index, 1);
      if (document.activeConnectionId === connectionId)
        document.activeConnectionId = null;
      await this.#writeDocument(document);
      return this.#viewDocument(document);
    });
  }

  async bind(connectionId?: string): Promise<FileNativeModelConnection> {
    return (await this.bindForSend(connectionId)).connection;
  }

  async bindForSend(connectionId?: string) {
    return this.#bindForSend(
      await this.#readConnection(connectionId),
      connectionId,
    );
  }

  async bindFrozen(route: FrozenConnectionRoute) {
    await this.#mutationTail;
    const document = await this.#readDocument();
    const connection = document.connections.find(
      ({ id }) => connectionFingerprint(id) === route.connectionFingerprint,
    );
    if (connection === undefined)
      throw new RuntimeRequestRejection(
        "The model connection saved for this request is missing. Choose a connection and start a fresh context.",
      );
    const current = await this.#bindForSend(connection);
    if (
      new FileNativeModelHost(current.connection).binding()
        .endpointFingerprint !== route.endpointFingerprint
    )
      throw new RuntimeRequestRejection(
        "The endpoint or protocol of the model connection saved for this request changed. Restore it or start a fresh context.",
      );
    return current;
  }

  async #bindForSend(
    connection: StoredModelConnection | undefined,
    requestedId?: string,
  ) {
    if (connection === undefined)
      throw new ModelConnectionUnavailableError(requestedId);
    if (connection.chatGptAccountId !== undefined)
      await this.#requirePlanAccount(connection.chatGptAccountId);
    return {
      connection: this.#bind(connection),
      fingerprint: connectionFingerprint(connection.id),
    };
  }

  async bindActiveIfPresent(
    connectionId?: string,
  ): Promise<FileNativeModelConnection | null> {
    const connection = await this.#readConnection(connectionId);
    if (connection === undefined) return null;
    if (
      connection.chatGptAccountId !== undefined &&
      !(await this.#planAccountAvailable(connection.chatGptAccountId))
    )
      return null;
    return this.#bind(connection);
  }

  async #readConnection(
    connectionId?: string,
  ): Promise<StoredModelConnection | undefined> {
    await this.#mutationTail;
    const document = await this.#readDocument();
    return document.connections.find(
      ({ id }) => id === (connectionId ?? document.activeConnectionId),
    );
  }

  /** Resolve a frozen logical operation without changing the active model. */
  async bindMatching(
    binding: ModelHostBinding,
  ): Promise<FileNativeModelConnection> {
    await this.#mutationTail;
    const document = await this.#readDocument();
    for (const connection of document.connections) {
      const candidate = this.#bind(connection);
      if (new FileNativeModelHost(candidate).matchesBinding(binding)) {
        if (connection.chatGptAccountId !== undefined)
          await this.#requirePlanAccount(connection.chatGptAccountId);
        return candidate;
      }
    }
    throw new ModelHostBindingMismatchError(
      "No saved model connection matches this setting-improvement conversation",
    );
  }

  async test(
    input: TestModelConnectionInput,
    locale: AppLocale,
  ): Promise<TestModelConnectionResult> {
    await this.#mutationTail;
    const existing =
      input.connectionId === undefined
        ? undefined
        : (await this.#readDocument()).connections.find(
            ({ id }) => id === input.connectionId,
          );
    if (input.connectionId !== undefined && existing === undefined)
      return { outcome: "invalid_settings" };
    let connection: FileNativeModelConnection;
    try {
      connection = this.#bind({
        id: existing?.id ?? "",
        ...normalizeSaveInput(
          {
            ...input,
            name: "Connection test",
            presetId: input.authMode === "chatgpt" ? "chatgpt-plan" : "custom",
            modelPrompt: "",
          },
          existing,
        ),
      });
    } catch {
      return { outcome: "invalid_settings" };
    }
    if (connection.chatgptPlan !== undefined)
      await this.#requirePlanAccount(connection.chatgptPlan.accountId);
    return testModelConnection(connection, locale, this.#fetch);
  }

  async listModels(
    input: ListProviderModelsInput,
  ): Promise<{ models: string[] }> {
    await this.#mutationTail;
    const provider = validateProvider(input.provider);
    const baseUrl = normalizeBaseUrl(
      requiredTrimmed(input.baseUrl, "Base URL", 4096),
    );
    const authMode = validateAuthMode(input.authMode, provider, baseUrl);
    if (authMode === "chatgpt")
      throw new RuntimeRequestRejection(
        "Use the ChatGPT account model catalog for this connection",
      );
    let apiKey = normalizeApiKey(input.apiKey, authMode);
    if (
      authMode === "api_key" &&
      apiKey === undefined &&
      input.connectionId !== undefined
    ) {
      const stored = (await this.#readDocument()).connections.find(
        ({ id }) => id === input.connectionId,
      );
      if (stored === undefined)
        throw new Error("Model configuration not found");
      apiKey = savedApiKeyForOrigin(stored, baseUrl);
    }
    if (authMode === "api_key" && apiKey === undefined)
      throw new Error("Fetching the model list requires an API key");

    const url = providerUrl(baseUrl, "models");
    if (provider === "anthropic_messages")
      url.searchParams.set("limit", "1000");
    const google = provider === "google_interactions";
    const headers: Record<string, string> =
      apiKey === undefined
        ? {}
        : google
          ? { "x-goog-api-key": apiKey }
          : provider === "anthropic_messages"
            ? { "anthropic-version": "2023-06-01", "x-api-key": apiKey }
            : { Authorization: `Bearer ${apiKey}` };
    if (google) url.searchParams.set("pageSize", "100");
    const signal = AbortSignal.timeout(15_000);
    const ids = new Set<string>();
    const seenTokens = new Set<string>();
    for (;;) {
      const options = { method: "GET", headers, signal };
      const response = await (google
        ? this.#fetch(new URL(url), { ...options, redirect: "error" })
        : fetchModelService(this.#fetch, new URL(url), options));
      const payload = await readModelListPage(response, apiKey ?? "");
      const field = google ? "models" : "data";
      const entries =
        google && payload.models === undefined ? [] : payload[field];
      if (!Array.isArray(entries))
        throw new Error(
          `Provider model-list response is missing the ${field} array`,
        );
      for (const item of entries) {
        if (!isRecord(item)) continue;
        const value = google ? googleModelResourceId(item.name) : item.id;
        if (typeof value !== "string") continue;
        const id = value.trim();
        if (id.length > 0 && id.length <= 512) ids.add(id);
      }
      const token = payload.nextPageToken;
      if (!google || ids.size >= 2_000 || token === undefined || token === "")
        break;
      if (typeof token !== "string")
        throw new Error(
          "Provider model-list response has an invalid page token",
        );
      if (seenTokens.has(token))
        throw new Error(
          "Provider model-list response has a repeated page token",
        );
      if (seenTokens.size >= 99)
        throw new Error("Provider model list exceeds the 100-page limit");
      seenTokens.add(token);
      url.searchParams.set("pageToken", token);
    }
    const models = [...ids]
      .sort((left, right) => left.localeCompare(right))
      .slice(0, 2_000);
    if (models.length === 0)
      throw new Error("Provider model list has no usable model IDs");
    return { models };
  }

  async #viewDocument(
    document: ModelConnectionDocument,
  ): Promise<ModelConnectionLibraryView> {
    const auth = this.#chatGptAuth?.();
    const active = document.connections.find(
      ({ id }) => id === document.activeConnectionId,
    );
    const configured =
      active !== undefined &&
      (active.chatGptAccountId === undefined ||
        (await this.#planAccountAvailable(active.chatGptAccountId)));
    return {
      configured,
      ...(auth === undefined ? {} : { chatGptAvailable: true }),
      activeConnectionId: document.activeConnectionId,
      connections: document.connections.map(toView),
      presets: structuredClone(modelProviderPresets),
    };
  }

  requireChatGpt(): ChatGptAuth {
    const auth = this.#chatGptAuth?.();
    if (auth === undefined) throw new ChatGptAuthError("local_only");
    return auth;
  }

  async #planAccountAvailable(accountId: string): Promise<boolean> {
    const auth = this.#chatGptAuth?.();
    if (auth === undefined) return false;
    const accounts = await auth.listAccounts().catch(() => []);
    return accounts.some(
      ({ id, status }) => id === accountId && status === "plan_authorized",
    );
  }

  async #requirePlanAccount(accountId: string): Promise<void> {
    const account = (await this.requireChatGpt().listAccounts()).find(
      ({ id }) => id === accountId,
    );
    switch (account?.status) {
      case "plan_authorized":
        return;
      case "signed_in":
        throw new ChatGptAuthError("plan_permission_required");
      case "reauthorization_required":
        throw new ChatGptAuthError("reauthorization_required");
      case "signed_out":
      case undefined:
        throw new ChatGptAuthError("sign_in_required");
    }
  }

  #bind(connection: StoredModelConnection): FileNativeModelConnection {
    const binding = toBinding(connection);
    const accountId = connection.chatGptAccountId;
    if (accountId === undefined) return binding;
    return {
      ...binding,
      chatgptPlan: {
        accountId,
        accessToken: (signal) =>
          this.requireChatGpt().getAccessToken(accountId, signal),
        invalidate: (token) =>
          this.requireChatGpt().invalidateAccessToken(accountId, token),
      },
    };
  }

  async #mutate<T>(operation: () => Promise<T>): Promise<T> {
    const previous = this.#mutationTail;
    let release: () => void = () => undefined;
    this.#mutationTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async #readDocument(): Promise<ModelConnectionDocument> {
    try {
      const info = await stat(this.#path);
      if (!info.isFile())
        throw new Error(
          "Model-connection configuration path is not a regular file",
        );
      verifyPrivateMode(info.mode);
      return validateDocument(JSON.parse(await readFile(this.#path, "utf8")));
    } catch (error: unknown) {
      if (!isMissingFile(error)) throw error;
    }
    return { schemaVersion: 1, activeConnectionId: null, connections: [] };
  }

  async #writeDocument(document: ModelConnectionDocument): Promise<void> {
    await mkdir(this.#configRoot, { recursive: true, mode: 0o700 });
    const temporary = join(
      this.#configRoot,
      `.${libraryFileName}.${randomUUID()}.tmp`,
    );
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(temporary, "wx", 0o600);
      await handle.writeFile(`${JSON.stringify(document, null, 2)}\n`, "utf8");
      await handle.close();
      handle = undefined;
      await chmod(temporary, 0o600);
      await rename(temporary, this.#path);
      await chmod(this.#path, 0o600);
      verifyPrivateMode((await stat(this.#path)).mode);
    } catch (error: unknown) {
      await handle?.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
}

function validateConnectionInput<T>(validate: () => T): T {
  try {
    return validate();
  } catch (error: unknown) {
    if (error instanceof Error)
      throw new RuntimeRequestRejection(error.message, { cause: error });
    throw error;
  }
}

function normalizeSaveInput(
  input: SaveModelConnectionInput,
  existing: StoredModelConnection | undefined,
): Omit<StoredModelConnection, "id"> {
  const name = requiredTrimmed(input.name, "Configuration name", 160);
  const presetId = validatePresetId(input.presetId);
  const provider = validateProvider(input.provider);
  const baseUrl = normalizeBaseUrl(
    requiredTrimmed(input.baseUrl, "Base URL", 4096),
  );
  const modelId = requiredTrimmed(input.modelId, "Model ID", 512);
  const dialect = validateDialect(input.dialect ?? existing?.dialect);
  const reasoningEffort = validateReasoningEffort(
    input.reasoningEffort ?? existing?.reasoningEffort,
  );
  const reasoningSummary = validateReasoningSummary(
    input.reasoningSummary ?? existing?.reasoningSummary,
  );
  const thinkingMode = validateThinkingMode(
    input.thinkingMode ?? existing?.thinkingMode,
  );
  const thinkingBudgetTokens = validateThinkingBudgetTokens(
    input.thinkingBudgetTokens !== undefined
      ? input.thinkingBudgetTokens
      : thinkingMode === "enabled"
        ? existing?.thinkingBudgetTokens
        : null,
  );
  validateTokenLimits(input.contextWindowTokens, input.maxOutputTokens);
  validateReasoningPolicy({
    provider,
    dialect,
    modelId,
    effort: reasoningEffort,
    summary: reasoningSummary,
    thinking: thinkingMode,
    thinkingBudgetTokens,
    maxOutputTokens: input.maxOutputTokens,
  });
  const authMode = validateAuthMode(input.authMode, provider, baseUrl);
  let apiKey = normalizeApiKey(input.apiKey, authMode);
  if (authMode === "api_key" && apiKey === undefined && existing !== undefined)
    apiKey = savedApiKeyForOrigin(existing, baseUrl);
  if (authMode === "api_key" && apiKey === undefined)
    throw new Error(
      existing === undefined
        ? "A new model configuration requires an API key"
        : "Switching authentication requires an API key",
    );
  validatePresetBinding(presetId, provider, baseUrl);
  const plan = planSettings(authMode, presetId, dialect, input);
  return {
    name,
    presetId,
    provider,
    dialect,
    baseUrl,
    authMode,
    ...plan,
    ...(apiKey === undefined ? {} : { apiKey }),
    modelId,
    modelPrompt: validateModelPrompt(input.modelPrompt, existing?.modelPrompt),
    reasoningEffort,
    reasoningSummary,
    thinkingMode,
    thinkingBudgetTokens,
    ...responsesConnectionCapabilities(provider, dialect, input, existing),
    ...anthropicConnectionCacheSettings(
      provider,
      input.anthropicPromptCacheTtl === undefined &&
        provider === existing?.provider
        ? existing.anthropicPromptCacheTtl
        : input.anthropicPromptCacheTtl,
    ),
    supportsAllowedTools: validateSupportsAllowedTools(
      input.supportsAllowedTools ?? existing?.supportsAllowedTools,
    ),
    assistantPrefillMode: validateAssistantPrefillMode(
      input.assistantPrefillMode ?? existing?.assistantPrefillMode,
      provider,
    ),
    contextWindowTokens: input.contextWindowTokens,
    maxOutputTokens: input.maxOutputTokens,
  };
}

function validateDocument(value: unknown): ModelConnectionDocument {
  if (
    !isRecord(value) ||
    value.schemaVersion !== 1 ||
    (value.activeConnectionId !== null &&
      typeof value.activeConnectionId !== "string") ||
    !Array.isArray(value.connections) ||
    value.connections.length > maxStoredConnections
  )
    throw new Error(
      "Model-connection configuration file does not match its fixed schema",
    );
  const connections = value.connections.map(validateStoredConnection);
  if (new Set(connections.map(({ id }) => id)).size !== connections.length)
    throw new Error("Model-connection configuration contains duplicate IDs");
  if (
    value.activeConnectionId !== null &&
    !connections.some(({ id }) => id === value.activeConnectionId)
  )
    throw new Error("The enabled model connection does not exist");
  return {
    schemaVersion: 1,
    activeConnectionId: value.activeConnectionId,
    connections,
  };
}

function validateStoredConnection(value: unknown): StoredModelConnection {
  if (!isRecord(value)) throw new Error("Model connection must be an object");
  const id = requiredTrimmed(value.id, "Model connection ID", 160);
  const name = requiredTrimmed(value.name, "Configuration name", 160);
  const presetId = validatePresetId(value.presetId);
  const provider = validateProvider(value.provider);
  const dialect = validateDialect(value.dialect);
  const baseUrl = normalizeBaseUrl(requiredTrimmed(value.baseUrl, "Base URL"));
  const authMode = validateAuthMode(value.authMode, provider, baseUrl);
  const apiKey =
    authMode === "api_key"
      ? requiredTrimmed(value.apiKey, "API Key", 16_384)
      : normalizeApiKey(value.apiKey, authMode);
  const modelId = requiredTrimmed(value.modelId, "Model ID", 512);
  let reasoningEffort = validateReasoningEffort(value.reasoningEffort);
  const reasoningSummary = validateReasoningSummary(value.reasoningSummary);
  let thinkingMode = validateThinkingMode(value.thinkingMode);
  const thinkingBudgetTokens = validateThinkingBudgetTokens(
    value.thinkingBudgetTokens,
  );
  // Before Thinking became an independent field, Anthropic effort=none meant
  // disabled thinking and a non-default summary implicitly activated adaptive
  // thinking. Normalize that released shape without reinterpreting new data.
  if (value.thinkingMode === undefined && provider === "anthropic_messages") {
    if (reasoningEffort === "none") {
      reasoningEffort = "provider_default";
      thinkingMode = "disabled";
    } else if (
      reasoningSummary !== "provider_default" &&
      !(dialect === "cliproxyapi" && hasCLIProxyThinkingSuffix(modelId))
    ) {
      thinkingMode = "adaptive";
    }
  }
  validateTokenLimits(value.contextWindowTokens, value.maxOutputTokens);
  validateReasoningPolicy(
    {
      provider,
      dialect,
      modelId,
      effort: reasoningEffort,
      summary: reasoningSummary,
      thinking: thinkingMode,
      thinkingBudgetTokens,
      maxOutputTokens: value.maxOutputTokens as number,
    },
    { allowLegacyGoogleSettings: true },
  );
  validatePresetBinding(presetId, provider, baseUrl);
  const plan = planSettings(authMode, presetId, dialect, value);
  return {
    id,
    name,
    presetId,
    provider,
    dialect,
    baseUrl,
    authMode,
    ...plan,
    ...(apiKey === undefined ? {} : { apiKey }),
    modelId,
    modelPrompt: validateModelPrompt(value.modelPrompt),
    reasoningEffort,
    reasoningSummary,
    thinkingMode,
    thinkingBudgetTokens,
    ...responsesConnectionCapabilities(provider, dialect, value),
    ...anthropicConnectionCacheSettings(
      provider,
      value.anthropicPromptCacheTtl,
    ),
    supportsAllowedTools: validateSupportsAllowedTools(
      value.supportsAllowedTools,
    ),
    assistantPrefillMode: validateAssistantPrefillMode(
      value.assistantPrefillMode,
      provider,
    ),
    contextWindowTokens: value.contextWindowTokens as number,
    maxOutputTokens: value.maxOutputTokens as number,
  };
}

function toView(connection: StoredModelConnection): ModelConnectionView {
  return structuredClone({
    id: connection.id,
    name: connection.name,
    presetId: connection.presetId,
    provider: connection.provider,
    dialect: connection.dialect,
    baseUrl: connection.baseUrl,
    modelId: connection.modelId,
    modelPrompt: connection.modelPrompt,
    reasoningEffort: connection.reasoningEffort,
    reasoningSummary: connection.reasoningSummary,
    thinkingMode: connection.thinkingMode,
    thinkingBudgetTokens: connection.thinkingBudgetTokens,
    ...responsesConnectionCapabilities(
      connection.provider,
      connection.dialect,
      connection,
    ),
    ...anthropicConnectionCacheSettings(
      connection.provider,
      connection.anthropicPromptCacheTtl,
    ),
    supportsAllowedTools: connection.supportsAllowedTools,
    assistantPrefillMode: connection.assistantPrefillMode,
    contextWindowTokens: connection.contextWindowTokens,
    maxOutputTokens: connection.maxOutputTokens,
    hasApiKey: connection.authMode === "api_key",
    ...(connection.chatGptAccountId === undefined
      ? {}
      : { chatGptAccountId: connection.chatGptAccountId }),
  });
}

function toBinding(
  connection: StoredModelConnection,
): FileNativeModelConnection {
  return structuredClone({
    provider: connection.provider,
    dialect: connection.dialect,
    baseUrl: connection.baseUrl,
    apiKey: connection.apiKey ?? "",
    ...(connection.authMode === "none"
      ? { authMode: connection.authMode }
      : {}),
    modelId: connection.modelId,
    ...(connection.modelPrompt.trim() === ""
      ? {}
      : {
          modelPrompt: {
            connectionName: connection.name,
            markdown: connection.modelPrompt,
          },
        }),
    reasoningEffort: connection.reasoningEffort,
    reasoningSummary: connection.reasoningSummary,
    thinkingMode: connection.thinkingMode,
    thinkingBudgetTokens: connection.thinkingBudgetTokens,
    ...responsesConnectionCapabilities(
      connection.provider,
      connection.dialect,
      connection,
    ),
    ...anthropicConnectionCacheSettings(
      connection.provider,
      connection.anthropicPromptCacheTtl,
    ),
    supportsAllowedTools: connection.supportsAllowedTools,
    assistantPrefillMode: connection.assistantPrefillMode,
    contextWindowTokens: connection.contextWindowTokens,
    maxOutputTokens: connection.maxOutputTokens,
  });
}

function validateModelPrompt(value: unknown, fallback = ""): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string")
    throw new Error("Model prompt must be a string");
  return value;
}

function validateSupportsAllowedTools(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean")
    throw new Error("Tool subset capability must be a boolean");
  return value;
}

function validateAssistantPrefillMode(
  value: unknown,
  provider: ModelProviderKind,
): ModelAssistantPrefillMode {
  if (value === undefined) return "disabled";
  if (
    value !== "disabled" &&
    value !== "assistant" &&
    value !== "prefix" &&
    value !== "mistral_prefix" &&
    value !== "partial"
  )
    throw new Error("Assistant prefill mode is invalid");
  if (value !== "disabled" && provider === "google_interactions")
    throw new Error("The selected protocol does not support assistant prefill");
  if (
    provider === "openai_responses" &&
    value !== "disabled" &&
    value !== "assistant" &&
    value !== "partial"
  )
    throw new Error(
      "Responses supports only plain assistant or partial prefill",
    );
  if (
    provider === "anthropic_messages" &&
    value !== "disabled" &&
    value !== "assistant"
  )
    throw new Error("Anthropic Messages supports only plain assistant prefill");
  return value;
}

function validateProvider(value: unknown): ModelProviderKind {
  if (
    value !== "chat_completions" &&
    value !== "openai_responses" &&
    value !== "anthropic_messages" &&
    value !== "google_interactions"
  )
    throw new Error("Model-connection protocol is invalid");
  return value;
}

function validateDialect(value: unknown): ModelProviderDialect {
  if (value === undefined) return "standard";
  if (value !== "standard" && value !== "cliproxyapi")
    throw new Error("Model-provider dialect is invalid");
  return value;
}

function validateReasoningEffort(value: unknown): ModelReasoningEffort {
  if (value === undefined) return "provider_default";
  if (
    value !== "provider_default" &&
    value !== "none" &&
    value !== "minimal" &&
    value !== "low" &&
    value !== "medium" &&
    value !== "high" &&
    value !== "xhigh" &&
    value !== "max"
  )
    throw new Error("Model reasoning effort is invalid");
  return value;
}

function validateReasoningSummary(value: unknown): ModelReasoningSummary {
  if (value === undefined) return "provider_default";
  if (
    value !== "provider_default" &&
    value !== "auto" &&
    value !== "concise" &&
    value !== "detailed" &&
    value !== "none"
  )
    throw new Error("Model reasoning-summary policy is invalid");
  return value;
}

function validateThinkingMode(value: unknown): ModelThinkingMode {
  if (value === undefined) return "provider_default";
  if (
    value !== "provider_default" &&
    value !== "adaptive" &&
    value !== "enabled" &&
    value !== "disabled"
  )
    throw new Error("Model thinking mode is invalid");
  return value;
}

function validateThinkingBudgetTokens(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || Number(value) < 0)
    throw new Error("Model thinking token budget is invalid");
  return Number(value);
}

function validateReasoningPolicy(
  input: Parameters<typeof modelReasoningPolicyIssue>[0],
  options?: Parameters<typeof modelReasoningPolicyIssue>[1],
): void {
  const issue = modelReasoningPolicyIssue(input, options);
  if (issue !== null) throw new Error(issue);
}

function validatePresetId(value: unknown): ModelProviderPresetId {
  if (
    typeof value !== "string" ||
    !modelProviderPresets.some(({ id }) => id === value)
  )
    throw new Error("Model-provider preset is invalid");
  return value as ModelProviderPresetId;
}

function validatePresetBinding(
  presetId: ModelProviderPresetId,
  provider: ModelProviderKind,
  baseUrl: string,
): void {
  const preset = modelProviderPresets.find(({ id }) => id === presetId)!;
  if (
    preset.id !== "custom" &&
    (preset.provider !== provider ||
      normalizeBaseUrl(preset.baseUrl) !== baseUrl)
  )
    throw new Error(
      "The endpoint or protocol does not match the built-in provider; select Custom endpoint for a custom configuration",
    );
}

function normalizeBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Base URL must be absolute");
  }
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  )
    throw new Error(
      "Base URL must be an HTTP(S) address without credentials, query, or fragment",
    );
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url.toString().replace(/\/$/u, "");
}

function savedApiKeyForOrigin(
  connection: StoredModelConnection,
  baseUrl: string,
): string | undefined {
  if (connection.authMode !== "api_key") return undefined;
  if (!isSameModelServiceOrigin(connection.baseUrl, baseUrl))
    throw new Error("Changing the model service origin requires an API key");
  return connection.apiKey;
}

function validateAuthMode(
  value: unknown,
  provider: ModelProviderKind,
  baseUrl: string,
): ModelConnectionAuthMode {
  if (value === undefined || value === "api_key") return "api_key";
  if (value === "chatgpt") {
    if (provider !== "openai_responses" || baseUrl !== chatGptPlanBaseUrl)
      throw new Error(
        "ChatGPT plan usage requires the official Responses endpoint",
      );
    return value;
  }
  if (value !== "none") throw new Error("Model authentication mode is invalid");
  if (!supportsUnauthenticatedModelConnection(provider, baseUrl))
    throw new Error(
      "Using no API key requires a loopback Chat Completions endpoint",
    );
  return value;
}

function planSettings(
  authMode: ModelConnectionAuthMode,
  presetId: ModelProviderPresetId,
  dialect: ModelProviderDialect,
  input: {
    chatGptAccountId?: unknown;
    assistantPrefillMode?: unknown;
    responsesCacheControl?: unknown;
    responsesTurnInstructions?: unknown;
  },
): Pick<StoredModelConnection, "chatGptAccountId"> {
  if (authMode !== "chatgpt") {
    if (presetId === "chatgpt-plan" || input.chatGptAccountId !== undefined)
      throw new Error("ChatGPT account settings require Sign in with ChatGPT");
    return {};
  }
  if (
    presetId !== "chatgpt-plan" ||
    dialect !== "standard" ||
    (input.assistantPrefillMode !== undefined &&
      input.assistantPrefillMode !== "disabled") ||
    input.responsesCacheControl === true ||
    input.responsesTurnInstructions === true
  )
    throw new Error(
      "ChatGPT plan usage requires the standard ChatGPT connection settings",
    );
  const accountId = requiredTrimmed(
    input.chatGptAccountId,
    "ChatGPT account ID",
    160,
  );
  return { chatGptAccountId: accountId };
}

function normalizeApiKey(
  value: unknown,
  authMode: ModelConnectionAuthMode,
): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (authMode === "none")
    throw new Error("Do not enter an API key when authentication is disabled");
  if (authMode === "chatgpt")
    throw new Error("Do not enter an API key for a ChatGPT account");
  return requiredTrimmed(value, "API Key", 16_384);
}

function requiredTrimmed(value: unknown, label: string, max = 4096): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  const normalized = value.trim();
  if (
    normalized.length === 0 ||
    normalized.length > max ||
    normalized.includes("\r") ||
    normalized.includes("\n")
  )
    throw new Error(`${label} is invalid`);
  return normalized;
}

function validateTokenLimits(context: unknown, output: unknown): void {
  if (
    !Number.isSafeInteger(context) ||
    (context as number) < 4_096 ||
    (context as number) > 16_777_216 ||
    !Number.isSafeInteger(output) ||
    (output as number) < 256 ||
    (output as number) >= (context as number)
  )
    throw new Error("Actual model context window or maximum output is invalid");
}

function providerUrl(baseUrl: string, resource: "models"): URL {
  const url = new URL(baseUrl);
  const suffix = `/${resource}`;
  const path = url.pathname.replace(/\/+$/u, "");
  url.pathname = path.endsWith(suffix) ? path : `${path}${suffix}`;
  return url;
}

function googleModelResourceId(name: unknown): string | undefined {
  if (typeof name === "string" && name.startsWith("models/"))
    return name.slice("models/".length);
}

async function readModelListPage(
  response: Response,
  apiKey: string,
): Promise<Record<string, unknown>> {
  if (!response.ok) {
    const body = await readProviderRejectionBody(response);
    const diagnostic = providerRejectionText(
      body ?? "",
      apiKey,
      response.headers.get("content-type"),
    );
    throw new Error(
      ["Failed to fetch model list:", response.status, diagnostic]
        .filter(Boolean)
        .join(" "),
    );
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxModelListBytes)
    throw new Error("Provider model-list response exceeds the 1 MiB limit");
  const source = await response.text();
  if (Buffer.byteLength(source, "utf8") > maxModelListBytes)
    throw new Error("Provider model-list response exceeds the 1 MiB limit");
  let payload: unknown;
  try {
    payload = JSON.parse(source) as unknown;
  } catch {
    throw new Error("Provider model-list response is not valid JSON");
  }
  if (!isRecord(payload))
    throw new Error("Provider model-list response must be an object");
  return payload;
}

function verifyPrivateMode(mode: number): void {
  if ((mode & 0o077) !== 0)
    throw new Error(
      "Model-connection configuration permissions are too broad; only the current user may read it",
    );
}

function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function connectionFingerprint(id: string): string {
  return createHash("sha256").update(`model-connection\0${id}`).digest("hex");
}
