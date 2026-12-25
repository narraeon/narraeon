import type { AppLocale } from "../protocol/appPreferences.ts";
import type {
  V1NarrativeTextFormat,
  V1PlayerActionIdentity,
  V1PlayerActionInput,
} from "../protocol/v1.ts";

/** The same optional facts travel with the original text through authority and replay. */
export interface PlayHistoryMetadata {
  action?: V1PlayerActionIdentity;
  textFormat?: V1NarrativeTextFormat;
}

export function playHistoryMetadata(
  value: PlayHistoryMetadata,
): PlayHistoryMetadata {
  return {
    ...(value.action === undefined
      ? {}
      : { action: structuredClone(value.action) }),
    ...(value.textFormat === undefined ? {} : { textFormat: value.textFormat }),
  };
}

export const defaultPlayerAction: V1PlayerActionInput = { intent: "roleplay" };
export const playerActionIntents = [
  "roleplay",
  "director_event",
  "observe",
  "ooc",
] as const;

function isOptionalLine(value: unknown): value is string | undefined {
  return (
    value === undefined ||
    (typeof value === "string" && !/[\r\n\0]/u.test(value))
  );
}

export function isPlayerActionInput(
  value: unknown,
): value is V1PlayerActionInput {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const { intent, actorRef, actorName, channel } = value as Record<
    string,
    unknown
  >;
  return (
    playerActionIntents.some((choice) => choice === intent) &&
    isOptionalLine(actorRef) &&
    isOptionalLine(actorName) &&
    isOptionalLine(channel) &&
    (actorRef === undefined || actorRef.startsWith("@")) &&
    actorName?.trim() !== "" &&
    (intent === "roleplay" ||
      (actorRef === undefined && actorName === undefined))
  );
}

/** Retain the draft exactly as typed, including spaces in the optional channel. */
export function readPlayerAction(value: unknown): V1PlayerActionInput | null {
  if (!isPlayerActionInput(value)) return null;
  const { intent, actorRef, actorName, channel } = value;
  return {
    intent,
    ...(actorRef === undefined ? {} : { actorRef }),
    ...(actorName === undefined ? {} : { actorName }),
    ...(channel === undefined ? {} : { channel }),
  };
}

/** Project only input fields for a new submission; never use this to rewrite
 * an already frozen identity. An empty optional channel means no channel. */
export function playerActionInput(
  value: V1PlayerActionInput,
): V1PlayerActionInput {
  return {
    intent: value.intent,
    ...(value.intent === "roleplay" && value.actorRef
      ? { actorRef: value.actorRef }
      : {}),
    ...(value.intent === "roleplay" && value.actorName
      ? { actorName: value.actorName }
      : {}),
    ...(value.channel?.trim() ? { channel: value.channel.trim() } : {}),
  };
}

export function playerActionEqual(
  left: V1PlayerActionInput | undefined,
  right: V1PlayerActionInput | undefined,
): boolean {
  const a = playerActionInput(left ?? defaultPlayerAction);
  const b = playerActionInput(right ?? defaultPlayerAction);
  return (
    a.intent === b.intent &&
    a.actorRef === b.actorRef &&
    a.actorName === b.actorName &&
    a.channel === b.channel
  );
}

export function isDefaultPlayerAction(action: V1PlayerActionInput): boolean {
  return playerActionEqual(action, undefined);
}

export function isPlayerActionIdentity(
  value: unknown,
): value is V1PlayerActionIdentity {
  if (!isPlayerActionInput(value)) return false;
  const { locale, version, presentation } = value as V1PlayerActionIdentity;
  return (
    version === 1 &&
    (locale === "en" || locale === "zh-CN") &&
    (presentation === "direct" || presentation === "staged")
  );
}

/** No prefix whatsoever for unmarked, unnamed roleplay. */
export function actionHeading(
  action: V1PlayerActionIdentity | undefined,
): string {
  if (action === undefined) return "";
  const zh = action.locale === "zh-CN";
  const { intent, actorName, actorRef, channel } = action;
  if (
    intent === "roleplay" &&
    actorName === undefined &&
    actorRef === undefined &&
    channel === undefined
  )
    return "";
  const actor =
    actorName === undefined
      ? (actorRef ?? "")
      : actorRef === undefined
        ? actorName
        : zh
          ? actorName + "（" + actorRef + "）"
          : actorName + " (" + actorRef + ")";
  const label =
    intent === "roleplay"
      ? (zh ? "扮演" : "Roleplay") + (actor === "" ? "" : " " + actor)
      : intent === "director_event"
        ? zh
          ? "导演 / 世界事件"
          : "Director / world event"
        : intent === "observe"
          ? zh
            ? "旁观推演"
            : "Observe"
          : zh
            ? "场外"
            : "Out of character";
  return (
    "[" +
    (zh ? "行动身份：" : "Action identity: ") +
    label +
    (channel === undefined
      ? ""
      : (zh ? " · 频道：" : " · Channel: ") + channel) +
    "]"
  );
}

export function actionModelText(
  text: string,
  action?: V1PlayerActionIdentity,
): string {
  const heading = actionHeading(action);
  if (heading === "") return text;
  return (
    heading +
    "\n" +
    (action?.intent === "observe" && text.trim() === ""
      ? action.locale === "zh-CN"
        ? "推演一拍。"
        : "Advance one beat."
      : text)
  );
}

/** Short source/provenance cue only; the surrounding arrangement determines the performance. */
export function actionSourceGuide(action: V1PlayerActionIdentity): string {
  const zh = action.locale === "zh-CN";
  switch (action.intent) {
    case "observe":
      return zh
        ? "输入来源为旁观推演，不是角色行动。附言中的止点是上限，不是强制结果；未自然到达时在合适边界停下。可概写长跨度过程，但须保存形成的状态、认知与进展。"
        : "The input asks to observe an unfolding situation, not to act as a character. A stated stopping point is an upper bound, not a required outcome; stop at a natural boundary if it is not reached. Longer spans may be summarized, but persist resulting states, knowledge and progress.";
    case "director_event":
      return zh
        ? "输入来源为导演 / 世界事件，不是角色的发言或行动。"
        : "The input comes from the director or describes a world event; it is not a character's speech or action.";
    case "ooc":
      return zh
        ? "输入来源为明确的场外提问或维护要求，不是角色行动。"
        : "The input explicitly requests out-of-character discussion or maintenance, not a character action.";
    case "roleplay":
      return zh
        ? "行动身份标记给出玩家本次所选角色；不代表该角色具有其他角色的知识。"
        : "The action identity identifies the player's chosen role for this submission; it does not grant that role other characters' knowledge.";
  }
}

/** A human label for story exports: never the technical model header. */
export function actionStoryLabel(
  action: V1PlayerActionIdentity | undefined,
  locale: AppLocale,
): string {
  const zh = locale === "zh-CN";
  switch (action?.intent) {
    case "roleplay":
      return action.actorName ?? action.actorRef ?? (zh ? "我" : "Me");
    case "director_event":
      return zh ? "导演 / 世界事件" : "Director / world event";
    case "observe":
      return zh ? "旁观推演" : "Observe";
    case "ooc":
      return zh ? "场外" : "Out of character";
    case undefined:
      return zh ? "我" : "Me";
  }
}
