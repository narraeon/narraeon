import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  ImageOperationView,
  ImageRequest,
} from "../protocol/imageConnections.ts";
import { browserUUID } from "./browser-uuid.ts";
import { uiText } from "./i18n.ts";
import type { RuntimeClient } from "./runtimeClient.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import { failureFeedbackTone } from "./RequestOutcome.ts";
import type { FeedbackMessage, FeedbackTone } from "./DismissibleNotice.tsx";
import { useReadTarget } from "./useReadTarget.ts";

const statusTone: Record<ImageOperationView["status"], FeedbackTone> = {
  running: "info",
  succeeded: "success",
  recoverable: "warning",
  unknown: "warning",
  failed: "error",
};

const statusText: Record<ImageOperationView["status"], string> = {
  running: "正在生成图片…",
  succeeded: "图片已保存在本机。",
  recoverable: "可以继续查询原任务或下载原图。",
  unknown: "服务商可能已接收请求。重新生成可能再次计费。",
  failed: "本次生图失败。",
};

interface PreviewDraft {
  prompt: string;
  operationId: string | null;
}

function readDraft(key: string | undefined): PreviewDraft | null {
  if (!key) return null;
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      stored &&
      typeof stored === "object" &&
      "prompt" in stored &&
      typeof stored.prompt === "string" &&
      "operationId" in stored &&
      (stored.operationId === null || typeof stored.operationId === "string")
    )
      return { prompt: stored.prompt, operationId: stored.operationId };
  } catch {
    // A disabled browser store still allows a preview in the open page.
  }
  return null;
}

export function ImageGenerationPreview({
  client,
  connectionId,
  disabled,
  draftKey,
  heading,
  suggestion,
  visualStyle,
  children,
}: {
  client: RuntimeClient;
  connectionId: string | null;
  disabled: boolean;
  /** An authoring surface recalls only its own request, independently of the selected connection. */
  draftKey?: string;
  heading?: string;
  suggestion?: {
    enabled: boolean;
    request: (intent: string) => Promise<string>;
    description?: string;
  };
  visualStyle?: string;
  children?: (result: ImageOperationView & { assetUrl: string }) => ReactNode;
}): React.JSX.Element {
  const id = useId();
  const [initial] = useState(() => readDraft(draftKey));
  const [prompt, setPrompt] = useState(initial?.prompt ?? "");
  const [lookupId, setLookupId] = useState(initial?.operationId ?? null);
  const draft = useRef<PreviewDraft>(
    initial ?? { prompt: "", operationId: null },
  );
  const [operation, setOperation] = useState<ImageOperationView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<FeedbackMessage | null>(null);
  const sending = useRef(false);
  const [suggesting, setSuggesting] = useState(false);
  const suggestingRef = useRef(false);
  const hasPrompt = useRef(initial !== null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function remember(change: Partial<PreviewDraft>): void {
    draft.current = { ...draft.current, ...change };
    if (!draftKey) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft.current));
    } catch {
      // The mounted editor retains the draft if browser storage is unavailable.
    }
  }
  function editPrompt(value: string): void {
    hasPrompt.current = true;
    remember({ prompt: value });
    setPrompt(value);
  }

  async function suggest(): Promise<void> {
    if (!suggestion?.enabled || suggestingRef.current) return;
    suggestingRef.current = true;
    setSuggesting(true);
    setError(null);
    try {
      const value = await suggestion.request(prompt.trim());
      if (mounted.current) editPrompt(value);
    } catch (reason) {
      if (mounted.current)
        setError({
          text:
            reason instanceof Error
              ? runtimeErrorText(reason.message)
              : uiText("拟写图片描述失败。"),
          tone: failureFeedbackTone(reason),
        });
    } finally {
      suggestingRef.current = false;
      if (mounted.current) setSuggesting(false);
    }
  }

  const load = useCallback(() => {
    if (lookupId !== null)
      return client.request<ImageOperationView | null>({
        type: "image.operation.read",
        operationId: lookupId,
      });
    if (draftKey !== undefined || connectionId === null)
      return Promise.resolve(null);
    return client.request<ImageOperationView | null>({
      type: "image.operation.latest",
      connectionId,
    });
  }, [client, connectionId, draftKey, lookupId]);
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
    if (
      sending.current ||
      suggestingRef.current ||
      !loaded ||
      disabled ||
      status === "running"
    )
      return;
    if (resume && (!operation || status !== "recoverable")) return;
    if (!resume && !prompt.trim()) return;
    const operationId =
      resume && operation ? operation.operationId : browserUUID();
    let request: ImageRequest;
    if (resume) request = { type: "image.operation.resume", operationId };
    else {
      if (!connectionId) return;
      request = {
        type: "image.generate",
        operationId,
        connectionId,
        prompt: visualStyle?.trim()
          ? prompt.trim() +
            "\n\n" +
            uiText("视觉画风说明") +
            ": " +
            visualStyle.trim()
          : prompt.trim(),
      };
    }
    sending.current = true;
    setSubmitting(true);
    setError(null);
    if (!resume) {
      target.accept();
      setOperation(null);
    }
    // Persist the identity before dispatch. Reopening can then read it even if the write receipt was lost.
    remember({ operationId, prompt });
    try {
      const result = await client.request<ImageOperationView>(request);
      if (!mounted.current) return;
      target.accept();
      setLookupId(operationId);
      apply(result);
    } catch (reason) {
      if (!mounted.current) return;
      setError({
        text:
          reason instanceof Error
            ? runtimeErrorText(reason.message)
            : uiText("生图请求失败。"),
        tone: failureFeedbackTone(reason),
      });
      target.accept();
      // A lost write receipt is recovered by its original ID using a read.
      setLoaded(false);
      if (lookupId === operationId) void target.recover();
      else setLookupId(operationId);
    } finally {
      sending.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }
  const busy = submitting || status === "running";
  return (
    <section
      className="image-preview panel-card"
      aria-labelledby={id + "-title"}
    >
      <h3 id={id + "-title"}>{heading ?? uiText("试生成图片")}</h3>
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
            disabled={suggesting}
            onChange={(event) => editPrompt(event.target.value)}
            placeholder={uiText("例如，雾中的灯塔亮起了灯。")}
          />
        </label>
        {suggestion && (
          <div className="form-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={!suggestion.enabled || suggesting || submitting}
              onClick={() => void suggest()}
            >
              {uiText(suggesting ? "正在拟写图片描述…" : "用文字模型拟写描述")}
            </button>
            <span className="field-note">
              {suggestion.description ??
                uiText(
                  suggestion.enabled
                    ? "文字模型会使用已保存的开场白和设定。"
                    : "可直接写图片描述，也可以先为内容包配置文字模型。",
                )}
            </span>
          </div>
        )}
        {visualStyle?.trim() && (
          <p className="field-note">{uiText("生图时也会带入视觉画风说明。")}</p>
        )}
        <p className="field-note" id={id + "-charge"}>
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
              disabled ||
              !connectionId ||
              !loaded ||
              busy ||
              suggesting ||
              syncFailed ||
              !prompt.trim()
            }
            aria-describedby={id + "-charge"}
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
      {error && (
        <p
          className={`feedback-message feedback-${error.tone}`}
          role={error.tone === "error" ? "alert" : "status"}
        >
          {error.text}
        </p>
      )}
      {submitting && !operation && (
        <p role="status">{uiText("正在生成图片…")}</p>
      )}
      {draftKey &&
        lookupId &&
        loaded &&
        !submitting &&
        !operation &&
        !syncFailed && (
          <div className="form-actions">
            <span className="field-note">
              {uiText("还没读到上次的生图记录。")}
            </span>
            <button type="button" onClick={() => void target.recover()}>
              {uiText("查询原任务")}
            </button>
          </div>
        )}
      {operation && (
        <div className="image-result" aria-live="polite">
          <div
            className={`feedback-message feedback-${statusTone[operation.status]}`}
          >
            <p role="status">{uiText(statusText[operation.status])}</p>
            {operation.error && (
              <p
                role={
                  statusTone[operation.status] === "error" ? "alert" : "status"
                }
              >
                {runtimeErrorText(operation.error)}
              </p>
            )}
          </div>
          {operation.status === "succeeded" &&
            operation.assetUrl &&
            (children ? (
              children({ ...operation, assetUrl: operation.assetUrl })
            ) : (
              <figure>
                <img src={operation.assetUrl} alt={operation.prompt} />
                <figcaption>{operation.prompt}</figcaption>
              </figure>
            ))}
        </div>
      )}
    </section>
  );
}
