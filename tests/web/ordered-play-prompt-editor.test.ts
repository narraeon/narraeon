// @vitest-environment jsdom
import { createElement, useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { OrderedPlayPromptEditor } from "../../src/web/OrderedPlayPromptEditor.tsx";
import {
  builtinAuthorPrompts,
  defaultOrderedAuthorPrompts,
} from "../../src/shared/ordered-author-prompts.ts";
import {
  builtinPlayPrompts,
  defaultOrderedPlayPrompts,
  type OrderedPlayPrompt,
} from "../../src/shared/ordered-play-prompts.ts";
import { setWebLocale } from "../../src/web/i18n.ts";
afterEach(() => {
  cleanup();
  setWebLocale("zh-CN");
});

test.each([
  {
    locale: "en",
    textLabel: "Prompt text",
    revisionLabel: "World revision tool contract",
  },
  {
    locale: "zh-CN",
    textLabel: "提示词正文",
    revisionLabel: "世界修订工具契约",
  },
] as const)(
  "$locale author directory previews the catalog mechanics for each target",
  ({ locale, textLabel, revisionLabel }) => {
    setWebLocale(locale);
    render(
      createElement(OrderedPlayPromptEditor, {
        entries: defaultOrderedAuthorPrompts(),
        authoring: true,
        onChange: vi.fn(),
      }),
    );
    const revisionSummary = screen.getByText(revisionLabel);
    fireEvent.click(revisionSummary);
    const previews = {
      setting: screen.getByLabelText<HTMLTextAreaElement>(textLabel).value,
      "world-revision":
        revisionSummary.parentElement!.querySelector("pre")!.textContent,
    };
    expect(previews.setting).not.toEqual(previews["world-revision"]);

    for (const target of ["setting", "world-revision"] as const) {
      const builtin = builtinAuthorPrompts(locale, target).find(
        ({ id }) => id === "author.mechanics",
      );
      expect(previews[target]).toBe(builtin?.body);
    }
  },
);

test("authors clone readonly recommendations, disable originals, and reorder with keyboard", () => {
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>(
      defaultOrderedPlayPrompts(),
    );
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: setEntries,
    });
  }
  setWebLocale("en");
  render(createElement(Editor));
  fireEvent.click(
    screen.getByRole("button", { name: "Save timing and consolidation" }),
  );
  expect(
    screen.getByLabelText<HTMLTextAreaElement>("Prompt text").readOnly,
  ).toBe(true);
  expect(
    screen.getByLabelText<HTMLSelectElement>("Message role").disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Clone prompt" }));
  expect(
    screen.getByLabelText<HTMLSelectElement>("Message role").disabled,
  ).toBe(false);
  fireEvent.change(screen.getByLabelText("Prompt name"), {
    target: { value: "My policy" },
  });
  fireEvent.change(screen.getByLabelText("Prompt text"), {
    target: { value: "My independent text" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Move up" }));
  expect(screen.getByLabelText<HTMLTextAreaElement>("Prompt text").value).toBe(
    "My independent text",
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Save timing and consolidation" }),
  );
  fireEvent.click(screen.getByLabelText("Enabled"));
  expect(screen.getByLabelText<HTMLInputElement>("Enabled").checked).toBe(
    false,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Complete world prompt" }),
  );
  expect(screen.queryByLabelText("Prompt text")).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete prompt" })).toBeNull();
});

test.each(["keyboard", "drag"] as const)(
  "%s moves the complete world placeholder ahead of required mechanics",
  (mode) => {
    function Editor() {
      const [entries, setEntries] = useState<OrderedPlayPrompt[]>([
        {
          id: "mechanics",
          kind: "builtin",
          builtin: "play.mechanics",
          enabled: true,
        },
        { id: "world", kind: "world" },
      ]);
      return createElement(OrderedPlayPromptEditor, {
        entries,
        onChange: setEntries,
      });
    }
    setWebLocale("en");
    render(createElement(Editor));
    const order = within(screen.getByRole("list", { name: "Prompt order" }));
    const [mechanicsBefore, worldBefore] = order.getAllByRole("listitem");
    const world = within(worldBefore!).getByRole("button", {
      name: "Complete world prompt",
    });
    if (mode === "keyboard") {
      fireEvent.keyDown(world, { key: "ArrowUp", altKey: true });
    } else {
      fireEvent.dragStart(worldBefore!);
      fireEvent.dragOver(mechanicsBefore!);
      fireEvent.drop(mechanicsBefore!);
    }

    const rows = order.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const placeholder = within(rows[0]!);
    const mechanics = within(rows[1]!);
    expect(
      placeholder.getByRole("button", { name: "Complete world prompt" }),
    ).toBe(world);
    expect(
      mechanics.getByRole("button", {
        name: "Tools and response settlement (required)",
      }),
    ).toBeDefined();
    expect(
      placeholder.getByText("Dynamic placeholder", { exact: true }),
    ).toBeDefined();
    expect(mechanics.getByText("Required", { exact: true })).toBeDefined();
    expect(placeholder.queryByRole("checkbox")).toBeNull();
    expect(mechanics.getByRole("checkbox")).toMatchObject({
      checked: true,
      disabled: true,
    });
  },
);

test("tabletop scope survives cloning, can be toggled on user entries, and is badged", () => {
  const changes: OrderedPlayPrompt[][] = [];
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>(
      defaultOrderedPlayPrompts(),
    );
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: (next: OrderedPlayPrompt[]) => {
        changes.push(next);
        setEntries(next);
      },
    });
  }
  setWebLocale("en");
  render(createElement(Editor));

  fireEvent.click(
    screen.getByRole("button", { name: "Tabletop resolution guidance" }),
  );
  expect(
    screen.getAllByText("Requires resolution tools").length,
  ).toBeGreaterThan(0);
  expect(
    screen.queryByLabelText("Worlds with resolution tools only"),
  ).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Clone prompt" }));
  const cloned = changes
    .at(-1)!
    .find(
      (entry) =>
        entry.kind === "user" &&
        entry.name === "Tabletop resolution guidance copy",
    );
  expect(cloned).toMatchObject({ kind: "user", gameplay: "tabletop" });
  const scope = screen.getByLabelText<HTMLInputElement>(
    "Worlds with resolution tools only",
  );
  expect(scope.checked).toBe(true);

  fireEvent.click(scope);
  expect(
    changes.at(-1)!.find((entry) => entry.id === cloned!.id),
  ).not.toHaveProperty("gameplay");
  expect(
    screen.getByLabelText<HTMLInputElement>("Worlds with resolution tools only")
      .checked,
  ).toBe(false);

  fireEvent.click(screen.getByLabelText("Worlds with resolution tools only"));
  expect(
    changes.at(-1)!.find((entry) => entry.id === cloned!.id),
  ).toMatchObject({ gameplay: "tabletop" });
});

test("cloning an unscoped builtin leaves the copy unscoped", () => {
  const changes: OrderedPlayPrompt[][] = [];
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>(
      defaultOrderedPlayPrompts(),
    );
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: (next: OrderedPlayPrompt[]) => {
        changes.push(next);
        setEntries(next);
      },
    });
  }
  setWebLocale("en");
  render(createElement(Editor));
  fireEvent.click(
    screen.getByRole("button", { name: "Save timing and consolidation" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Clone prompt" }));
  const cloned = changes
    .at(-1)!
    .find((entry) => entry.kind === "user" && entry.name.endsWith("copy"));
  expect(cloned).toBeDefined();
  expect(cloned).not.toHaveProperty("gameplay");
  // Only the scoped builtin itself carries the badge; the unscoped copy has none.
  expect(screen.getAllByText("Requires resolution tools")).toHaveLength(1);
});

test("choice groups are exclusive, builtin lines can be overridden or restored, and tail lines join the preview", () => {
  const changes: OrderedPlayPrompt[][] = [];
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>(
      defaultOrderedPlayPrompts(),
    );
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: (next: OrderedPlayPrompt[]) => {
        changes.push(next);
        setEntries(next);
      },
    });
  }
  const catalog = builtinPlayPrompts("en");
  const defaultLine = (id: string) =>
    catalog.find((item) => item.id === id)!.turnGuide!;
  const enabledOf = (id: string) =>
    changes
      .at(-1)!
      .some(
        (entry) =>
          entry.kind === "builtin" && entry.builtin === id && entry.enabled,
      );
  setWebLocale("en");
  render(createElement(Editor));
  const preview = () =>
    screen.getByLabelText("Turn guide preview").textContent ?? "";
  expect(preview()).toContain(defaultLine("play.person-second"));
  expect(preview()).not.toContain(defaultLine("play.person-first"));

  // Enabling one member of a choice group turns its siblings off.
  fireEvent.click(screen.getByRole("button", { name: "Person: first person" }));
  fireEvent.click(screen.getByLabelText("Enabled"));
  expect(enabledOf("play.person-first")).toBe(true);
  expect(enabledOf("play.person-second")).toBe(false);
  expect(enabledOf("play.person-third")).toBe(false);
  expect(preview()).toContain(defaultLine("play.person-first"));
  expect(preview()).not.toContain(defaultLine("play.person-second"));

  // A builtin's line starts from the catalog default and can be overridden,
  // cleared, or restored.
  fireEvent.click(screen.getByRole("button", { name: "Ending" }));
  const line = screen.getByLabelText<HTMLInputElement>("Turn-guide line");
  expect(line.value).toBe(defaultLine("play.ending"));
  expect(
    screen.queryByRole("button", { name: "Restore default line" }),
  ).toBeNull();
  fireEvent.change(line, {
    target: { value: "Stop on the last spoken line." },
  });
  const ending = () =>
    changes
      .at(-1)!
      .find(
        (entry) => entry.kind === "builtin" && entry.builtin === "play.ending",
      )!;
  expect(ending()).toMatchObject({
    turnGuide: "Stop on the last spoken line.",
  });
  expect(preview()).toContain("Stop on the last spoken line.");
  expect(preview()).not.toContain(defaultLine("play.ending"));
  fireEvent.change(screen.getByLabelText("Turn-guide line"), {
    target: { value: "" },
  });
  expect(ending()).toMatchObject({ turnGuide: "" });
  expect(preview()).not.toContain(defaultLine("play.ending"));
  fireEvent.click(screen.getByRole("button", { name: "Restore default line" }));
  expect(ending()).not.toHaveProperty("turnGuide");
  expect(screen.getByLabelText<HTMLInputElement>("Turn-guide line").value).toBe(
    defaultLine("play.ending"),
  );

  // A tail entry carries only a line, which follows the list position.
  fireEvent.click(screen.getByRole("button", { name: "Add tail line" }));
  fireEvent.change(screen.getByLabelText("Tail line"), {
    target: { value: "Keep the lamp lit." },
  });
  const tail = changes.at(-1)!.find((entry) => entry.kind === "tail");
  expect(tail).toMatchObject({ kind: "tail", body: "Keep the lamp lit." });
  const endingIndex = changes
    .at(-1)!
    .findIndex(
      (entry) => entry.kind === "builtin" && entry.builtin === "play.ending",
    );
  expect(changes.at(-1)![endingIndex + 1]).toBe(tail);
  expect(preview()).toContain("Keep the lamp lit.");
  expect(screen.queryByLabelText("Prompt text")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Delete prompt" }));
  expect(changes.at(-1)!.some((entry) => entry.kind === "tail")).toBe(false);
  expect(preview()).not.toContain("Keep the lamp lit.");
});

test("ordinary and advanced views edit one list; switching and error navigation never rewrite it", () => {
  setWebLocale("en");
  const entries = defaultOrderedPlayPrompts().concat([
    {
      kind: "user",
      id: "custom",
      enabled: true,
      body: "My custom prose",
      name: "My custom prompt",
      messageRole: "assistant",
    },
    {
      kind: "tail",
      id: "tail-custom",
      enabled: true,
      body: "My tail",
      name: "My tail",
    },
  ]);
  const onChange = vi.fn();
  const ordinaryModes = {
    families: [
      {
        label: "Person",
        managed: [
          "play.person-first",
          "play.person-second",
          "play.person-third",
        ],
        choices: [
          { id: "first", enabled: ["play.person-first"], label: "First" },
          { id: "second", enabled: ["play.person-second"], label: "Second" },
          { id: "third", enabled: ["play.person-third"], label: "Third" },
        ],
      },
    ],
    conflicts: [],
  };
  const props = { entries, onChange, ordinaryModes };
  const screenView = render(createElement(OrderedPlayPromptEditor, props));
  expect(
    screen
      .getByRole("button", { name: "Standard configuration" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: "Advanced arrangement" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Standard configuration" }),
  );
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Person"), {
    target: { value: "first" },
  });
  const changed = onChange.mock.calls[0]![0] as OrderedPlayPrompt[];
  expect(changed.map(({ id }) => id)).toEqual(entries.map(({ id }) => id));
  expect(changed.filter(({ kind }) => kind !== "builtin")).toEqual(
    entries.filter(({ kind }) => kind !== "builtin"),
  );
  screenView.rerender(
    createElement(OrderedPlayPromptEditor, { ...props, entries: changed }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Advanced arrangement" }));
  expect(screen.getByRole("button", { name: "My custom prompt" })).toBeTruthy();
  expect(onChange).toHaveBeenCalledTimes(1);
  screenView.unmount();
  render(
    createElement(OrderedPlayPromptEditor, {
      ...props,
      initialPromptId: "custom",
    }),
  );
  expect(
    screen
      .getByRole("button", { name: "Advanced arrangement" })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "My custom prompt" }),
  );
});

test("grouped clone inherits the effective behavior, replaces the enabled original, and can change or leave its group", () => {
  setWebLocale("en");
  const changes: OrderedPlayPrompt[][] = [];
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>([
      {
        id: "director",
        kind: "builtin",
        builtin: "play.agency-director",
        enabled: true,
        showIdentitySelector: false,
        offerObserveShortcut: true,
      },
      { id: "world", kind: "world" },
      {
        id: "first",
        kind: "builtin",
        builtin: "play.person-first",
        enabled: true,
      },
    ]);
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: (next: OrderedPlayPrompt[]) => {
        changes.push(next);
        setEntries(next);
      },
    });
  }
  render(createElement(Editor));
  expect(
    screen.getByLabelText<HTMLSelectElement>("Option group"),
  ).toMatchObject({
    value: "agency",
    disabled: true,
  });
  fireEvent.click(screen.getByText("Interaction and presentation"));
  expect(
    screen.getByLabelText<HTMLSelectElement>("Default action identity").value,
  ).toBe("observe");
  expect(
    screen.getByLabelText<HTMLInputElement>("Always show action identity")
      .checked,
  ).toBe(false);
  expect(
    screen.getByLabelText<HTMLInputElement>("Observe by default on empty input")
      .checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Clone prompt" }));
  const copy = changes.at(-1)!.find((item) => item.kind === "user")!;
  expect(copy).toMatchObject({
    kind: "user",
    group: "agency",
    defaultIntent: "observe",
    showIdentitySelector: false,
    offerObserveShortcut: true,
    enabled: true,
  });
  expect(changes.at(-1)!.find(({ id }) => id === "director")).toMatchObject({
    enabled: false,
  });
  expect(
    screen.getByLabelText<HTMLSelectElement>("Option group").disabled,
  ).toBe(false);
  fireEvent.change(screen.getByLabelText("Option group"), {
    target: { value: "person" },
  });
  const changed = changes.at(-1)!.find(({ id }) => id === copy.id)!;
  expect(changed).toMatchObject({ group: "person", enabled: true });
  expect(changed).not.toHaveProperty("defaultIntent");
  expect(changed).not.toHaveProperty("showIdentitySelector");
  expect(changed).not.toHaveProperty("offerObserveShortcut");
  expect(changes.at(-1)!.find(({ id }) => id === "first")).toMatchObject({
    enabled: false,
  });
  fireEvent.change(screen.getByLabelText("Option group"), {
    target: { value: "" },
  });
  expect(changes.at(-1)!.find(({ id }) => id === copy.id)).not.toHaveProperty(
    "group",
  );
});

test("builtin behavior can be overridden and restored without modifying the original body", () => {
  const changes: OrderedPlayPrompt[][] = [];
  function Editor() {
    const [entries, setEntries] = useState<OrderedPlayPrompt[]>([
      {
        kind: "builtin",
        id: "director",
        builtin: "play.agency-director",
        enabled: true,
      },
    ]);
    return createElement(OrderedPlayPromptEditor, {
      entries,
      onChange: (next: OrderedPlayPrompt[]) => {
        changes.push(next);
        setEntries(next);
      },
    });
  }
  setWebLocale("en");
  render(createElement(Editor));
  fireEvent.click(screen.getByText("Interaction and presentation"));
  const body = screen.getByLabelText<HTMLTextAreaElement>("Prompt text");
  const original = body.value;
  fireEvent.change(screen.getByLabelText("Default action identity"), {
    target: { value: "roleplay" },
  });
  expect(changes.at(-1)![0]).toMatchObject({ defaultIntent: "roleplay" });
  fireEvent.click(screen.getByLabelText("Always show action identity"));
  expect(changes.at(-1)![0]).toMatchObject({ showIdentitySelector: false });
  fireEvent.click(
    screen.getByRole("button", {
      name: "Restore default interaction and presentation",
    }),
  );
  expect(changes.at(-1)![0]).toEqual({
    kind: "builtin",
    id: "director",
    builtin: "play.agency-director",
    enabled: true,
  });
  expect(
    screen.getByLabelText<HTMLSelectElement>("Default action identity").value,
  ).toBe("observe");
  expect(
    screen.getByLabelText<HTMLInputElement>("Always show action identity")
      .checked,
  ).toBe(true);
  expect(body.value).toBe(original);
});
