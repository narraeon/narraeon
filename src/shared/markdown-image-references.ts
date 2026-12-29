import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";

export interface MarkdownImageReference {
  ref: string;
  alt: string;
  title?: string;
  start: number;
  end: number;
  standalone: boolean;
}

/** CommonMark image syntax including optional title and angle destinations;
 * fenced/inline code, escaping, and ordinary links never become assets. */
export function markdownImageReferences(
  text: string,
): MarkdownImageReference[] {
  const root = fromMarkdown(text);
  const references: MarkdownImageReference[] = [];
  function walk(node: Nodes, standalone = false) {
    if (
      node.type === "image" &&
      /^@[a-z][a-z0-9-]*$/u.test(node.url) &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    ) {
      references.push({
        ref: node.url,
        alt: node.alt ?? "",
        ...(node.title == null ? {} : { title: node.title }),
        start: node.position.start.offset,
        end: node.position.end.offset,
        standalone,
      });
    }
    if ("children" in node)
      for (const child of node.children) {
        walk(
          child,
          node.type === "paragraph" &&
            node.children.length === 1 &&
            root.children.some((item) => item === node),
        );
      }
  }
  walk(root);
  return references;
}

/** Rewrite only real Markdown image nodes supplied by the current proposal
 * batch, never ordinary links, inline/fenced code or unrelated text. */
export function remapMarkdownImageReferences(
  markdown: string,
  refs: ReadonlyMap<string, string | null>,
): { markdown: string } | { unresolvedRef: string } {
  if (refs.size === 0) return { markdown };
  let value = markdown;
  for (const image of markdownImageReferences(markdown).reverse()) {
    const requested = image.ref.slice(1);
    const ref = refs.get(requested);
    if (ref === null) return { unresolvedRef: requested };
    if (ref === undefined || ref === requested) continue;
    const alt = image.alt.replace(/([\\[\]])/gu, "\\$1");
    const title =
      image.title === undefined
        ? ""
        : ' "' + image.title.replace(/([\\"])/gu, "\\$1") + '"';
    value =
      value.slice(0, image.start) +
      `![${alt}](@${ref}${title})` +
      value.slice(image.end);
  }
  return { markdown: value };
}
