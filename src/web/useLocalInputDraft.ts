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
