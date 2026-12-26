import { useRef, useState } from "react";
import { uiText } from "./i18n.ts";
import { RuntimeRequestError } from "./RuntimeResponse.ts";

export function SyncNotice({
  failed,
  onRead,
  reason,
}: {
  failed: boolean;
  onRead: () => unknown;
  reason?: unknown;
}): React.JSX.Element | null {
  return failed ? <FailedSyncNotice onRead={onRead} reason={reason} /> : null;
}

function FailedSyncNotice({
  onRead,
  reason,
}: {
  onRead: () => unknown;
  reason?: unknown;
}): React.JSX.Element {
  const [reading, setReading] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const inFlight = useRef(false);
  async function reread(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setReading(true);
    setAttempted(false);
    try {
      await onRead();
    } catch {
      // The owning read boundary retains the failure reason and last valid view.
    } finally {
      inFlight.current = false;
      setReading(false);
      setAttempted(true);
    }
  }
  return (
    <div
      role="status"
      className="sync-notice feedback-message feedback-warning"
    >
      <p
        role={
          reason instanceof RuntimeRequestError && reason.kind === "runtime"
            ? "alert"
            : undefined
        }
      >
        {reason instanceof RuntimeRequestError
          ? reason.message
          : uiText(
              "读取页面数据失败，请重新加载。如果仍然失败，请检查服务日志。",
            )}
      </p>
      <p>{uiText("暂时无法同步")}</p>
      <button type="button" disabled={reading} onClick={() => void reread()}>
        {reading ? uiText("正在重新加载…") : uiText("重新加载")}
      </button>
      {attempted && !reading && (
        <p>{uiText("本次重新加载仍未成功，请检查原因后重试。")}</p>
      )}
    </div>
  );
}
