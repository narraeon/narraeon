import DOMPurify from "dompurify";
import { memo, useEffect, useRef } from "react";
import type { MediaAssetView } from "../protocol/media.ts";
import { uiText } from "./i18n.ts";
import styles from "./StoryVisualBlocks.module.css";

export type StoryImageResolver = (ref: string) => MediaAssetView | undefined;

// Static document structure only. No navigation, controls, executable or embedded
// documents, foreign namespaces, or resource-capable attributes beyond img src.
const tags = [
  "article",
  "section",
  "header",
  "footer",
  "aside",
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "caption",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "colgroup",
  "col",
  "figure",
  "figcaption",
  "img",
  "strong",
  "b",
  "em",
  "i",
  "s",
  "u",
  "small",
  "sub",
  "sup",
  "mark",
  "blockquote",
  "pre",
  "code",
  "br",
  "hr",
  "time",
  "style",
  "ruby",
  "rt",
  "rp",
];

const attributes = [
  "class",
  "id",
  "style",
  "title",
  "lang",
  "dir",
  "role",
  "aria-label",
  "alt",
  "src",
  "width",
  "height",
  "colspan",
  "rowspan",
  "scope",
  "datetime",
  "start",
  "reversed",
];

// Ask the browser's own CSS parser to canonicalize values. Whitelist visual
// declarations; no DOM-affecting CSS or CSS that can load arbitrary resources.
// CSS images go through the resolved <img> route exclusively. Gradient backgrounds
// are allowed. The enclosing (light-DOM) container remains controlled by Narraeon.
const visualProperty =
  /^(?:align-(?:content|items|self)|justify-(?:content|items|self)|place-(?:content|items|self)|background(?:-(?:color|image|clip|origin|position|repeat|size))?|border(?:-[a-z-]+)?|box-(?:shadow|sizing)|color|column-(?:count|gap|rule(?:-(?:color|style|width))?|width)|display|flex(?:-(?:basis|direction|flow|grow|shrink|wrap))?|(?:row-|column-)?gap|grid(?:-[a-z-]+)?|font(?:-[a-z-]+)?|inline-size|block-size|(?:min-|max-)?(?:width|height|inline-size|block-size)|letter-spacing|line-height|list-style(?:-(?:position|type))?|margin(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|object-(?:fit|position)|opacity|order|position|inset(?:-[a-z-]+)?|top|right|bottom|left|z-index|outline(?:-[a-z-]+)?|overflow-wrap|text-(?:align|decoration(?:-[a-z-]+)?|indent|shadow|transform|underline-offset|wrap)|vertical-align|white-space|word-(?:break|spacing|wrap)|writing-mode|float|clear|aspect-ratio|table-layout|caption-side|empty-cells|border-collapse|border-spacing)$/u;
const themeVariable =
  /^--(?:text|muted|accent|border|surface|surface-muted|surface-inset)$/u;

function safeValue(value: string): boolean {
  // CSS escapes may change token boundaries; don't accept those in generated
  // styles. Image functions can carry quoted URLs without a url() wrapper.
  if (
    /[\\@]/u.test(value) ||
    /(?:url|src|image-set|image|cross-fade|element|paint|attr)\s*\(/iu.test(
      value,
    )
  )
    return false;
  for (const match of value.matchAll(/var\s*\(\s*([^,)]+)/giu))
    if (!themeVariable.test(match[1]!.trim())) return false;
  return true;
}

function safeDeclarations(style: CSSStyleDeclaration): string {
  return Array.from(style)
    .flatMap((property) => {
      const value = style.getPropertyValue(property);
      if (!visualProperty.test(property) || !safeValue(value)) return [];
      if (
        property === "position" &&
        !/^(?:static|relative|absolute)$/u.test(value)
      )
        return [];
      return [
        property +
          ":" +
          value +
          (style.getPropertyPriority(property) === "important"
            ? " !important"
            : "") +
          ";",
      ];
    })
    .join("");
}

function safeRules(rules: CSSRuleList): string {
  return Array.from(rules)
    .map((rule) => {
      if (rule instanceof CSSStyleRule) {
        // The shadow host is not the model's canvas.
        if (
          /:host\b|::(?:part|slotted)\b|:host-context\b|\\/iu.test(
            rule.selectorText,
          )
        )
          return "";
        const declarations = safeDeclarations(rule.style);
        return declarations === ""
          ? ""
          : rule.selectorText + "{" + declarations + "}";
      }
      if (rule instanceof CSSMediaRule) {
        const nested = safeRules(rule.cssRules);
        return nested.trim() === ""
          ? ""
          : "@media " + rule.conditionText + "{" + nested + "}";
      }
      if (
        typeof CSSSupportsRule !== "undefined" &&
        rule instanceof CSSSupportsRule
      ) {
        const nested = safeRules(rule.cssRules);
        return nested.trim() === ""
          ? ""
          : "@supports " + rule.conditionText + "{" + nested + "}";
      }
      // No @import, @font-face, @keyframes, external definitions or unparsed rules.
      return "";
    })
    .join("\n");
}

function safeStyleSheet(source: string): string {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(source);
    return safeRules(sheet.cssRules);
  } catch {
    // Older WebViews may not implement constructable sheets; static HTML and
    // inline visual styles remain readable, rather than installing unchecked CSS.
    return "";
  }
}

const defaults = [
  ":host{display:block;min-width:0;color:var(--text);font:inherit;white-space:normal;overflow-wrap:anywhere}",
  "*,*::before,*::after{box-sizing:border-box}",
  ":where(img){max-width:100%;height:auto;vertical-align:middle;cursor:zoom-in}",
  ":where([data-story-planned-image]){font:inherit;color:inherit;background:transparent;border:1px dashed var(--border);padding:.6em;cursor:pointer;border-radius:.3em;max-width:100%;overflow-wrap:anywhere}",
  ":where(table){max-width:100%;border-collapse:collapse;table-layout:fixed}",
  ":where(pre){white-space:pre-wrap;overflow-wrap:anywhere}",
  ":where(figure){margin:0}",
  ":where(article,section,aside,div,table,p,header,footer){min-width:0;max-width:100%}",
  // The light-DOM paint/layout containment owns the hard boundary. These
  // fallback styles keep ordinary model-authored layouts responsive.
  "*{max-width:100%;overflow-wrap:anywhere}",
].join("\n");

/** Parse in an inert template before sanitizing so that the unapproved original
 * img/srcset or other resource loaders never enter an active document. */
function sanitizedStoryRichText(
  source: string,
  resolveImage: StoryImageResolver,
): {
  fragment: DocumentFragment;
  css: string;
  images: Map<HTMLElement, { asset: MediaAssetView; alt: string }>;
} {
  const template = document.createElement("template");
  template.innerHTML = source;
  const fragment =
    DOMPurify.sanitize(template.content, {
      ALLOWED_TAGS: tags,
      ALLOWED_ATTR: attributes,
      ALLOWED_URI_REGEXP: /^@[a-z][a-z0-9-]*$/u,
      ALLOW_DATA_ATTR: false,
      ALLOW_ARIA_ATTR: false,
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: [
        "script",
        "svg",
        "math",
        "iframe",
        "object",
        "embed",
        "template",
      ],
      FORBID_CONTENTS: [
        "script",
        "svg",
        "math",
        "iframe",
        "object",
        "embed",
        "template",
      ],
    }) ?? document.createDocumentFragment();
  const sheets: string[] = [];
  for (const element of fragment.querySelectorAll("style")) {
    sheets.push(safeStyleSheet(element.textContent ?? ""));
    element.remove();
  }
  for (const element of fragment.querySelectorAll<HTMLElement>("[style]")) {
    const sanitized = safeDeclarations(element.style);
    element.removeAttribute("style");
    if (sanitized !== "") element.setAttribute("style", sanitized);
  }
  const images = new Map<HTMLElement, { asset: MediaAssetView; alt: string }>();
  for (const image of fragment.querySelectorAll<HTMLImageElement>("img")) {
    const raw = image.getAttribute("src") ?? "";
    const matched = /^@([a-z][a-z0-9-]*)$/u.exec(raw);
    const asset = matched ? resolveImage(matched[1]!) : undefined;
    image.removeAttribute("src");
    // Only URLs produced by the owning world's typed MediaLibrary resolver.
    if (asset === undefined) {
      image.replaceWith(document.createTextNode(image.alt));
      continue;
    }
    if (asset.state === "planned") {
      const placeholder = document.createElement("button");
      placeholder.type = "button";
      placeholder.setAttribute("data-story-planned-image", asset.id);
      placeholder.textContent =
        uiText("生成图片") + (image.alt ? " · " + image.alt : "");
      // The already-sanitized visual class and inline style participate in
      // model-authored layout; the action itself is created by the host.
      for (const key of ["class", "id", "style"]) {
        const value = image.getAttribute(key);
        if (value !== null) placeholder.setAttribute(key, value);
      }
      images.set(placeholder, { asset, alt: image.alt });
      image.replaceWith(placeholder);
      continue;
    }
    // Import into the active shadow root only after replacing the source.
    image.setAttribute("src", asset.assetUrl);
    image.loading = "lazy";
    image.decoding = "async";
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-label", image.alt || uiText("图片"));
    images.set(image, { asset, alt: image.alt });
  }
  return { fragment, css: sheets.join("\n"), images };
}

export const StoryRichText = memo(function StoryRichText({
  source,
  resolveImage,
  onImage,
}: {
  source: string;
  resolveImage: StoryImageResolver;
  onImage: (asset: MediaAssetView, alt: string, opener: HTMLElement) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const { fragment, css, images } = sanitizedStoryRichText(
      source,
      resolveImage,
    );
    const generated = document.createElement("style");
    generated.textContent = css;
    const base = document.createElement("style");
    base.textContent = defaults;
    shadow.replaceChildren(generated, base, fragment);
    // Bind only host-created actions; no model-supplied handlers or navigation.
    function select(event: Event) {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const image = images.get(target);
      if (!image) return;
      if (event instanceof KeyboardEvent) {
        // Native buttons already turn Enter/Space into click; only the
        // selectable ready img (with button role) needs keyboard handling.
        if (
          target instanceof HTMLButtonElement ||
          (event.key !== "Enter" && event.key !== " ")
        )
          return;
      }
      event.preventDefault();
      onImage(image.asset, image.alt, target);
    }
    shadow.addEventListener("click", select);
    shadow.addEventListener("keydown", select);
    for (const image of images.keys())
      if (image instanceof HTMLImageElement)
        image.addEventListener(
          "error",
          () => image.replaceWith(document.createTextNode(image.alt)),
          { once: true },
        );
    return () => {
      shadow.removeEventListener("click", select);
      shadow.removeEventListener("keydown", select);
    };
  }, [source, resolveImage, onImage]);
  return (
    <div
      className={styles.richContainer}
      data-story-richtext=""
      aria-label={uiText("富文本")}
    >
      <div ref={host} />
    </div>
  );
});
