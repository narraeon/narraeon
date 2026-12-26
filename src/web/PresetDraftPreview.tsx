import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReadTarget } from "./useReadTarget.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import type { V1Request } from "../protocol/v1.ts";
import type { PlayPresetWorkbenchSnapshot } from "./PlayPresetScreen.tsx";
import {
  validatePlayPresetArtifactPayload,
  type PlayPresetArtifactPayloadContract,
} from "../shared/artifact-payload-contract.ts";
import { isBuiltinExtensionFollowupId } from "../shared/ordered-followups.ts";
import {
  ArtifactExtensionHost,
  ArtifactExtensionMount,
  applyRegexPipeline,
  type ArtifactPayload,
  type FrontendArtifactProjection,
} from "./ArtifactExtensionHost.tsx";
import { uiText } from "./i18n.ts";
import { mountLabel } from "./playPresetEditorLabels.ts";
export function PresetDraftPreview({
  client,
  presetId,
  revision,
  files,
  structure,
  scriptsEnabled,
  requestId,
  output,
}: {
  client: { request<T>(request: V1Request): Promise<T> };
  presetId: string;
  revision: string;
  files: Record<string, string>;
  structure: Record<string, unknown>;
  scriptsEnabled: boolean;
  requestId: string;
  output: string;
}) {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const key = open
    ? JSON.stringify({
        presetId,
        revision,
        files,
        structure,
        scriptsEnabled,
        requestId,
        output,
      })
    : "";
  const [result, setResult] = useState<{
    context: object;
    snapshot: PlayPresetWorkbenchSnapshot;
  }>();
  const [sample, setSample] = useState<string>();
  const [draft, setDraft] = useState("");
  const [disabled, setDisabled] = useState(false);
  const context = useMemo(() => ({ key }), [key]);
  const { target, syncFailed, syncError } = useReadTarget(
    useCallback(() => {
      if (!context.key || !disclosure.current?.open)
        return Promise.resolve(null);
      const input = JSON.parse(context.key) as {
        presetId: string;
        revision: string;
        files: Record<string, string>;
        structure: Record<string, unknown>;
      };
      return client.request<PlayPresetWorkbenchSnapshot>({
        type: "play.workbench.read",
        presetId: input.presetId,
        revision: input.revision,
        draft: { files: input.files, structure: input.structure },
      });
    }, [client, context]),
    useCallback(
      (snapshot: PlayPresetWorkbenchSnapshot | null) => {
        if (snapshot !== null && disclosure.current?.open)
          setResult({ context, snapshot });
      },
      [context],
    ),
  );
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void target.read();
    }, 250);
    return () => clearTimeout(timer);
  }, [open, target]);
  const snapshot =
    open && result?.context === context ? result.snapshot : undefined;
  const artifact = snapshot?.artifactPreviews.find(
    (a) => a.requestId === requestId && a.output === output,
  );
  let payload: ArtifactPayload = sample ?? artifact?.rawText ?? "";
  let validation = "";
  if (artifact?.declaration.contentType === "application/json") {
    try {
      payload = JSON.parse(
        sample ?? JSON.stringify(artifact.rawPayload, null, 2),
      ) as ArtifactPayload;
      const result = validatePlayPresetArtifactPayload(
        artifact.declaration.payloadContract as
          PlayPresetArtifactPayloadContract | undefined,
        payload,
      );
      validation = result.ok ? uiText("样例校验通过") : result.message;
    } catch (error) {
      validation = String(error);
    }
  }
  const mount =
    artifact?.mount ??
    snapshot?.structure.mounts.find(
      (m) => m.channel === artifact?.declaration.channel,
    )?.mount;
  const projection: FrontendArtifactProjection | undefined =
    snapshot && artifact && mount
      ? {
          recordId: "preview",
          worldId: "preview",
          operationId: "preview",
          playPresetId: presetId,
          playPresetRevision: snapshot.revision,
          requestId,
          requestAttempt: 1,
          output,
          channel: artifact.declaration.channel,
          ...(artifact.declaration.key
            ? { key: artifact.declaration.key }
            : {}),
          contentType: artifact.declaration.contentType,
          payload,
          projection: artifact.declaration.strategy,
          save: artifact.declaration.save,
          sequence: 1,
          head: "preview",
          frontend: {
            status: "ready",
            preset: { id: presetId, revision: snapshot.revision },
            ...(artifact.declaration.displayName === undefined
              ? {}
              : { displayName: artifact.declaration.displayName }),
            mount,
            regex: artifact.regex,
            ...(artifact.renderer ? { renderer: artifact.renderer } : {}),
            trustedLocalCode:
              artifact.renderer?.trustedLocalCode === true &&
              (isBuiltinExtensionFollowupId(artifact.requestId) ||
                scriptsEnabled),
            fallback: "none",
          },
        }
      : undefined;
  const processed = artifact
    ? applyRegexPipeline({
        contentType: artifact.declaration.contentType,
        payload,
        rules: artifact.regex,
      })
    : undefined;
  return (
    <details
      className="preset-draft-preview"
      ref={disclosure}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{uiText("游玩效果预览 · 就地展开")}</summary>
      {open && (
        <>
          <p>
            {uiText(
              "预览当前修改与本页样例，不调用模型，也不改变世界。自定义脚本沿用此编排方案的脚本设置。",
            )}
          </p>
          <SyncNotice
            failed={syncFailed}
            reason={syncError}
            onRead={() => target.recover()}
          />
          {!snapshot && !syncFailed ? (
            <p role="status">{uiText("正在解析当前草稿…")}</p>
          ) : null}
          {artifact && (
            <>
              <label>
                {uiText("示例输入")}
                <textarea
                  aria-label={uiText("示例输入")}
                  rows={6}
                  value={
                    sample ??
                    (artifact.declaration.contentType === "application/json"
                      ? JSON.stringify(artifact.rawPayload, null, 2)
                      : artifact.rawText)
                  }
                  onChange={(e) => setSample(e.target.value)}
                />
              </label>
              {artifact.declaration.contentType === "application/json" && (
                <div className="preset-inline">
                  <button
                    type="button"
                    onClick={() =>
                      setSample(JSON.stringify(artifact.rawPayload, null, 2))
                    }
                  >
                    {uiText("载入当前格式样例")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const sample: unknown = structuredClone(
                        artifact.rawPayload,
                      );
                      const contract = artifact.declaration.payloadContract as
                        PlayPresetArtifactPayloadContract | undefined;
                      const target: unknown = Array.isArray(sample)
                        ? sample[0]
                        : sample;
                      const required = (
                        Array.isArray(sample) ? contract?.items : contract
                      )?.required?.[0];
                      if (required && target && typeof target === "object")
                        delete (target as Record<string, unknown>)[required];
                      setSample(JSON.stringify(sample, null, 2));
                    }}
                  >
                    {uiText("移除首个必填字段")}
                  </button>
                </div>
              )}
              {validation && <p role="status">{validation}</p>}
              <details>
                <summary>{uiText("处理后显示文本")}</summary>
                <pre>{processed?.final}</pre>
              </details>
              <label>
                <input
                  type="checkbox"
                  checked={disabled}
                  onChange={(e) => setDisabled(e.target.checked)}
                />
                {uiText("预览禁交互状态")}
              </label>
            </>
          )}
          {projection ? (
            <section className={`preset-preview-position position-${mount}`}>
              <h4>{mountLabel(mount!)}</h4>
              <ArtifactExtensionHost
                key={key}
                worldId="preview"
                artifacts={[projection]}
                playerViews={{ views: [] }}
                interactionDisabled={disabled}
                onSetComposerDraft={setDraft}
                onRefresh={() => setSample(sample)}
              >
                <ArtifactExtensionMount mount={mount!} preview />
              </ArtifactExtensionHost>
            </section>
          ) : artifact ? (
            <p>{uiText("此产物未设置显示位置。")}</p>
          ) : null}
          <label>
            {uiText("本页输入草稿（尚未发送）")}
            <textarea
              aria-label={uiText("本页输入草稿（尚未发送）")}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
        </>
      )}
    </details>
  );
}
