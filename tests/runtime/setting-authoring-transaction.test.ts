import { expect, test } from "vitest";

import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import {
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  FileNativePromptCompiler,
  type PromptPreview,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  SettingAuthoringTransaction,
  settingImprovementRuntimeContract,
  settingImprovementToolDefinitions,
} from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { WorldRevisionAuthoringTransaction } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";
import type { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";

const preview = {
  compilation: { coverage: [], logicalMessages: [] },
  leakage: { status: "clean", checkedFields: [] },
} as unknown as PromptPreview;

test("设定完善契约描述显式上下文和直接当前树工具行为", () => {
  expect(
    settingImprovementToolDefinitions("zh-CN", fictionGameplay).map(
      ({ name }) => name,
    ),
  ).toEqual([
    "setting_list",
    "setting_search",
    "setting_read",
    "setting_create",
    "setting_write_file",
    "setting_patch",
    "setting_move",
    "setting_delete",
    "media_propose",
    "setting_suggest_title",
  ]);
  const patch = settingImprovementToolDefinitions(
    "zh-CN",
    fictionGameplay,
  ).find(({ name }) => name === "setting_patch");
  const read = settingImprovementToolDefinitions("zh-CN", fictionGameplay).find(
    ({ name }) => name === "setting_read",
  );
  const create = settingImprovementToolDefinitions(
    "zh-CN",
    fictionGameplay,
  ).find(({ name }) => name === "setting_create");
  const readSchema = read?.inputSchema as {
    properties?: Record<string, unknown>;
  };
  const createSchema = create?.inputSchema as {
    properties?: {
      documents?: {
        items?: { properties?: { body?: { maxLength?: number } } };
      };
    };
  };
  expect(Object.keys(readSchema.properties ?? {})).toEqual(["documents"]);
  expect(
    createSchema.properties?.documents?.items?.properties?.body?.maxLength,
  ).toBeUndefined();
  expect(patch?.description).toContain("remove");
  expect(patch?.description).toContain("数组下标");
  const patchSchema = (
    patch?.inputSchema as {
      properties: {
        documents: { items: { properties: { edits: { items: object } } } };
      };
    }
  ).properties.documents.items.properties.edits.items as {
    properties?: {
      op?: { enum?: string[] };
      locator?: { items?: { type?: string[] } };
    };
  };
  expect(patchSchema.properties?.op?.enum).toContain("remove");
  expect(patchSchema.properties?.op?.enum).toEqual(
    expect.arrayContaining([
      "add_section",
      "replace_section",
      "rename_section",
      "remove_section",
    ]),
  );
  expect(patchSchema.properties?.locator?.items?.type).toEqual([
    "string",
    "integer",
  ]);
  const contract = settingImprovementRuntimeContract("zh-CN", fictionGameplay);
  expect(contract).toContain("每条用户消息都追加到所选设定完善对话");
  expect(contract).toContain("显式选择“全新上下文”");
  expect(contract).toContain("不调用工具的完整响应");
  expect(contract).toContain("工具写入直接修改内容包当前树");
  expect(contract).toContain("发布后立即成为内容包权威");
  expect(contract).toContain("无需另一步确认");
  expect(contract).toContain("每个文档写工具调用独立结算");
  expect(contract).toContain("失败只在对应工具结果中返回");
  expect(contract).toContain("ref 由你提供");
  expect(contract).toContain('{ $ref: "@alex" }');
  expect(contract).not.toContain("$document.id");
  expect(contract).toContain("内容包在游玩中的生命周期");
  expect(contract).toContain("world/*");
  expect(contract).toContain("state_list");
  expect(contract).toContain("空状态目录");
  expect(contract).toContain("world_create 目标");
  expect(contract).toContain("全新游玩上下文由世界控制与当前世界状态编译");
  expect(contract).toContain("精确 selector");
  expect(contract).not.toMatch(/计划阶段|生成阶段|结束工具|preview 或 finish/u);

  const englishContract = settingImprovementRuntimeContract(
    "en",
    fictionGameplay,
  );
  expect(englishContract).toContain("remains available through state_list");
  expect(englishContract).not.toMatch(
    /planning phase|generation phase|finish tool|preview and finish tools/iu,
  );
});

test("the title tool records a receipt with no file diff and rejects invalid suggestions", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const before = transaction.files();
  const results = transaction.execute(
    [
      { title: "  Harbor Letters  " },
      { title: " " },
      { title: "Two\nLines" },
      { title: 123 },
      { title: "Harbor Letters", path: "opening.md" },
      { title: "✨".repeat(161) },
      { title: "\\u96fe\\u6e2f" },
    ].map((args, index) => ({
      id: `title-${index}`,
      name: "setting_suggest_title",
      arguments: args,
    })),
  );
  expect(results[0]).toMatchObject({ isError: false, changes: [] });
  expect(results[0]?.markdown).toContain("Title suggestion recorded");
  for (const result of results.slice(1))
    expect(result).toMatchObject({ isError: true, changes: [] });
  expect(transaction.files()).toEqual(before);
});

test("an ambiguous Markdown path requires a complete read before its diagnostic is visible", () => {
  const path = "world/rules/watch.md";
  const source = `---\n$document:\n  id: rules.watch\n  ref: watch\n  title: Rules\n  summary: Watch rules.\n  aliases: []\n---\n# Rules\n\n## Harbor\n\n### Watch\n\nFirst report.\n\n### Watch\n\nSecond report.\n`;
  const transaction = new SettingAuthoringTransaction({
    baseFiles: [
      ...minimalFileNativeContentScaffold("en"),
      { path, contents: source },
    ],
    locale: "en",
    preview: () => preview,
  });
  const remove = {
    id: "remove-watch",
    name: "setting_patch",
    arguments: {
      documents: [
        {
          target: path,
          edits: [{ op: "remove_section", locator: ["Harbor", "Watch"] }],
        },
      ],
    },
  };
  const [unreadAmbiguous, unreadMissing, read, ambiguous] = transaction.execute(
    [
      remove,
      {
        ...remove,
        id: "remove-missing",
        arguments: {
          documents: [
            {
              target: path,
              edits: [{ op: "remove_section", locator: ["Missing"] }],
            },
          ],
        },
      },
      { id: "read", name: "setting_read", arguments: { documents: [path] } },
      { ...remove, id: "remove-after-read" },
    ],
  );
  expect(unreadAmbiguous?.markdown).toContain("Read @watch completely");
  expect(unreadMissing?.markdown).toBe(unreadAmbiguous?.markdown);
  expect(read).toMatchObject({ isError: false });
  expect(ambiguous).toMatchObject({ isError: true, changes: [] });
  expect(ambiguous?.markdown).toContain("locator_ambiguous");
  expect(ambiguous?.markdown).toContain("Harbor > Watch");
  expect(ambiguous?.markdown).not.toContain("First report");
  expect(transaction.files().find((file) => file.path === path)?.contents).toBe(
    source,
  );
});

test.each([
  ["maximum astral length", "🗝".repeat(120), true],
  ["over maximum astral length", "🗝".repeat(121), false],
  ["surrounding whitespace", " Harbor", false],
  ["multiple lines", "Harbor\r\nWatch", false],
])(
  "setting_patch retains its rename_section title checks (%s)",
  (_case, title, valid) => {
    const path = "world/rules/harbor.md";
    const contents = [
      "---",
      "$document:",
      "  id: rules.harbor",
      "  ref: harbor",
      "  title: Rules",
      "  summary: Harbor rules.",
      "  aliases: []",
      "---",
      "# Rules",
      "",
      "## Watch",
      "",
      "First report.",
      "",
    ].join("\n");
    const transaction = new SettingAuthoringTransaction({
      baseFiles: [
        ...minimalFileNativeContentScaffold("en"),
        { path, contents },
      ],
      locale: "en",
      preview: () => preview,
    });
    const rename = {
      id: "rename-watch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: path,
            edits: [{ op: "rename_section", locator: ["Watch"], title }],
          },
        ],
      },
    };
    const [denied, read, result] = transaction.execute([
      rename,
      { id: "read", name: "setting_read", arguments: { documents: [path] } },
      { ...rename, id: "rename-after-read" },
    ]);
    expect(denied?.markdown).toContain("Read @harbor completely");
    expect(read).toMatchObject({ isError: false });
    expect(result).toMatchObject({ isError: !valid });
    if (!valid)
      expect(result?.markdown).toContain(
        "rename_section requires a valid new heading",
      );
    expect(
      transaction.files().find((file) => file.path === path)?.contents,
    ).toBe(valid ? contents.replace("## Watch", `## ${title}`) : contents);
  },
);

test("自动检查把改动文档在真实游玩提示中的覆盖方式返回给模型", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: productionPreview,
  });
  const results = transaction.execute([
    {
      id: "create-character",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/characters/alex.yaml",
            ref: "alex",
            title: "Alex",
            summary:
              "A courier whose current assignment can affect the opening scene.",
            aliases: [],
            body: "status: waiting at the gate\n",
          },
        ],
      },
    },
    {
      id: "create-lore",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/lore/old-oath.md",
            ref: "old-oath",
            title: "The old oath",
            summary:
              "Explains the promise that still constrains the two houses.",
            aliases: [],
            body: "# The old oath\n\nThe two houses may not draw steel inside the gate.\n",
          },
        ],
      },
    },
    {
      id: "create-unused-control",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "control/blocks/unused.md",
            contents:
              "# Unused world instruction\n\nThis block is not enabled.",
          },
        ],
      },
    },
  ]);

  expect(results.at(-1)?.markdown).toContain("Play-consumption coverage");
  expect(results.at(-1)?.markdown).toContain(
    "world/characters/alex.yaml — catalog summary only",
  );
  expect(results.at(-1)?.markdown).toContain(
    "world/lore/old-oath.md — on-demand only",
  );
  expect(results.at(-1)?.markdown).toContain(
    "control/blocks/unused.md — not enabled by control/frame.yaml",
  );
  expect(results.at(-1)?.markdown).toContain(
    "consider adding a catalog, injected reference, or world instruction",
  );
  expect(results.at(-1)?.markdown).not.toContain("finish tool");
  expect(transaction.review().playCoverage).toMatchObject({
    changed: [
      { path: "control/blocks/unused.md", access: "unused_control" },
      {
        path: "world/characters/alex.yaml",
        access: "catalog_summary",
      },
      { path: "world/lore/old-oath.md", access: "on_demand" },
    ],
  });
});

test("自动检查只向模型报告本次工具响应的改动，存储的检查结果仍按用户请求累计", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: productionPreview,
  });
  const create = (id: string, ref: string, title: string) => ({
    id,
    name: "setting_create",
    arguments: {
      documents: [
        {
          path: `world/characters/${ref}.yaml`,
          ref,
          title,
          summary: `${title} is waiting at the gate.`,
          aliases: [],
          body: "status: waiting\n",
        },
      ],
    },
  });
  transaction.execute([
    create("create-alex", "alex", "Alex"),
    create("create-bram", "bram", "Bram"),
  ]);

  const markdown = transaction
    .execute([create("create-cara", "cara", "Cara")])
    .at(-1)!.markdown;

  expect(markdown).toContain(
    "This tool response changed 1 file(s) in the content package; 3 file(s) changed so far in this user request.",
  );
  expect(markdown).toContain(
    "world/characters/cara.yaml — catalog summary only",
  );
  expect(markdown).not.toContain("world/characters/alex.yaml —");
  expect(markdown).toContain("body / injection contribution\n@cara: ");
  expect(markdown).not.toContain("@alex:");
  expect(markdown).not.toContain("@current-situation:");
  expect(markdown).not.toContain("advisory /");
  expect(markdown).not.toContain("World materials /");
  expect(transaction.review().playCoverage?.changed).toHaveLength(3);
});

test("文档整理报告保留超过建议上限的未改动文档", () => {
  const baseFiles = minimalFileNativeContentScaffold("en").map((file) =>
    file.path === "control/frame.yaml"
      ? {
          ...file,
          contents: `${file.contents}maintenance:\n  documents:\n    '@current-situation': 10\n`,
        }
      : file,
  );
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: productionPreview,
  });

  const markdown = transaction
    .execute([
      {
        id: "write-unused-control",
        name: "setting_write_file",
        arguments: {
          documents: [
            {
              path: "control/blocks/unused.md",
              contents:
                "# Unused world instruction\n\nThis block is not enabled.",
            },
          ],
        },
      },
    ])
    .at(-1)!.markdown;

  expect(markdown).toContain("World materials /");
  expect(markdown).toContain("body / injection contribution / advisory\n");
  expect(markdown).toMatch(
    /@current-situation: \d+ \/ \d+ \/ 10 \(over advisory\)/u,
  );
});

test("每个写调用独立结算，失败只回到对应调用且不回滚成功调用", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  const opening = baseFiles.find(({ path }) => path === "opening.md")!;
  const results = transaction.execute([
    {
      id: "read-opening",
      name: "setting_read",
      arguments: { documents: ["opening.md"] },
    },
    {
      id: "write-opening",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "opening.md",
            contents: `${opening.contents}\nChanged.`,
          },
        ],
      },
    },
    {
      id: "write-invalid",
      name: "setting_write_file",
      arguments: {
        documents: [{ path: "private/runtime.txt", contents: "forbidden" }],
      },
    },
  ]);

  expect(results.map(({ toolCallId }) => toolCallId)).toEqual([
    "read-opening",
    "write-opening",
    "write-invalid",
  ]);
  expect(results.map(({ isError }) => isError)).toEqual([false, false, true]);
  expect(results[1]?.markdown).toContain("Updated opening.md");
  expect(results[1]?.markdown).not.toContain("private/runtime.txt");
  expect(results[2]?.markdown).toContain("Special-file writes accept only");
  expect(results[2]?.markdown).not.toContain("rolled back");
  expect(transaction.review()).toMatchObject({
    status: "usable",
    diff: [{ path: "opening.md", kind: "modify" }],
  });
});

test("AI 用 ref 和正文新建文档，Runtime 隐藏 id，后续调用可直接更新", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });

  const results = transaction.execute([
    {
      id: "create-alex",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/characters/alex.yaml",
            ref: "alex",
            title: "Alex",
            summary: "A courier waiting at the city gate.",
            aliases: ["The courier"],
            body: "status: waiting\n",
          },
        ],
      },
    },
    {
      id: "update-alex",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@alex",
            edits: [{ op: "replace", locator: ["status"], value: "ready" }],
          },
        ],
      },
    },
    {
      id: "update-alex-metadata",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@alex",
            edits: [
              {
                op: "set_metadata",
                title: "Alex at the gate",
                summary: "A courier who is ready to leave the city gate.",
                aliases: ["The courier"],
              },
            ],
          },
        ],
      },
    },
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([false, false, false]);
  expect(results[0]?.markdown).toContain(
    "Created @alex · world/characters/alex.yaml",
  );
  expect(results[0]?.markdown).not.toContain("already fully read");
  expect(results[0]?.markdown).not.toMatch(/\$document\.id|doc\.[a-f0-9]+/u);
  expect(results[1]?.markdown).toContain(
    "Updated @alex · world/characters/alex.yaml",
  );
  expect(results[1]?.markdown).not.toContain("No file changed");
  expect(results[2]?.markdown).toContain(
    "Updated @alex · world/characters/alex.yaml",
  );

  const source = transaction
    .files()
    .find(({ path }) => path === "world/characters/alex.yaml")?.contents;
  expect(source).toMatch(/id: doc\.[a-f0-9]{32}/u);
  expect(source).toContain("ref: alex");
  expect(source).toContain("title: Alex at the gate");
  expect(source).toContain(
    "summary: A courier who is ready to leave the city gate.",
  );
  expect(source).toContain("status: ready");

  const read = transaction.execute([
    {
      id: "read-alex",
      name: "setting_read",
      arguments: { documents: ["@alex"] },
    },
  ]);
  expect(read).toMatchObject([{ isError: false }]);
  expect(read[0]?.markdown).toContain("# Exact read @alex");
  expect(read[0]?.markdown).not.toMatch(/\$document|doc\.[a-f0-9]+/u);
});

test("设定工具可删除 YAML 节点、按数组下标修改，并删除无引用文档", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("zh-CN"),
    locale: "zh-CN",
    preview: () => preview,
  });

  const results = transaction.execute([
    {
      id: "create-note",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/notes/temporary.yaml",
            ref: "temporary-note",
            title: "临时记录",
            summary: "用于验证细粒度删除和数组定位。",
            aliases: [],
            body: "临时标记: true\n事件:\n  - 第一条\n  - 第二条\n",
          },
        ],
      },
    },
    {
      id: "remove-key",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@temporary-note",
            edits: [{ op: "remove", locator: ["临时标记"] }],
          },
        ],
      },
    },
    {
      id: "replace-array-item",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@temporary-note",
            edits: [
              {
                op: "replace",
                locator: ["事件", 0],
                value: "第一条（已修改）",
              },
            ],
          },
        ],
      },
    },
    {
      id: "delete-note",
      name: "setting_delete",
      arguments: { documents: ["@temporary-note"] },
    },
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([
    false,
    false,
    false,
    false,
  ]);
  expect(results[1]?.markdown).toContain("@temporary-note");
  expect(results[2]?.markdown).toContain("@temporary-note");
  expect(results[3]?.markdown).toContain("已删除 @temporary-note");
  expect(
    transaction.files().some(({ path }) => path.endsWith("temporary.yaml")),
  ).toBe(false);
});

test("设定文档删除精确报告 currentSituation 与跨文档引用阻挡者", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("zh-CN"),
    locale: "zh-CN",
    preview: () => preview,
  });
  const created = transaction.execute([
    {
      id: "read-current-situation",
      name: "setting_read",
      arguments: { documents: ["@current-situation"] },
    },
    {
      id: "create-target",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/notes/target.yaml",
            ref: "delete-target",
            title: "被引用记录",
            summary: "删除时应被引用完整性阻止。",
            aliases: [],
            body: "状态: 存在\n",
          },
        ],
      },
    },
    {
      id: "create-holder",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/notes/holder.yaml",
            ref: "delete-holder",
            title: "引用持有者",
            summary: "持有指向待删除记录的机械引用。",
            aliases: [],
            body: '目标:\n  $ref: "@delete-target"\n',
          },
        ],
      },
    },
  ]);
  expect(created.map(({ isError }) => isError)).toEqual([false, false, false]);

  const blocked = transaction.execute([
    {
      id: "delete-current-situation",
      name: "setting_delete",
      arguments: { documents: ["@current-situation"] },
    },
    {
      id: "delete-referenced",
      name: "setting_delete",
      arguments: { documents: ["@delete-target"] },
    },
  ]);

  expect(blocked[0]).toMatchObject({ isError: true });
  expect(blocked[0]?.markdown).toContain("control/frame.yaml");
  expect(blocked[0]?.markdown).toContain("bindings.currentSituation");
  expect(blocked[1]).toMatchObject({ isError: true });
  expect(blocked[1]?.markdown).toContain("world/notes/holder.yaml");
  expect(blocked[1]?.markdown).toContain("目标");
});

test("设定文档删除会同时报告 frame slot 与 player-view selector", () => {
  const baseFiles = minimalFileNativeContentScaffold("zh-CN").map((file) => {
    if (file.path === "control/frame.yaml")
      return {
        ...file,
        contents: file.contents.replace(
          "context:\n",
          'context:\n  - slot: { kind: document, document: "@guard" }\n',
        ),
      };
    if (file.path === "control/player-views.yaml")
      return {
        ...file,
        contents: `format: narraeon.player-views/v1
views:
  - id: status
    title: 当前状态
    items:
      - id: guard-state
        label: 守卫状态
        select:
          document: "@guard"
          locator: { yaml: [状态] }
`,
      };
    return file;
  });
  baseFiles.push({
    path: "world/characters/guard.yaml",
    contents: `$document:
  id: character.guard
  ref: guard
  title: 守卫
  summary: 被两个控制选择器使用的守卫。
  aliases: []
状态: 值勤
`,
  });
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "zh-CN",
    preview: () => preview,
  });

  expect(
    transaction.execute([
      {
        id: "read-guard",
        name: "setting_read",
        arguments: { documents: ["@guard"] },
      },
    ])[0],
  ).toMatchObject({ isError: false });
  const deletion = transaction.execute([
    {
      id: "delete-guard",
      name: "setting_delete",
      arguments: { documents: ["@guard"] },
    },
  ])[0];

  expect(deletion).toMatchObject({ isError: true });
  expect(deletion?.markdown).toContain(
    "control/frame.yaml · context[0].slot.document",
  );
  expect(deletion?.markdown).toContain(
    "control/player-views.yaml · views[0].items[0].select.document",
  );
});

test("无效 ref 和字面 Unicode 转义只拒绝各自调用，既有成功写入保留", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  const opening = baseFiles.find(({ path }) => path === "opening.md")!;
  transaction.execute([
    {
      id: "read-opening",
      name: "setting_read",
      arguments: { documents: ["opening.md"] },
    },
  ]);

  const results = transaction.execute([
    {
      id: "write-opening",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "opening.md",
            contents: `${opening.contents}\nAccepted.`,
          },
        ],
      },
    },
    {
      id: "missing-create-contract",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "world/notes/missing-header.yaml",
            contents: "status: waiting\n",
          },
        ],
      },
    },
    {
      id: "bad-ref",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/characters/x.yaml",
            ref: "x",
            title: "X",
            summary: "A deliberately invalid one-character ref.",
            aliases: [],
            body: "status: waiting\n",
          },
        ],
      },
    },
    {
      id: "escaped-unicode",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/lore/escaped.md",
            ref: "escaped",
            title: "Escaped",
            summary: "Contains a double-escaped payload that must be rejected.",
            aliases: [],
            body: "text: \\u4f60\\u597d\n",
          },
        ],
      },
    },
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([
    false,
    true,
    true,
    true,
  ]);
  expect(results[1]?.markdown).toContain("setting_create");
  expect(results[1]?.markdown).not.toContain("$document");
  expect(results[2]?.markdown).toContain("ref must be 2 to 32");
  expect(results[2]?.markdown).not.toContain("literal Unicode escape");
  expect(results[3]?.markdown).toContain("literal Unicode escape");
  expect(results[3]?.markdown).not.toContain("ref must be 2 to 32");
  expect(transaction.review().diff).toMatchObject([
    { path: "opening.md", kind: "modify" },
  ]);
  expect(
    transaction.files().some(({ path }) => path.endsWith("escaped.md")),
  ).toBe(false);
});

test("重复 ref 精确拒绝，不由 Runtime 静默改成带后缀的新 ref", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const create = (id: string, path: string, ref: string) => ({
    id,
    name: "setting_create",
    arguments: {
      documents: [
        {
          path,
          ref,
          title: id,
          summary: `Document ${id}.`,
          aliases: [],
          body: "status: ready\n",
        },
      ],
    },
  });

  const results = transaction.execute([
    create("first", "world/notes/first.yaml", "shared-ref"),
    create("duplicate", "world/notes/duplicate.yaml", "shared-ref"),
    create("third", "world/notes/third.yaml", "third-ref"),
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([false, true, false]);
  expect(results[1]?.markdown).toContain("@shared-ref");
  expect(
    transaction
      .files()
      .some(({ contents }) => contents.includes("shared-ref-2")),
  ).toBe(false);
  expect(
    transaction.files().some(({ path }) => path.endsWith("third.yaml")),
  ).toBe(true);
});

test("修复损坏文档只需公开 ref 和元信息，Runtime 自动保留可恢复 id", () => {
  const baseFiles = [
    ...minimalFileNativeContentScaffold("en"),
    {
      path: "world/characters/damaged.yaml",
      contents:
        "$document:\n  id: character.damaged\n  ref: broken ref\n  title: Damaged\n  summary: A damaged character.\n  aliases: []\nstatus: broken\n",
    },
    {
      path: "world/notes/holder.yaml",
      contents:
        "$document:\n  id: note.holder\n  ref: holder\n  title: Holder\n  summary: Keeps a reference to the damaged character.\n  aliases: []\ntarget:\n  $ref: character.damaged\n",
    },
  ];
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  expect(JSON.stringify(transaction.review().diagnostics)).not.toContain(
    "$document",
  );
  const damagedRead = transaction.execute([
    {
      id: "read-damaged",
      name: "setting_read",
      arguments: { documents: ["world/characters/damaged.yaml"] },
    },
  ]);
  expect(damagedRead).toMatchObject([{ isError: true }]);
  expect(damagedRead[0]?.markdown).toContain("Document ref must be");
  expect(damagedRead[0]?.markdown).not.toContain("$document");

  const result = transaction.execute([
    {
      id: "repair-damaged",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "world/characters/damaged.yaml",
            ref: "damaged",
            title: "Repaired character",
            summary: "A repaired character whose old references still resolve.",
            aliases: [],
            contents: "status: repaired\n",
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject([{ isError: false }]);
  expect(result[0]?.markdown).not.toContain("character.damaged");
  const repaired = transaction
    .files()
    .find(({ path }) => path.endsWith("damaged.yaml"))?.contents;
  expect(repaired).toContain("id: character.damaged");
  expect(repaired).toContain("ref: damaged");
  expect(transaction.review().status).toBe("usable");
});

test("设定模型只能用 @ref 或逻辑路径，既有正文与控制文件中的 id 自动投影为 @ref", () => {
  const legacyFiles = [
    ...minimalFileNativeContentScaffold("en").map((file) => {
      if (file.path === "control/frame.yaml")
        return {
          ...file,
          contents: file.contents.replace(
            'currentSituation: "@current-situation"',
            "currentSituation: situation.current",
          ),
        };
      if (file.path === "control/player-views.yaml")
        return {
          ...file,
          contents:
            "format: narraeon.player-views/v1\nviews:\n  - id: situation\n    title: Situation\n    items:\n      - id: location\n        label: Location\n        select: { document: situation.current, locator: { yaml: [location] } }\n",
        };
      return file;
    }),
    {
      path: "world/notes/holder.yaml",
      contents:
        "$document:\n  id: note.holder\n  ref: holder\n  title: Holder\n  summary: Holds one legacy persisted reference.\n  aliases: []\ntarget:\n  $ref: situation.current\n",
    },
  ];
  const transaction = new SettingAuthoringTransaction({
    baseFiles: legacyFiles,
    locale: "en",
    preview: () => preview,
  });

  const results = transaction.execute([
    {
      id: "raw-id-read",
      name: "setting_read",
      arguments: { documents: ["situation.current"] },
    },
    {
      id: "path-read",
      name: "setting_read",
      arguments: { documents: ["world/current-situation.yaml"] },
    },
    {
      id: "raw-id-patch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "situation.current",
            edits: [
              { op: "replace", locator: ["location"], value: "Old harbor" },
            ],
          },
        ],
      },
    },
    {
      id: "frame-read",
      name: "setting_read",
      arguments: { documents: ["control/frame.yaml"] },
    },
    {
      id: "holder-read",
      name: "setting_read",
      arguments: { documents: ["@holder"] },
    },
    {
      id: "player-views-read",
      name: "setting_read",
      arguments: { documents: ["control/player-views.yaml"] },
    },
    {
      id: "legacy-id-search",
      name: "setting_search",
      arguments: { query: "situation.current" },
    },
    {
      id: "legacy-frame-write",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "control/frame.yaml",
            contents: legacyFiles.find(
              ({ path }) => path === "control/frame.yaml",
            )!.contents,
          },
        ],
      },
    },
  ]);

  expect(results[0]).toMatchObject({ isError: true });
  expect(results[0]?.markdown).toContain("Use @ref or a world/ logical path");
  expect(results[1]).toMatchObject({ isError: false });
  expect(results[2]).toMatchObject({ isError: true });
  expect(results[2]?.markdown).toContain("Invalid world-document selector");
  expect(results[3]).toMatchObject({ isError: false });
  expect(results[3]?.markdown).toContain(
    'currentSituation: "@current-situation"',
  );
  expect(results[3]?.markdown).not.toContain("situation.current");
  expect(results[4]).toMatchObject({ isError: false });
  expect(results[4]?.markdown).toContain('$ref: "@current-situation"');
  expect(results[4]?.markdown).not.toContain("situation.current");
  expect(results[5]).toMatchObject({ isError: false });
  expect(results[5]?.markdown).toContain('document: "@current-situation"');
  expect(results[5]?.markdown).not.toContain("situation.current");
  expect(results[6]).toMatchObject({ isError: false });
  expect(results[6]?.markdown).toMatch(/^- @\S+ · \d+:\d+/mu);
  expect(results[6]?.markdown).not.toContain("situation.current");
  expect(results[7]).toMatchObject({ isError: false });
  expect(
    transaction.files().find(({ path }) => path === "control/frame.yaml")
      ?.contents,
  ).toContain('currentSituation: "@current-situation"');
  expect(
    transaction.files().find(({ path }) => path === "control/frame.yaml")
      ?.contents,
  ).not.toContain("situation.current");
});

test("当前树读取授权可按精确 revision 恢复", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const revision = "current-tree-revision";
  const first = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    revision,
    preview: () => preview,
  });
  first.execute([
    {
      id: "read-opening",
      name: "setting_read",
      arguments: { documents: ["opening.md"] },
    },
  ]);
  const restored = new SettingAuthoringTransaction({
    baseFiles: first.files(),
    locale: "en",
    revision,
    preview: () => preview,
    authorization: first.authorization(revision),
  });
  const result = restored.execute([
    {
      id: "write-opening",
      name: "setting_write_file",
      arguments: {
        documents: [{ path: "opening.md", contents: "A recovered opening." }],
      },
    },
  ]);
  expect(result).toMatchObject([{ isError: false }]);
  expect(restored.review().diff).toHaveLength(1);
});

test("旧 setting_read 分页参数被忽略并改为完整读取授权", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  const path = "world/current-situation.yaml";
  const source = baseFiles.find((file) => file.path === path)?.contents;
  expect(source).toBeTypeOf("string");

  const [read] = transaction.execute([
    {
      id: "legacy-paged-read",
      name: "setting_read",
      arguments: { path, cursor: "not-a-cursor", maxBytes: 4 },
    },
  ]);
  expect(read).toMatchObject({ isError: true, changes: [] });
  const [full] = transaction.execute([
    { id: "full-read", name: "setting_read", arguments: { documents: [path] } },
  ]);
  expect(full).toMatchObject({ isError: false });
  expect(full?.markdown).toContain("short_term_continuity: []");
  expect(
    transaction.execute([
      {
        id: "authorized-write",
        name: "setting_write_file",
        arguments: {
          documents: [
            {
              path,
              contents: source?.replace(
                "location: Not set",
                "location: Rain wharf",
              ),
            },
          ],
        },
      },
    ]),
  ).toMatchObject([{ isError: false }]);
});

test("设定目录 list 整份返回超过 20 份文档的目录，并忽略旧 cursor／limit 参数", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  for (let index = 1; index <= 25; index += 1)
    expect(
      transaction.execute([
        {
          id: `create-${index}`,
          name: "setting_create",
          arguments: {
            documents: [
              {
                path: `world/bulk/record-${index}.yaml`,
                ref: `bulk-record-${index}`,
                title: `Bulk record ${index}`,
                summary: `Bulk directory entry ${index}.`,
                aliases: [],
                body: `index: ${index}\n`,
              },
            ],
          },
        },
      ]),
    ).toMatchObject([{ isError: false }]);

  const [full] = transaction.execute([
    {
      id: "list-bulk",
      name: "setting_list",
      arguments: { directory: "world/bulk" },
    },
  ]);
  expect(full).toMatchObject({ isError: false });
  expect(full?.markdown.match(/^- @bulk-record-/gmu)).toHaveLength(25);
  expect(full?.markdown).toContain("Complete: yes");
  expect(full?.markdown).not.toContain("Next cursor");
  expect(full?.markdown).not.toContain("This page");

  const [legacy] = transaction.execute([
    {
      id: "legacy-list-bulk",
      name: "setting_list",
      arguments: { directory: "world/bulk", limit: 1, cursor: "obsolete" },
    },
  ]);
  expect(legacy).toMatchObject({ isError: false });
  expect(legacy?.markdown).toBe(full?.markdown);
});

test("设定字面搜索每行一条并列出该行全部列号与原文摘录，不重复完整路径", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("zh-CN"),
    locale: "zh-CN",
    preview: () => preview,
  });
  transaction.execute([
    {
      id: "create-letters",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/letters/letters.yaml",
            ref: "letters",
            title: "来信",
            summary: "一组往来信件。",
            aliases: [],
            body: "letters: |\n  第一封信：信使说的信\n  普通一行\n  第三封信\n",
          },
        ],
      },
    },
  ]);
  const [search] = transaction.execute([
    { id: "search-xin", name: "setting_search", arguments: { query: "信" } },
  ]);
  const markdown = search?.markdown ?? "";
  const body = markdown.split("\n");
  const entryIndexes = body
    .map((line, index) => (line.startsWith("- @letters ·") ? index : -1))
    .filter((index) => index >= 0);
  const lines = entryIndexes.map(
    (index) => body[index]!.split(" · ")[1]?.split(":")[0],
  );
  expect(entryIndexes.length).toBeGreaterThan(1);
  expect(new Set(lines).size).toBe(entryIndexes.length);
  expect(
    entryIndexes.some((index) => /· \d+:\d+(?:,\d+)+$/u.test(body[index]!)),
  ).toBe(true);
  for (const index of entryIndexes)
    expect(body[index + 1]).toMatch(/^ {2}".*信.*"$/u);
  expect(markdown).not.toContain("world/letters/letters.yaml");
});

test("设定字面搜索按行分页，同一行的命中不被拆到两页", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("zh-CN"),
    locale: "zh-CN",
    preview: () => preview,
  });
  const body = Array.from(
    { length: 30 },
    (_, index) => `  第${index + 1}封信：信里写着信使说的话。`,
  ).join("\n");
  transaction.execute([
    {
      id: "create-bulk-letters",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/letters/bulk.yaml",
            ref: "bulk-letters",
            title: "整批来信",
            summary: "三十行往来信件。",
            aliases: [],
            body: `letters: |\n${body}\n`,
          },
        ],
      },
    },
  ]);
  const lineNumbers = (markdown: string) =>
    markdown
      .split("\n")
      .filter((line) => line.startsWith("- @bulk-letters ·"))
      .map((line) => line.split(" · ")[1]?.split(":")[0]);
  const [first] = transaction.execute([
    {
      id: "page-1",
      name: "setting_search",
      arguments: { query: "信", within: "@bulk-letters", limit: 10 },
    },
  ]);
  const firstLines = lineNumbers(first?.markdown ?? "");
  expect(firstLines).toHaveLength(10);
  expect(first?.markdown).toMatch(/^Next cursor: /mu);
  const cursor = /^Next cursor: (\S+)$/mu.exec(first?.markdown ?? "")?.[1];
  const [second] = transaction.execute([
    {
      id: "page-2",
      name: "setting_search",
      arguments: { query: "信", within: "@bulk-letters", limit: 10, cursor },
    },
  ]);
  const secondLines = lineNumbers(second?.markdown ?? "");
  expect(secondLines).toHaveLength(10);
  expect(new Set([...firstLines, ...secondLines]).size).toBe(20);
});

test("写入回执不再重复独立接受的样板，读取回执不再标注 Complete: yes", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [created] = transaction.execute([
    {
      id: "create-receipt",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/receipt.yaml",
            ref: "receipt",
            title: "Receipt",
            summary: "A receipt document.",
            aliases: [],
            body: "status: ready\n",
          },
        ],
      },
    },
  ]);
  expect(created?.markdown).not.toContain("accepted independently");
  const [read] = transaction.execute([
    {
      id: "read-receipt",
      name: "setting_read",
      arguments: { documents: ["world/receipt.yaml"] },
    },
  ]);
  expect(read?.markdown).toContain("status: ready");
  expect(read?.markdown).not.toContain("Complete: yes");
});

test("setting_patch 拒绝非法 op 时说明文档、收到的 op 与合法 op 列表", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [rejected] = transaction.execute([
    {
      id: "bad-op",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "bogus", locator: ["status"], value: "ready" }],
          },
        ],
      },
    },
  ]);
  expect(rejected).toMatchObject({ isError: true, changes: [] });
  expect(rejected?.markdown).toContain("@current-situation");
  expect(rejected?.markdown).toContain('"bogus"');
  expect(rejected?.markdown).toContain("add, replace, append, remove");
});

function productionPreview(snapshot: WorldDocumentStore): PromptPreview {
  const playPreset = builtinDefaultPlayPresetBinding("en");
  const compiler = new FileNativePromptCompiler({ locale: "en" });
  const openingMessage = "setting-transaction.message.genesis.narrator";
  const opening = snapshot.files.find(({ path }) => path === "opening.md");
  return compiler.preview(
    {
      endpoint: { id: "setting-authoring", commit: "current-tree" },
      hostBinding: presetHostBinding(playPreset),
      world: {
        controlFingerprint: "setting-authoring",
        documentSnapshot: snapshot,
        history: { [openingMessage]: opening?.contents ?? "" },
        additionalMaterials: [
          { kind: "history_message", message: openingMessage },
        ],
      },
      playerInputPlacement: "append",
      playerInput: "Preview the setting transaction.",
      modelBinding: {
        provider: "chat_completions",
        modelId: "preview-model",
        contextWindowTokens: 32_000,
        maxOutputTokens: 4_096,
      },
    },
    playPreset,
  );
}

test("移动文档的覆盖报告把旧路径标为已移动，删除仍标为已删除", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: productionPreview,
  });
  const created = transaction.execute([
    {
      id: "create-lore",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/lore/old-oath.md",
            ref: "old-oath",
            title: "The old oath",
            summary:
              "Explains the promise that still constrains the two houses.",
            aliases: [],
            body: "# The old oath\n\nThe two houses may not draw steel inside the gate.\n",
          },
        ],
      },
    },
  ]);
  expect(created.at(-1)?.isError).toBe(false);

  const moved = transaction.execute([
    {
      id: "read-lore",
      name: "setting_read",
      arguments: { documents: ["world/lore/old-oath.md"] },
    },
    {
      id: "move-lore",
      name: "setting_move",
      arguments: {
        documents: [
          {
            from: "world/lore/old-oath.md",
            to: "world/lore/oath.md",
          },
        ],
      },
    },
  ]);
  const directory = {
    id: "list",
    name: "setting_list",
    arguments: { directory: "world/lore" },
  };
  const listing = transaction.execute([directory])[0]!.markdown;
  expect(listing).toMatch(/world\/lore\/oath.md.*fully read.*on-demand only/u);
  expect(listing).not.toContain("old-oath.md");
  const movedMarkdown = moved.at(-1)?.markdown ?? "";
  expect(movedMarkdown).toContain(
    "world/lore/old-oath.md — moved to world/lore/oath.md",
  );
  expect(movedMarkdown).not.toContain("old-oath.md — removed");

  const deleted = transaction.execute([
    {
      id: "read-oath",
      name: "setting_read",
      arguments: { documents: ["world/lore/oath.md"] },
    },
    {
      id: "delete-oath",
      name: "setting_delete",
      arguments: { documents: ["world/lore/oath.md"] },
    },
  ]);
  expect(transaction.execute([directory])[0]!.markdown).not.toContain(
    "oath.md",
  );
  expect(deleted.at(-1)?.markdown).toContain(
    "world/lore/oath.md — removed from",
  );
});

test("未知工具的拒绝回执列出额外提供的历史工具", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: productionPreview,
    additionalToolNames: ["history_list", "history_search", "history_read"],
  });
  const [result] = transaction.execute([
    { id: "unknown", name: "history_write", arguments: {} },
  ]);
  expect(result?.isError).toBe(true);
  expect(result?.markdown).toContain(
    "history_list, history_search, history_read",
  );
});

function createdAlexTransaction(locale: "en" | "zh-CN" = "en") {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale,
    preview: () => preview,
  });
  const created = transaction.execute([
    {
      id: "create-alex",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/characters/alex.yaml",
            ref: "alex",
            title: "Alex",
            summary: "A courier waiting at the city gate.",
            aliases: ["The courier"],
            body: "status: waiting\n",
          },
        ],
      },
    },
  ]);
  expect(created).toMatchObject([{ isError: false }]);
  return transaction;
}

function storedId(source: string): string | undefined {
  return /id: doc\.[a-f0-9]{32}/u.exec(source)?.[0];
}

function alexSource(transaction: SettingAuthoringTransaction): string {
  return (
    transaction
      .files()
      .find(({ path }) => path === "world/characters/alex.yaml")?.contents ?? ""
  );
}

test("write_file 用 @ref 更新已读取的有效文档正文与部分元信息，id 与 ref 不变", () => {
  const transaction = createdAlexTransaction();
  const before = alexSource(transaction);
  const [read] = transaction.execute([
    {
      id: "read-alex",
      name: "setting_read",
      arguments: { documents: ["@alex"] },
    },
  ]);
  expect(read?.isError).toBe(false);

  const [result] = transaction.execute([
    {
      id: "write-alex",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "@alex",
            contents: "status: ready\n",
            title: "Alex at the gate",
            summary: "A courier who is ready to leave the city gate.",
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: false });
  expect(result?.markdown).toContain(
    "Updated @alex · world/characters/alex.yaml",
  );
  const after = alexSource(transaction);
  expect(after).toContain("status: ready");
  expect(after).not.toContain("status: waiting");
  expect(after).toContain("title: Alex at the gate");
  expect(after).toContain(
    "summary: A courier who is ready to leave the city gate.",
  );
  expect(after).toContain("The courier");
  expect(storedId(after)).toBe(storedId(before));
  expect(after).toContain("ref: alex");
});

test("write_file 按路径写有效文档时只传 aliases 即只改 aliases", () => {
  const transaction = createdAlexTransaction();
  transaction.execute([
    {
      id: "read-alex",
      name: "setting_read",
      arguments: { documents: ["@alex"] },
    },
  ]);

  const [result] = transaction.execute([
    {
      id: "write-aliases",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "world/characters/alex.yaml",
            contents: "status: waiting\n",
            aliases: ["Runner"],
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: false });
  const after = alexSource(transaction);
  expect(after).toContain("Runner");
  expect(after).not.toContain("The courier");
  expect(after).toContain("title: Alex");
  expect(after).toContain("summary: A courier waiting at the city gate.");
});

test("有效文档的 write_file 拒绝 ref，且错误说明 ref 是稳定身份而非修复", () => {
  const transaction = createdAlexTransaction("zh-CN");
  transaction.execute([
    {
      id: "read-alex",
      name: "setting_read",
      arguments: { documents: ["@alex"] },
    },
  ]);
  const before = alexSource(transaction);

  const [result] = transaction.execute([
    {
      id: "rename-alex",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "@alex",
            contents: "status: waiting\n",
            ref: "courier",
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: true });
  expect(result?.markdown).toContain("ref");
  expect(result?.markdown).not.toContain("修复");
  expect(alexSource(transaction)).toBe(before);
});

test("write_file 的未知 @ref 报错直接指出该 @ref，而不是专用文件形状错误", () => {
  const transaction = createdAlexTransaction();

  const [result] = transaction.execute([
    {
      id: "write-missing",
      name: "setting_write_file",
      arguments: {
        documents: [{ path: "@nonexistent", contents: "status: ready\n" }],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: true });
  expect(result?.markdown).toContain("@nonexistent");
  expect(result?.markdown).not.toContain("Special-file");
});

test("write_file 对非专用的非世界路径先报专用文件路径错误，再报参数形状", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });

  const [result] = transaction.execute([
    {
      id: "write-random",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "notes/random.txt",
            contents: "x",
            title: "Not allowed",
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: true });
  expect(result?.markdown).toContain("Special-file writes accept only");
  expect(result?.markdown).not.toContain("accept only path and contents");
});

test("set_metadata 只传一项时保留未提供的 title 与 aliases", () => {
  const transaction = createdAlexTransaction();

  const [result] = transaction.execute([
    {
      id: "summary-only",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@alex",
            edits: [
              {
                op: "set_metadata",
                summary: "A courier who is ready to leave.",
              },
            ],
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: false });
  const after = alexSource(transaction);
  expect(after).toContain("title: Alex");
  expect(after).toContain("The courier");
  expect(after).toContain("summary: A courier who is ready to leave.");
});

test("set_metadata 一项也不给时拒绝并说明至少需要一项", () => {
  const transaction = createdAlexTransaction();

  const [result] = transaction.execute([
    {
      id: "empty-metadata",
      name: "setting_patch",
      arguments: {
        documents: [{ target: "@alex", edits: [{ op: "set_metadata" }] }],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: true });
  expect(result?.markdown).toContain("title, summary, or aliases");
});

test("write_file 保留 YAML 字符串中的 Markdown 和语法示例", () => {
  const tx = createdAlexTransaction();
  const contents = [
    "---",
    "# comment with !tag &anchor *alias",
    'summary: "请于 **校园祭** 开始前集合。"',
    "contents: |",
    "  # 校园活动",
    "  请于 **校园祭** 开始前集合。",
    "  <<: 示例",
    "...",
  ].join("\n");
  const [result] = tx.execute([
    {
      id: "write-markdown",
      name: "setting_write_file",
      arguments: { documents: [{ path: "@alex", contents }] },
    },
  ]);
  expect(result, result?.markdown).toMatchObject({ isError: false });
  expect(alexSource(tx)).toContain("请于 **校园祭** 开始前集合。");
  expect(alexSource(tx)).toContain("<<: 示例");
});

test.each([
  ["别名", "list: [*missing]", "aliases"],
  ["锚点", "list: [&here text]", "anchors"],
  ["显式标签", "list: [!!str text]", "tags"],
  ["合并键", "nested: {<<: {key: value}}", "merge keys"],
  ["多个文档", "one: true\n---\ntwo: true", "single-document"],
])("write_file 为真实的 YAML %s 返回诊断", (_, contents, message) => {
  const tx = createdAlexTransaction();
  const before = alexSource(tx);
  const [result] = tx.execute([
    {
      id: "invalid-write",
      name: "setting_write_file",
      arguments: { documents: [{ path: "@alex", contents }] },
    },
  ]);
  expect(result).toMatchObject({ isError: true, changes: [] });
  expect(result?.markdown).toContain(
    "yaml_invalid · world/characters/alex.yaml",
  );
  expect(result?.markdown).toContain(message);
  expect(alexSource(tx)).toBe(before);
});

test("directory tracks intermediate frame and container bindings without granting reads", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  baseFiles.push({
    path: "world/guest.yaml",
    contents: baseFiles
      .find((f) => f.path === "world/current-situation.yaml")!
      .contents.replace("situation.current", "guest.one")
      .replace("current-situation", "guest"),
  });
  const frame = "control/frame.yaml";
  const views = "control/player-views.yaml";
  const original = baseFiles.find((f) => f.path === frame)!.contents;
  const tx = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: productionPreview,
  });
  const list = { id: "list", name: "setting_list", arguments: {} };
  const write = (path: string, contents: string) => ({
    id: path,
    name: "setting_write_file",
    arguments: { documents: [{ path, contents }] },
  });
  const results = tx.execute([
    ...[frame, views].map((path) => ({
      id: path,
      name: "setting_read",
      arguments: { documents: [path] },
    })),
    write(
      frame,
      original +
        '  - slot: { kind: node, document: "@guest", locator: { yaml: [location] } }\n',
    ),
    list,
    write(
      views,
      `format: narraeon.player-views/v1
views:
  - id: status
    title: Status
    items:
      - id: present
        label: Present
        select: { document: "@guest", locator: { yaml: [present] } }
`,
    ),
    list,
    {
      id: "patch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@guest",
            edits: [{ op: "replace", locator: ["location"], value: "Port" }],
          },
        ],
      },
    },
    write(
      frame,
      original + '  - slot: { kind: document, document: "@guest" }\n',
    ),
    list,
  ]);
  expect(results[3]?.markdown).toContain(
    'play: selected node only ["location"]',
  );
  expect(results[3]?.markdown).not.toContain("status/present");
  expect(results[5]?.markdown).toContain('player: status/present ["present"]');
  expect(results[6]?.isError).toBe(true);
  const [, unavailable, , restored] = tx.execute([
    write(frame, original.replace("  - slot: { kind: current_situation }", "")),
    list,
    write(frame, original),
    list,
  ]);
  expect(unavailable?.markdown).toContain(
    "Play preview unavailable: The world frame",
  );
  expect(unavailable?.markdown).not.toContain("player:");
  expect(restored?.markdown).toMatch(
    /@guest.*play: on-demand only.*status\/present/u,
  );
  expect(results[8]?.markdown).toMatch(
    /@guest.*author: unread.*play: full text injected/u,
  );
});

test("an external tree replacement refreshes discovery and drops old author reads", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const current = baseFiles.find(
    (f) => f.path === "world/current-situation.yaml",
  )!;
  baseFiles.push({
    path: "world/guest.yaml",
    contents: current.contents
      .replace("situation.current", "guest.one")
      .replace("current-situation", "guest"),
  });
  const tx = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: productionPreview,
  });
  const list = { id: "list", name: "setting_list", arguments: {} };
  const [, before] = tx.execute([
    { id: "read", name: "setting_read", arguments: { documents: ["@guest"] } },
    list,
  ]);
  expect(before?.markdown).toMatch(/@guest.*fully read.*on-demand only/u);
  const changed = baseFiles.map((f) =>
    f === current
      ? { ...f, contents: f.contents + "guest: { $ref: guest.one }\n" }
      : f,
  );
  const next = new SettingAuthoringTransaction({
    baseFiles: changed,
    locale: "en",
    preview: productionPreview,
    revision: "new",
    authorization: tx.authorization("old"),
  });
  const [after, write] = next.execute([
    list,
    {
      id: "patch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@guest",
            edits: [{ op: "add", locator: ["note"], value: "stale" }],
          },
        ],
      },
    },
  ]);
  expect(after?.markdown).toMatch(
    /@guest.*unread.*directly referenced from injected content/u,
  );
  expect(write?.isError).toBe(true);
});

const batchDocument = (
  ref: string,
  body = "status: waiting\n",
  path = `world/${ref}.yaml`,
) => ({
  path,
  ref,
  title: ref,
  summary: `Synthetic document ${ref}.`,
  aliases: [],
  body,
});

test("batch creation resolves forward, reciprocal, self and YAML-to-Markdown references atomically", () => {
  const tx = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [created, read] = tx.execute([
    {
      id: "create",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument(
            "alpha",
            'partner: {$ref: "@beta"}\nself: {$ref: "@alpha"}\nnote: {$ref: "@note"}\n',
          ),
          batchDocument("beta", 'partner: {$ref: "@alpha"}\n'),
          batchDocument("note", "# note\n\nA note.\n", "world/note.md"),
        ],
      },
    },
    {
      id: "read",
      name: "setting_read",
      arguments: { documents: ["@alpha", "@beta", "@note"] },
    },
  ]);
  expect(created).toMatchObject({ isError: false });
  expect(created?.changes).toHaveLength(3);
  expect(read).toMatchObject({ isError: false, changes: [] });
  for (const ref of ["@alpha", "@beta", "@note"])
    expect(read?.markdown).toContain(ref);
  expect(read?.markdown).toContain('partner:\n  $ref: "@beta"');
  expect(read?.markdown).toContain('partner:\n  $ref: "@alpha"');
  expect(read?.markdown).toContain('self:\n  $ref: "@alpha"');
  expect(read?.markdown).toContain('note:\n  $ref: "@note"');
  expect(tx.review().diagnostics).toEqual([]);
  const before = tx.files();
  const [missing, duplicate, samePath] = tx.execute([
    {
      id: "missing",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument("fresh"),
          batchDocument("broken", 'partner: {$ref: "@missing"}\n'),
        ],
      },
    },
    {
      id: "duplicate",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument("fresh"),
          batchDocument("alpha", "state: ready\n", "world/different.yaml"),
        ],
      },
    },
    {
      id: "samePath",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument("fresh"),
          batchDocument("fresh-two", "state: ready\n", "world/fresh.yaml"),
        ],
      },
    },
  ]);
  expect([missing, duplicate, samePath].map((r) => r?.isError)).toEqual([
    true,
    true,
    true,
  ]);
  expect(missing?.markdown).toContain("@missing");
  expect(missing?.markdown).toContain("world/broken.yaml");
  expect(missing?.markdown).toContain("partner");
  expect(duplicate?.markdown).toContain("@alpha");
  expect(
    [missing, duplicate, samePath].flatMap((r) => r?.changes ?? []),
  ).toEqual([]);
  expect(tx.files()).toEqual(before);
});

test("batch deletion deduplicates identity, ignores internal references, rejects surviving references atomically", () => {
  const tx = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const created = tx.execute([
    {
      id: "create",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument("alpha", 'partner: {$ref: "@beta"}\n'),
          batchDocument("beta", 'partner: {$ref: "@alpha"}\n'),
          batchDocument("holder", 'partner: {$ref: "@alpha"}\n'),
        ],
      },
    },
  ]);
  expect(created[0]?.isError).toBe(false);
  const before = tx.files();
  const [blocked] = tx.execute([
    {
      id: "blocked",
      name: "setting_delete",
      arguments: { documents: ["@alpha", "@beta"] },
    },
  ]);
  expect(blocked).toMatchObject({ isError: true, changes: [] });
  expect(blocked?.markdown).toContain("world/holder.yaml");
  expect(blocked?.markdown).not.toContain("world/beta.yaml");
  expect(tx.files()).toEqual(before);
  const [deleted] = tx.execute([
    {
      id: "delete",
      name: "setting_delete",
      arguments: {
        documents: ["@alpha", "world/alpha.yaml", "@beta", "@holder"],
      },
    },
  ]);
  expect(deleted).toMatchObject({ isError: false });
  expect(deleted?.markdown).toContain("Already included @alpha");
  expect(deleted?.changes).toHaveLength(3);
  expect(
    tx
      .files()
      .some((f) =>
        ["world/alpha.yaml", "world/beta.yaml", "world/holder.yaml"].includes(
          f.path,
        ),
      ),
  ).toBe(false);
});

test("patch groups settle in order, keep original edit numbers, and isolate denied groups", () => {
  const tx = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [created] = tx.execute([
    {
      id: "create",
      name: "setting_create",
      arguments: { documents: [batchDocument("alpha")] },
    },
  ]);
  expect(created?.isError).toBe(false);
  const [result] = tx.execute([
    {
      id: "patch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@alpha",
            edits: [
              { op: "replace", locator: ["status"], value: "ready" },
              { op: "bogus" },
              {
                op: "replace",
                locator: ["broken"],
                value: { $ref: "@missing" },
              },
              { op: "add", locator: ["items"], value: [1] },
            ],
          },
          {
            target: "@current-situation",
            edits: [
              { op: "replace", locator: ["location"], value: "Forbidden" },
            ],
          },
          {
            target: "@alpha",
            edits: [{ op: "append", locator: ["items"], value: 2 }],
          },
        ],
      },
    },
  ]);
  expect(result?.isError).toBe(false);
  expect(result?.markdown).toContain("Edit 1: applied");
  expect(result?.markdown).toContain("Edit 2: failed");
  expect(result?.markdown).toContain("Edit 3: failed");
  expect(result?.markdown).toContain("Edit 4: applied");
  expect(result?.markdown).toContain(
    "Document 2 · @current-situation — failed",
  );
  expect(result?.markdown).toContain("Document 3 · @alpha — accepted");
  expect(result?.changes).toHaveLength(1);
  const alpha = tx.files().find((f) => f.path === "world/alpha.yaml")?.contents;
  expect(alpha).toContain("status: ready");
  expect(alpha).toContain("- 1");
  expect(alpha).toContain("- 2");
  expect(alpha).not.toContain("broken");
  expect(
    tx.files().find((f) => f.path === "world/current-situation.yaml")?.contents,
  ).not.toContain("Forbidden");
});

test("read/write/move batches keep successes, reject old shapes, and authorize only resolved reads", () => {
  const baseFiles = minimalFileNativeContentScaffold("en");
  const tx = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  const [read, write, move, oldShape] = tx.execute([
    {
      id: "read",
      name: "setting_read",
      arguments: {
        documents: ["@missing", "@current-situation", "opening.md"],
      },
    },
    {
      id: "write",
      name: "setting_write_file",
      arguments: {
        documents: [
          { path: "opening.md", contents: "A new opening." },
          { path: "@missing", contents: "bad: true\n" },
        ],
      },
    },
    {
      id: "move",
      name: "setting_move",
      arguments: {
        documents: [
          {
            from: "@current-situation",
            to: "world/continuity/new-situation.yaml",
          },
          { from: "@missing", to: "world/forbidden.yaml" },
        ],
      },
    },
    {
      id: "old",
      name: "setting_read",
      arguments: { path: "@current-situation" },
    },
  ]);
  expect([read, write, move, oldShape].map((r) => r?.isError)).toEqual([
    false,
    false,
    false,
    true,
  ]);
  expect(read?.markdown).toContain("Document 1 · @missing — failed");
  expect(read?.markdown).toContain(
    "Document 2 · @current-situation — accepted",
  );
  expect(write?.changes).toHaveLength(1);
  expect(move?.changes).toHaveLength(2);
  expect(tx.files().find((f) => f.path === "opening.md")?.contents).toBe(
    "A new opening.",
  );
  expect(
    tx.files().some((f) => f.path === "world/continuity/new-situation.yaml"),
  ).toBe(true);
});

test("batch count limits and no-op success are explicit", () => {
  const tx = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  tx.execute([
    {
      id: "read",
      name: "setting_read",
      arguments: { documents: ["@current-situation"] },
    },
  ]);
  const before = tx.files();
  const [overflowRead, overflowPatch, noop] = tx.execute([
    {
      id: "overflow",
      name: "setting_read",
      arguments: { documents: Array(33).fill("@current-situation") },
    },
    {
      id: "too-many-edits",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: Array.from({ length: 32 }, () => ({
              op: "replace",
              locator: ["location"],
              value: "Bad",
            })),
          },
          {
            target: "@current-situation",
            edits: [{ op: "replace", locator: ["location"], value: "Bad" }],
          },
        ],
      },
    },
    {
      id: "noop",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "remove", locator: ["absent"] }],
          },
        ],
      },
    },
  ]);
  expect([overflowRead, overflowPatch, noop].map((r) => r?.isError)).toEqual([
    true,
    true,
    false,
  ]);
  expect(noop?.markdown).toContain("unchanged");
  expect(tx.files()).toEqual(before);
});

test("world revision batches keep opening immutable, authorize actual reads, and delete mutual base references", () => {
  const settings = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [seeded] = settings.execute([
    {
      id: "seed",
      name: "setting_create",
      arguments: {
        documents: [
          batchDocument("alpha", 'partner: {$ref: "@beta"}\n'),
          batchDocument("beta", 'partner: {$ref: "@alpha"}\n'),
        ],
      },
    },
  ]);
  expect(seeded?.isError).toBe(false);
  const base = settings
    .files()
    .filter((f) => f.path !== "opening.md")
    .map((f) => ({ ...f, path: f.path.replace(/^world\//u, "state/") }));
  const tx = new WorldRevisionAuthoringTransaction({
    baseFiles: base,
    immutableBaseFiles: base,
    locale: "en",
    preview: () => preview,
    history: { scope: "world", entries: [] },
  });
  const [read, deletion, created] = tx.execute([
    {
      id: "read",
      name: "world_revision_read",
      arguments: { documents: ["opening.md", "@alpha", "@beta"] },
    },
    {
      id: "delete",
      name: "world_revision_delete",
      arguments: { documents: ["@alpha", "@beta"] },
    },
    {
      id: "create",
      name: "world_revision_create",
      arguments: {
        documents: [
          batchDocument(
            "gamma",
            'partner: {$ref: "@delta"}\n',
            "state/gamma.yaml",
          ),
          batchDocument(
            "delta",
            'partner: {$ref: "@gamma"}\n',
            "state/delta.yaml",
          ),
        ],
      },
    },
  ]);
  expect(read?.isError).toBe(false);
  expect(read?.markdown).toContain("opening.md is immutable");
  expect(read?.markdown).toContain("Document 2 · @alpha — accepted");
  expect(deletion?.isError).toBe(false);
  expect(deletion?.changes).toHaveLength(2);
  expect(created?.isError).toBe(false);
  expect(created?.changes).toHaveLength(2);
  expect(tx.files().some((f) => f.path === "state/alpha.yaml")).toBe(false);
  expect(tx.files().some((f) => f.path === "state/gamma.yaml")).toBe(true);
});

test.each([
  ["zh-CN", "setting"],
  ["en", "setting"],
  ["zh-CN", "world_revision"],
  ["en", "world_revision"],
] as const)(
  "%s %s reference receipts are localized and all-failed patch diagnostics are not repeated",
  (locale, prefix) => {
    const files = minimalFileNativeContentScaffold(locale);
    const base = files
      .filter((f) => f.path !== "opening.md")
      .map((f) => ({ ...f, path: f.path.replace(/^world\//u, "state/") }));
    const tx =
      prefix === "setting"
        ? new SettingAuthoringTransaction({
            baseFiles: files,
            locale,
            preview: () => preview,
          })
        : new WorldRevisionAuthoringTransaction({
            baseFiles: base,
            immutableBaseFiles: base,
            locale,
            preview: () => preview,
            history: { scope: "world", entries: [] },
          });
    const root = prefix === "setting" ? "world" : "state";
    const call = (operation: "create" | "patch", documents: unknown[]) =>
      tx.execute([
        {
          id: operation,
          name: `${prefix}_${operation}`,
          arguments: { documents },
        },
      ])[0]!;
    const doc = (ref: string, body: string, path = `${root}/${ref}.yaml`) =>
      batchDocument(ref, body, path);
    const missingMessage = (ref: string) =>
      locale === "zh-CN"
        ? `引用的世界文档 @${ref} 不存在`
        : `Target world document does not exist in the snapshot: @${ref}`;

    const seed = call("create", [
      doc("alpha", "first: old\nsecond: old"),
      doc("beta", "status: waiting"),
    ]);
    expect(seed.isError).toBe(false);
    const before = tx.files();

    const missing = call("create", [
      doc("fresh", "status: waiting"),
      doc("broken", 'peer: {$ref: "@missing-peer"}'),
    ]);
    expect(missing.isError).toBe(true);
    expect(missing.markdown).toContain(`${root}/broken.yaml`);
    expect(missing.markdown).toContain("peer");
    expect(missing.markdown).toContain(missingMessage("missing-peer"));
    expect(missing.changes).toEqual([]);

    const duplicate = call("create", [
      doc("fresh", "status: waiting"),
      doc("alpha", "status: waiting", `${root}/other.yaml`),
    ]);
    expect(duplicate.isError).toBe(true);
    expect(duplicate.markdown).toContain(
      locale === "zh-CN"
        ? "ref @alpha 已存在"
        : "Create ref @alpha already exists",
    );
    expect(duplicate.changes).toEqual([]);
    expect(tx.files()).toEqual(before);

    const bad = {
      target: "@alpha",
      edits: [
        { op: "replace", locator: ["first"], value: { $ref: "@missing-one" } },
        { op: "replace", locator: ["second"], value: { $ref: "@missing-two" } },
      ],
    };
    const rejected = call("patch", [bad]);
    expect(rejected.isError).toBe(true);
    expect(rejected.changes).toEqual([]);
    expect(tx.files()).toEqual(before);
    const label = locale === "zh-CN" ? "编辑" : "Edit";
    const failed = locale === "zh-CN" ? "失败" : "failed";
    for (const [index, path, ref] of [
      [1, "first", "missing-one"],
      [2, "second", "missing-two"],
    ] as const) {
      expect(rejected.markdown).toContain(
        `${label} ${index}: ${failed}: document_not_found · ${root}/alpha.yaml · ${path} · ${missingMessage(ref)}`,
      );
      expect(rejected.markdown.split(missingMessage(ref))).toHaveLength(2);
    }
    const mixed = call("patch", [
      bad,
      {
        target: "@beta",
        edits: [{ op: "replace", locator: ["status"], value: "ready" }],
      },
    ]);
    expect(mixed.isError).toBe(false);
    expect(mixed.changes).toHaveLength(1);
    expect(mixed.changes[0]?.path).toBe(`${root}/beta.yaml`);
    expect(mixed.markdown.split(missingMessage("missing-one"))).toHaveLength(2);
    expect(mixed.markdown.split(missingMessage("missing-two"))).toHaveLength(2);
  },
);

test("authoring reads media as a reference leaf without granting write authority", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    mediaAssets: [
      {
        id: "image-night",
        ref: "night-photo",
        title: "Night photo",
        description: "Silvery moonlight",
        state: "ready" as const,
        retired: false,
      },
    ],
    locale: "en",
    preview: () => preview,
  });
  const before = transaction.files();
  const results = transaction.execute([
    {
      id: "read",
      name: "setting_read",
      arguments: { documents: ["@night-photo"] },
    },
    { id: "search", name: "setting_search", arguments: { query: "moonlight" } },
    {
      id: "patch",
      name: "setting_patch",
      arguments: {
        documents: [
          {
            target: "@night-photo",
            edits: [{ op: "set_metadata", title: "Changed" }],
          },
        ],
      },
    },
    {
      id: "delete",
      name: "setting_delete",
      arguments: { documents: ["@night-photo"] },
    },
    {
      id: "create",
      name: "setting_create",
      arguments: {
        documents: [
          {
            path: "world/place.yaml",
            ref: "new-place",
            title: "A place",
            summary: "A place",
            aliases: [],
            body: 'Picture: { $ref: "@night-photo" }',
          },
        ],
      },
    },
  ]);
  expect(results[0]).toMatchObject({ isError: false, changes: [] });
  expect(results[0]?.markdown).toContain("Image resource (read-only)");
  expect(results[0]?.markdown).toContain("Silvery moonlight");
  expect(results[1]?.markdown).toContain("@night-photo (read-only image)");
  for (const result of results.slice(2, 4))
    expect(result).toMatchObject({ isError: true, changes: [] });
  expect(results[4]).toMatchObject({ isError: false });
  expect(transaction.files()).toHaveLength(before.length + 1);
  expect(
    transaction.files().find((file) => file.path === "world/place.yaml")
      ?.contents,
  ).toContain("$ref: image-night");
  expect(
    transaction.authorization("revision").readWorldDocumentIds,
  ).not.toContain("image-night");
  expect(transaction.review().status).toBe("usable");
});

test.each(["en", "zh-CN"] as const)(
  "authoring patch diagnostics and partial groups match play (%s)",
  (locale) => {
    const packageFiles = minimalFileNativeContentScaffold("en");
    const base = packageFiles
      .filter((f) => f.path !== "opening.md")
      .map((f) => ({ ...f, path: f.path.replace(/^world\//u, "state/") }));
    for (const [prefix, tx] of [
      [
        "setting",
        new SettingAuthoringTransaction({
          baseFiles: packageFiles,
          locale,
          preview: () => preview,
        }),
      ],
      [
        "world_revision",
        new WorldRevisionAuthoringTransaction({
          baseFiles: base,
          immutableBaseFiles: base,
          locale,
          preview: () => preview,
          history: { scope: "world", entries: [] },
        }),
      ],
    ] as const) {
      const invoke = (arguments_: unknown, suffix = "patch") =>
        tx.execute([
          { id: "call", name: `${prefix}_${suffix}`, arguments: arguments_ },
        ])[0]!;
      expect(
        invoke({ documents: ["@current-situation"] }, "read").isError,
      ).toBe(false);
      const initial = tx.files();
      for (const suffix of ["patch", "list", "read"]) {
        const result = invoke(
          { $invalidToolArgumentsJson: '{"documents":[' },
          suffix,
        );
        expect(result.isError).toBe(true);
        expect(result.markdown).toContain(
          locale === "en" ? "JSON syntax error" : "JSON 语法错误",
        );
        expect(result.changes).toEqual([]);
      }
      if (prefix === "world_revision") {
        const result = tx.execute([
          {
            id: "history",
            name: "history_list",
            arguments: { $invalidToolArgumentsJson: '{"' },
          },
        ])[0]!;
        expect(result.isError).toBe(true);
        expect(result.markdown).toContain(
          locale === "en" ? "JSON syntax error" : "JSON 语法错误",
        );
      }
      expect(invoke({}).markdown).toContain(
        locale === "en"
          ? "missing required field documents"
          : "缺少必填字段 documents",
      );
      expect(
        invoke({ documents: [], target: "@current-situation" }).markdown,
      ).toContain("documents[i]");
      const valid = {
        target: "@current-situation",
        edits: [{ op: "replace", locator: ["location"], value: "Library" }],
      };
      expect(
        invoke({ documents: [valid, { edits: Array(32).fill(null) }] }).isError,
      ).toBe(true);
      expect(tx.files()).toEqual(initial);
      const result = invoke({
        documents: [
          { target: "@current-situation", edits: [] },
          valid,
          { target: "@current-situation", edits: "[{" },
          { target: "@current-situation" },
          { edits: valid.edits },
          { ...valid, op_note: "extra" },
          {
            target: "@current-situation",
            edits: JSON.stringify([
              { op: "replace", locator: ["time"], value: "09:00" },
            ]),
          },
        ],
      });
      expect(result.isError).toBe(false);
      expect(result.changes).toHaveLength(1);
      expect(result.markdown).toContain(
        locale === "en" ? "(missing target)" : "（缺少 target）",
      );
      expect(result.markdown).toContain("documents[2].edits");
      expect(result.markdown).toContain("documents[6].edits");
      expect(result.markdown).toContain(
        locale === "en" ? "JSON syntax error" : "JSON 语法错误",
      );
      expect(result.markdown).toContain("op_note");
      expect(result.markdown).toContain("documents[4]");
      const file = tx
        .files()
        .find((f) => f.path.endsWith("/current-situation.yaml"))!;
      expect(file.contents).toContain("location: Library");
      expect(file.contents).toMatch(/time: ['"]?09:00/u);
      const before = tx.files();
      const scalar = invoke({
        documents: [
          {
            target: "@current-situation",
            edits: [{ op: "append", locator: ["location"], value: "bad" }],
          },
        ],
      });
      expect(scalar.isError).toBe(true);
      expect(scalar.markdown).toContain(
        locale === "en" ? "Actual target type: string" : "当前目标类型：字符串",
      );
      expect(scalar.markdown).toContain(
        locale === "en"
          ? "Use replace instead of append"
          : "请使用 replace，而非 append",
      );
      expect(tx.files()).toEqual(before);
      expect(
        invoke({
          documents: [
            { target: "@current-situation" },
            { target: "@current-situation", edits: [] },
          ],
        }).isError,
      ).toBe(true);
      expect(tx.files()).toEqual(before);
    }
  },
);
