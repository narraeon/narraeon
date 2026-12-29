import { describe, expect, it } from "vitest";
import {
  imageProposal,
  storyVisualSections,
} from "../../src/shared/story-visual-blocks.ts";
import { storyVisualGuidance } from "../../src/shared/story-visual-guidance.ts";

const fence = String.fromCharCode(96).repeat(3);
describe("standalone story visual sections", () => {
  it("keeps exact source offsets and relative order; ignores ordinary fences", () => {
    const input = [
      "前段",
      "",
      "![桥边](@img-bridge)",
      "",
      fence + "richtext",
      "<h2>公告</h2>",
      fence,
      "",
      "[阿甲]：下一句",
      "",
      fence + "image-proposal",
      "aspect: 3:2",
      "河畔",
      fence,
      "",
      fence + "html",
      "![inside](@img-no)",
      fence,
      "",
      "行内 ![no](@img-no) 文字",
    ].join("\r\n");
    const sections = storyVisualSections(input);
    expect(sections.map((s) => s.kind)).toEqual([
      "text",
      "image",
      "text",
      "richtext",
      "text",
      "image-proposal",
      "text",
    ]);
    expect(
      sections
        .filter((section) => section.kind !== "text")
        .map((section) =>
          input.slice(section.start, section.start + section.source.length),
        ),
    ).toEqual(
      sections
        .filter((section) => section.kind !== "text")
        .map((section) => section.source),
    );
    expect(sections.map((s) => s.source).join("")).toEqual(input);
  });
  it("does not interpret a visual fence inside ordinary code", () => {
    const input = [
      fence + "\x60markdown",
      fence + "richtext",
      "<h2>never render</h2>",
      fence,
      fence + "\x60",
    ].join("\n");
    expect(storyVisualSections(input)).toEqual([
      { kind: "text", start: 0, source: input },
    ]);
  });
  it("does not turn a non-standalone or indented example into a visual", () => {
    for (const input of ["a\n![alt](@img-a)\nb", "    ![alt](@img-a)"])
      expect(storyVisualSections(input)).toEqual([
        { kind: "text", start: 0, source: input },
      ]);
  });
  it("does not execute a half-received proposal; recognizes only complete fences", () => {
    expect(storyVisualSections("![alt](@img-a", true)[0]).toMatchObject({
      kind: "image",
      ref: "",
      alt: "alt",
    });
    expect(
      storyVisualSections("![alt](https://external.invalid/x)")[0],
    ).toMatchObject({ kind: "image", ref: "", alt: "alt" });
    const input = fence + "image-proposal\naspect: 3:2\n桥";
    expect(storyVisualSections(input, true)).toEqual([
      {
        kind: "image-proposal",
        start: 0,
        source: input,
        body: "aspect: 3:2\n桥",
        complete: false,
      },
    ]);
    const settled = input + "\n" + fence;
    expect(storyVisualSections(settled, true)[0]).toMatchObject({
      complete: false,
    });
    expect(storyVisualSections(settled, false)[0]).toMatchObject({
      complete: true,
    });
    expect(imageProposal("aspect: 3:2\n桥")).toEqual({
      aspect: "3:2",
      description: "桥",
    });
  });
  it("the actual bilingual prompt examples parse into the three separate block kinds", () => {
    for (const locale of ["zh-CN", "en-US"] as const) {
      const prompt = storyVisualGuidance(locale);
      expect(prompt).toContain("![");
      const sections = storyVisualSections(prompt);
      expect(
        sections.filter((s) => s.kind !== "text").map((s) => s.kind),
      ).toEqual(["image", "richtext", "image-proposal"]);
    }
  });
});
