import { expect, test } from "vitest";
import { markdownImageReferences } from "../../src/shared/markdown-image-references.ts";

test("recognizes actual CommonMark image references including title, not code or escaped punctuation", () => {
  const source = [
    "`![inline](@code)`",
    "",
    "~~~markdown",
    "![fenced](@fenced)",
    "~~~",
    "",
    "\\![escaped](@escaped)",
    "",
    '![Scene](<@scene> "image title")',
    "",
    'inline ![Portrait](@portrait "title") end',
    "",
    "[link](@link)",
  ].join("\n");
  const refs = markdownImageReferences(source);
  expect(
    refs.map(({ ref, alt, standalone }) => ({ ref, alt, standalone })),
  ).toEqual([
    { ref: "@scene", alt: "Scene", standalone: true },
    { ref: "@portrait", alt: "Portrait", standalone: false },
  ]);
  expect(source.slice(refs[0]!.start, refs[0]!.end)).toBe(
    '![Scene](<@scene> "image title")',
  );
});
