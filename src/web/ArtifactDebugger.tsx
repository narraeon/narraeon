import styles from "./ArtifactDebugger.module.css";
import { uiText } from "./i18n.ts";
import {
  applyRegexPipeline,
  payloadToText,
  type FrontendPlayerViewPanelProjection,
  type ArtifactPayload,
  type FrontendExtensionBundle,
} from "./ArtifactExtensionHost.tsx";

export interface FrontendArtifactDebugRecord {
  recordId: string;
  sequence: number;
  operationId: string;
  worldId: string;
  playPresetId: string;
  playPresetRevision: string;
  parentHead: string;
  newHead: string | null;
  requestId: string;
  requestAttempt: number;
  output: string;
  channel: string;
  key?: string;
  contentType:
    "text/plain" | "text/markdown" | "application/json" | "text/html";
  save: "none" | "operation" | "commit";
  projection: "append" | "replace" | "upsert" | "transient" | "hidden";
  payloadBytes: number;
  payload: ArtifactPayload;
  payloadFingerprint: string;
  status: "pending" | "active" | "superseded" | "failed" | "cleared";
  frontend: FrontendExtensionBundle;
}

export interface FrontendArtifactExtensionSummary {
  requests?: {
    requestId: string;
    displayName: string;
    mounts: string[];
    status: "running" | "completed" | "failed";
  }[];
  operationId: string;
  status:
    | "not_started"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "budget_exceeded"
    | "unknown"
    | "recovery_required"
    | "superseded";
  message?: string;
  completedRequests: string[];
  coreCommitted: boolean;
  head?: string;
}

export function ArtifactDebugger({
  records,
  extensions = [],
  playerViewPanels = [],
  bridgeEvents = {},
}: {
  records: FrontendArtifactDebugRecord[];
  extensions?: FrontendArtifactExtensionSummary[];
  playerViewPanels?: FrontendPlayerViewPanelProjection[];
  bridgeEvents?: Record<string, string[]>;
}): React.JSX.Element | null {
  if (
    records.length === 0 &&
    extensions.length === 0 &&
    playerViewPanels.length === 0
  )
    return null;
  return (
    <section
      className={`artifact-debugger ${styles.debugger}`}
      data-artifact-debugger="true"
      aria-label={uiText("产物调试器")}
    >
      <header>
        <p className="eyebrow">{uiText("扩展诊断")}</p>
        <h2>{uiText("产物调试器")}</h2>
      </header>
      {records.some(
        (record) =>
          record.frontend.mount === "story" && !("attachment" in record),
      ) ? (
        <p role="note">
          {uiText(
            "旧产物没有可证明的回复归属，仅保留诊断，无法自动迁移为正文附件。",
          )}
        </p>
      ) : null}
      {extensions.length === 0 ? null : (
        <section
          className={`artifact-extension-statuses ${styles.statuses}`}
          data-artifact-extension-statuses="true"
          data-testid="artifact-extension-statuses"
          aria-label={uiText("扩展状态")}
        >
          <h3>{uiText("扩展状态")}</h3>
          {extensions.map((extension) => (
            <article
              className={`artifact-extension-status ${styles.status}`}
              data-extension-operation={extension.operationId}
              data-extension-status={extension.status}
              key={extension.operationId}
            >
              <strong>{extension.status}</strong>
              <span>
                {extension.coreCommitted
                  ? uiText("核心已提交")
                  : uiText("核心未提交")}
              </span>
              <span>
                {uiText("已完成请求：")}
                {extension.completedRequests.length === 0
                  ? uiText("无")
                  : extension.completedRequests.join("、")}
              </span>
              {extension.head === undefined ? null : (
                <span>head：{extension.head}</span>
              )}
              {extension.message === undefined ? null : (
                <p>{extension.message}</p>
              )}
            </article>
          ))}
        </section>
      )}
      {playerViewPanels.length === 0 ? null : (
        <section
          className={`player-view-panel-debug ${styles.playerViews}`}
          data-player-view-panel-debug="true"
          aria-label={uiText("玩家视图面板诊断")}
        >
          <h3>{uiText("玩家视图面板")}</h3>
          {playerViewPanels.map((panel) => (
            <article key={panel.panelId}>
              <strong>{panel.panelId}</strong>
              <span>
                {uiText("已提交玩家视图投影 · head：{head}", {
                  head: panel.head,
                })}
              </span>
              <span>
                {panel.preset === undefined
                  ? uiText("玩家视图 ID：{view}", { view: panel.source.viewId })
                  : uiText("玩家视图 ID：{view} · 当前编排方案：{preset}", {
                      view: panel.source.viewId,
                      preset: `${panel.preset.id}/${panel.preset.revision}`,
                    })}
              </span>
              {panel.diagnostics.length === 0 ? null : (
                <ul>
                  {panel.diagnostics.map((diagnostic, index) => (
                    <li key={String(index)}>{diagnostic.message}</li>
                  ))}
                </ul>
              )}
              <pre>{payloadToText(panel.payload, panel.contentType)}</pre>
              {(bridgeEvents[`player-view:${panel.panelId}`] ?? []).length ===
              0 ? null : (
                <details>
                  <summary>
                    {uiText("bridge 事件（")}
                    {bridgeEvents[`player-view:${panel.panelId}`]!.length}）
                  </summary>
                  <ul>
                    {bridgeEvents[`player-view:${panel.panelId}`]!.map(
                      (event, index) => (
                        <li key={`${event}-${index}`}>{event}</li>
                      ),
                    )}
                  </ul>
                </details>
              )}
            </article>
          ))}
        </section>
      )}
      {records.map((record) => (
        <ArtifactDebugEntry
          key={`${record.recordId}-${record.sequence}`}
          record={record}
          bridgeEvents={bridgeEvents[record.recordId] ?? []}
        />
      ))}
    </section>
  );
}

function ArtifactDebugEntry({
  record,
  bridgeEvents,
}: {
  record: FrontendArtifactDebugRecord;
  bridgeEvents: string[];
}): React.JSX.Element {
  const pipeline = applyRegexPipeline({
    payload: record.payload,
    contentType: record.contentType,
    rules: record.frontend.regex,
  });
  return (
    <details
      className={`artifact-debugger-entry ${styles.entry}`}
      data-artifact-record={record.recordId}
    >
      <summary>
        {record.output} · {record.status} · {record.channel}
        {record.key === undefined ? "" : ` / ${record.key}`}
      </summary>
      <dl>
        <dt>{uiText("来源")}</dt>
        <dd>
          {record.operationId} / {record.requestId} / attempt{" "}
          {record.requestAttempt}
        </dd>
        <dt>{uiText("世界端点")}</dt>
        <dd>
          {record.parentHead} → {record.newHead ?? uiText("未提交")}
        </dd>
        <dt>{uiText("保存／投影")}</dt>
        <dd>
          {record.save} / {record.projection}
        </dd>
        <dt>raw bytes</dt>
        <dd>{record.payloadBytes}</dd>
        <dt>renderer revision</dt>
        <dd>{record.frontend.renderer?.revision ?? "built-in"}</dd>
        <dt>{uiText("renderer 状态")}</dt>
        <dd>
          {record.frontend.status} / {record.frontend.fallback}
          {record.frontend.diagnostic === undefined
            ? ""
            : ` · ${record.frontend.diagnostic}`}
        </dd>
        <dt>authority</dt>
        <dd>{record.frontend.authority ?? "non_authoritative_artifact"}</dd>
      </dl>
      <p>raw payload</p>
      <pre>{payloadToText(record.payload, record.contentType)}</pre>
      <p>{uiText("最终内容")}</p>
      <pre>{pipeline.final}</pre>
      <p>
        {uiText("regex steps（structured_payload 以规范化 JSON 文本为输入）")}
      </p>
      <pre>{JSON.stringify(pipeline.steps, null, 2)}</pre>
      {bridgeEvents.length === 0 ? null : (
        <>
          <p>bridge events</p>
          <ul>
            {bridgeEvents.map((event, index) => (
              <li key={`${event}-${index}`}>{event}</li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
