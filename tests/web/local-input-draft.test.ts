// @vitest-environment jsdom

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  useLocalInputDraft,
  restoreLegacyOrchestrationInput,
} from "../../src/web/useLocalInputDraft.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.localStorage.clear();
});

test("local input survives reopening, is isolated by surface, object, and field, and removes empty entries", () => {
  const first = renderHook(() => useLocalInputDraft("play", "world-1"));
  act(() => first.result.current[1]("Move to the door."));
  first.unmount();
  const other = renderHook(() => useLocalInputDraft("play", "world-2"));
  const revision = renderHook(() =>
    useLocalInputDraft("world-revision", "world-1"),
  );
  const note = renderHook(() =>
    useLocalInputDraft("play", "world-1", "turn-note"),
  );
  expect(other.result.current[0]).toBe("");
  expect(revision.result.current[0]).toBe("");
  expect(note.result.current[0]).toBe("");
  const reopened = renderHook(() => useLocalInputDraft("play", "world-1"));
  expect(reopened.result.current[0]).toBe("Move to the door.");
  act(() => {
    reopened.result.current[2]("Move to the door.");
  });
  expect(reopened.result.current[0]).toBe("");
  expect(window.localStorage.length).toBe(0);
});

test("late receipt from an unmounted composer cannot overwrite different newer input", () => {
  const first = renderHook(() =>
    useLocalInputDraft("content-package", "package"),
  );
  act(() => first.result.current[1]("First message"));
  const clearSubmitted = first.result.current[2];
  first.unmount();
  const reopened = renderHook(() =>
    useLocalInputDraft("content-package", "package"),
  );
  act(() => reopened.result.current[1]("New edit"));
  act(() => expect(clearSubmitted("First message")).toBe(false));
  expect(reopened.result.current[0]).toBe("New edit");
  act(() => expect(clearSubmitted("New edit")).toBe(true));
  expect(reopened.result.current[0]).toBe("");
});

test("unavailable storage leaves the composer usable in memory", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Storage disabled");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Storage disabled");
  });
  const first = renderHook(() =>
    useLocalInputDraft("play", "storage-unavailable"),
  );
  act(() => first.result.current[1]("Keep even without storage"));
  first.unmount();
  const reopened = renderHook(() =>
    useLocalInputDraft("play", "storage-unavailable"),
  );
  expect(reopened.result.current[0]).toBe("Keep even without storage");
  act(() => {
    reopened.result.current[2]("Keep even without storage");
  });
  expect(reopened.result.current[0]).toBe("");
});

test("the previous orchestration session draft does not overwrite a saved local draft", () => {
  restoreLegacyOrchestrationInput("preset-1", "Old input");
  const draft = renderHook(() =>
    useLocalInputDraft("orchestration", "preset-1"),
  );
  expect(draft.result.current[0]).toBe("Old input");
  act(() => draft.result.current[1]("New input"));
  act(() => restoreLegacyOrchestrationInput("preset-1", "Old input"));
  expect(draft.result.current[0]).toBe("New input");
});
