import type { V1PlayerActionInput } from "../protocol/v1.ts";
import {
  defaultPlayerAction,
  playerActionLabel,
  playerActionInput,
  isDefaultPlayerAction,
  type ReadActorChoices,
} from "./player-action.ts";
import { PlayerActionSelector } from "./PlayerActionSelector.tsx";
import { useId, useRef, useState } from "react";
import type { ReplayableNarrative } from "./PlayTimeline.tsx";
import { uiText } from "./i18n.ts";
import { useModalDialog } from "./useModalDialog.ts";

export interface GenerationReplacement {
  replacementText?: string;
  turnNote?: string;
  action?: V1PlayerActionInput;
}

/** Confirm a destructive rewind independently of the ordinary composer draft. */
export function ReplayGenerationDialog({
  event,
  opener,
  disabled,
  readOriginalPlayerText,
  readActorChoices,
  defaultAction = defaultPlayerAction,
  onDismiss,
  onConfirm,
}: {
  event: ReplayableNarrative;
  opener: HTMLButtonElement | null;
  disabled: boolean;
  readOriginalPlayerText: () => Promise<string>;
  readActorChoices?: ReadActorChoices | undefined;
  defaultAction?: V1PlayerActionInput;
  onDismiss: () => void;
  onConfirm: (replacement: GenerationReplacement) => void;
}): React.JSX.Element {
  const id = useId();
  const openerRef = useRef(opener);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const decided = useRef(false);
  const start = event.generationStart;
  const playerTriggered = start.trigger === "player";
  const [mode, setMode] = useState<"replay" | "replace">("replay");
  const [text, setText] = useState("");
  const [action, setAction] = useState<V1PlayerActionInput>(
    start.action !== undefined
      ? playerActionInput(start.action)
      : playerTriggered
        ? defaultPlayerAction
        : defaultAction,
  );
  const [originalRead, setOriginalRead] = useState<
    "unread" | "loading" | "loaded" | "failed"
  >(playerTriggered ? "unread" : "loaded");
  const [note, setNote] = useState("");
  const characters = Array.from(event.text.trim());
  const excerpt = characters.slice(0, 120).join("");
  const valid =
    mode === "replay" ||
    (originalRead === "loaded" &&
      (text.trim().length > 0 || action.intent === "observe"));
  async function readOriginal(): Promise<void> {
    if (originalRead === "loading" || originalRead === "loaded") return;
    setOriginalRead("loading");
    try {
      const original = await readOriginalPlayerText();
      setText(original);
      setOriginalRead("loaded");
    } catch {
      setOriginalRead("failed");
    }
  }
  const dialog = useModalDialog({
    open: true,
    busy: false,
    opener: openerRef,
    initialFocus: cancelRef,
    onDismiss,
  });
  return (
    <dialog
      {...dialog}
      className="replay-generation-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-warning`}
    >
      <form
        className="replay-generation-form"
        onSubmit={(formEvent) => {
          formEvent.preventDefault();
          if (disabled || !valid || decided.current) return;
          decided.current = true;
          onConfirm(
            mode === "replay"
              ? {}
              : {
                  replacementText: text,
                  ...(start.action === undefined &&
                  isDefaultPlayerAction(action)
                    ? {}
                    : { action: playerActionInput(action) }),
                  ...(note.trim() === "" ? {} : { turnNote: note.trim() }),
                },
          );
        }}
      >
        <header>
          <h2 id={`${id}-title`}>{uiText("从这里重推")}</h2>
          <p id={`${id}-warning`}>
            {uiText(
              "保留这次推演开始前的故事和世界状态。撤回这次推演及之后的剧情与世界变化，重新推演一次；结果可能不同，之后的剧情不会自动重演。",
            )}
          </p>
          <p>
            {uiText("目标正文：{excerpt}", {
              excerpt: characters.length > 120 ? `${excerpt}…` : excerpt,
            })}
          </p>
        </header>
        <fieldset className="create-package-choices">
          <legend>{uiText("选择如何重推")}</legend>
          <label className="create-package-choice">
            <input
              type="radio"
              name={`${id}-mode`}
              checked={mode === "replay"}
              onChange={() => setMode("replay")}
            />
            <span>
              {uiText(playerTriggered ? "原样重推玩家行动" : "原样重推续写")}
            </span>
          </label>
          {mode === "replay" && start.action !== undefined ? (
            <p className="field-note">{playerActionLabel(start.action)}</p>
          ) : null}
          {mode === "replay" && start.turnNote !== undefined ? (
            <p className="field-note">
              {uiText("沿用原来的本轮临时要求：{note}", {
                note: start.turnNote,
              })}
            </p>
          ) : null}
          <label className="create-package-choice">
            <input
              type="radio"
              name={`${id}-mode`}
              checked={mode === "replace"}
              onChange={() => {
                setMode("replace");
                if (playerTriggered) void readOriginal();
              }}
            />
            <span>
              {uiText(playerTriggered ? "修改原玩家行动" : "插入玩家行动")}
            </span>
          </label>
        </fieldset>
        {mode === "replace" && originalRead === "loading" ? (
          <p role="status">{uiText("正在读取原玩家行动…")}</p>
        ) : null}
        {mode === "replace" && originalRead === "failed" ? (
          <div role="alert">
            <p>{uiText("无法读取原玩家行动。")}</p>
            <button type="button" onClick={() => void readOriginal()}>
              {uiText("重试读取")}
            </button>
          </div>
        ) : null}
        {mode === "replace" && originalRead === "loaded" ? (
          <>
            <PlayerActionSelector
              value={action}
              onChange={setAction}
              readChoices={readActorChoices}
              disabled={disabled}
            />
            <label>
              {uiText("玩家行动")}
              <textarea
                rows={4}
                value={text}
                onChange={(change) => setText(change.currentTarget.value)}
              />
            </label>
            <label>
              {uiText("本轮临时要求")}
              <input
                value={note}
                maxLength={1000}
                onChange={(change) =>
                  setNote(change.currentTarget.value.replace(/[\r\n]/gu, ""))
                }
              />
            </label>
            <p className="field-note">
              {uiText("仅使用此次明确填写的临时要求，留空则不附加。")}
            </p>
          </>
        ) : null}
        {disabled ? (
          <p role="status">
            {uiText("当前无法重推，请确认世界空闲并已配置模型。")}
          </p>
        ) : null}
        <footer className="button-row">
          <button ref={cancelRef} type="button" onClick={onDismiss}>
            {uiText("取消")}
          </button>
          <button
            type="submit"
            className="danger-button"
            disabled={disabled || !valid}
          >
            {uiText("确认重推")}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
