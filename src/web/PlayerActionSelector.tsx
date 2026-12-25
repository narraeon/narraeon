import { useEffect, useId, useState } from "react";
import type { V1PlayerActionInput } from "../protocol/v1.ts";
import {
  matchingActorChoices,
  playerActionLabels,
  playerActionIntents,
  type ActorChoice,
  type ReadActorChoices,
} from "./player-action.ts";
import { uiText } from "./i18n.ts";
import styles from "./PlayerActionSelector.module.css";

export function PlayerActionSelector({
  value,
  onChange,
  readChoices,
  disabled = false,
  note,
}: {
  value: V1PlayerActionInput;
  onChange: (next: V1PlayerActionInput) => void;
  readChoices?: ReadActorChoices | undefined;
  disabled?: boolean;
  note?: string | undefined;
}) {
  const id = useId();
  const [actorOpen, setActorOpen] = useState(false);
  const [channelOpen, setChannelOpen] = useState(() => !!value.channel);
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<readonly ActorChoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!actorOpen || readChoices === undefined) return;
    let active = true;
    void readChoices().then(
      (items) => {
        if (active) {
          setChoices(items);
          setFailed(false);
          setLoading(false);
        }
      },
      () => {
        if (active) {
          setChoices([]);
          setFailed(true);
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [actorOpen, readChoices]);

  function selectActor(actor?: Pick<ActorChoice, "ref" | "name">) {
    onChange({
      intent: "roleplay",
      ...(actor === undefined
        ? {}
        : {
            actorName: actor.name,
            ...(actor.ref === "" ? {} : { actorRef: actor.ref }),
          }),
      ...(value.channel === undefined ? {} : { channel: value.channel }),
    });
    setActorOpen(false);
    setQuery("");
  }

  return (
    <div className={styles.root}>
      <div className={styles.row}>
        <label className={styles.mode}>
          <span className="visually-hidden">{uiText("行动身份")}</span>
          <select
            aria-label={uiText("行动身份")}
            value={value.intent}
            disabled={disabled}
            onChange={(event) => {
              const intent = playerActionIntents.find(
                (entry) => entry === event.currentTarget.value,
              );
              if (intent === undefined) return;
              setActorOpen(false);
              onChange({
                intent,
                ...(value.channel === undefined
                  ? {}
                  : { channel: value.channel }),
              });
            }}
          >
            {playerActionIntents.map((intent) => (
              <option value={intent} key={intent}>
                {uiText(playerActionLabels[intent])}
              </option>
            ))}
          </select>
        </label>
        {value.intent === "roleplay" && (
          <button
            type="button"
            className={styles.actor}
            disabled={disabled}
            aria-expanded={actorOpen}
            aria-controls={actorOpen ? id + "-actor" : undefined}
            onClick={() => {
              if (!actorOpen) {
                setLoading(readChoices !== undefined);
                setFailed(false);
              }
              setActorOpen(!actorOpen);
            }}
          >
            {value.actorName ?? value.actorRef ?? uiText("选择角色（可选）")}
          </button>
        )}
        <button
          type="button"
          className={styles.channel}
          aria-expanded={channelOpen}
          aria-controls={channelOpen ? id + "-channel" : undefined}
          disabled={disabled}
          onClick={() => setChannelOpen(!channelOpen)}
        >
          {!channelOpen && value.channel?.trim()
            ? uiText("频道：{name}", { name: value.channel })
            : uiText("频道")}
        </button>
        {channelOpen && (
          <input
            id={id + "-channel"}
            className={styles.channelInput}
            aria-label={uiText("频道名称")}
            placeholder={uiText("频道名称（可选）")}
            disabled={disabled}
            value={value.channel ?? ""}
            maxLength={120}
            onChange={({ currentTarget }) => {
              const channel = currentTarget.value.replace(/[\r\n]/gu, "");
              onChange({ ...value, channel });
            }}
          />
        )}
      </div>
      {actorOpen && value.intent === "roleplay" && (
        <section
          id={id + "-actor"}
          className={styles.picker}
          aria-label={uiText("选择角色")}
        >
          <label>
            <span className="visually-hidden">
              {uiText("搜索角色或填写临时名字")}
            </span>
            <input
              aria-label={uiText("搜索角色或填写临时名字")}
              value={query}
              maxLength={120}
              disabled={disabled}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={uiText("搜索角色或填写临时名字")}
            />
          </label>
          <div className={styles.choices}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => selectActor()}
            >
              {uiText("不指定角色")}
            </button>
            {query.trim() !== "" && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => selectActor({ ref: "", name: query.trim() })}
              >
                {uiText("使用临时角色：{name}", { name: query.trim() })}
              </button>
            )}
            {matchingActorChoices(choices, query).map((choice) => (
              <button
                type="button"
                key={choice.ref}
                disabled={disabled}
                onClick={() => selectActor(choice)}
              >
                <span>{choice.name}</span>
                <small>
                  {choice.ref}
                  {choice.nearby ? ` · ${uiText("当前情境")}` : ""}
                </small>
              </button>
            ))}
          </div>
          {loading && (
            <small role="status">{uiText("正在读取角色候选…")}</small>
          )}
          {failed && (
            <small role="status">
              {uiText("无法读取角色候选，仍可填写临时名字。")}
            </small>
          )}
        </section>
      )}
      {note !== undefined && <p className={styles.note}>{note}</p>}
    </div>
  );
}
