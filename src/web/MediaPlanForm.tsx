import { useState } from "react";
import type { MediaSuggestion } from "../protocol/media.ts";
import { uiText } from "./i18n.ts";
import { runtimeErrorText } from "./RuntimeErrorText.ts";
import styles from "./MediaGallery.module.css";

export interface MediaPlanDraft {
  title: string;
  description: string;
  prompt: string;
}

export function MediaPlanForm({
  busy,
  modelConfigured,
  generationAvailable,
  selecting,
  suggest,
  onCreate,
  onConfigureImages,
}: {
  busy: boolean;
  modelConfigured: boolean;
  generationAvailable: boolean;
  selecting: boolean;
  suggest: (intent: string) => Promise<MediaSuggestion>;
  onCreate: (draft: MediaPlanDraft, generate: boolean) => Promise<boolean>;
  onConfigureImages: () => void;
}) {
  const [draft, setDraft] = useState<MediaPlanDraft>({
    title: "",
    description: "",
    prompt: "",
  });
  const [suggesting, setSuggesting] = useState(false);
  const [error, setError] = useState("");
  const disabled = busy || suggesting;
  const valid = Boolean(draft.title.trim() && draft.prompt.trim());
  async function prepare() {
    if (!modelConfigured || disabled) return;
    setSuggesting(true);
    setError("");
    try {
      const result = await suggest(draft.prompt.trim());
      setDraft({
        title: result.title,
        description: result.description,
        prompt: result.prompt,
      });
    } catch (reason) {
      setError(
        reason instanceof Error
          ? runtimeErrorText(reason.message)
          : uiText("拟写图片描述失败。"),
      );
    } finally {
      setSuggesting(false);
    }
  }
  return (
    <section className={styles.candidate}>
      <label>
        {uiText("图片描述")}
        <textarea
          value={draft.prompt}
          rows={4}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, prompt: event.currentTarget.value })
          }
        />
      </label>
      <button
        type="button"
        disabled={disabled || !modelConfigured}
        onClick={() => void prepare()}
      >
        {uiText(suggesting ? "正在拟写图片描述…" : "用文字模型拟写描述")}
      </button>
      <p className="field-note">
        {uiText(
          modelConfigured
            ? "文字模型会参考选中的资料、当前画风和已填写的意图。"
            : "未配置文字模型，仍可手填提示词。",
        )}
      </p>
      <label>
        {uiText("图片名称")}
        <input
          value={draft.title}
          disabled={disabled}
          onChange={(event) =>
            setDraft({ ...draft, title: event.currentTarget.value })
          }
        />
      </label>
      <label>
        {uiText("画面说明（可选）")}
        <textarea
          value={draft.description}
          disabled={disabled}
          rows={2}
          onChange={(event) =>
            setDraft({ ...draft, description: event.currentTarget.value })
          }
        />
      </label>
      <div className={styles.actions}>
        <button
          type="button"
          disabled={disabled || !valid}
          onClick={() => void onCreate(draft, false)}
        >
          {uiText(selecting ? "创建占位并选用" : "创建图片占位")}
        </button>
        {generationAvailable ? (
          <button
            className="primary-button"
            type="button"
            disabled={disabled || !valid}
            onClick={() => void onCreate(draft, true)}
          >
            {uiText(selecting ? "生成并选用" : "生成一张图")}
          </button>
        ) : (
          <button type="button" disabled={disabled} onClick={onConfigureImages}>
            {uiText("打开生图设置")}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
