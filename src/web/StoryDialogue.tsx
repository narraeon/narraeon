import { memo, useDeferredValue, useState } from "react";
import type {
  V1NarrativeTextFormat,
  V1PlayerActionIdentity,
} from "../protocol/v1.ts";
import {
  dialogueTextFormat,
  parseNarrative,
  type DialogueNode,
} from "../shared/dialogue-format.ts";
import { uiText } from "./i18n.ts";
import { storyVisualSections } from "../shared/story-visual-blocks.ts";
import {
  StoryVisualBlock,
  type StoryVisualEnvironment,
} from "./StoryVisualBlocks.tsx";
import { StoryMarkdown } from "./StoryMarkdown.tsx";
import styles from "./StoryDialogue.module.css";

export type StorySkin = "raw" | "stage" | "bubbles";
export type StoryAvatars = ReadonlyMap<string, string>;

/** The default only affects frozen dialogue-formatted responses, never prose. */
export const defaultStorySkin: StorySkin = "stage";

function isStorySkin(value: string | null): value is StorySkin {
  return value === "raw" || value === "stage" || value === "bubbles";
}

/** World-local reading preference. WorldPage is keyed by the world identity. */
export function useStorySkin(worldId: string) {
  const key = `narraeon.world-story-skin.v1:${encodeURIComponent(worldId)}`;
  const [skin, setSkin] = useState<StorySkin>(() => {
    try {
      const stored = window.localStorage.getItem(key);
      return isStorySkin(stored) ? stored : defaultStorySkin;
    } catch {
      return defaultStorySkin;
    }
  });
  function choose(next: StorySkin): void {
    setSkin(next);
    try {
      window.localStorage.setItem(key, next);
    } catch {
      /* Keep the mounted choice. */
    }
  }
  return [skin, choose] as const;
}

export function StorySkinControl({
  skin,
  onChange,
}: {
  skin: StorySkin;
  onChange: (skin: StorySkin) => void;
}) {
  return (
    <label className={styles.skinControl}>
      <span>{uiText("对话呈现")}</span>
      <select
        aria-label={uiText("对话呈现")}
        value={skin}
        onChange={(event) => {
          if (isStorySkin(event.target.value)) onChange(event.target.value);
        }}
      >
        <option value="raw">{uiText("原文")}</option>
        <option value="stage">{uiText("轻剧场")}</option>
        <option value="bubbles">{uiText("聊天气泡")}</option>
      </select>
    </label>
  );
}

/** Stable palette index, independent of roster/locale/reading mode. */
export function speakerColor(name: string): number {
  let hash = 0;
  for (const character of name)
    hash = (Math.imul(hash, 31) + character.codePointAt(0)!) | 0;
  return (hash >>> 0) % 8;
}

function SpeakerAvatar({
  name,
  avatars,
}: {
  name: string;
  avatars?: StoryAvatars | undefined;
}) {
  const image = avatars?.get(name);
  const [failed, setFailed] = useState<string>();
  return (
    <span
      className={styles.avatar}
      data-speaker-color={speakerColor(name)}
      aria-hidden="true"
    >
      {image !== undefined && failed !== image ? (
        <img src={image} alt="" onError={() => setFailed(image)} />
      ) : (
        ([...name.trim()][0]?.toLocaleUpperCase() ?? "?")
      )}
    </span>
  );
}

function DialogueRow({
  node,
  skin,
  avatars,
}: {
  node: DialogueNode;
  skin: Exclude<StorySkin, "raw">;
  avatars?: StoryAvatars | undefined;
}) {
  const { kind, speaker, time, stage, text, source } = node;
  if (kind === "channel" || kind === "event")
    return (
      <div className={styles.event} data-dialogue-kind={kind}>
        <span className={styles.eventLabel}>
          {kind === "channel" ? uiText("频道") : uiText("事件")}
        </span>{" "}
        {text}
      </div>
    );
  if (speaker !== undefined)
    return (
      <div
        className={`${styles.utterance} ${skin === "bubbles" ? styles.bubble : styles.stage}`}
        data-dialogue-kind={kind}
        data-speaker-color={speakerColor(speaker)}
      >
        {skin === "bubbles" && (
          <SpeakerAvatar key={speaker} name={speaker} avatars={avatars} />
        )}
        <div className={styles.utteranceBody}>
          <div className={styles.speakerLine}>
            <strong>{speaker}</strong>
            {time && <span>{time}</span>}
          </div>
          {stage && <span className={styles.direction}>{stage}</span>}
          <span
            className={kind === "action" ? styles.direction : styles.speechText}
          >
            {text}
          </span>
        </div>
      </div>
    );
  return (
    <div
      className={kind === "action" ? styles.direction : styles.narration}
      data-dialogue-kind={kind}
    >
      {kind === "raw"
        ? source.replace(/(?:\r\n|\r|\n)$/u, "") || "\u00a0"
        : text}
    </div>
  );
}

/** Parse only frozen dialogue-format text; legacy and ordinary prose keep existing Markdown. */
export const StoryDialogue = memo(function StoryDialogue({
  text,
  textFormat,
  skin = defaultStorySkin,
  streaming = false,
  incomplete = false,
  avatars,
  visuals,
}: {
  text: string;
  textFormat?: V1NarrativeTextFormat | undefined;
  skin?: StorySkin | undefined;
  streaming?: boolean | undefined;
  incomplete?: boolean | undefined;
  avatars?: StoryAvatars | undefined;
  visuals?: StoryVisualEnvironment | undefined;
}) {
  const deferred = useDeferredValue(
    streaming && text.length >= 2048 ? text : null,
  );
  const dialogue = textFormat === dialogueTextFormat;
  const visible = streaming && text.length >= 2048 ? (deferred ?? text) : text;
  if (dialogue && skin === "raw")
    return (
      <div className={styles.raw} data-dialogue-skin="raw">
        {visible}
      </div>
    );
  const sections = storyVisualSections(visible, streaming || incomplete);
  if (!dialogue && sections.every((section) => section.kind === "text"))
    return <StoryMarkdown text={text} streaming={streaming} />;
  return (
    <div
      className={dialogue ? styles.dialogue : undefined}
      data-dialogue-skin={dialogue ? skin : undefined}
    >
      {sections.map((section) => {
        if (section.kind !== "text")
          return (
            <StoryVisualBlock
              key={section.start}
              section={section}
              visuals={visuals}
            />
          );
        if (!dialogue)
          return section.source.trim() ? (
            <StoryMarkdown
              key={section.start}
              text={section.source}
              streaming={streaming}
            />
          ) : null;
        return parseNarrative(
          section.source,
          textFormat,
          (streaming || incomplete) &&
            section.start + section.source.length === visible.length,
        ).map((node) => (
          <DialogueRow
            key={section.start + node.start}
            node={node}
            skin={skin === "raw" ? "stage" : skin}
            avatars={avatars}
          />
        ));
      })}
    </div>
  );
});

export function playerStoryArrangement(
  action: V1PlayerActionIdentity | undefined,
  textFormat: V1NarrativeTextFormat | undefined,
): "ordinary" | "direct" | "instruction" {
  if (action === undefined) return "ordinary";
  if (action.intent !== "roleplay") return "instruction";
  if (textFormat !== dialogueTextFormat) return "ordinary";
  return action.presentation === "direct" ? "direct" : "instruction";
}

export function playerStoryLabel(
  action?: V1PlayerActionIdentity,
  fallback = uiText("玩家"),
): string {
  if (action === undefined) return fallback;
  switch (action.intent) {
    case "director_event":
      return uiText("导演事件");
    case "observe":
      return uiText("旁观推演");
    case "ooc":
      return uiText("场外");
    case "roleplay":
      return action.actorName || action.actorRef
        ? `${fallback} · ${action.actorName ?? action.actorRef}`
        : fallback;
  }
}

/** Player text is always the submitted action, never synthetically quoted. */
export function PlayerStoryInput({
  text,
  action,
  textFormat,
  skin,
  avatars,
}: {
  text: string;
  action?: V1PlayerActionIdentity | undefined;
  textFormat?: V1NarrativeTextFormat | undefined;
  skin: StorySkin;
  avatars?: StoryAvatars | undefined;
}) {
  const name = action?.actorName ?? action?.actorRef;
  const arrangement = playerStoryArrangement(action, textFormat);
  if (arrangement === "ordinary" && action?.channel === undefined)
    return <p>{text}</p>;
  return (
    <div
      className={`${styles.playerInput} ${arrangement === "instruction" ? styles.playerInstruction : ""}`}
      data-player-input={arrangement}
    >
      {arrangement === "direct" && skin === "bubbles" && name && (
        <SpeakerAvatar name={name} avatars={avatars} />
      )}
      <div className={styles.utteranceBody}>
        {action?.channel && (
          <span className={styles.direction}>{action.channel}</span>
        )}
        {text !== "" && <span className={styles.speechText}>{text}</span>}
      </div>
    </div>
  );
}
