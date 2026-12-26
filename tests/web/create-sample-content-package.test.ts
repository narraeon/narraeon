// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import {
  appLocales,
  defaultAppReadingPreferences,
} from "../../src/protocol/appPreferences.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import { sampleContentPackageForLocale } from "../../src/shared/sample-packages/index.ts";
import { App } from "../../src/web/App.tsx";
import type { RuntimeClient } from "../../src/web/runtimeClient.ts";

afterEach(cleanup);

test.each(appLocales)(
  "sample entry uses the current UI locale (%s), blocks duplicates and selects the new package",
  async (locale) => {
    const sample = sampleContentPackageForLocale(locale);
    const packages = [
      {
        localId: "existing",
        title: "Other package",
        status: "usable",
        gameplay: { mode: "interactive-fiction" },
      },
    ];
    const pending = Promise.withResolvers<(typeof packages)[number]>();
    const request = vi.fn(async (input: V1Request): Promise<unknown> => {
      await Promise.resolve();
      if (input.type === "workspace.read") {
        if (packages.length > 1)
          throw new Error("Workspace read unavailable after creation");
        return {
          preferences: { locale, reading: defaultAppReadingPreferences },
          contentPackages: [...packages],
          playPresets: { schemaVersion: 2 as const, presets: [] },
          worlds: [],
          storageNotices: [],
          model: {
            configured: false,
            activeConnectionId: null,
            connections: [],
            presets: [],
          },
        };
      }
      if (input.type === "content.create-sample") {
        const created = await pending.promise;
        packages.push({
          localId: created.localId,
          title: sample.title,
          status: "usable",
          gameplay: { mode: "interactive-fiction" },
        });
        return created;
      }
      if (input.type === "content.read") {
        expect(input.packageId).toBe("sample-new");
        return { files: sample.files };
      }
      throw new Error(`Unexpected request: ${input.type}`);
    });
    const { container } = render(
      createElement(App, { client: { request } as unknown as RuntimeClient }),
    );
    const button = await screen.findByRole("button", {
      name:
        locale === "zh-CN" ? "从内置故事新建" : "Create from a built-in story",
    });
    fireEvent.click(button);
    const story = screen.getByRole("button", { name: sample.title });
    fireEvent.click(story);
    await waitFor(() => expect(story.hasAttribute("disabled")).toBe(true));
    fireEvent.click(story);
    expect(
      request.mock.calls.filter(
        ([input]) => input.type === "content.create-sample",
      ),
    ).toEqual([
      [{ type: "content.create-sample", locale, sampleId: "rainy-inn" }],
    ]);
    expect(
      screen
        .getByRole("button", {
          name: locale === "zh-CN" ? "返回工作区" : "Back to workspace",
        })
        .hasAttribute("disabled"),
    ).toBe(true);
    pending.resolve({
      localId: "sample-new",
      title: sample.title,
      status: "usable",
      gameplay: { mode: "interactive-fiction" },
    });
    await waitFor(() =>
      expect(
        container
          .querySelector(".workspace-shell")
          ?.getAttribute("data-screen"),
      ).toBe("create"),
    );
    const select = screen.getByLabelText<HTMLSelectElement>(
      locale === "zh-CN"
        ? "创建世界的内容包"
        : "Content package for the new world",
    );
    expect(select.value).toBe("sample-new");
    expect(window.location.hash).toBe("#/create");
    const opening = sample.files.find(({ path }) => path === "opening.md")!;
    await waitFor(() =>
      expect(
        Array.from(
          container.querySelectorAll(".create-world-opening > p"),
          (paragraph) => paragraph.textContent,
        ),
      ).toEqual(opening.contents.trim().split("\n\n")),
    );
  },
);

test("a failed sample request reports the error and lets the player retry from the empty workspace", async () => {
  const request = vi.fn(async (input: V1Request): Promise<unknown> => {
    await Promise.resolve();
    if (input.type === "workspace.read")
      return {
        preferences: { locale: "zh-CN", reading: defaultAppReadingPreferences },
        contentPackages: [],
        worlds: [],
        playPresets: { schemaVersion: 2 as const, presets: [] },
        storageNotices: [],
        model: {
          configured: false,
          activeConnectionId: null,
          connections: [],
          presets: [],
        },
      };
    throw new Error("Could not save sample");
  });
  render(
    createElement(App, { client: { request } as unknown as RuntimeClient }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "浏览全部 13 个内置故事" }),
  );
  const story = screen.getByRole("button", { name: "消失的母带" });
  fireEvent.click(story);
  expect(await screen.findByText("Could not save sample")).toBeTruthy();
  expect(story.hasAttribute("disabled")).toBe(false);
  fireEvent.click(story);
  await waitFor(() =>
    expect(
      request.mock.calls.filter(
        ([input]) => input.type === "content.create-sample",
      ),
    ).toHaveLength(2),
  );
});

test("a lost sample receipt rereads the home without navigating to a same-name package", async () => {
  window.location.hash = "#/";
  const sample = sampleContentPackageForLocale("zh-CN");
  const packages = [
    {
      localId: "older",
      title: sample.title,
      status: "usable",
      gameplay: { mode: "interactive-fiction" },
    },
  ];
  const request = vi.fn(async (input: V1Request): Promise<unknown> => {
    await Promise.resolve();
    if (input.type === "workspace.read")
      return {
        preferences: { locale: "zh-CN", reading: defaultAppReadingPreferences },
        contentPackages: [...packages],
        worlds: [],
        playPresets: { schemaVersion: 2 as const, presets: [] },
        storageNotices: [],
        model: {
          configured: false,
          activeConnectionId: null,
          connections: [],
          presets: [],
        },
      };
    if (input.type === "content.create-sample") {
      packages.push({ ...packages[0]!, localId: "new" });
      throw new Error("lost reply");
    }
    throw new Error(`Unexpected request: ${input.type}`);
  });
  render(
    createElement(App, { client: { request } as unknown as RuntimeClient }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "从内置故事新建" }),
  );
  fireEvent.click(screen.getByRole("button", { name: sample.title }));
  await screen.findByText("lost reply");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  await waitFor(() =>
    expect(
      screen.getAllByRole("button", { name: `打开内容包：${sample.title}` }),
    ).toHaveLength(2),
  );
  expect(window.location.hash).toBe("#/");
  expect(
    request.mock.calls.filter(
      ([input]) => input.type === "content.create-sample",
    ),
  ).toHaveLength(1);
});
