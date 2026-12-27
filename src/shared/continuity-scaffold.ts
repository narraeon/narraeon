import type { AppLocale } from "../protocol/appPreferences.ts";
import type { ContentTreeFile } from "../protocol/v1.ts";

/** Ordinary author-owned documents; no runtime schema or migration is implied. */
export function withContinuityScaffold(
  files: readonly ContentTreeFile[],
  locale: AppLocale,
): ContentTreeFile[] {
  const zh = locale === "zh-CN";
  const documents = [
    [
      "important-events",
      "continuity.events",
      zh ? "重要事件" : "Important events",
      zh
        ? "按事件稳定键保存需要共同追溯的往事。"
        : "Shared past accounts indexed by stable event keys.",
      zh ? "事件" : "events",
    ],
    [
      "relationships",
      "continuity.relationships",
      zh ? "人物关系" : "Relationships",
      zh
        ? "按人物稳定键保存各人对彼此的信任、立场、义务、边界及依据（单向分开记录）。"
        : "One-way trust, stance, obligations, boundaries, and reasons indexed by stable person keys.",
      zh ? "人物" : "people",
    ],
    [
      "pending-matters",
      "continuity.pending",
      zh ? "未了事项" : "Pending matters",
      zh
        ? "仍有效且影响后续选择的承诺、约定和未决事项。"
        : "Active promises, arrangements, and unresolved matters affecting future choices.",
      zh ? "未了事项" : "pending",
    ],
  ];
  const guidance = zh
    ? `\n## 连续性文档与保存位置\n\n持续变化需要保存时，写回对应主体文档。眼前局面记在 \`@current-situation\`。\`@pending-matters\` 的“未了事项”只留有效的承诺、约定和未决事项。移出已兑现、撤销或失效的条目。\n\n共同往事按稳定事件键记入 \`@important-events\` 的“事件”。关系按稳定人物键记入 \`@relationships\` 的“人物”，分方向记录信任、立场、义务、边界及依据。已有独立事件或关系记录时沿用并引用。\n\n按需读取已有条目，如 \`context_read({documents: ["@relationships#/人物/人物键"]})\` 或 \`context_read({documents: ["@important-events#/事件/事件键"]})\`。新增键前须已读取父节点。\n\n人物文档的“认知”段只记影响该人物行动的内容，包括所知、猜测或误解、依据与未知。\n`
    : `\n## Continuity documents and save locations\n\nWhen a lasting change needs to be saved, update its owning document. Keep the immediate scene in @current-situation. In @pending-matters, the pending mapping holds only active promises, arrangements and unresolved matters. Remove fulfilled, withdrawn or invalidated entries.\n\nIndex shared history by stable event keys under events in @important-events. In @relationships, use stable person keys under people. Record trust, stance, obligations, boundaries and reasons separately for each direction. Reuse and reference existing independent event or relationship records.\n\nRead entries as needed, e.g. context_read({documents: ["@relationships#/people/person-key"]}) or context_read({documents: ["@important-events#/events/event-key"]}). Before adding keys, ensure the parent node has been read.\n\nA character document's Knowledge section records only what affects that character's actions, including knowledge, guesses or misunderstandings, evidence and unknowns.\n`;
  return [
    ...files.map((file) => {
      if (file.path === "control/blocks/world.md")
        return { ...file, contents: file.contents + guidance };
      return { ...file };
    }),
    ...documents.map(([name, id, title, summary, key]): ContentTreeFile => ({
      path: `world/continuity/${name}.yaml`,
      contents: `$document:\n  id: ${id}\n  ref: ${name}\n  title: ${title}\n  summary: ${summary}\n  aliases: []\n${key}: {}\n`,
    })),
  ];
}
