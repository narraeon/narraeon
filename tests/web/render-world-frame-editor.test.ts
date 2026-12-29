// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useState } from "react";
import { parse } from "yaml";
import { afterEach, describe, expect, test, vi, type Mock } from "vitest";

import type { ContentTreeFile } from "../../src/protocol/v1.ts";
import { WorldFrameEditor } from "../../src/web/WorldFrameEditor.tsx";
import { setWebLocale } from "../../src/web/i18n.ts";

afterEach(() => {
  cleanup();
  setWebLocale("zh-CN");
});

test("English material names agree between the slot picker and the cards", () => {
  setWebLocale("en");
  render(
    createElement(FrameHarness, {
      initialContents: frame(),
      files: files(),
      onContentsChange: vi.fn(),
      onSave: vi.fn(),
    }),
  );

  expect(
    screen.getByRole("option", { name: /^Bounded catalog/u }),
  ).toBeTruthy();
  expect(screen.getByText("Bounded catalog", { exact: true })).toBeTruthy();
  expect(
    screen.getByText("Additional materials", { exact: true }),
  ).toBeTruthy();

  expect(
    screen.getByRole("option", { name: /^Explicit reference targets/u }),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Add material type"), {
    target: { value: "reference_targets" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add material slot" }));
  expect(
    screen.getByText("Explicit reference targets", { exact: true }),
  ).toBeTruthy();
});

describe("世界提示框架可视化编辑器", () => {
  test("表单改值、增删和调序保留框架文件头、行尾与未编辑节点", () => {
    const changed = vi.fn<(contents: string) => void>();
    const original = `# 框架文件头
format: narraeon.world-frame/v1
bindings: { currentSituation: 'situation.current' } # 情境备注
instructions:
  # 指令列表备注
  - markdown: 'blocks/style.md' # 文风路径
    turnGuide: '原文' # 尾部备注
  # 维护前置备注
  - { markdown: "blocks/state.md" } # 维护备注
context:
  - slot: { kind: current_situation }
  # 目录备注
  - slot: { kind: catalog, directory: 'characters', maxEntries: 24 } # 插槽备注
  - slot: { kind: additional_materials }
maintenance:
  documents: { '@character-alex': 2500 } # 建议体积备注
`;
    render(
      createElement(FrameHarness, {
        initialContents: original,
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    fireEvent.change(screen.getByLabelText("尾部提示 World Style"), {
      target: { value: "新提示" },
    });
    const source = () => changed.mock.lastCall?.[0];
    expect(source()).toContain("# 框架文件头\n");
    expect(source()).toContain(
      "bindings: { currentSituation: '@current-situation' } # 情境备注",
    );
    expect(source()).toContain("turnGuide: '新提示' # 尾部备注");

    fireEvent.click(screen.getByRole("button", { name: "下移 World Style" }));
    expect(source()).toMatch(
      /# 指令列表备注\n {2}# 维护前置备注\n {2}- \{ markdown: "blocks\/state\.md" \} # 维护备注\n {2}- markdown: 'blocks\/style\.md' # 文风路径/u,
    );
    fireEvent.click(screen.getByRole("button", { name: "加入独立尾部行" }));
    fireEvent.click(
      screen.getByRole("button", { name: "移除指令 独立尾部行" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "上移材料 2" }));
    fireEvent.change(screen.getByLabelText("最多目录项 1"), {
      target: { value: "12" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新增材料插槽" }));
    fireEvent.click(screen.getByRole("button", { name: "移除材料 3" }));
    expect(source()).toMatch(
      /# 目录备注\n {2}- slot: \{ kind: catalog, directory: 'characters', maxEntries: 12 \} # 插槽备注\n {2}- slot: \{ kind: current_situation \}/u,
    );
    expect(source()).toContain(
      "documents: { '@character-alex': 2500 } # 建议体积备注",
    );
    expect(latestFrame(changed).instructions).toHaveLength(2);
    expect(latestFrame(changed).context).toHaveLength(3);
  });

  test("建议体积保持材料身份，调序不丢失设置，清空可取消建议", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: frame(),
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );
    fireEvent.change(
      screen.getAllByLabelText("建议体积（UTF-8 字节，可留空）")[0]!,
      { target: { value: "1024" } },
    );
    const identity = latestFrame(changed).context[0]?.slot.id;
    expect(identity).toEqual(expect.stringMatching(/^slot-/u));
    fireEvent.click(screen.getByRole("button", { name: "下移材料 1" }));
    expect(latestFrame(changed).context[1]?.slot).toMatchObject({
      id: identity,
      advisoryBytes: 1024,
    });
    fireEvent.change(
      screen.getAllByLabelText("建议体积（UTF-8 字节，可留空）")[1]!,
      { target: { value: "" } },
    );
    expect(latestFrame(changed).context[1]?.slot).toMatchObject({
      id: identity,
    });
    expect(latestFrame(changed).context[1]?.slot.advisoryBytes).toBeUndefined();
  });

  test("新增最近叙事插槽并调整条数，YAML 里落成 history slot", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: frame(),
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    fireEvent.change(screen.getByLabelText("新增材料类型"), {
      target: { value: "history" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新增材料插槽" }));

    const added = latestFrame(changed).context.at(-2)?.slot;
    expect(added).toEqual({ kind: "history", recent: 2 });

    // The count is editable, and history does not accept a required field.
    fireEvent.change(screen.getByLabelText("带上最近几条 3"), {
      target: { value: "5" },
    });
    expect(latestFrame(changed).context.at(-2)?.slot).toEqual({
      kind: "history",
      recent: 5,
    });
    expect(screen.queryByLabelText("缺失时阻止请求 3")).toBeNull();
  });

  test("编辑当前情境绑定、指令顺序与确定性材料插槽", () => {
    const changed = vi.fn<(contents: string) => void>();
    const onSave = vi.fn();
    render(
      createElement(FrameHarness, {
        initialContents: frame(),
        files: files(),
        onContentsChange: changed,
        onSave,
      }),
    );

    expect(screen.getByRole("heading", { name: "世界提示框架" })).toBeTruthy();
    const help = screen.getByText("编译角色与排序").closest("details");
    expect(help?.hasAttribute("open")).toBe(false);
    expect(help?.textContent).toContain("author_instruction");
    expect(help?.textContent).toContain("world_context");
    // This fixture stores an id in the frame. The editor must resolve it to a
    // document so saving does not lose the binding, then write a visible @reference.
    expect(screen.getByLabelText<HTMLSelectElement>("当前情境文档").value).toBe(
      "@current-situation",
    );

    fireEvent.change(screen.getByLabelText("当前情境文档"), {
      target: { value: "@situation-alternate" },
    });
    expect(latestFrame(changed).bindings.currentSituation).toBe(
      "@situation-alternate",
    );

    fireEvent.click(screen.getByRole("button", { name: "下移 World Style" }));
    expect(
      latestFrame(changed).instructions.map(({ markdown }) => markdown),
    ).toEqual(["blocks/state.md", "blocks/style.md"]);

    const directory = screen.getByLabelText<HTMLSelectElement>("目录 2");
    expect(directory.tagName).toBe("SELECT");
    expect(Array.from(directory.options, ({ text }) => text)).toContain(
      "world/locations/ — 1 份文档",
    );
    fireEvent.change(directory, { target: { value: "locations" } });
    expect(latestFrame(changed).context[1]?.slot.directory).toBe("locations");

    fireEvent.change(screen.getByLabelText("最多目录项 2"), {
      target: { value: "12" },
    });
    expect(latestFrame(changed).context[1]?.slot.maxEntries).toBe(12);

    fireEvent.click(screen.getByRole("button", { name: "新增材料插槽" }));
    fireEvent.change(screen.getByLabelText("文档 3"), {
      target: { value: "@character-alex" },
    });
    fireEvent.click(screen.getByLabelText("缺失时阻止请求 3"));
    const added = latestFrame(changed).context[2]?.slot;
    expect(added).toMatchObject({
      kind: "document",
      document: "@character-alex",
      required: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "下移材料 1" }));
    expect(latestFrame(changed).context.map(({ slot }) => slot.kind)).toEqual([
      "catalog",
      "current_situation",
      "document",
      "additional_materials",
    ]);

    fireEvent.keyDown(screen.getByLabelText("当前情境文档"), {
      key: "s",
      ctrlKey: true,
    });
    expect(onSave).toHaveBeenCalledOnce();
  });

  test("目录与显式引用来源只从内容包中的实际关联目标选择", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: frame(),
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    fireEvent.change(screen.getByLabelText("新增材料类型"), {
      target: { value: "reference_targets" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新增材料插槽" }));

    const source = screen.getByLabelText<HTMLSelectElement>("来源 YAML 文件 3");
    const sourceOptions = Array.from(source.options, ({ text }) => text);
    expect(sourceOptions).toContain(
      "world/characters/alex.yaml — Alex · @character-alex",
    );
    expect(sourceOptions.join("\n")).not.toContain("world/rules/lore.md");

    const locator = screen.getByLabelText<HTMLSelectElement>(
      "从 YAML 哪个字段读取 $ref（插槽 3）",
    );
    const locatorOptions = Array.from(locator.options, ({ text }) => text);
    expect(locator.value).toBe(JSON.stringify(["人物"]));
    expect(locatorOptions).toContain("人物 — 列表 · 2 个 $ref");
    expect(locatorOptions).toContain("场景 › 地点 — 对象 · 1 个 $ref");
    expect(locatorOptions).toContain("备注 — 对象 · 当前无 $ref");

    fireEvent.change(locator, {
      target: { value: JSON.stringify(["场景", "地点"]) },
    });
    expect(latestFrame(changed).context[2]?.slot.from).toEqual({
      document: "@current-situation",
      locator: { yaml: ["场景", "地点"] },
    });

    fireEvent.change(source, { target: { value: "@character-alex" } });
    expect(latestFrame(changed).context[2]?.slot.from).toEqual({
      document: "@character-alex",
      locator: { yaml: [] },
    });
    expect(
      screen.getByText(
        "实际关联 world/characters/alex.yaml；frame.yaml 保存 @短引用：@character-alex",
      ),
    ).toBeTruthy();
  });

  test("节点槽保留旧路径以便修复，候选包含可持久定位的真实路径", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: frame().replace(
          "  - slot: { kind: additional_materials }",
          "  - slot: { kind: node, document: character.alex, locator: { yaml: [lost] } }\n  - slot: { kind: additional_materials }",
        ),
        files: files().map((file) =>
          file.path === "world/characters/alex.yaml"
            ? {
                ...file,
                contents:
                  file.contents +
                  "状态:\n  天气: 小雨\n  人物: [甲, 乙]\n  '0': 映射键\n引用: { $ref: missing.document }\n",
              }
            : file,
        ),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    const node =
      screen.getByLabelText<HTMLSelectElement>("选择 YAML 节点（插槽 3）");
    expect(screen.getByLabelText<HTMLSelectElement>("文档 3").value).toBe(
      "@character-alex",
    );
    expect(node.selectedOptions[0]?.text).toBe("lost");
    expect(node.getAttribute("aria-invalid")).toBe("true");
    expect(changed).not.toHaveBeenCalled();
    const options = Array.from(node.options, ({ text }) => text);
    expect(options).toContain("状态 › 天气 · 小雨");
    expect(options).toContain("状态 › 人物");
    expect(options).toContain("状态 › 0 · 映射键");
    expect(options.join("\n")).not.toMatch(/\$document|人物 ›|引用/u);

    const path = JSON.stringify({ yaml: ["状态", "天气"] });
    fireEvent.change(node, { target: { value: path } });
    expect(node.value).toBe(path);
    expect(node.hasAttribute("aria-invalid")).toBe(false);
    expect(latestFrame(changed).context[2]?.slot).toEqual({
      kind: "node",
      document: "@character-alex",
      locator: { yaml: ["状态", "天气"] },
    });
  });

  test("修订节点槽显示重复标题和重复文档的失效选择", () => {
    const changed = vi.fn<(contents: string) => void>();
    const revisions = [
      ...files(),
      {
        path: "world/characters/another-alex.yaml",
        contents: document("character.alex", "Duplicate"),
      },
    ].map((file) => ({
      ...file,
      path: file.path.replace(/^world\//u, "state/"),
      contents:
        file.path === "world/rules/lore.md"
          ? file.contents + "\n## 重复\n甲\n\n## 重复\n乙\n\n## 可用\n正文。\n"
          : file.contents,
    }));
    render(
      createElement(FrameHarness, {
        initialContents: frame().replace(
          "  - slot: { kind: additional_materials }",
          [
            '  - slot: { kind: node, document: "@rule-lore", locator: { markdown: [重复] } }',
            '  - slot: { kind: node, document: "@character-alex", locator: { yaml: [值] } }',
            "  - slot: { kind: additional_materials }",
          ].join("\n"),
        ),
        files: revisions,
        layout: "world_revision",
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    const headings = screen.getByLabelText<HTMLSelectElement>(
      "选择 Markdown 标题（插槽 3）",
    );
    expect(headings.selectedOptions[0]?.text).toBe("重复");
    expect(headings.selectedOptions[0]?.disabled).toBe(true);
    expect(Array.from(headings.options, ({ text }) => text)).toEqual([
      "选择一个节点",
      "重复",
      "可用",
    ]);
    const ambiguousDocument =
      screen.getByLabelText<HTMLSelectElement>("文档 4");
    expect(ambiguousDocument.selectedOptions[0]?.text).toContain(
      "@character-alex（当前未解析）",
    );
    expect(
      screen.getByLabelText<HTMLSelectElement>("选择 YAML 节点（插槽 4）")
        .disabled,
    ).toBe(true);
    fireEvent.change(headings, {
      target: { value: JSON.stringify({ markdown: ["可用"] }) },
    });
    expect(latestFrame(changed).context[2]?.slot.locator).toEqual({
      markdown: ["可用"],
    });
    expect(latestFrame(changed).context[3]?.slot.locator).toEqual({
      yaml: ["值"],
    });
  });

  // Legacy ids must stay readable and switch to author-visible short refs.
  test("保存时把可解析的 id 一并规范化为 @短引用，无法解析的原样保留", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/style.md
  - markdown: blocks/state.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: document, document: character.alex }
  - slot: { kind: document, document: doc.deadbeef }
  - slot: { kind: additional_materials }
`,
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );

    // Only instruction order changes; document fields remain untouched.
    fireEvent.click(screen.getByRole("button", { name: "下移 World Style" }));

    const saved = latestFrame(changed);
    expect(saved.bindings.currentSituation).toBe("@current-situation");
    expect(saved.context[1]?.slot.document).toBe("@character-alex");
    expect(saved.context[2]?.slot.document).toBe("doc.deadbeef");
  });

  test("YAML 损坏时只开放原文修复，不用推断结果冒充可视化", () => {
    const onChange = vi.fn();
    render(
      createElement(WorldFrameEditor, {
        contents: "format: [",
        files: files(),
        dirty: true,
        onChange,
        onSave: vi.fn(),
      }),
    );

    expect(screen.getByText("当前 YAML 暂时无法可视化")).toBeTruthy();
    expect(screen.queryByLabelText("当前情境文档")).toBeNull();
    const source = screen.getByLabelText("编辑 control/frame.yaml");
    fireEvent.change(source, {
      target: { value: "format: narraeon.world-frame/v1\n" },
    });
    expect(onChange).toHaveBeenCalledWith("format: narraeon.world-frame/v1\n");
  });
});

function FrameHarness({
  initialContents,
  files,
  layout,
  onContentsChange,
  onSave,
}: {
  initialContents: string;
  files: ContentTreeFile[];
  layout?: "content_package" | "world_revision";
  onContentsChange: (contents: string) => void;
  onSave: () => void;
}): React.JSX.Element {
  const [contents, setContents] = useState(initialContents);
  const [dirty, setDirty] = useState(false);
  return createElement(WorldFrameEditor, {
    contents,
    files,
    layout: layout ?? "content_package",
    dirty,
    onChange: (next) => {
      setContents(next);
      setDirty(true);
      onContentsChange(next);
    },
    onSave,
  });
}

interface ParsedFrameFixture {
  bindings: { currentSituation: string };
  instructions: { markdown?: string; turnGuide?: string }[];
  context: { slot: Record<string, unknown> }[];
}

function latestFrame(
  changed: Mock<(contents: string) => void>,
): ParsedFrameFixture {
  const yaml = changed.mock.lastCall?.[0];
  if (typeof yaml !== "string")
    throw new Error("The test did not receive frame YAML");
  return parse(yaml) as ParsedFrameFixture;
}

function frame(): string {
  return `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/style.md
  - markdown: blocks/state.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: catalog, directory: characters, maxEntries: 24 }
  - slot: { kind: additional_materials }
`;
}

function files(): ContentTreeFile[] {
  return [
    {
      path: "world/current-situation.yaml",
      contents: referencedDocument(),
    },
    {
      path: "world/alternate-situation.yaml",
      contents: document("situation.alternate", "备用情境"),
    },
    {
      path: "world/characters/alex.yaml",
      contents: document("character.alex", "Alex"),
    },
    {
      path: "world/locations/dorm.yaml",
      contents: document("location.dorm", "宿舍"),
    },
    {
      path: "world/rules/lore.md",
      contents: markdownDocument("rule.lore", "世界规则"),
    },
    {
      path: "control/blocks/style.md",
      contents: "# World Style\n\nRestrained and specific.\n",
    },
    {
      path: "control/blocks/state.md",
      contents:
        "# State Maintenance\n\nWrite durable facts back to their natural owner.\n",
    },
  ];
}

function document(id: string, title: string): string {
  return `$document:
  id: ${id}
  ref: ${id.replaceAll(".", "-")}
  title: ${title}
  summary: ${title}文档。
  aliases: []
值: 示例
`;
}

function referencedDocument(): string {
  return `$document:
  id: situation.current
  ref: current-situation
  title: 当前情境
  summary: 当前情境文档。
  aliases: []
人物:
  - $ref: character.alex
  - $ref: character.jordan
场景:
  地点:
    $ref: location.dorm
备注: {}
`;
}

function markdownDocument(id: string, title: string): string {
  return `---
$document:
  id: ${id}
  ref: ${id.replaceAll(".", "-")}
  title: ${title}
  summary: ${title}文档。
  aliases: []
---

# ${title}

示例正文。
`;
}

describe("世界 frame 的尾部提示", () => {
  test("每条指令可附一行尾部提示，独立尾部行不依赖 Markdown 块", () => {
    const changed = vi.fn<(contents: string) => void>();
    render(
      createElement(FrameHarness, {
        initialContents: frame(),
        files: files(),
        onContentsChange: changed,
        onSave: vi.fn(),
      }),
    );
    fireEvent.change(screen.getByLabelText("尾部提示 World Style"), {
      target: { value: "宿舍里 Alex 不会先开口。" },
    });
    expect(latestFrame(changed).instructions).toEqual([
      { markdown: "blocks/style.md", turnGuide: "宿舍里 Alex 不会先开口。" },
      { markdown: "blocks/state.md" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "加入独立尾部行" }));
    expect(latestFrame(changed).instructions.at(-1)).toEqual({ turnGuide: "" });
    fireEvent.change(screen.getByLabelText("尾部提示 独立尾部行"), {
      target: { value: "走廊的灯一直亮着。" },
    });
    expect(latestFrame(changed).instructions.at(-1)).toEqual({
      turnGuide: "走廊的灯一直亮着。",
    });
    // Clearing a block row drops its line; a tail-only row keeps an empty
    // line so the entry stays well-formed.
    fireEvent.change(screen.getByLabelText("尾部提示 World Style"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("尾部提示 独立尾部行"), {
      target: { value: "" },
    });
    expect(latestFrame(changed).instructions).toEqual([
      { markdown: "blocks/style.md" },
      { markdown: "blocks/state.md" },
      { turnGuide: "" },
    ]);
  });
});

test("展开直接引用只出现在三种来源项，勾选与取消精确保存 slot 标记", () => {
  const changed = vi.fn<(contents: string) => void>();
  render(
    createElement(FrameHarness, {
      initialContents:
        frame() +
        '  - slot: { kind: document, document: "@alex" }\n  - slot: { kind: node, document: "@alex", locator: { yaml: [] } }\n',
      files: files(),
      onContentsChange: changed,
      onSave: vi.fn(),
    }),
  );
  expect(screen.getAllByLabelText(/^展开直接引用 /u)).toHaveLength(3);
  for (const ordinal of [1, 4, 5]) {
    fireEvent.click(screen.getByLabelText(`展开直接引用 ${ordinal}`));
    expect(
      latestFrame(changed).context[ordinal - 1]?.slot.expandReferences,
    ).toBe(true);
    fireEvent.click(screen.getByLabelText(`展开直接引用 ${ordinal}`));
    expect(latestFrame(changed).context[ordinal - 1]?.slot).not.toHaveProperty(
      "expandReferences",
    );
  }
});
