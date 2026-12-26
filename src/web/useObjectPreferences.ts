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
  const modelInstance = model?.viewStamp?.instance;
  const modelVersion = model?.viewStamp?.version;
  const source = useMemo(
    () =>
      JSON.stringify([
        model?.viewStamp,
        model?.activeConnectionId,
        model?.configured,
        model?.chatGptAvailable,
        model?.connections,
        playPresets?.presets.map(({ id, name, revision, validation }) => ({
          id,
          name,
          revision,
          validation,
        })),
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
  const [saving, setSaving] = useState<{ key: string } | null>(null);
  const apply = useCallback(
    (view: ObjectPreferencesView) => {
      const next = { key, source, view, revision: ++revision.current };
      setResult((current) => {
        const previous = current?.view.viewStamp;
        const received = view.viewStamp;
        if (
          current?.key === key &&
          received !== undefined &&
          previous?.instance === received.instance &&
          received.version < previous.version
        )
          return current;
        return next;
      });
    },
    [key, source],
  );
  const { target, syncFailed, syncError } = useReadTarget(
    useCallback(async () => {
      const view = await client.request<ObjectPreferencesView>({
        type: "object-preferences.read",
        target: { kind, id },
      });
      // A response that began before a confirmed global config mutation can
      // complete late. It cannot make an older effective choice current.
      const received = view.viewStamp;
      if (
        modelInstance !== undefined &&
        modelVersion !== undefined &&
        received?.instance === modelInstance &&
        received.version < modelVersion
      )
        throw new Error(
          "The effective model configuration is still synchronizing",
        );
      return view;
    }, [client, kind, id, modelInstance, modelVersion]),
    apply,
  );
  const currentTarget = useRef({ key, target });
  useLayoutEffect(() => {
    currentTarget.current = { key, target };
  }, [key, target]);
  const savingObject = saving?.key === key;
  useEffect(() => {
    if (key !== "") void target.read();
  }, [target, key]);
  const view = result?.key === key ? result.view : undefined;
  // Configuration/operation eligibility is unknown while a newer workspace
  // configuration (or local preference write) awaits a matching authoritative read.
  const pending =
    key !== "" &&
    (savingObject || result?.key !== key || result.source !== source);
  return {
    view,
    pending,
    revision: result?.key === key ? result.revision : 0,
    syncFailed,
    syncError,
    reload: () => target.recover(),
    async change(change: ObjectPreferenceChange) {
      const operation = { key };
      setSaving(operation);
      try {
        const view = await target.command(() =>
          client.request<ObjectPreferencesView>({
            type: "object-preferences.set",
            target: { kind, id },
            change,
          }),
        );
        if (currentTarget.current.target === target) {
          // The command returns the complete effective preference view. Use
          // it directly, invalidating earlier reads instead of discarding it.
          target.accept();
          apply(view);
        }
      } finally {
        const current = currentTarget.current;
        // The same object may have acquired a new read target while the write
        // was in flight (for example, when its content tree arrived). Its
        // earlier read is not evidence of this settled write. Recover it once,
        // without applying the old target's closure or replaying the write.
        if (current.key === key && current.target !== target)
          await current.target.recover();
        setSaving((active) => (active === operation ? null : active));
      }
    },
  };
}
