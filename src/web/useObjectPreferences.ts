import { useCallback, useEffect, useState } from "react";
import type { ModelConnectionLibraryView } from "../protocol/modelConnections.ts";
import type {
  ObjectPreferenceChange,
  ObjectPreferencesView,
  ObjectTarget,
} from "../protocol/objectPreferences.ts";
import type { V1Request } from "../protocol/v1.ts";
import type { PlayPresetLibrary } from "./PromptPreviewScreen.tsx";
import { useReadTarget } from "./useReadTarget.ts";

interface PreferencesClient {
  request<T = unknown>(request: V1Request): Promise<T>;
}

export function useObjectPreferences(
  client: PreferencesClient,
  kind: ObjectTarget["kind"],
  id: string,
  model: ModelConnectionLibraryView | undefined,
  playPresets: PlayPresetLibrary | undefined,
  gameplayKey?: string,
) {
  const key = id === "" ? "" : `${kind}:${id}`;
  const [result, setResult] = useState<{
    key: string;
    view: ObjectPreferencesView;
  }>();
  const { target, syncFailed, syncError } = useReadTarget(
    useCallback(
      () =>
        client.request<ObjectPreferencesView>({
          type: "object-preferences.read",
          target: { kind, id },
        }),
      [client, kind, id],
    ),
    useCallback(
      (view: ObjectPreferencesView) => setResult({ key, view }),
      [key],
    ),
  );
  useEffect(() => {
    if (key !== "") void target.recover();
  }, [target, key, model, playPresets, gameplayKey]);
  return {
    view: result?.key === key ? result.view : undefined,
    syncFailed,
    syncError,
    reload: () => target.recover(),
    async change(change: ObjectPreferenceChange) {
      await target.command(async () => {
        await client.request<ObjectPreferencesView>({
          type: "object-preferences.set",
          target: { kind, id },
          change,
        });
      });
      await target.recover();
    },
  };
}
