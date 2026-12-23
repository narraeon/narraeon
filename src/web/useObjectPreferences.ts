import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  const source = useMemo(
    () =>
      JSON.stringify([
        model?.activeConnectionId,
        model?.configured,
        model?.chatGptAvailable,
        model?.connections,
        playPresets?.currentPresetId,
        playPresets?.presets.map(
          ({ id, name, revision, enabled, validation }) => ({
            id,
            name,
            revision,
            enabled,
            validation,
          }),
        ),
        gameplayKey,
      ]),
    [model, playPresets, gameplayKey],
  );
  const [result, setResult] = useState<{
    key: string;
    source: string;
    view: ObjectPreferencesView;
    revision: number;
  }>();
  const revision = useRef(0);
  const [saving, setSaving] = useState<object | null>(null);
  const apply = useCallback(
    (view: ObjectPreferencesView) =>
      setResult({ key, source, view, revision: ++revision.current }),
    [key, source],
  );
  const { target, syncFailed, syncError } = useReadTarget(
    useCallback(
      () =>
        client.request<ObjectPreferencesView>({
          type: "object-preferences.read",
          target: { kind, id },
        }),
      [client, kind, id],
    ),
    apply,
  );
  const currentTarget = useRef(target);
  useLayoutEffect(() => {
    currentTarget.current = target;
  }, [target]);
  const savingTarget = saving === target;
  useEffect(() => {
    if (key !== "") void target.read();
  }, [target, key]);
  const view = result?.key === key ? result.view : undefined;
  // Configuration/operation eligibility is unknown while a newer workspace
  // configuration (or local preference write) awaits a matching authoritative read.
  const pending =
    key !== "" &&
    (savingTarget || result?.key !== key || result.source !== source);
  return {
    view,
    pending,
    revision: result?.key === key ? result.revision : 0,
    syncFailed,
    syncError,
    reload: () => target.recover(),
    async change(change: ObjectPreferenceChange) {
      setSaving(target);
      try {
        const view = await target.command(() =>
          client.request<ObjectPreferencesView>({
            type: "object-preferences.set",
            target: { kind, id },
            change,
          }),
        );
        if (currentTarget.current === target) {
          // The command returns the complete effective preference view. Use
          // it directly, invalidating earlier reads instead of discarding it.
          target.accept();
          apply(view);
        }
      } finally {
        setSaving((current) => (current === target ? null : current));
      }
    },
  };
}
