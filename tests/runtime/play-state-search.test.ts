import { expect, test } from "vitest";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";

test.each(["zh-CN", "en"] as const)(
  "state search preserves original text, counts and cursor in %s",
  (locale) => {
    const docs = new FileNativePlayDocuments({
      "state/box.yaml": `$document:
  id: thing.box
  ref: box
  title: 箱子
  summary: 物品
  aliases: []
标签: ＡＢＣ ＡＢＣ
`,
      "state/bad.yaml": "broken: [",
    });
    const zh = locale === "zh-CN";
    const search = (args: Record<string, unknown> = {}) =>
      docs.execute(
        {
          id: "s",
          name: "context_search",
          arguments: {
            source: "state",
            query: "ABC",
            caseSensitive: true,
            limit: 1,
            ...args,
          },
        },
        [],
        { locale },
      ).markdown;
    const first = search();
    expect(first).toContain(zh ? "# 字面搜索" : "# Literal search");
    expect(first).toContain(zh ? "NFKC，保留大小写" : "NFKC, case preserved");
    expect(first).toContain(zh ? "部分" : "partial");
    expect(first).toContain("@box");
    expect(first).toContain('"ＡＢＣ"');
    const cursor = first.split(zh ? "下一页游标：" : "Next-page cursor: ")[1];
    expect(cursor).toBeTruthy();
    expect(search({ cursor })).toContain("1..2 / 2");
    expect(search({ query: "abc" })).toContain(
      zh ? "不能证明" : "do not prove",
    );
    expect(search({ query: "abc", caseSensitive: false })).toContain(
      zh ? "NFKC，转为小写" : "NFKC, lowercased",
    );
    for (const args of [
      { query: "" },
      { limit: 51 },
      { within: "bad" },
      { within: "@missing" },
      { cursor: "bad" },
    ])
      expect(search(args)).toContain(
        zh ? "Runtime 参数错误" : "Runtime argument error",
      );
  },
);
