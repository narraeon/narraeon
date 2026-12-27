import {
  playBehaviorFields as behaviorFields,
  type PlayBehavior,
} from "../shared/ordered-play-prompts.ts";
import { uiText } from "./i18n.ts";

export { behaviorFields };

export const behaviorFieldLabels: Record<keyof PlayBehavior, string> = {
  defaultIntent: "默认行动身份",
  showIdentitySelector: "常驻行动身份栏",
  offerObserveShortcut: "显示推演快捷入口",
  playerPresentation: "玩家输入呈现",
  textFormat: "正文解析格式",
};

export function behaviorFieldValue(
  field: keyof PlayBehavior,
  value: PlayBehavior[keyof PlayBehavior] | undefined,
): string {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return uiText(value ? "已启用" : "已停用");
  if (field === "defaultIntent") {
    if (value === "roleplay") return uiText("扮演角色");
    if (value === "observe") return uiText("旁观推演");
    if (value === "director_event") return uiText("导演 / 事件");
    if (value === "ooc") return uiText("场外");
  }
  if (field === "playerPresentation")
    return uiText(value === "direct" ? "直接呈现玩家原文" : "先演出玩家行动");
  if (field === "textFormat")
    return uiText(value === "dialogue-v1" ? "对话剧" : "普通正文");
  return String(value);
}
