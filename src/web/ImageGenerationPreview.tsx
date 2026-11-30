import { useCallback, useEffect, useRef, useState } from "react";
import type { ImageOperationView } from "../protocol/imageConnections.ts";
import { browserUUID } from "./browser-uuid.ts";
import { uiText } from "./i18n.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import { useReadTarget } from "./useReadTarget.ts";

const statusText: Record<ImageOperationView["status"], string> = {
  running: "正在生成图片…",
  succeeded: "图片已保存在本机。",
  recoverable: "可以继续查询原任务或下载原图。",
  unknown: "服务商可能已接收请求。重新生成可能再次计费。",
  failed: "本次生图失败。",
};

export function ImageGenerationPreview({
  client,
  connectionId,
  disabled,
}: {
  client: RuntimeClient;
  connectionId: string;
  disabled: boolean;
}): React.JSX.Element {
  const [prompt, setPrompt] = useState("");
  const [lookupId, setLookupId] = useState<string | null>(null);
  const [operation, setOperation] = useState<ImageOperationView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const hasPrompt = useRef(false);
  const load = useCallback(
    () =>
      client.request<ImageOperationView | null>(
        lookupId === null
          ? { type: "image.operation.latest", connectionId }
          : { type: "image.operation.read", operationId: lookupId },
      ),
    [client, connectionId, lookupId],
  );
  const apply = useCallback((result: ImageOperationView | null) => {
    if (result && !hasPrompt.current) {
      hasPrompt.current = true;
      setPrompt(result.prompt);
    }
    setLoaded(true);
    setOperation(result);
  }, []);
  const { target, syncFailed, syncError } = useReadTarget(load, apply);
  useEffect(() => {
    void target.read();
  }, [target]);
  const status = operation?.status;
  useEffect(() => {
    if (status !== "running" || syncFailed) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(async () => {
        await target.refresh();
        if (alive) schedule();
      }, 1000);
    };
    schedule();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [target, status, syncFailed]);

  async function generate(resume: boolean) {
    if (sending.current || !loaded || disabled || status === "running") return;
    if (resume && (!operation || status !== "recoverable")) return;
    if (!resume && !prompt.trim()) return;
    const operationId =
      resume && operation ? operation.operationId : browserUUID();
    sending.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await client.request<ImageOperationView>(
        resume
          ? { type: "image.operation.resume", operationId }
          : {
              type: "image.generate",
              operationId,
              connectionId,
              prompt: prompt.trim(),
            },
      );
      target.accept();
      setLookupId(operationId);
      apply(result);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : uiText("生图请求失败。"),
      );
      target.accept();
      // A lost write receipt is recovered by its original ID using a read.
      setLoaded(false);
      if (lookupId === operationId) void target.recover();
      else setLookupId(operationId);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }
  const busy = submitting || status === "running";
  return (
    <section
      className="image-preview panel-card"
      aria-labelledby="image-preview-title"
    >
      <h3 id="image-preview-title">{uiText("试生成图片")}</h3>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void generate(false);
        }}
      >
        <label>
          {uiText("图片描述")}
          <textarea
            rows={3}
            value={prompt}
            onChange={(event) => {
              hasPrompt.current = true;
              setPrompt(event.target.value);
            }}
            placeholder={uiText("例如，雾中的灯塔亮起了灯。")}
          />
        </label>
        <p className="field-note" id="image-charge-note">
          {uiText("每次生成一张图片，服务商可能计费。")}
        </p>
        <div className="form-actions">
          {status === "recoverable" && (
            <button
              type="button"
              className="primary-button"
              disabled={submitting || disabled}
              onClick={() => void generate(true)}
            >
              {uiText("继续取图")}
            </button>
          )}
          <button
            type="submit"
            className={
              status === "recoverable" ? "secondary-button" : "primary-button"
            }
            disabled={
              disabled || !loaded || busy || syncFailed || !prompt.trim()
            }
            aria-describedby="image-charge-note"
          >
            {uiText(
              status === "unknown" || status === "recoverable"
                ? "重新生成一张"
                : "生成一张图",
            )}
          </button>
        </div>
      </form>
      <SyncNotice
        failed={syncFailed}
        reason={syncError}
        onRead={() => target.recover()}
      />
      {error && <p role="alert">{error}</p>}
      {operation && (
        <div className="image-result" aria-live="polite">
          <p role="status">{uiText(statusText[operation.status])}</p>
          {operation.error && (
            <p role="alert">{runtimeErrorText(operation.error)}</p>
          )}
          {operation.status === "succeeded" && operation.assetUrl && (
            <figure>
              <img src={operation.assetUrl} alt={operation.prompt} />
              <figcaption>{operation.prompt}</figcaption>
            </figure>
          )}
        </div>
      )}
    </section>
  );
}
