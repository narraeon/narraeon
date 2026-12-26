import { uiText } from "./i18n.ts";

export type FeedbackTone = "info" | "success" | "warning" | "error";
export interface FeedbackMessage {
  text: string;
  tone: FeedbackTone;
}

export function DismissibleNotice({
  text,
  onDismiss,
  className = "",
  tone,
  role = tone === "error" ? "alert" : "status",
}: {
  text: string;
  onDismiss: () => void;
  className?: string;
  role?: "status" | "alert";
  tone?: FeedbackTone;
}): React.JSX.Element {
  return (
    <div
      className={`dismissible-notice${tone === undefined ? "" : ` feedback-message feedback-${tone}`} ${className}`}
      role={role}
    >
      <span>{text}</span>
      <button
        type="button"
        aria-label={uiText("关闭提示")}
        title={uiText("关闭提示")}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}
