import type { AppLocale } from "../../protocol/appPreferences.ts";
import { storageUpgradeGuidance } from "../../shared/storage-upgrade-guidance.ts";
import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";

export function preOneUpgradeRequired(
  locale: AppLocale = "zh-CN",
): RuntimeRequestRejection {
  return new RuntimeRequestRejection(storageUpgradeGuidance[locale]);
}
