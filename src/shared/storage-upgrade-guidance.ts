import type { AppLocale } from "../protocol/appPreferences.ts";

export const storageUpgradeGuidance: Record<AppLocale, string> = {
  "zh-CN":
    "该数据由 v1.0.0 之前的版本创建。请先使用 v1.0.0 打开并完成升级，再使用当前版本。也可以在原版本导出受支持的便携备份后导入。",
  en: "This data was created before v1.0.0. Open it in v1.0.0 to finish upgrading before using this version, or export a supported portable backup from the original version and import it here.",
};
