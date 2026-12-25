// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test } from "vitest";
import {
  StoryDialogue,
  PlayerStoryInput,
  playerStoryArrangement,
  playerStoryLabel,
  speakerColor,
} from "../../src/web/StoryDialogue.tsx";
import { storyAvatarsFromControl } from "../../src/web/StoryAvatars.ts";
import type { V1PlayerActionIdentity } from "../../src/protocol/v1.ts";
import { setWebLocale } from "../../src/web/i18n.ts";

afterEach(cleanup);
const raw = "[Dr. Lin]: (nods) Hello\n天气：阴\n[阿·B]：好";

test("all display skins preserve raw/prose boundaries and explicit speakers", () => {
  const { container, rerender } = render(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "stage",
    }),
  );
  expect(
    container.querySelectorAll('[data-dialogue-kind="speech"]'),
  ).toHaveLength(2);
  expect(screen.getByText("天气：阴")).toBeTruthy();
  expect(screen.getByText("Dr. Lin")).toBeTruthy();
  rerender(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "bubbles",
    }),
  );
  expect(
    container.querySelectorAll('[data-dialogue-kind="speech"]'),
  ).toHaveLength(2);
  expect(screen.getByText("阿·B")).toBeTruthy();
  rerender(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "raw",
    }),
  );
  expect(
    container.querySelector('[data-dialogue-skin="raw"]')?.textContent,
  ).toBe(raw);
  rerender(createElement(StoryDialogue, { text: "天气：阴", skin: "bubbles" }));
  expect(
    container.querySelectorAll('[data-dialogue-kind="speech"]'),
  ).toHaveLength(0);
  expect(screen.getByText("天气：阴")).toBeTruthy();
});

test("streaming final row preserves raw text then converts without reparsing previous lines", () => {
  const { container, rerender } = render(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "bubbles",
      streaming: true,
    }),
  );
  expect(
    container.querySelectorAll('[data-dialogue-kind="speech"]'),
  ).toHaveLength(1);
  expect(screen.getByText("[阿·B]：好")).toBeTruthy();
  const first = container.querySelector('[data-dialogue-kind="speech"]');
  rerender(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "bubbles",
    }),
  );
  expect(
    container.querySelectorAll('[data-dialogue-kind="speech"]'),
  ).toHaveLength(2);
  expect(container.querySelector('[data-dialogue-kind="speech"]')).toBe(first);
});

test("local avatar resources match names exactly with a visible fallback", () => {
  const avatars = storyAvatarsFromControl([
    {
      path: "assets/avatars/Dr. Lin.png",
      encoding: "base64",
      contents: "aW1hZ2U=",
    },
    {
      path: "assets/avatars/阿·B.svg",
      encoding: "base64",
      contents: "aW1hZ2U=",
    },
    {
      path: "assets/avatars/unknown/../Other.png",
      encoding: "base64",
      contents: "aW1hZ2U=",
    },
    {
      path: "assets/avatars/Other.png",
      contents: "https://example.com/picture.png",
    },
  ]);
  expect([...avatars.keys()]).toEqual(["Dr. Lin"]);
  const { container } = render(
    createElement(StoryDialogue, {
      text: raw,
      textFormat: "dialogue-v1",
      skin: "bubbles",
      avatars,
    }),
  );
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    "data:image/png;base64,aW1hZ2U=",
  );
  expect(screen.getByText("阿", { exact: true })).toBeTruthy();
  expect(speakerColor("阿·B")).toBe(speakerColor("阿·B"));
});

test("player action display uses the frozen role, format, and performance without adding quotation", () => {
  setWebLocale("zh-CN");
  const action: V1PlayerActionIdentity = {
    intent: "roleplay",
    actorName: "A",
    presentation: "direct",
    locale: "zh-CN",
    version: 1,
  };
  const text = "试图夺钥匙，失败就别追";
  expect(playerStoryLabel(action)).toBe("玩家 · A");
  expect(playerStoryArrangement(action, "dialogue-v1")).toBe("direct");
  const { container, rerender } = render(
    createElement(PlayerStoryInput, {
      text,
      action,
      textFormat: "dialogue-v1",
      skin: "bubbles",
    }),
  );
  expect(screen.getByText(text, { exact: true })).toBeTruthy();
  expect(container.querySelector('[data-player-input="direct"]')).toBeTruthy();
  rerender(
    createElement(PlayerStoryInput, {
      text,
      action: { ...action, presentation: "staged" },
      textFormat: "dialogue-v1",
      skin: "bubbles",
    }),
  );
  expect(
    container.querySelector('[data-player-input="instruction"]'),
  ).toBeTruthy();
  expect(playerStoryArrangement(action, undefined)).toBe("ordinary");
  expect(playerStoryLabel({ ...action, intent: "observe" })).toBe("旁观推演");
});
