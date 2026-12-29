import type { AppLocale } from "../protocol/appPreferences.ts";

/** Rendering is an actual response capability, independent of narrative skin. */
export function storyVisualGuidance(locale: AppLocale): string {
  const fence = String.fromCharCode(96).repeat(3);
  return (
    locale === "zh-CN"
      ? [
          "## 正文中的独立视觉段落",
          "按叙事需要自然使用，前后各留一个空行，不必每轮都配图。图片目录描述的是素材，不是已成立的世界事实；选择符合当前镜头、已披露信息和当时场面的素材。",
          "- 单图：![图注](@img-ref) 会在段落间直接显示所引用的图片；用已提供图片目录中的实际 @ref，不写外部地址。例如（目录确有该素材时）：",
          "",
          "![晨雾中的旅店](@img-inn-dawn)",
          "",
          '- 富文本：独立 richtext 围栏中的 HTML/CSS 直接排版在正文内，可以完全没有图片（如信件、公告、表格），亦可用 <img src="@实际图片引用" alt="图注">。使用简单的静态 HTML 和局部样式。例如：',
          "",
          fence + "richtext",
          '<section style="padding: 1rem; border: 1px solid currentColor"><h3>告示</h3><p>市集今日照常开放。</p></section>',
          fence,
          "",
          "- 生图提议：独立 image-proposal 围栏内写画面描述，可选第一行 aspect: 3:2。界面将它显示为可展开的操作小条，玩家确认后才生成，并非此刻已有图片或实际发生的事。例如：",
          "",
          fence + "image-proposal",
          "aspect: 3:2",
          "清晨的石桥、淡雾与初亮的店铺，远景宽构图。",
          fence,
        ]
      : [
          "## Independent visual story paragraphs",
          "Use these naturally when the scene benefits, with a blank line before and after; no image is required each turn. Image catalog descriptions describe assets, not settled world facts. Choose visuals consistent with the viewpoint, disclosed knowledge and scene at the time.",
          "- Image: ![caption](@image-ref) displays the referenced picture between paragraphs. Use an actual @ref from the supplied image catalog, not an external address. Example (if that asset is listed):",
          "",
          "![Inn in morning mist](@img-inn-dawn)",
          "",
          '- Rich text: HTML/CSS inside a standalone richtext fence renders directly in the story, with or without images (letters, notices, tables). To include a picture, use <img src="@actual-image-ref" alt="caption">. Use static HTML and local styling. Example:',
          "",
          fence + "richtext",
          '<section style="padding: 1rem; border: 1px solid currentColor"><h3>Notice</h3><p>The market is open today.</p></section>',
          fence,
          "",
          "- Image proposal: a standalone image-proposal fence holds a visual description, optionally starting with aspect: 3:2. It displays a collapsible action strip; the player chooses whether to generate an image. It is not an existing image or a new world event. Example:",
          "",
          fence + "image-proposal",
          "aspect: 3:2",
          "Early morning stone bridge, pale mist and shops just lighting up, wide view.",
          fence,
        ]
  ).join("\n");
}
