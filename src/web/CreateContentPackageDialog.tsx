import { useId, useRef, useState, type RefObject } from "react";
import type { Gameplay, ResolutionScheme } from "../protocol/gameplay.ts";
import {
  builtinOrchestrationKeys,
  builtinOrchestrationTemplates,
  type BuiltinOrchestrationKey,
} from "../shared/builtin-orchestration-templates.ts";
import { resolutionToolChoices } from "./gameplayChoices.ts";
import { getWebLocale, uiText } from "./i18n.ts";
import { useModalDialog } from "./useModalDialog.ts";

/** Recommended playstyle and mechanical tools are independently chosen at creation. */
export function CreateContentPackageDialog({
  pending,
  opener,
  onCancel,
  onCreate,
}: {
  pending: boolean;
  opener: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onCreate: (
    gameplay: Gameplay,
    templateKey: BuiltinOrchestrationKey,
  ) => Promise<void>;
}): React.JSX.Element {
  const initialFocus = useRef<HTMLSelectElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [templateKey, setTemplateKey] = useState<BuiltinOrchestrationKey>(
    "interactive-fiction",
  );
  const [scheme, setScheme] = useState<ResolutionScheme | null>(null);
  const [failure, setFailure] = useState("");

  const dialog = useModalDialog({
    open: true,
    busy: pending,
    opener,
    initialFocus,
    busyFocus: title,
    onDismiss: onCancel,
  });

  async function submit(): Promise<void> {
    if (pending) return;
    setFailure("");
    try {
      await onCreate(
        scheme === null
          ? { mode: "interactive-fiction" }
          : { mode: "tabletop", scheme },
        templateKey,
      );
    } catch (error: unknown) {
      setFailure(
        error instanceof Error ? error.message : uiText("内容包创建失败"),
      );
    }
  }

  return (
    <dialog
      {...dialog}
      className="create-package-dialog"
      aria-labelledby={`${id}-title`}
    >
      <form
        className="create-package-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <header>
          <h2 ref={title} id={`${id}-title`} tabIndex={-1}>
            {uiText("新建内容包")}
          </h2>
        </header>
        <label>
          {uiText("推荐玩法")}
          <select
            ref={initialFocus}
            value={templateKey}
            disabled={pending}
            onChange={(event) => {
              const key = builtinOrchestrationKeys.find(
                (value) => value === event.target.value,
              );
              if (key !== undefined) setTemplateKey(key);
            }}
          >
            {builtinOrchestrationKeys.map((key) => (
              <option key={key} value={key}>
                {builtinOrchestrationTemplates[key].labels[getWebLocale()]}
              </option>
            ))}
          </select>
        </label>
        <p className="field-note">
          {uiText("推荐玩法决定如何主持故事，与判定工具独立。")}
        </p>
        <fieldset className="create-package-choices" disabled={pending}>
          <legend>{uiText("判定工具")}</legend>
          {resolutionToolChoices().map((choice) => (
            <div
              className="create-package-choice-block"
              key={choice.scheme ?? "none"}
            >
              <label className="create-package-choice">
                <input
                  type="radio"
                  name={`${id}-scheme`}
                  value={choice.scheme ?? "none"}
                  checked={scheme === choice.scheme}
                  aria-describedby={`${id}-${choice.scheme ?? "none"}-description`}
                  onChange={() => setScheme(choice.scheme)}
                />
                <span>{choice.label}</span>
              </label>
              <p
                className="field-note"
                id={`${id}-${choice.scheme ?? "none"}-description`}
              >
                {choice.description}
              </p>
            </div>
          ))}
        </fieldset>
        {failure === "" ? null : (
          <p className="create-package-failure" role="alert">
            {failure}
          </p>
        )}
        {pending ? <p role="status">{uiText("正在创建内容包…")}</p> : null}

        <footer className="button-row">
          <button
            type="button"
            className="secondary-button"
            disabled={pending}
            onClick={onCancel}
          >
            {uiText("取消")}
          </button>
          <button type="submit" className="primary-button" disabled={pending}>
            {uiText("创建")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
