import type { V1PlayerActionInput } from "../protocol/v1.ts";
import {
  defaultPlayerAction,
  playerActionEqual,
  readPlayerAction,
} from "./player-action.ts";
import { useCallback, useSyncExternalStore, type SetStateAction } from "react";

type Surface = "play" | "content-package" | "world-revision" | "orchestration";

function storageKey(surface: Surface, ownerId: string, field: string): string {
  return `narraeon:input-draft:${JSON.stringify([surface, ownerId, field])}`;
}

// Only unsent text lives here. If localStorage is unavailable, remember it for
// this page's lifetime; no command identities, Runtime state or cross-tab sync.
const fallback = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

function read(key: string): string {
  if (fallback.has(key)) return fallback.get(key) ?? "";
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, text: string): void {
  if (read(key) === text) return;
  try {
    if (text === "") window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, text);
    fallback.delete(key);
  } catch {
    fallback.set(key, text);
  }
  listeners.get(key)?.forEach((listener) => listener());
}

function subscribe(key: string, listener: () => void): () => void {
  const subscription = listeners.get(key) ?? new Set<() => void>();
  listeners.set(key, subscription);
  subscription.add(listener);
  return () => {
    subscription.delete(listener);
    if (subscription.size === 0) listeners.delete(key);
  };
}

// The old orchestration workbench kept one open panel's text in sessionStorage.
export function restoreLegacyOrchestrationInput(
  presetId: string,
  text: string,
): void {
  const key = storageKey("orchestration", presetId, "message");
  if (read(key) === "") write(key, text);
}

export function useLocalInputDraft(
  surface: Surface,
  ownerId: string,
  field = "message",
) {
  const key = storageKey(surface, ownerId, field);
  const text = useSyncExternalStore(
    useCallback((listener) => subscribe(key, listener), [key]),
    useCallback(() => read(key), [key]),
    () => "",
  );
  const setText = useCallback(
    (action: SetStateAction<string>) => {
      write(key, typeof action === "function" ? action(read(key)) : action);
    },
    [key],
  );
  // Read the latest local text, even if the original component has unmounted
  // and the user has already opened the same workspace again.
  const clearSubmitted = useCallback(
    (submitted: string): boolean => {
      if (read(key) !== submitted) return false;
      write(key, "");
      return true;
    },
    [key],
  );
  return [text, setText, clearSubmitted] as const;
}

/** One unsent play draft includes both its raw text and its chosen sender.
 * The separate key lets old plain-text drafts be restored without interpreting
 * arbitrary user text as JSON. No Runtime command identity lives here. */
export function useLocalPlayDraft(
  worldId: string,
  fallbackAction: V1PlayerActionInput,
) {
  const key = storageKey("play", worldId, "action-draft");
  const legacy = storageKey("play", worldId, "message");
  const serialized = useSyncExternalStore(
    useCallback((listener) => subscribe(key, listener), [key]),
    useCallback(() => read(key), [key]),
    () => "",
  );
  const legacyText = useSyncExternalStore(
    useCallback((listener) => subscribe(legacy, listener), [legacy]),
    useCallback(() => read(legacy), [legacy]),
    () => "",
  );
  const decode = useCallback(
    (raw: string, text: string): LocalPlayDraft =>
      decodePlayDraft(raw) ?? {
        text,
        action: text === "" ? fallbackAction : defaultPlayerAction,
      },
    [fallbackAction],
  );
  const draft = decode(serialized, legacyText);
  const storeDraft = useCallback(
    (draft: LocalPlayDraft) => {
      const { action, text } = draft;
      const emptyDefault =
        text === "" &&
        playerActionEqual(action, fallbackAction) &&
        action.actorRef === undefined &&
        action.actorName === undefined &&
        action.channel === undefined;
      write(key, emptyDefault ? "" : JSON.stringify(draft));
      write(legacy, "");
    },
    [key, legacy, fallbackAction],
  );
  const update = useCallback(
    (change: (previous: LocalPlayDraft) => LocalPlayDraft) => {
      storeDraft(change(decode(read(key), read(legacy))));
    },
    [decode, key, legacy, storeDraft],
  );
  const setText = useCallback(
    (text: string) => update((current) => ({ ...current, text })),
    [update],
  );
  const setAction = useCallback(
    (action: V1PlayerActionInput) =>
      update((current) => ({ ...current, action })),
    [update],
  );
  const setDraft = useCallback(
    (text: string, action?: V1PlayerActionInput) =>
      update((current) => ({ text, action: action ?? current.action })),
    [update],
  );
  const clearSubmitted = useCallback(
    (text: string, action?: V1PlayerActionInput) => {
      const legacyText = read(legacy);
      const current = decodePlayDraft(read(key)) ?? {
        text: legacyText,
        action: legacyText === "" ? fallbackAction : defaultPlayerAction,
      };
      if (
        current.text !== text ||
        !playerActionEqual(current.action, action ?? defaultPlayerAction)
      )
        return false;
      storeDraft({ ...current, text: "" });
      return true;
    },
    [key, legacy, fallbackAction, storeDraft],
  );
  return { ...draft, setText, setAction, setDraft, clearSubmitted };
}

interface LocalPlayDraft {
  text: string;
  action: V1PlayerActionInput;
}

function decodePlayDraft(raw: string): LocalPlayDraft | null {
  if (raw === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const action = readPlayerAction(record.action);
    return typeof record.text === "string" && action !== null
      ? { text: record.text, action }
      : null;
  } catch {
    return null;
  }
}
