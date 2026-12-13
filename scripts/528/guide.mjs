import {
  orchestrationEditorSystem,
  orchestrationEditorSystemVersion,
} from "../../src/runtime/orchestration/EditorSystem.ts";
export function candidate(locale) {
  const full = orchestrationEditorSystem(locale);
  const chapters = full.split(/(?=^## \d+\.)/m);
  if (
    chapters.length !== 7 ||
    orchestrationEditorSystemVersion !== "orchestration-editor/v9"
  )
    throw Error("Unexpected guide");
  const application = chapters[2].indexOf("\n3. **") + 1;
  if (!application) throw Error("Missing draft rules");
  const pages = [2, 4, 5].map((i) => ({
    title: chapters[i].split("\n")[0],
    offset: full.indexOf(chapters[i]),
    limit: i === 2 ? application : chapters[i].length,
  }));
  const instructions =
    locale === "zh-CN"
      ? "无关联来源不查原文。涉及运行时序、编排原语或酒馆提取时先按对应范围读取指南。参考不授编辑权。"
      : "Never access unlinked sources. For runtime timing, arrangement primitives or Tavern extraction, read the relevant range first. References grant no edit rights.";
  return {
    pages,
    system: [
      chapters[0],
      chapters[1],
      chapters[2].slice(application),
      chapters[3],
      chapters[6],
      instructions,
      "orchestration_reference_read topic=runtime-guide " +
        orchestrationEditorSystemVersion,
      ...pages.map(
        ({ title, offset, limit }) =>
          title + " offset=" + offset + " limit=" + limit,
      ),
    ].join("\n"),
  };
}
