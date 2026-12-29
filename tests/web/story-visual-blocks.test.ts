import { describe, expect, it } from "vitest";
import { storyVisualSections } from "../../src/shared/story-visual-blocks.ts";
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
  it("handles streaming-frontier references and recognizes only complete richtext fences", () => {
    expect(storyVisualSections("![alt](@img-a", true)[0]).toMatchObject({
      kind: "image",
      ref: "",
      alt: "alt",
    });
    expect(
      storyVisualSections("![alt](https://external.invalid/x)")[0],
    ).toMatchObject({ kind: "image", ref: "", alt: "alt" });
    const input = fence + "richtext\n<p>桥</p>";
    expect(storyVisualSections(input, true)).toEqual([
      {
        kind: "richtext",
        start: 0,
        source: input,
        body: "<p>桥</p>",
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
  });
  it("recognizes title/angle destinations, ignores inline code and an old proposal fence", () => {
    const input = [
      fence + "example" + fence,
      "",
      '![桥](<@img-bridge> "标题")',
      "",
      "`![ignore](@img-no)`",
      "",
      fence + "image-proposal",
      "old plain code",
      fence,
      "",
      fence + "richtext",
      "<p>hello</p>",
      fence,
    ].join("\n");
    const sections = storyVisualSections(input);
    expect(sections.filter((s) => s.kind !== "text")).toMatchObject([
      { kind: "image", ref: "img-bridge", alt: "桥" },
      { kind: "richtext", complete: true },
    ]);
    expect(sections.map((s) => s.source).join("")).toBe(input);
  });
  it("the actual bilingual prompt examples parse into the two separate block kinds", () => {
    for (const locale of ["zh-CN", "en"] as const) {
      const prompt = storyVisualGuidance(locale);
      expect(prompt).toContain("![");
      const sections = storyVisualSections(prompt);
      expect(
        sections.filter((s) => s.kind !== "text").map((s) => s.kind),
      ).toEqual(["image", "richtext"]);
    }
  });
});
