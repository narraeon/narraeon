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
