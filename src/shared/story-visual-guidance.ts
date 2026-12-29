import type { AppLocale } from "../protocol/appPreferences.ts";

/** Rendering is an actual response capability, independent of narrative skin. */
export function storyVisualGuidance(locale: AppLocale): string {
  const fence = String.fromCharCode(96).repeat(3);
  return (
    locale === "zh-CN"
      ? [
          "## 正文中的独立视觉段落",
          "按叙事需要自然使用，前后各留一个空行，不必每轮都配图。图片目录描述的是素材，不是已成立的世界事实；选择符合当前镜头、已披露信息和当时场面的素材。",
          "- 单图：![图注](@img-ref) 在段落间直接显示图片。图库中已有图片和未成图的占位均可用实际 @ref 引用；占位显示操作入口，玩家可选择生成或上传，成图后所有引用自动显示同一张图。例如：",
          "",
          "![晨雾中的旅店](@img-inn-dawn)",
          "",
          "- 要配新图，先通过 media_propose 登记素材，再用实际返回的 @ref。登记只创建占位，不会派发生图，不写外部地址。",
          '- 富文本：独立 richtext 围栏中的 HTML/CSS 直接排版在正文内，可以完全没有图片（如信件、公告、表格），亦可用 <img src="@实际图片引用" alt="图注"> 显示同样的图片或占位。使用简单的静态 HTML 和局部样式。例如：',
          "",
          fence + "richtext",
          '<section style="padding: 1rem; border: 1px solid currentColor"><h3>告示</h3><p>市集今日照常开放。</p></section>',
          fence,
        ]
      : [
          "## Independent visual story paragraphs",
          "Use these naturally when the scene benefits, with a blank line before and after; no image is required each turn. Catalog descriptions describe assets, not settled world facts. Choose visuals consistent with the viewpoint, disclosed knowledge and scene at the time.",
          "- Image: ![caption](@image-ref) displays a picture between paragraphs. Both ready and planned images can be referenced by their actual catalog @ref. A planned image shows an action to generate or upload; once filled, every reference displays the same image. Example:",
          "",
          "![Inn in morning mist](@img-inn-dawn)",
          "",
          "- For a new picture, register an asset with media_propose first, then use the returned @ref. Registration only creates a placeholder, never runs image generation. Do not use external addresses.",
          '- Rich text: HTML/CSS inside a standalone richtext fence renders directly in the story, with or without images (letters, notices, tables). Use <img src="@actual-image-ref" alt="caption"> to display the same ready or planned image. Use static HTML and local styling. Example:',
          "",
          fence + "richtext",
          '<section style="padding: 1rem; border: 1px solid currentColor"><h3>Notice</h3><p>The market is open today.</p></section>',
          fence,
        ]
  ).join("\n");
}
