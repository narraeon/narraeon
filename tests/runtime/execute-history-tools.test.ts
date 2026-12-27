import { expect, test, vi } from "vitest";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";

const history = [
  { path: "message.genesis.narrator", contents: "开场白" },
  { path: "message.2.1.player", contents: "我踹开门。" },
  {
    path: "message.10.1.narrator",
    contents: "\n 门没有打开。那封信仍在里面。 \n",
  },
  { path: "message.10.2.narrator", contents: "他低声说：那封信藏在码头。" },
];
const documents = new FileNativePlayDocuments({});
const call = (name: string, args: unknown) =>
  documents.execute({ id: name, name, arguments: args }, history);

test("没有 Intl.Segmenter 时仍能从历史及世界状态返回中文原文", () => {
  const unavailable = vi
    .spyOn(Intl, "Segmenter")
    .mockImplementation(function () {
      throw new Error("Intl.Segmenter unavailable");
    });
  try {
    const world = new FileNativePlayDocuments({
      "state/bridge.yaml":
        "$document:\n  id: place.bridge\n  ref: bridge\n  title: 石桥\n  summary: 河边的石桥。\n  aliases: []\n线索: 青铜钥匙在桥上。\n",
    });
    const found = call("history_search", { queries: ["那封信"], limit: 1 });
    expect(found).toMatchObject({ ok: true });
    expect(found.markdown).toContain(history[3]!.contents);
    const cursor = /nextCursor: (\S+)/u.exec(found.markdown)![1];
    expect(call("history_search", { cursor }).markdown).toContain(
      history[2]!.contents,
    );
    expect(
      world.execute(
        {
          id: "state-search",
          name: "context_search",
          arguments: { source: "state", query: "青铜钥匙" },
        },
        history,
      ).markdown,
    ).toContain("线索: 青铜钥匙在桥上。");
  } finally {
    unavailable.mockRestore();
  }
});

test("生产历史搜索命中可直接读取完整前后文及相邻导航", () => {
  const found = call("history_search", { queries: ["那封信"], limit: 1 });
  expect(found.ok).toBe(true);
  expect(found.markdown).not.toContain("Order: newest_first");
  expect(found.markdown).toContain("position 4");
  const ref = /@history-message-[^\s]+/u.exec(found.markdown)?.[0];
  const read = call("history_read", { ref, before: 2 });
  expect(read.ok).toBe(true);
  expect(read.markdown).toContain(history[2]!.contents);
  expect(read.markdown).toContain(
    "earlier: @history-message-message.genesis.narrator",
  );
  expect(read.markdown.indexOf("我踹开门")).toBeLessThan(
    read.markdown.indexOf("门没有打开"),
  );
});

test("context-filtered search keeps timeline anchors and advances after reading between pages", () => {
  const messages = Array.from({ length: 6 }, (_, index) => ({
    path: `message.${index + 1}.1.narrator`,
    contents: `The bronze key appears at position ${index + 1}.`,
  }));
  const ref = (position: number) =>
    `@history-message-message.${position}.1.narrator`;
  const completeRefs = new Set([ref(1), ref(5)]);
  const execute = (name: string, args: unknown, id = "context-a") =>
    documents.execute({ id: name, name, arguments: args }, messages, {
      historySearchContext: { id, completeRefs },
    });
  const found = execute("history_search", {
    queries: ["bronze key"],
    after: ref(1),
    before: ref(6),
    limit: 1,
  });
  expect(found.markdown).toContain(
    "Search position range (boundaries excluded): 2..5",
  );
  expect(found.markdown).toContain("Total matching messages: 3");
  expect(found.markdown).toContain(ref(4));
  const cursor = /nextCursor: (\S+)/u.exec(found.markdown)?.[1];
  expect(execute("history_search", { cursor }, "context-b").ok).toBe(false);

  const read = execute("history_read", { ref: ref(4), before: 1 });
  expect(read.markdown).toContain(messages[2]!.contents);
  expect(read.markdown).toContain(messages[3]!.contents);
  completeRefs.add(ref(3));
  completeRefs.add(ref(4));
  const next = execute("history_search", { cursor });
  expect(next.markdown).toContain("Total matching messages: 1");
  expect(next.markdown).toContain("nextCursor: null");
  expect(next.markdown).toContain(ref(2));
  expect(execute("history_read", { ref: ref(2) }).markdown).toContain(
    messages[1]!.contents,
  );
});

test("旧历史工具保留排序与单词查询，旧 cursor 提示重新查询", () => {
  const list = call("history_list", { order: "newest_first", limit: 1 });
  expect(list.ok).toBe(true);
  expect(list.markdown).toContain("- @history-message-message.10.2.narrator,");
  const search = call("context_search", {
    source: "history",
    query: "那封信",
    limit: 1,
  });
  expect(search.ok).toBe(true);
  expect(search.markdown).toContain("Order: oldest_first");
  expect(search.markdown).toContain("position 3");
  expect(search.markdown).not.toContain("position 4");
  const cursor = /Next-page cursor: (\S+)/u.exec(search.markdown)![1];
  expect(
    call("context_search", {
      source: "history",
      query: "那封信",
      limit: 1,
      cursor,
    }).markdown,
  ).toContain("position 4");
  expect(
    call("history_read", { ref: "@history-message-message.10.1.narrator" })
      .markdown,
  ).toContain(history[2]!.contents);
  expect(
    call("history_list", { order: "newest_first", cursor: "old-offset-only" }),
  ).toMatchObject({ ok: false, failureKind: "protocol" });
  expect(
    call("history_list", { order: "newest_first", cursor: "old-offset-only" })
      .markdown,
  ).toContain("history_invalid_cursor");
});

test("生产新会话拒绝旧历史参数，世界作用域与 locale 进入实际执行", () => {
  const execute = (scope: string, name: string, args: unknown) =>
    documents.execute({ id: name, name, arguments: args }, history, {
      historyScope: scope,
      locale: "zh-CN",
      legacyHistoryTools: false,
    });
  const page = execute("world-a", "history_list", { limit: 1 });
  expect(page.markdown).toContain("位置 4");
  const cursor = /earlierCursor: (\S+)/u.exec(page.markdown)![1];
  expect(execute("world-b", "history_list", { cursor }).markdown).toContain(
    "history_invalid_cursor",
  );
  expect(execute("world-a", "history_search", { cursor }).markdown).toContain(
    "history_invalid_cursor",
  );
  expect(execute("world-a", "history_list", { order: "newest_first" }).ok).toBe(
    false,
  );
  expect(
    execute("world-a", "context_search", { source: "history", query: "信" }).ok,
  ).toBe(false);
  expect(
    execute("world-a", "context_read", {
      documents: ["@history-message-message.10.1.narrator"],
    }).ok,
  ).toBe(false);
});

test.each(["en", "zh-CN"] as const)(
  "旧历史搜索仍可读，旧 context_read 改由 history_read 导航：%s",
  (locale) => {
    const execute = (name: string, args: unknown) =>
      documents.execute({ id: name, name, arguments: args }, history, {
        locale,
        legacyHistoryTools: true,
      });
    const ref = "@history-message-message.10.1.narrator";
    expect(execute("context_read", { ref }).ok).toBe(false);
    expect(execute("context_read", { documents: [ref] }).ok).toBe(false);
    const read = execute("history_read", { ref });
    expect(read.ok).toBe(true);
    expect(read.markdown).toContain(history[2]!.contents);
    for (const neighbor of [
      "@history-message-message.2.1.player",
      "@history-message-message.10.2.narrator",
    ]) {
      expect(read.markdown).toContain(neighbor);
      expect(execute("history_read", { ref: neighbor }).ok).toBe(true);
    }
    const search = execute("context_search", {
      source: "history",
      query: "没有这个词",
    });
    expect(search.ok).toBe(true);
    expect(search.markdown).not.toContain("all");
    expect(search.markdown).toContain("query");
  },
);
