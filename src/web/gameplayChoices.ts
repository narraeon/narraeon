import {
  gameplayLabel,
  type Gameplay,
  type ResolutionScheme,
} from "../protocol/gameplay.ts";
import { getWebLocale, uiText } from "./i18n.ts";

export interface ResolutionSchemeChoice {
  scheme: ResolutionScheme | null;
  label: string;
  description: string;
}

/** The world's optional mechanical adjudication tools, independent of playstyle. */
export function resolutionToolChoices(): ResolutionSchemeChoice[] {
  return [
    {
      scheme: null,
      label: uiText("无（叙事裁决）"),
      description: uiText("由 AI 根据世界规则叙事裁决，不挂载机械判定工具。"),
    },
    {
      scheme: "d20",
      label: "d20",
      description: uiText(
        "掷一颗 d20 加修正，总值不低于难度即成功；可掷优势或劣势。",
      ),
    },
    {
      scheme: "d100",
      label: "d100",
      description: uiText(
        "掷一颗个位骰，可加奖励骰或惩罚骰；结果不高于目标值即成功。",
      ),
    },
    {
      scheme: "bag",
      label: uiText("混乱袋"),
      description: uiText(
        "从混乱袋抽一枚标记；数值标记加修正后与难度比较，特殊标记直接决定大成功或大失败。",
      ),
    },
  ];
}

export function resolutionToolsLabel(gameplay: Gameplay): string {
  return gameplayLabel(gameplay, getWebLocale());
}

export function resolutionChoiceValue(
  gameplay: Gameplay,
): ResolutionScheme | null {
  return gameplay.mode === "tabletop" ? gameplay.scheme : null;
}
