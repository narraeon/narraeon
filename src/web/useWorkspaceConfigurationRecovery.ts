import { useEffect, useEffectEvent } from "react";
import type { WorkspacePublication } from "../protocol/playWorkspace.ts";

/** Runtime publication versions restart with the process. On observing the
 * new instance, reload global configuration; its object preferences will then
 * be read at the matching publication. Keep the mounted workspace and drafts. */
export function useWorkspaceConfigurationRecovery(
  expected: WorkspacePublication | undefined,
  observed: WorkspacePublication | undefined,
  recover: (() => Promise<unknown>) | undefined,
): void {
  const observedInstance = observed?.instance;
  const expectedInstance = expected?.instance;
  const recoverConfiguration = useEffectEvent(() => {
    void recover?.().catch(() => undefined);
  });
  useEffect(() => {
    if (
      observedInstance !== undefined &&
      expectedInstance !== undefined &&
      observedInstance !== expectedInstance
    )
      recoverConfiguration();
  }, [observedInstance, expectedInstance]);
}
