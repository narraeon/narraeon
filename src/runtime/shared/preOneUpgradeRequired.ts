import { RuntimeRequestRejection } from "../RuntimeRequestRejection.ts";

export function preOneUpgradeRequired(): RuntimeRequestRejection {
  return new RuntimeRequestRejection(
    "该数据由 v1.0.0 之前的版本创建。请先使用 v1.0.0 打开并完成升级，再使用当前版本。也可以在原版本导出受支持的便携备份后导入。",
  );
}
