// @vitest-environment jsdom

import type { V1PlayerActionInput } from "../../src/protocol/v1.ts";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  useLocalInputDraft,
  useLocalPlayDraft,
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

test("play draft restores text, identity and channel together and protects a later role change", () => {
  const action = {
    intent: "roleplay",
    actorRef: "@aya",
    actorName: "Aya",
    channel: "Market A",
  } as const;
  const observe = { intent: "observe" } as const;
  const original = renderHook(() => useLocalPlayDraft("ensemble", observe));
  expect(original.result.current.action).toEqual(observe);
  act(() =>
    original.result.current.setDraft("I hand over the basket.", action),
  );
  const clear = original.result.current.clearSubmitted;
  original.unmount();
  const reopened = renderHook(() => useLocalPlayDraft("ensemble", observe));
  expect(reopened.result.current).toMatchObject({
    text: "I hand over the basket.",
    action,
  });
  act(() => reopened.result.current.setText("I take a seat."));
  expect(reopened.result.current.action).toEqual(action);
  const next = { ...action, actorRef: "@bo", actorName: "Bo" };
  act(() => reopened.result.current.setDraft("I take a seat.", next));
  act(() => expect(clear("I take a seat.", action)).toBe(false));
  expect(reopened.result.current).toMatchObject({
    text: "I take a seat.",
    action: next,
  });
  act(() => expect(clear("I take a seat.", next)).toBe(true));
  expect(reopened.result.current).toMatchObject({ text: "", action: next });
});

test("legacy play input remains exact raw text and default roleplay, even in a new ensemble preset", () => {
  const original = renderHook(() => useLocalInputDraft("play", "old-world"));
  act(() => original.result.current[1]('{"intent":"observe"}'));
  original.unmount();
  const migrated = renderHook(() =>
    useLocalPlayDraft("old-world", { intent: "observe" }),
  );
  expect(migrated.result.current).toMatchObject({
    text: '{"intent":"observe"}',
    action: { intent: "roleplay" },
  });
  act(() =>
    migrated.result.current.setDraft("A role card", {
      intent: "roleplay",
      actorName: "Dr. Lin",
    }),
  );
  expect(migrated.result.current).toMatchObject({
    text: "A role card",
    action: { intent: "roleplay", actorName: "Dr. Lin" },
  });
  migrated.unmount();
  const reopened = renderHook(() =>
    useLocalPlayDraft("old-world", { intent: "roleplay" }),
  );
  expect(reopened.result.current).toMatchObject({
    text: "A role card",
    action: { intent: "roleplay", actorName: "Dr. Lin" },
  });
});

test("channel typing preserves spaces; accepting a normalized submission still clears the matching text", () => {
  const draft = renderHook(() =>
    useLocalPlayDraft("room", { intent: "roleplay" }),
  );
  act(() => draft.result.current.setText("Hello"));
  act(() =>
    draft.result.current.setAction({ intent: "roleplay", channel: "Room " }),
  );
  expect(draft.result.current.action.channel).toBe("Room ");
  act(() =>
    draft.result.current.setAction({ intent: "roleplay", channel: " Room A " }),
  );
  expect(draft.result.current.action.channel).toBe(" Room A ");
  act(() =>
    expect(
      draft.result.current.clearSubmitted("Hello", {
        intent: "roleplay",
        channel: "Room A",
      }),
    ).toBe(true),
  );
  expect(draft.result.current).toMatchObject({
    text: "",
    action: { intent: "roleplay", channel: " Room A " },
  });
  act(() => draft.result.current.setText("Reset"));
  act(() =>
    draft.result.current.setAction({ intent: "roleplay", channel: " " }),
  );
  act(() => expect(draft.result.current.clearSubmitted("Reset")).toBe(true));
});

test("a cleared default draft follows the next projection but an explicit nondefault identity survives", () => {
  const original = renderHook(
    ({ fallback }: { fallback: V1PlayerActionInput }) =>
      useLocalPlayDraft("world", fallback),
    { initialProps: { fallback: { intent: "roleplay" } } },
  );
  act(() => original.result.current.setText("Walk in"));
  act(() =>
    expect(original.result.current.clearSubmitted("Walk in")).toBe(true),
  );
  original.rerender({ fallback: { intent: "observe" } });
  expect(original.result.current.action).toEqual({ intent: "observe" });
  act(() =>
    original.result.current.setAction({ intent: "roleplay", actorName: "Aya" }),
  );
  act(() => original.result.current.setText("Hi"));
  act(() =>
    expect(
      original.result.current.clearSubmitted("Hi", {
        intent: "roleplay",
        actorName: "Aya",
      }),
    ).toBe(true),
  );
  original.rerender({ fallback: { intent: "director_event" } });
  expect(original.result.current.action).toEqual({
    intent: "roleplay",
    actorName: "Aya",
  });
});

test("a delayed submission acknowledgement uses the default identity at dispatch", () => {
  const draft = renderHook(
    ({ fallback }: { fallback: V1PlayerActionInput }) =>
      useLocalPlayDraft("delayed-identity", fallback),
    { initialProps: { fallback: { intent: "observe" } } },
  );
  act(() => draft.result.current.setAction({ intent: "roleplay" }));
  act(() => draft.result.current.setText("Walk in"));
  const clearSubmittedAtDispatch = draft.result.current.clearSubmitted;
  draft.rerender({ fallback: { intent: "roleplay" } });
  act(() => expect(clearSubmittedAtDispatch("Walk in")).toBe(true));
  draft.rerender({ fallback: { intent: "observe" } });
  expect(draft.result.current).toMatchObject({
    text: "",
    action: { intent: "roleplay" },
  });
});
