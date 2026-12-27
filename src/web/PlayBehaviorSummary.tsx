import type { PlayBehavior } from "../shared/ordered-play-prompts.ts";
import { uiText } from "./i18n.ts";

export const behaviorFields = [
  "defaultIntent",
  "showIdentitySelector",
  "offerObserveShortcut",
  "playerPresentation",
  "textFormat",
] as const satisfies readonly (keyof PlayBehavior)[];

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
    switch (value) {
      case "roleplay":
        return uiText("扮演角色");
      case "observe":
        return uiText("旁观推演");
      case "director_event":
        return uiText("导演 / 事件");
      case "ooc":
        return uiText("场外");
    }
  }
  if (field === "playerPresentation")
    return uiText(value === "direct" ? "直接呈现玩家原文" : "先演出玩家行动");
  if (field === "textFormat")
    return uiText(value === "dialogue-v1" ? "对话剧" : "普通正文");
  return String(value);
}

/** Display only explicitly resolved fields for a member, or the complete
 * Runtime-resolved behavior for a preview. No UI-side inference. */
export function PlayBehaviorSummary({
  behavior,
  overrides,
}: {
  behavior: Partial<PlayBehavior>;
  overrides?: Partial<PlayBehavior> | undefined;
}) {
  return (
    <dl className="orchestration-change-fields">
      {behaviorFields.map((field) => {
        const value = behavior[field];
        if (value === undefined) return null;
        return (
          <div key={field}>
            <dt>{uiText(behaviorFieldLabels[field])}</dt>
            <dd>
              {behaviorFieldValue(field, value)}
              {overrides?.[field] !== undefined && <> · {uiText("已覆写")}</>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
