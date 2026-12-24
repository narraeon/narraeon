import type { ObjectPreferencesView } from "../protocol/objectPreferences.ts";
import { uiText } from "./i18n.ts";

export function objectPreferenceIssues(
  preferences: ObjectPreferencesView | undefined,
): string[] {
  if (preferences === undefined) return [];
  const { preset, connection } = preferences;
  const issues: string[] = [];
  if (preset.source === "local" && preset.name === null)
    issues.push(
      uiText("指定的编排方案已删除。请选择其他方案，或使用默认方案。"),
    );
  else if (preset.disabled)
    issues.push(
      uiText("指定的编排方案已停用。请重新启用该方案，或选择其他方案。"),
    );
  else if (preset.name !== null && preset.revision === null)
    issues.push(uiText("当前编排方案无法使用。请选择可用的编排方案。"));
  if (connection.source === "local" && connection.name === null)
    issues.push(
      uiText("指定的模型连接已删除。请选择其他连接，或恢复跟随工作区。"),
    );
  return issues;
}

/** Shared truthful labels for the effective orchestration/connection source. */
export function objectPreferenceSourceLabel(
  source: ObjectPreferencesView["preset"]["source"],
): string {
  return uiText(
    source === "local"
      ? "本页指定"
      : source === "recommendation"
        ? "内容包推荐"
        : source === "fallback"
          ? "玩法默认"
          : "工作区默认",
  );
}
