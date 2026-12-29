import { markdownImageReferences } from "./markdown-image-references.ts";

/** Presentation-only sections. Source offsets remain stable in committed text. */
export type StoryVisualSection =
  | { kind: "text"; start: number; source: string }
  | { kind: "image"; start: number; source: string; ref: string; alt: string }
  | {
      kind: "richtext";
      start: number;
      source: string;
      body: string;
      complete: boolean;
    };

const fence = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u;
const image = /^!\[((?:\\.|[^\]\\])*)\]\(([^)\r\n]*)\)[ \t]*$/u;
const partialImage = /^!\[((?:\\.|[^\]\\])*)\]\([^)]*$/u;

export function storyVisualSections(
  text: string,
  streaming = false,
): StoryVisualSection[] {
  const sections: StoryVisualSection[] = [];
  const lines = [...text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/gu)]
    .filter(({ 0: source }) => source !== "")
    .map(({ 0: source, index: start }) => ({
      source,
      start,
      line: source.replace(/(?:\r\n|\n|\r)$/u, ""),
    }));
  // Let CommonMark resolve valid destinations/titles and ignore code spans.
  // The line scanner below still owns streaming-frontier and blank-line rules.
  const references = new Map(
    (text.includes("![") ? markdownImageReferences(text) : [])
      .filter((reference) => reference.standalone)
      .map((reference) => [reference.start, reference]),
  );
  let textStart = 0;
  const pushText = (end: number) => {
    if (end > textStart)
      sections.push({
        kind: "text",
        start: textStart,
        source: text.slice(textStart, end),
      });
  };
  const separatedBefore = (index: number) =>
    index === 0 || !lines[index - 1]!.line.trim();
  const separatedAfter = (index: number) =>
    index === lines.length - 1 || !lines[index + 1]!.line.trim();
  const isClosed = (line: string, marker: string) => {
    const match = fence.exec(line);
    return (
      match !== null &&
      match[1]!.startsWith(marker[0]!) &&
      match[1]!.length >= marker.length &&
      !match[2]!.trim()
    );
  };
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i]!;
    const opening = fence.exec(current.line);
    if (
      opening &&
      (!opening[1]!.startsWith("`") || !opening[2]!.includes("`"))
    ) {
      const marker = opening[1]!;
      const info = opening[2]!.trim();
      let closing = i + 1;
      while (closing < lines.length && !isClosed(lines[closing]!.line, marker))
        closing++;
      const closed = closing < lines.length;
      // A visual is a standalone paragraph, not a nested ordinary code fence.
      if (
        info === "richtext" &&
        separatedBefore(i) &&
        (!closed || separatedAfter(closing))
      ) {
        const end = closed
          ? lines[closing]!.start + lines[closing]!.source.length
          : text.length;
        const bodyStart = current.start + current.source.length;
        const bodyEnd = closed ? lines[closing]!.start : end;
        // At the streaming frontier wait until the closing line is complete.
        const complete =
          closed &&
          (!streaming || lines[closing]!.line !== lines[closing]!.source);
        pushText(current.start);
        sections.push({
          kind: info,
          start: current.start,
          source: text.slice(current.start, end),
          body: text.slice(bodyStart, bodyEnd),
          complete,
        });
        textStart = end;
      }
      i = closed ? closing : lines.length;
      continue;
    }
    const indent = /^ {0,3}/u.exec(current.line)![0].length;
    const reference = references.get(current.start + indent);
    if (reference && separatedBefore(i)) {
      let last = i;
      while (last + 1 < lines.length && lines[last + 1]!.start < reference.end)
        last++;
      if (separatedAfter(last)) {
        const end = lines[last]!.start + lines[last]!.source.length;
        pushText(current.start);
        sections.push({
          kind: "image",
          start: current.start,
          source: text.slice(current.start, end),
          alt: reference.alt,
          ref:
            !streaming || lines[last]!.line !== lines[last]!.source
              ? reference.ref.slice(1)
              : "",
        });
        textStart = end;
        i = last;
        continue;
      }
    }
    const matched = image.exec(current.line);
    const partial =
      streaming && i === lines.length - 1
        ? partialImage.exec(current.line)
        : null;
    const picture = matched ?? partial;
    if (picture && separatedBefore(i) && separatedAfter(i)) {
      pushText(current.start);
      sections.push({
        kind: "image",
        start: current.start,
        source: current.source,
        alt: picture[1]!.replace(/\\([\\[\]])/gu, "$1"),
        ref: "",
      });
      textStart = current.start + current.source.length;
    }
  }
  pushText(text.length);
  return sections;
}
