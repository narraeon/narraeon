import { describe, expect, test } from "vitest";

import {
  builtinPlayPrompts,
  defaultOrderedPlayPrompts,
} from "../../src/shared/ordered-play-prompts.ts";
import { defaultPresetHostFilesForLocale } from "../../src/shared/default-preset-host.ts";

describe("narrative-person blocks", () => {
  test("the prose block does not fix the person; three alternatives follow the mechanics block, second person on by default", () => {
    for (const locale of ["en", "zh-CN"] as const) {
      const host = defaultPresetHostFilesForLocale(locale);
      expect(host["blocks/prose.md"]).not.toContain(
        locale === "zh-CN" ? "第二人称" : "as “you”",
      );
      expect(host["blocks/person-second.md"]).toContain(
        locale === "zh-CN" ? "“你”" : '"you"',
      );
      expect(host["blocks/person-first.md"]).toContain(
        locale === "zh-CN" ? "“我”" : '"I,"',
      );
      expect(host["blocks/person-third.md"]).toContain(
        locale === "zh-CN" ? "第三人称" : "third person",
      );
      const ids = builtinPlayPrompts(locale).map(({ id }) => id);
      const mechanics = ids.indexOf("play.mechanics");
      expect(ids.slice(mechanics, mechanics + 5)).toEqual([
        "play.mechanics",
        "play.model-prompt",
        "play.person-second",
        "play.person-first",
        "play.person-third",
      ]);
    }
    const enabled = Object.fromEntries(
      defaultOrderedPlayPrompts().flatMap((entry) =>
        entry.kind === "builtin" ? [[entry.builtin, entry.enabled]] : [],
      ),
    );
    expect(enabled["play.person-second"]).toBe(true);
    expect(enabled["play.person-first"]).toBe(false);
    expect(enabled["play.person-third"]).toBe(false);
  });
});
