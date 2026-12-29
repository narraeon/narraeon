import {
  objectPreferenceIssues,
  objectPreferenceSourceLabel,
} from "./objectPreferenceIssues.ts";
import { useObjectPreferences } from "./useObjectPreferences.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import { resolutionToolsLabel } from "./gameplayChoices.ts";
import { turnGuideWarnings } from "../shared/turn-guide.ts";
import type { PlayBehavior } from "../shared/ordered-play-prompts.ts";
import { PlayBehaviorSummary } from "./PlayBehaviorSummary.tsx";
import type { WorldPromptMaintenance } from "../protocol/worldMaintenance.ts";
import { WorldMaintenancePanel } from "./WorldMaintenancePanel.tsx";
import { getWebLocale, uiText } from "./i18n.ts";
import { useCallback, useState } from "react";
import { useReadTarget } from "./useReadTarget.ts";
import { SyncNotice } from "./SyncNotice.tsx";

import type {
  ModelConnectionLibraryView,
  ModelProviderKind,
} from "../protocol/modelConnections.ts";
import type { V1Request } from "../protocol/v1.ts";

type LogicalRole =
  "runtime_system" | "author_instruction" | "world_context" | "player_input";

interface PromptPreviewClient {
  request<T = unknown>(request: V1Request): Promise<T>;
}

export interface PromptPreviewPackage {
  localId: string;
  title: string;
  gameplay: Gameplay;
  status: "usable" | "needs_repair";
}

export interface PlayPresetLibrary {
  schemaVersion: 2;
  presets: {
    id: string;
    name: string;
    revision: string;
    validation: { status: "valid" } | { status: "invalid"; message: string };
  }[];
}

export interface PromptPreviewData {
  diagnosticBinding: {
    endpoint: string;
    commit: string;
    hostPresetId: string;
    controlFingerprint: string;
    modelId: string;
    playPresetId?: string;
    playPresetRevision?: string;
  };
  compilation: {
    maintenance?: WorldPromptMaintenance;
    playBehavior?: PlayBehavior;
    turnGuide?: { text: string; lines: { source: string; text: string }[] };
    logicalMessages: {
      role: LogicalRole;
      markdown: string;
      blocks: { source: string; markdown: string }[];
    }[];
    provider: {
      protocol: ModelProviderKind;
      system?: {
        type: "text";
        text: string;
        cache_control?: { type: "ephemeral" };
      }[];
      messages: { role: "system" | "user" | "assistant"; content: unknown }[];
    };
    tools: { name: string; description: string; inputSchema: object }[];
    toolUniverse?: {
      name: string;
      description: string;
      inputSchema: object;
    }[];
    toolStrategy?: "native_allowed_subset" | "runtime_gate";
    coverage: {
      slot: string;
      source: string;
      status: "resolved" | "optional_missing" | "paged_catalog";
      complete: boolean;
      continuation: string | null;
    }[];
    budget: {
      estimator: "conservative_utf8_bytes" | "disabled";
      messageTokens: number;
      toolTokens: number;
      outputReserveTokens: number;
      forcedTailReserveTokens: number;
      safetyMarginTokens: number;
      requiredTokens: number;
      contextWindowTokens: number;
      status: "fits" | "over_budget" | "not_checked";
    };
    cache: {
      strategy:
        | "explicit_anthropic_blocks"
        | "explicit_cliproxyapi_message"
        | "provider_managed";
      stablePrefixFingerprint: string;
      breakpoints: LogicalRole[];
      estimatedCacheableBytes: number;
      firstDynamicByte: number;
    };
  };
  initialAppend?: {
    logical: { kind: "player"; text: string };
    provider: { role: "user"; content: string };
    beforePlayer?: {
      logical: unknown;
      provider: { role: "user"; content: string };
    };
    afterPlayer?: {
      logical: unknown;
      provider: { role: "user"; content: string };
    };
  };
  wireRequest?: {
    provider: ModelProviderKind;
    method: "POST";
    endpointPath: string;
    headerNames: string[];
    body: Record<string, unknown>;
    systemInstructionSources?: { promptId?: string; sources: string[] }[];
  };
  playPreset?: {
    id: string;
    name: string;
    revision: string;
    callChainPath: string;
    mounts: { channel: string; mount: string }[];
    extensionRefs: string[];
    toolStrategy?: "native_allowed_subset" | "runtime_gate";
    toolUniverse: {
      name: string;
      description: string;
      inputSchema: object;
    }[];
    bootstrap: PromptPreviewData["compilation"];
    followups: {
      id: string;
      displayName: string;
      logicalMessages: PromptPreviewData["compilation"]["logicalMessages"];
      tools: {
        name: string;
        description: string;
        inputSchema: object;
      }[];
      allowedTools: string[];
      maxArtifactBytes: number;
      artifacts: {
        name: string;
        channel: string;
        strategy: string;
        key?: string;
        contentType: string;
        renderer?: string;
        save: string;
        payloadContract?: object;
      }[];
    }[];
    cache: {
      stablePrefixFingerprint: string;
      toolDefinitionBoundary?: "stable";
    };
  };
  leakage: { status: "clean"; checkedFields: string[] };
}

type ResultSection =
  "messages" | "callChain" | "materials" | "provider" | "diagnostics";

const roleDescriptions: Record<
  LogicalRole,
  { title: string; description: string }
> = {
  runtime_system: {
    title: "Runtime 系统",
    description: "权威、真实工具与提交边界，由 Runtime 固定提供。",
  },
  author_instruction: {
    title: "创作指令",
    description: "当前玩法、世界专属创作政策与玩法叙事规则。",
  },
  world_context: {
    title: "世界上下文",
    description: "真实 slot 展开、材料覆盖和当前世界正文。",
  },
  player_input: {
    title: "玩家原文",
    description: "本次预览显式使用的动态玩家输入。",
  },
};

const providerLabels: Record<ModelProviderKind, string> = {
  chat_completions: "Chat Completions",
  openai_responses: "OpenAI Responses",
  anthropic_messages: "Anthropic Messages",
  google_interactions: "Google Gemini · Interactions",
};

const coverageLabels = {
  resolved: "已提供",
  optional_missing: "可选未证明完整",
  paged_catalog: "分页目录",
} as const;

const slotLabels: Record<string, string> = {
  current_situation: "当前情境",
  additional_materials: "附加材料",
  catalog: "材料目录",
  reference_targets: "引用目标",
  expanded_reference: "展开直接引用",
  history: "最近叙事",
};

export function PromptPreviewScreen({
  client,
  packages,
  initialPackageId,
  playPresets,
  model,
  onPackageSelect,
  playPresetTarget,
  embedded = false,
}: {
  client: PromptPreviewClient;
  packages: PromptPreviewPackage[];
  initialPackageId: string;
  playPresets?: PlayPresetLibrary;
  model: ModelConnectionLibraryView;
  onPackageSelect: (packageId: string) => void;
  playPresetTarget?: { presetId: string; revision: string };
  embedded?: boolean;
}): React.JSX.Element {
  const initialPackage =
    packages.find(({ localId }) => localId === initialPackageId) ??
    packages.find(({ status }) => status === "usable") ??
    packages[0];
  const [packageId, setPackageId] = useState(initialPackage?.localId ?? "");
  const [playerInput, setPlayerInput] = useState(uiText("我观察当前场景。"));
  const [turnNote, setTurnNote] = useState("");
  const [result, setResult] = useState<{
    context: object;
    value: PromptPreviewData;
  } | null>(null);
  const [pendingKey, setPendingKey] = useState<object | null>(null);

  const selectedPackage = packages.find(
    (package_) => package_.localId === packageId,
  );
  const preferences = useObjectPreferences(
    client,
    "package",
    packageId,
    model,
    playPresets,
  );
  const selection = preferences.view;
  const currentPreset = playPresets?.presets.find(
    ({ id }) => id === (playPresetTarget?.presetId ?? selection?.preset.id),
  );
  const activeConnection = model.connections.find(
    ({ id }) => id === selection?.connection.id,
  );
  const issues = objectPreferenceIssues(selection);
  const ready =
    !preferences.pending &&
    selectedPackage?.status === "usable" &&
    (playPresetTarget === undefined
      ? selection?.preset.revision != null
      : currentPreset?.validation.status === "valid") &&
    selection?.connection.available === true &&
    playerInput.trim().length > 0;

  const query: V1Request = {
    type: "prompt.preview",
    packageId,
    playerInput: playerInput.trim(),
    ...(turnNote.trim() === "" ? {} : { turnNote: turnNote.trim() }),
    ...(playPresetTarget === undefined
      ? {}
      : {
          playPresetId: playPresetTarget.presetId,
          playPresetRevision: playPresetTarget.revision,
        }),
  };
  const contextKey = JSON.stringify({
    query,
    selection,
    connection: activeConnection,
  });
  // A new visit to the same inputs must not revive an earlier in-flight preview.
  const [context, setContext] = useState({ key: contextKey });
  if (context.key !== contextKey) setContext({ key: contextKey });
  const { target, syncFailed, syncError } = useReadTarget(
    useCallback(
      () =>
        client.request<PromptPreviewData>(
          (JSON.parse(context.key) as { query: V1Request }).query,
        ),
      [client, context],
    ),
    useCallback(
      (value: PromptPreviewData) => setResult({ context, value }),
      [context],
    ),
  );
  const preview = result?.context === context ? result.value : null;
  const pending = pendingKey === context;

  function invalidatePreview(): void {
    setPendingKey(null);
    setResult(null);
  }

  async function compilePreview(): Promise<void> {
    if (!ready) return;
    setPendingKey(context);
    try {
      await target.read();
    } finally {
      setPendingKey((current) => (current === context ? null : current));
    }
  }

  return (
    <section
      className={`prompt-preview-screen${embedded ? " embedded" : ""}`}
      aria-labelledby="prompt-preview-title"
    >
      <header className="prompt-preview-header">
        <div className="prompt-preview-title-row">
          {embedded ? (
            <h4 id="prompt-preview-title">{uiText("全新上下文会发送什么")}</h4>
          ) : (
            <h2 id="prompt-preview-title">{uiText("提示词预览")}</h2>
          )}
          <span
            className="prompt-preview-readonly"
            aria-label={uiText("预览性质")}
            title={uiText("不会创建对话或写入权威状态")}
          >
            <span>{uiText("只读检查")}</span>
            <span>{uiText("0 次模型调用")}</span>
          </span>
        </div>
        <p className="prompt-preview-lede">
          {embedded
            ? uiText("仅预览最终提示词，不调用模型，也不会改动世界进度。")
            : uiText(
                "用真实编译器检查全新上下文会发送什么：逻辑 role、Markdown、材料、工具、预算与 Provider 映射。",
              )}
        </p>
      </header>

      <div className="prompt-preview-setup">
        <section
          className="panel-card prompt-preview-input-card"
          aria-labelledby="prompt-preview-input-title"
        >
          <h3 id="prompt-preview-input-title" className="visually-hidden">
            {uiText("决定这次检查什么")}
          </h3>
          <p className="prompt-preview-context">
            {uiText("内容包首轮 · 全新上下文")}
          </p>

          {packages.length === 0 ? (
            <p className="prompt-preview-empty" role="status">
              {uiText(
                "还没有内容包。先新建并修好一份内容包，才能编译真实提示词。",
              )}
            </p>
          ) : (
            <>
              <div className="prompt-preview-package-field">
                <label>
                  {uiText("内容包")}
                  <select
                    aria-label={uiText("预览内容包")}
                    aria-describedby={
                      selectedPackage === undefined
                        ? undefined
                        : "prompt-preview-gameplay"
                    }
                    value={packageId}
                    onChange={(event) => {
                      const nextPackageId = event.currentTarget.value;
                      setPackageId(nextPackageId);
                      onPackageSelect(nextPackageId);
                      invalidatePreview();
                    }}
                  >
                    {packages.map((package_) => (
                      <option key={package_.localId} value={package_.localId}>
                        {package_.title}
                        {package_.status === "usable"
                          ? ""
                          : uiText(" · 需要修复")}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedPackage === undefined ? null : (
                  <p
                    className="prompt-preview-gameplay"
                    id="prompt-preview-gameplay"
                  >
                    {uiText("判定工具：{name}", {
                      name: resolutionToolsLabel(selectedPackage.gameplay),
                    })}
                  </p>
                )}
              </div>

              <label className="prompt-preview-player-field">
                {uiText("预览玩家输入")}
                <textarea
                  aria-label={uiText("预览玩家输入")}
                  value={playerInput}
                  onChange={(event) => {
                    setPlayerInput(event.currentTarget.value);
                    invalidatePreview();
                  }}
                />
                <span className="field-note">
                  {uiText(
                    "这段原文只进入本次预览，不会写入历史，也不会成为真实玩家行动。",
                  )}
                </span>
              </label>

              <label className="prompt-preview-note-field">
                {uiText("本轮临时要求")}
                <input
                  type="text"
                  value={turnNote}
                  placeholder={uiText("只对这一轮生效，不进入故事")}
                  onChange={(event) => {
                    setTurnNote(
                      event.currentTarget.value.replace(/[\r\n]/gu, ""),
                    );
                    invalidatePreview();
                  }}
                />
              </label>

              <div className="prompt-preview-actions">
                {issues.map((issue) => (
                  <p
                    key={issue}
                    className="prompt-preview-blocker"
                    role="status"
                  >
                    {issue}
                  </p>
                ))}
                <SyncNotice
                  failed={preferences.syncFailed}
                  reason={preferences.syncError}
                  onRead={() => preferences.reload()}
                />
                {selectedPackage?.status === "needs_repair" ? (
                  <p className="prompt-preview-blocker" role="status">
                    {uiText(
                      "这份内容包仍需修复；真实首轮预览要求有效的 opening.md、世界文档和控制框架。",
                    )}
                  </p>
                ) : null}
                <button
                  disabled={!ready || pending}
                  onClick={() => void compilePreview()}
                  type="button"
                >
                  {pending
                    ? uiText("正在编译真实预览…")
                    : preview === null
                      ? uiText("生成真实预览")
                      : uiText("重新生成真实预览")}
                </button>
              </div>
            </>
          )}

          <SyncNotice
            failed={syncFailed}
            reason={syncError}
            onRead={() => target.recover()}
          />
          {preview !== null && (
            <p role="status">
              {uiText("真实编译已完成；没有调用模型，也没有改变内容或世界。")}
            </p>
          )}
        </section>

        <details className="preview-bindings-disclosure">
          <summary>{uiText("当前配置与编译边界")}</summary>
          <section
            className="panel-card prompt-preview-binding-card"
            aria-labelledby="prompt-preview-binding-title"
          >
            <h3 id="prompt-preview-binding-title">{uiText("本次固定绑定")}</h3>
            <dl>
              <div>
                <dt>{uiText("玩法")}</dt>
                <dd>
                  <strong>
                    {currentPreset?.name ?? uiText("尚未选择玩法")}
                  </strong>
                  <span>
                    {objectPreferenceSourceLabel(
                      playPresetTarget === undefined
                        ? (selection?.preset.source ?? "fallback")
                        : "local",
                    )}
                  </span>
                  {playPresetTarget === undefined &&
                    selection?.preset.unknownTemplateKey !== undefined && (
                      <span>
                        {uiText("未知模板 {name}", {
                          name: selection.preset.unknownTemplateKey,
                        })}
                      </span>
                    )}
                </dd>
              </div>
              <div>
                <dt>{uiText("模型连接")}</dt>
                <dd>
                  <strong>
                    {activeConnection?.name ?? uiText("没有当前模型")}
                  </strong>
                  <span>
                    {selection?.connection.source === "local"
                      ? uiText("本页指定")
                      : uiText("工作区默认")}
                  </span>
                  <span>
                    {activeConnection === undefined
                      ? uiText("请先配置并启用模型")
                      : `${activeConnection.modelId} · ${providerLabels[activeConnection.provider]}`}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{uiText("模型窗口")}</dt>
                <dd>
                  <strong>
                    {activeConnection === undefined
                      ? "—"
                      : `${formatNumber(activeConnection.contextWindowTokens)} tokens`}
                  </strong>
                  <span>
                    {activeConnection === undefined
                      ? "—"
                      : uiText("最大输出 {count}", {
                          count: formatNumber(activeConnection.maxOutputTokens),
                        })}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{uiText("开场白边界")}</dt>
                <dd>
                  <strong>{uiText("不作为模型历史注入")}</strong>
                  <span>
                    {uiText("opening.md 只保留为玩家可见的 genesis 叙事")}
                  </span>
                </dd>
              </div>
              <div>
                <dt>{uiText("已绑定的玩法")}</dt>
                <dd>
                  <strong>{currentPreset?.name ?? "default"}</strong>
                  <span>
                    {currentPreset === undefined
                      ? uiText("使用内置玩法的完整工具集合")
                      : `revision ${playPresetTarget?.revision ?? currentPreset.revision}`}
                  </span>
                </dd>
              </div>
            </dl>
          </section>
        </details>
      </div>

      {preview === null ? (
        <section
          className="prompt-preview-waiting"
          aria-label={uiText("等待生成预览")}
        >
          <p>{uiText("生成预览后，在这里查看实际发送的消息、材料与工具。")}</p>
        </section>
      ) : (
        <PromptPreviewResult
          preview={preview}
          packageName={selectedPackage?.title ?? packageId}
          hostName={currentPreset?.name ?? uiText("未知玩法")}
          modelName={
            activeConnection?.name ?? preview.diagnosticBinding.modelId
          }
        />
      )}
    </section>
  );
}

function PromptPreviewResult({
  preview,
  packageName,
  hostName,
  modelName,
}: {
  preview: PromptPreviewData;
  packageName: string;
  hostName: string;
  modelName: string;
}): React.JSX.Element {
  const [section, setSection] = useState<ResultSection>("messages");
  const { compilation } = preview;
  const responsesBody =
    preview.wireRequest?.provider === "openai_responses"
      ? preview.wireRequest.body
      : undefined;
  const contextAdmissionDisabled =
    compilation.budget.estimator === "disabled" ||
    compilation.budget.status === "not_checked";
  const budgetPercent = Math.min(
    100,
    Math.round(
      (compilation.budget.requiredTokens /
        compilation.budget.contextWindowTokens) *
        100,
    ),
  );

  return (
    <div className="prompt-preview-result">
      <section
        className="panel-card prompt-preview-overview"
        aria-labelledby="prompt-preview-result-title"
      >
        <div className="prompt-preview-result-heading">
          <div>
            <h3 id="prompt-preview-result-title">{uiText("编译通过")}</h3>
            <p>
              {packageName} · {hostName} · {modelName}
            </p>
          </div>
          <div
            className="prompt-preview-pass-badges"
            aria-label={uiText("编译检查结果")}
          >
            <span>
              {contextAdmissionDisabled
                ? uiText("Runtime 不预估上下文")
                : uiText("预算可容纳")}
            </span>
            <span>{uiText("内部字段无泄漏")}</span>
            <span>{uiText("权威状态未改变")}</span>
          </div>
        </div>

        <dl className="prompt-preview-summary">
          <div>
            <dt>{uiText("逻辑消息")}</dt>
            <dd>{compilation.logicalMessages.length}</dd>
            <small>
              {uiText("稳定 bootstrap")}
              {preview.initialAppend === undefined
                ? ""
                : uiText("；另有 1 条玩家追加")}
              {preview.initialAppend?.afterPlayer === undefined
                ? ""
                : uiText("与 1 条本轮提示")}
            </small>
          </div>
          <div>
            <dt>{uiText("真实工具")}</dt>
            <dd>{compilation.tools.length}</dd>
            <small>{uiText("生产调用链全集")}</small>
          </div>
          <div>
            <dt>
              {contextAdmissionDisabled
                ? uiText("上下文检查")
                : uiText("所需上下文")}
            </dt>
            <dd>
              {contextAdmissionDisabled
                ? uiText("由 Provider 判断")
                : formatNumber(compilation.budget.requiredTokens)}
            </dd>
            <small>
              {contextAdmissionDisabled
                ? uiText("Runtime 不据此拦截请求")
                : `/ ${formatNumber(compilation.budget.contextWindowTokens)} tokens`}
            </small>
          </div>
          <div>
            <dt>
              {contextAdmissionDisabled
                ? uiText("窗口配置")
                : uiText("窗口占用")}
            </dt>
            <dd>
              {contextAdmissionDisabled
                ? formatNumber(compilation.budget.contextWindowTokens)
                : `${budgetPercent}%`}
            </dd>
            {contextAdmissionDisabled ? (
              <small>{uiText("令牌数 · 模型绑定")}</small>
            ) : (
              <progress
                aria-label={uiText("上下文窗口占用")}
                max={compilation.budget.contextWindowTokens}
                value={compilation.budget.requiredTokens}
              />
            )}
          </div>
        </dl>
      </section>

      <nav className="prompt-preview-nav" aria-label={uiText("预览结果分区")}>
        <ResultButton
          active={section === "messages"}
          count={compilation.logicalMessages.length}
          label={uiText("逻辑消息")}
          onClick={() => setSection("messages")}
        />
        {preview.playPreset === undefined ? null : (
          <ResultButton
            active={section === "callChain"}
            count={preview.playPreset.toolUniverse.length}
            label={uiText("玩法绑定")}
            onClick={() => setSection("callChain")}
          />
        )}
        <ResultButton
          active={section === "materials"}
          count={compilation.coverage.length + compilation.tools.length}
          label={uiText("材料与工具")}
          onClick={() => setSection("materials")}
        />
        <ResultButton
          active={section === "provider"}
          count={
            Array.isArray(responsesBody?.input)
              ? responsesBody.input.length
              : compilation.provider.messages.length +
                (preview.initialAppend === undefined ? 0 : 1) +
                (preview.initialAppend?.afterPlayer === undefined ? 0 : 1)
          }
          label={uiText("Provider 映射")}
          onClick={() => setSection("provider")}
        />
        <ResultButton
          active={section === "diagnostics"}
          count={4}
          label={uiText("预算与诊断")}
          onClick={() => setSection("diagnostics")}
        />
      </nav>

      {section === "messages" ? (
        <>
          <LogicalMessages messages={compilation.logicalMessages} />
          {preview.initialAppend === undefined ? null : (
            <InitialPlayerAppend
              append={preview.initialAppend}
              showGuide={responsesBody === undefined}
            />
          )}
          {compilation.playBehavior !== undefined && (
            <details>
              <summary>{uiText("交互与呈现")}</summary>
              <PlayBehaviorSummary behavior={compilation.playBehavior} />
            </details>
          )}
          <TurnGuidePanel turnGuide={compilation.turnGuide} />
        </>
      ) : null}
      {section === "callChain" && preview.playPreset !== undefined ? (
        <PlayPresetCallChain callChain={preview.playPreset} />
      ) : null}
      {section === "materials" ? (
        <>
          <WorldMaintenancePanel report={compilation.maintenance} />
          <MaterialsAndTools
            coverage={compilation.coverage}
            tools={compilation.tools}
          />
        </>
      ) : null}
      {section === "provider" ? (
        <ProviderMapping
          provider={compilation.provider}
          initialAppend={
            responsesBody === undefined ? preview.initialAppend : undefined
          }
          wireRequest={preview.wireRequest}
        />
      ) : null}
      {section === "diagnostics" ? (
        <BudgetAndDiagnostics preview={preview} />
      ) : null}
    </div>
  );
}

function InitialPlayerAppend({
  append,
  showGuide,
}: {
  append: NonNullable<PromptPreviewData["initialAppend"]>;
  showGuide: boolean;
}): React.JSX.Element {
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="initial-player-append-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="initial-player-append-title">{uiText("首条玩家追加")}</h3>
        </div>
        <p>
          {uiText("稳定 bootstrap 之后，玩家原文作为普通 user 消息原样追加。")}
        </p>
      </div>
      <div className="provider-message-list">
        <ol>
          {append.beforePlayer === undefined ? null : (
            <li>
              <header>
                <strong>{uiText("玩家输入前的回合提示")}</strong>
                <span>{append.beforePlayer.provider.role}</span>
              </header>
              <pre>{append.beforePlayer.provider.content}</pre>
            </li>
          )}
          <li>
            <header>
              <span>{append.logical.kind}</span>
              <strong>{append.provider.role}</strong>
            </header>
            <pre>{append.provider.content}</pre>
          </li>
          {!showGuide || append.afterPlayer === undefined ? null : (
            <li>
              <header>
                <strong>{uiText("玩家输入后的本轮提示")}</strong>
                <span>{append.afterPlayer.provider.role}</span>
              </header>
              <pre>{append.afterPlayer.provider.content}</pre>
            </li>
          )}
        </ol>
      </div>
    </section>
  );
}

function PlayPresetCallChain({
  callChain,
}: {
  callChain: NonNullable<PromptPreviewData["playPreset"]>;
}): React.JSX.Element {
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="play-preset-call-chain-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="play-preset-call-chain-title">
            {uiText("玩法绑定与调用链工具")}
          </h3>
        </div>
        <p>
          {callChain.name} · {callChain.revision}{" "}
          {uiText(
            "· 叙事规则进入稳定 bootstrap， 后置请求在主调用链完成后独立派发。",
          )}
        </p>
      </div>
      <dl className="prompt-binding-details">
        <div>
          <dt>{uiText("调用链文件")}</dt>
          <dd>
            <code>{callChain.callChainPath}</code>
            <span>{uiText("冻结工具、叙事规则与后置产物契约")}</span>
          </dd>
        </div>
        <div>
          <dt>{uiText("工具全集")}</dt>
          <dd>
            <code>
              {callChain.toolUniverse.map(({ name }) => name).join(" / ")}
            </code>
          </dd>
        </div>
        <div>
          <dt>{uiText("Provider 工具策略")}</dt>
          <dd>
            <code>{callChain.toolStrategy ?? "runtime_gate"}</code>
            <span>{uiText("definitions：稳定全集")}</span>
          </dd>
        </div>
        <div>
          <dt>{uiText("稳定前缀")}</dt>
          <dd>
            <code>{callChain.cache.stablePrefixFingerprint}</code>
          </dd>
        </div>
        <div>
          <dt>{uiText("频道挂载")}</dt>
          <dd>
            <code>
              {callChain.mounts.length === 0
                ? uiText("无")
                : callChain.mounts
                    .map(({ channel, mount }) => `${channel} → ${mount}`)
                    .join(" · ")}
            </code>
          </dd>
        </div>
      </dl>
      <div className="prompt-preview-subsection-heading">
        <div>
          <h4>{uiText("稳定 bootstrap")}</h4>
          <p>
            {uiText(
              "全新上下文发送这份稳定前缀；玩家原文随后作为普通消息追加。Runtime 不再插入裁决、叙事或结算 delta。",
            )}
          </p>
        </div>
        <span>
          {callChain.bootstrap.logicalMessages.length} {uiText("条逻辑消息")}
        </span>
      </div>
      <p className="prompt-preview-cache-line">
        fingerprint：
        <code>{callChain.bootstrap.cache.stablePrefixFingerprint}</code>
      </p>
      <p className="prompt-preview-cache-line">
        {uiText("调用链可用工具：{tools} · 后置请求：{followups}", {
          tools: formatNumber(callChain.toolUniverse.length),
          followups: formatNumber(callChain.followups.length),
        })}
      </p>
    </section>
  );
}

function ResultButton({
  active,
  count,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  label: string;
  onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      aria-pressed={active}
      className={active ? "active" : ""}
      onClick={onClick}
      type="button"
    >
      <span>{label}</span>
      <small>{count}</small>
    </button>
  );
}

function TurnGuidePanel({
  turnGuide,
}: {
  turnGuide: PromptPreviewData["compilation"]["turnGuide"];
}): React.JSX.Element | null {
  if (turnGuide === undefined) return null;
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="turn-guide-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="turn-guide-title">{uiText("本轮提示")}</h3>
        </div>
        <p>
          {uiText(
            "各行按玩法顺序编排，仅用于本次发送。实际发送位置见 Provider 映射。",
          )}
        </p>
      </div>
      <ol className="turn-guide-lines" aria-label={uiText("本轮提示各行来源")}>
        {turnGuide.lines.map((line, index) => (
          <li key={index}>
            <span>{line.text}</span>
            <code>{line.source}</code>
          </li>
        ))}
      </ol>
      <details className="prompt-preview-raw">
        <summary>{uiText("查看编译的完整本轮提示")}</summary>
        <pre>{turnGuide.text}</pre>
      </details>
    </section>
  );
}

function TurnGuideDiagnostics({
  turnGuide,
}: {
  turnGuide: PromptPreviewData["compilation"]["turnGuide"];
}): React.JSX.Element | null {
  if (turnGuide === undefined) return null;
  const warnings = turnGuideWarnings(turnGuide.lines);
  if (warnings.length === 0) return null;
  return (
    <section className="prompt-leakage-report turn-guide-warnings" role="alert">
      <div>
        <span aria-hidden="true">!</span>
        <div>
          <h4>{uiText("本轮提示超出软上限")}</h4>
          <p>
            {uiText(
              "单行建议不超过 120 字、总行数不超过 10；超出不阻止编译，但尾部正在接近前部规则的体量。",
            )}
          </p>
        </div>
      </div>
      <ul>
        {warnings.map((warning, index) => (
          <li key={index}>
            {warning.kind === "line_count"
              ? uiText("共 {count} 行", { count: turnGuide.lines.length })
              : uiText("第 {index} 行超过 120 字", {
                  index: (warning.index ?? 0) + 1,
                })}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LogicalMessages({
  messages,
}: {
  messages: PromptPreviewData["compilation"]["logicalMessages"];
}): React.JSX.Element {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const selected = messages[selectedIndex] ?? messages[0];

  if (selected === undefined)
    return (
      <p className="prompt-preview-empty">{uiText("这次编译没有逻辑消息。")}</p>
    );

  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="logical-messages-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="logical-messages-title">
            {uiText("逻辑消息与最终 Markdown")}
          </h3>
        </div>
        <p>
          {uiText(
            "这里先保留产品逻辑 role；Provider 如何映射在下一分区单独展示。",
          )}
        </p>
      </div>

      <div className="prompt-message-layout">
        <ol
          className="prompt-message-index"
          aria-label={uiText("逻辑消息顺序")}
        >
          {messages.map((message, index) => {
            const label = roleDescriptions[message.role];
            return (
              <li key={`${index}:${message.role}`}>
                <button
                  aria-label={uiText("打开第 {index} 条逻辑消息：{title}", {
                    index: index + 1,
                    title: uiText(label.title),
                  })}
                  aria-pressed={message === selected}
                  onClick={() => setSelectedIndex(index)}
                  type="button"
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <span>
                    <strong>{uiText(label.title)}</strong>
                    <code>{message.role}</code>
                  </span>
                  <small>
                    {message.blocks.length} {uiText("块")}
                  </small>
                </button>
              </li>
            );
          })}
        </ol>

        <article className="prompt-message-reader">
          <header>
            <div>
              <h4>{uiText(roleDescriptions[selected.role].title)}</h4>
              <p>{uiText(roleDescriptions[selected.role].description)}</p>
            </div>
            <span>
              {formatNumber(selected.markdown.length)} {uiText("字符")}
            </span>
          </header>

          <div
            className="prompt-message-sources"
            aria-label={uiText("消息块来源")}
          >
            {selected.blocks.map((block, index) => (
              <div key={`${block.source}:${index}`}>
                <span>
                  {uiText("块")}
                  {String(index + 1).padStart(2, "0")}
                </span>
                <code>{block.source}</code>
                <small>
                  {formatNumber(block.markdown.length)} {uiText("字符")}
                </small>
              </div>
            ))}
          </div>

          <div className="prompt-message-body">
            <div>
              <strong>{uiText("最终 Markdown 正文")}</strong>
              <span>{uiText("块之间已按真实编译顺序合并")}</span>
            </div>
            <pre>{selected.markdown}</pre>
          </div>
        </article>
      </div>
    </section>
  );
}

function MaterialsAndTools({
  coverage,
  tools,
}: {
  coverage: PromptPreviewData["compilation"]["coverage"];
  tools: PromptPreviewData["compilation"]["tools"];
}): React.JSX.Element {
  const readTools = tools.filter(({ name }) => name.startsWith("context_"));
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="materials-tools-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="materials-tools-title">{uiText("材料覆盖与调用链工具")}</h3>
        </div>
        <p>
          {uiText(
            "来源由真实 slot 展开；未提供边界和可继续读取入口不会被隐藏。",
          )}
        </p>
      </div>

      <div className="prompt-preview-subsection-heading">
        <h4>{uiText("Slot 覆盖")}</h4>
        <span>
          {coverage.length} {uiText("项")}
        </span>
      </div>
      <ol className="prompt-coverage-list">
        {coverage.map((entry, index) => (
          <li key={`${entry.slot}:${entry.source}:${index}`}>
            <header>
              <span className={`coverage-status coverage-${entry.status}`}>
                {uiText(coverageLabels[entry.status])}
              </span>
              <strong>{uiText(slotLabels[entry.slot] ?? entry.slot)}</strong>
              <code>{entry.slot}</code>
            </header>
            <p>{entry.source}</p>
            <footer>
              <span>
                {entry.complete ? uiText("来源完整") : uiText("来源尚未完整")}
              </span>
              <span>
                {entry.continuation === null
                  ? uiText("无需继续读取")
                  : uiText("可继续：{continuation}", {
                      continuation: entry.continuation,
                    })}
              </span>
            </footer>
          </li>
        ))}
      </ol>

      <div className="prompt-preview-subsection-heading prompt-tools-heading">
        <div>
          <h4>{uiText("本次真实工具")}</h4>
          <p>
            {readTools.length > 0
              ? uiText("按需读取入口：{tools}", {
                  tools: readTools.map(({ name }) => name).join(" / "),
                })
              : uiText("本次没有按需读取工具。")}
          </p>
        </div>
        <span>
          {tools.length} {uiText("个")}
        </span>
      </div>
      <ol className="prompt-tool-list">
        {tools.map((tool, index) => (
          <li key={tool.name}>
            <details>
              <summary>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <code>{tool.name}</code>
                <small>{uiText("查看说明与 input schema")}</small>
              </summary>
              <p>{tool.description}</p>
              <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
            </details>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ProviderMapping({
  provider,
  initialAppend,
  wireRequest,
}: {
  provider: PromptPreviewData["compilation"]["provider"];
  initialAppend: PromptPreviewData["initialAppend"];
  wireRequest: PromptPreviewData["wireRequest"];
}): React.JSX.Element {
  const responsesBody =
    wireRequest?.provider === "openai_responses" ? wireRequest.body : undefined;
  const messages = Array.isArray(responsesBody?.input)
    ? (responsesBody.input as unknown[]).map((item) => ({
        role:
          typeof item === "object" && item !== null && "role" in item
            ? String(item.role)
            : contentBlockType(item),
        content:
          typeof item === "object" && item !== null && "content" in item
            ? item.content
            : item,
      }))
    : provider.messages;
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="provider-mapping-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="provider-mapping-title">
            {uiText("Provider 映射 · {provider}", {
              provider: providerLabels[provider.protocol],
            })}
          </h3>
        </div>
        <p>
          {responsesBody === undefined
            ? uiText("展示编译器交给当前 Adapter 的真实 system 块和消息顺序。")
            : uiText("按实际请求展示 instructions 与 input。")}
        </p>
      </div>

      {typeof responsesBody?.instructions === "string" ? (
        <div className="provider-system-blocks">
          <h4>instructions</h4>
          <pre>{responsesBody.instructions}</pre>
        </div>
      ) : null}

      {provider.system === undefined ? null : (
        <div className="provider-system-blocks">
          <div className="prompt-preview-subsection-heading">
            <h4>{uiText("系统块")}</h4>
            <span>
              {uiText("块数：{count}", {
                count: formatNumber(provider.system.length),
              })}
            </span>
          </div>
          <ol>
            {provider.system.map((block, index) => (
              <li key={index}>
                <header>
                  <span>system · {String(index + 1).padStart(2, "0")}</span>
                  {block.cache_control === undefined ? null : (
                    <small>cache_control: {block.cache_control.type}</small>
                  )}
                </header>
                <pre>{block.text}</pre>
              </li>
            ))}
          </ol>
        </div>
      )}

      {wireRequest?.provider === "google_interactions" &&
      wireRequest.systemInstructionSources !== undefined ? (
        <div className="provider-system-blocks">
          <h4>{uiText("按顺序合并到 system_instruction 的来源")}</h4>
          <ol>
            {wireRequest.systemInstructionSources.map((entry, index) => (
              <li key={index}>
                {[entry.promptId, ...entry.sources].filter(Boolean).join(" · ")}
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      <div className="provider-message-list">
        <div className="prompt-preview-subsection-heading">
          <h4>
            {responsesBody === undefined ? uiText("消息角色与顺序") : "input"}
          </h4>
          <span>
            {responsesBody === undefined ? (
              <>
                {messages.length} {uiText("条 bootstrap")}
              </>
            ) : (
              messages.length
            )}
            {initialAppend === undefined ? "" : uiText(" + 1 条玩家追加")}
            {initialAppend?.beforePlayer === undefined
              ? ""
              : uiText(" + 1 条回合提示")}
            {initialAppend?.afterPlayer === undefined
              ? ""
              : uiText(" + 1 条本轮提示")}
          </span>
        </div>
        <ol>
          {messages.map((message, index) => (
            <li key={index}>
              <header>
                <span>{String(index + 1).padStart(2, "0")}</span>
                <strong>{message.role}</strong>
              </header>
              <ProviderContent content={message.content} />
            </li>
          ))}
        </ol>
        {initialAppend?.beforePlayer === undefined ? null : (
          <div className="provider-message">
            <strong>{uiText("玩家输入前的回合提示")}</strong>
            <ProviderContent
              content={initialAppend.beforePlayer.provider.content}
            />
          </div>
        )}
        {initialAppend === undefined ? null : (
          <>
            <div className="prompt-preview-subsection-heading">
              <h4>{uiText("紧随 bootstrap 的首条追加")}</h4>
              <span>{uiText("原样发送")}</span>
            </div>
            <ol>
              <li>
                <header>
                  <span>append</span>
                  <strong>{initialAppend.provider.role}</strong>
                </header>
                <ProviderContent content={initialAppend.provider.content} />
              </li>
              {initialAppend.afterPlayer === undefined ? null : (
                <li>
                  <header>
                    <span>turn_guide</span>
                    <strong>{initialAppend.afterPlayer.provider.role}</strong>
                  </header>
                  <ProviderContent
                    content={initialAppend.afterPlayer.provider.content}
                  />
                </li>
              )}
            </ol>
          </>
        )}
      </div>

      {responsesBody === undefined ? (
        <details className="prompt-preview-raw">
          <summary>{uiText("查看 Provider 映射原始结构")}</summary>
          <pre>{JSON.stringify(provider, null, 2)}</pre>
        </details>
      ) : null}
      {wireRequest === undefined ? null : (
        <details className="prompt-preview-raw">
          <summary>{uiText("查看实际 HTTP 请求（凭据已省略）")}</summary>
          <pre>{JSON.stringify(wireRequest, null, 2)}</pre>
        </details>
      )}
    </section>
  );
}

function ProviderContent({ content }: { content: unknown }): React.JSX.Element {
  if (typeof content === "string") return <pre>{content}</pre>;
  if (Array.isArray(content))
    return (
      <ol className="provider-content-blocks">
        {content.map((block, index) => (
          <li key={index}>
            <header>
              <span>content block · {String(index + 1).padStart(2, "0")}</span>
              <code>{contentBlockType(block)}</code>
            </header>
            <pre>
              {isTextBlock(block) ? block.text : JSON.stringify(block, null, 2)}
            </pre>
          </li>
        ))}
      </ol>
    );
  return <pre>{JSON.stringify(content, null, 2)}</pre>;
}

function BudgetAndDiagnostics({
  preview,
}: {
  preview: PromptPreviewData;
}): React.JSX.Element {
  const { budget, cache } = preview.compilation;
  const contextAdmissionDisabled =
    budget.estimator === "disabled" || budget.status === "not_checked";
  const budgetRows = [
    [uiText("消息正文"), budget.messageTokens],
    [uiText("工具定义"), budget.toolTokens],
    [uiText("本地输出预留"), budget.outputReserveTokens],
    [uiText("本地尾部预留"), budget.forcedTailReserveTokens],
    [uiText("安全余量"), budget.safetyMarginTokens],
  ] as const;
  return (
    <section
      className="panel-card prompt-preview-detail"
      aria-labelledby="budget-diagnostics-title"
    >
      <div className="prompt-preview-detail-heading">
        <div>
          <h3 id="budget-diagnostics-title">{uiText("预算与诊断")}</h3>
        </div>
        <p>
          {contextAdmissionDisabled
            ? uiText("Runtime 不估算上下文，也不会据此拒绝 Provider 请求。")
            : uiText("所有数值来自本次真实编译结果，不由 Web 重新估算。")}
        </p>
      </div>

      <div className="prompt-diagnostics-grid">
        <section aria-labelledby="prompt-budget-title">
          <div className="prompt-preview-subsection-heading">
            <h4 id="prompt-budget-title">{uiText("上下文预算")}</h4>
            <span>
              {contextAdmissionDisabled
                ? uiText("由 Provider 判断")
                : budget.status === "fits"
                  ? uiText("可容纳")
                  : budget.status}
            </span>
          </div>
          {contextAdmissionDisabled ? (
            <dl className="prompt-budget-breakdown">
              <div className="prompt-budget-total">
                <dt>{uiText("Provider 窗口配置")}</dt>
                <dd>{formatNumber(budget.contextWindowTokens)} tokens</dd>
              </div>
            </dl>
          ) : (
            <>
              <dl className="prompt-budget-breakdown">
                {budgetRows.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{formatNumber(value)} tokens</dd>
                  </div>
                ))}
                <div className="prompt-budget-total">
                  <dt>{uiText("合计 / 模型窗口")}</dt>
                  <dd>
                    {formatNumber(budget.requiredTokens)} /{" "}
                    {formatNumber(budget.contextWindowTokens)} tokens
                  </dd>
                </div>
              </dl>
              <p className="field-note">
                {uiText("估算器：")}
                {budget.estimator}
              </p>
            </>
          )}
        </section>

        <section aria-labelledby="prompt-cache-title">
          <div className="prompt-preview-subsection-heading">
            <h4 id="prompt-cache-title">{uiText("稳定前缀与缓存")}</h4>
            <span>
              {formatNumber(cache.estimatedCacheableBytes)} {uiText("字节")}
            </span>
          </div>
          <dl className="prompt-cache-report">
            <div>
              <dt>{uiText("稳定前缀 fingerprint")}</dt>
              <dd>
                <code>{cache.stablePrefixFingerprint}</code>
              </dd>
            </div>
            <div>
              <dt>{uiText("缓存策略")}</dt>
              <dd>
                <code>{cache.strategy}</code>
              </dd>
            </div>
            <div>
              <dt>{uiText("缓存断点")}</dt>
              <dd className="prompt-cache-breakpoints">
                {cache.breakpoints.length === 0
                  ? uiText("由 Provider 管理，无显式断点")
                  : cache.breakpoints.map((role) => (
                      <code key={role}>{role}</code>
                    ))}
              </dd>
            </div>
            <div>
              <dt>{uiText("首个动态边界")}</dt>
              <dd>{formatNumber(cache.firstDynamicByte)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <TurnGuideDiagnostics turnGuide={preview.compilation.turnGuide} />

      <section
        className="prompt-leakage-report"
        aria-labelledby="prompt-leakage-title"
      >
        <div>
          <span aria-hidden="true">✓</span>
          <div>
            <h4 id="prompt-leakage-title">{uiText("内部字段泄漏扫描通过")}</h4>
            <p>{uiText("Runtime 生成正文未发现以下内部字段。")}</p>
          </div>
        </div>
        <div className="prompt-leakage-fields">
          {preview.leakage.checkedFields.map((field) => (
            <code key={field}>{field}</code>
          ))}
        </div>
      </section>

      <details className="prompt-preview-raw">
        <summary>{uiText("查看固定诊断绑定与完整原始结果")}</summary>
        <dl className="prompt-binding-details">
          {Object.entries(preview.diagnosticBinding).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
        </dl>
        <pre>{JSON.stringify(preview, null, 2)}</pre>
      </details>
    </section>
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat(getWebLocale()).format(value);
}

function isTextBlock(value: unknown): value is { type: string; text: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "text" in value &&
    typeof value.text === "string"
  );
}

function contentBlockType(value: unknown): string {
  return typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
    ? value.type
    : "raw";
}
