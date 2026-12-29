import { legacyDefaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { playerInputText } from "../../src/shared/turn-guide.ts";
import { describe, expect, test } from "vitest";

import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { defaultPresetHostFiles } from "../../src/shared/default-preset-host.ts";
import {
  builtinDefaultPlayPresetBinding,
  parsePlayPresetFiles,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";
import type { PromptCompilationError } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  fileNativeToolsForNames,
  FileNativePromptCompiler,
  type FileNativePromptInput,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { worldRevisionToolDefinitions } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";
import { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";
import {
  buildAuthoringPreload,
  contentPackageAuthoringSurface,
} from "../../src/runtime/setting/SettingAuthoringTransaction.ts";

test.each([
  ["en", "Read the [harbor chart](https://story.invalid/tide)."],
  [
    "zh-CN",
    "沿着[港口](https://story.invalid/Users/tide)前进。\n\n" +
      '![潮汐图](HTTPS://story.invalid/tmp/tide.png "潮汐图")\n' +
      "更多：http://story.invalid/var/maps?next=/home/tide。\n" +
      "<https://story.invalid/etc/maps>\n" +
      "备用：http://[2001:db8::1]:8080/opt/maps\n",
  ],
] as const)("%s 首轮生产编译保留开场白中的网页链接原文", (locale, opening) => {
  const request = input({ playerInputPlacement: "append" });
  request.world.history = { "message.genesis.narrator": opening };

  const { bootstrap } = new FileNativePromptCompiler({
    locale,
  }).compilePlayCallChain(request, builtinDefaultPlayPresetBinding(locale));

  expect(bootstrap.provider.preload?.markdown.split(opening)).toHaveLength(2);
});

test.each([
  [
    "同一行的 Windows 路径",
    "[Chart](https://story.invalid/tide)(C:/Users/host/chart.md)",
    "internal_path_leakage",
  ],
  [
    "链接前的 Windows 路径",
    String.raw`C:\Users\host\chart.md beside [Chart](https://story.invalid/tide)`,
    "internal_path_leakage",
  ],
  [
    "下一行的 POSIX 路径",
    "![Chart](https://story.invalid/img/tide.png)\n`/tmp/host/chart.md`",
    "internal_path_leakage",
  ],
  [
    "紧接中文标点的 POSIX 路径",
    "港口：https://story.invalid/tide，/opt/host/chart.md",
    "internal_path_leakage",
  ],
  [
    "本地文件 URL",
    "[Chart](https://story.invalid/tide) or <file:///home/host/chart.md>",
    "internal_path_leakage",
  ],
  [
    "同一段的内部字段",
    "[Chart](https://story.invalid/tide)\nRuntime operationId leaked",
    "internal_field_leakage",
  ],
] as const)("开场白含网页链接时，生产编译仍拒绝%s", (_label, opening, code) => {
  const request = input({ playerInputPlacement: "append" });
  request.world.history = { "message.genesis.narrator": opening };

  expect(() =>
    new FileNativePromptCompiler().compilePlayCallChain(
      request,
      builtinDefaultPlayPresetBinding(),
    ),
  ).toThrow(expect.objectContaining<Partial<PromptCompilationError>>({ code }));
});

test.each([
  ["en", false, "# Opening already seen by the player"],
  ["en", true, "# Opening already seen by the player"],
  ["zh-CN", false, "# 玩家已经读过的开场白"],
  ["zh-CN", true, "# 玩家已经读过的开场白"],
] as const)(
  "%s first play preview includes the opening with history slot=%s",
  (locale, historySlot, label) => {
    const request = input({
      playerInputPlacement: "append",
      playerInput: "My action",
    });
    const opening = "First line.\n“Exact dialogue.”\n";
    request.world.history = { "message.genesis.narrator": opening };
    request.world.additionalMaterials = [
      { kind: "history_message", message: "message.genesis.narrator" },
    ];
    if (historySlot) {
      const files = snapshotRecord(request);
      files["control/frame.yaml"] += "  - slot: { kind: history }\n";
      bindSnapshot(request, files);
    }
    const compiler = new FileNativePromptCompiler({ locale });
    const preset = builtinDefaultPlayPresetBinding(locale);
    const preview = compiler.preview(request, preset);
    const text = preview.compilation.logicalMessages
      .filter(({ role }) => role === "world_context")
      .map(({ markdown }) => markdown)
      .join("\n");
    expect(text.split(opening)).toHaveLength(2);
    expect(text).toContain(label);
    expect(text).not.toContain("only the opening exists");
    expect(text).not.toContain("可能只有开场白");
    expect(preview.initialAppend?.logical).toEqual({
      kind: "player",
      text: "My action",
      inputBoundary: locale,
    });
    expect(preview.compilation.provider.preload?.markdown).toContain(opening);
    expect(preview.compilation.tools.map(({ name }) => name)).toContain(
      "history_read",
    );

    request.world.history["message.1.player"] = "Earlier action";
    const later = compiler
      .preview(request, preset)
      .compilation.logicalMessages.map(({ markdown }) => markdown)
      .join("\n");
    expect(later.split(opening)).toHaveLength(2);
    expect(later.indexOf(opening)).toBeLessThan(
      later.indexOf("Earlier action"),
    );
    request.world.history = {};
    request.world.additionalMaterials = [];
    const empty = compiler
      .preview(request, preset)
      .compilation.logicalMessages.map(({ markdown }) => markdown)
      .join("\n");
    expect(empty).not.toContain(label);
    if (historySlot) {
      expect(empty).not.toContain("only the opening exists");
      expect(empty).not.toContain("可能只有开场白");
    }
  },
);

test.each([
  {
    locale: "zh-CN" as const,
    policy: [
      "事件告一段落不等于无话可接",
      "交谈、交易、冲突或活动真正告一段落",
      "换地点、时间跳转、在场者变动",
      "不再依赖前面全部过程",
      "仍有未完成的关键回应",
      "绝不要为了凑检查点而加速",
      "补写完再输出正文",
    ],
    ending: "不必再添一句话来催玩家接续",
    mechanics: [
      "玩家可以取消预选",
      "替代 frame 的 recent",
      "为空时",
      "没有生效检查点时从世界起点补入，包含玩家已读的开场白",
    ],
    obsolete: [
      "最终正文后调用 world_checkpoint",
      "调用检查点意味着下一次将从全新上下文开始",
      "当本轮调用了 world_checkpoint，表示阶段已结束",
      "Runtime 提示：turn guide",
    ],
  },
  {
    locale: "en" as const,
    policy: [
      "An event wrapping up still leaves room to respond",
      "conversation, deal, conflict, or activity genuinely concludes",
      "Location changes, time skips, and shifting casts",
      "later turns do not depend on replaying the entire stretch",
      "still has a key pending response",
      "Never rush, compress a scene",
      "before final prose",
    ],
    ending: "No extra line is needed to prompt the player",
    mechanics: [
      "the player can cancel the preselection",
      "replaces the frame's recent",
      "When it is empty",
      "With no effective checkpoint, replay starts at the world origin and includes the opening already seen by the player",
    ],
    obsolete: [
      "Call world_checkpoint after this turn's final prose",
      "Calling a checkpoint means the next request will start with a fresh context",
      "When this turn calls world_checkpoint, the phase has ended",
      "**Runtime hint**",
    ],
  },
])("$locale: 当前内置检查点政策和结尾进入真实编译与预览", (scenario) => {
  const request = input({
    playerInputPlacement: "append",
  });
  const preset = builtinDefaultPlayPresetBinding(scenario.locale);
  const compiler = new FileNativePromptCompiler({ locale: scenario.locale });
  const compiled = compiler.compilePlayCallChain(request, preset).bootstrap;
  const blocks = compiled.logicalMessages.flatMap(({ blocks }) => blocks);
  const policy = blocks.find(
    ({ source }) => source === "runtime:ordered/play.checkpoint-policy",
  )!.markdown;
  const ending = blocks.find(
    ({ source }) => source === "runtime:ordered/play.ending",
  )!.markdown;
  const mechanics = blocks.find(
    ({ source }) => source === "runtime:ordered/play.mechanics",
  )!.markdown;
  for (const phrase of scenario.policy) expect(policy).toContain(phrase);
  expect(ending).toContain(scenario.ending);
  expect(ending).not.toContain("world_checkpoint");
  for (const phrase of scenario.mechanics) expect(mechanics).toContain(phrase);
  for (const phrase of scenario.obsolete)
    expect(
      compiled.logicalMessages.map(({ markdown }) => markdown).join("\n"),
    ).not.toContain(phrase);
  const preview = JSON.stringify(compiler.preview(request, preset));
  for (const phrase of [
    ...scenario.policy,
    scenario.ending,
    ...scenario.mechanics,
  ])
    expect(preview).toContain(phrase);
});

test.each([
  {
    locale: "en" as const,
    sameSubmission: "subsequent steps remain in the same player submission",
    continuation: /(?:continue|keep) calling tools/u,
    finish:
      "present this turn's still-unshown content in nonempty tool-free final prose consistent with committed state",
    header: "when writing the final prose",
    obsolete: "Do not reply to this notice; write the prose",
  },
  {
    locale: "zh-CN" as const,
    sameSubmission: "后续仍属同一次玩家提交",
    continuation: /继续调用工具/u,
    finish: "呈现本轮尚未展示的内容",
    header: "撰写最终正文时遵循以下要求",
    obsolete: "不要回应本提示，直接写正文",
  },
])(
  "$locale: 当前与旧编排允许工具结算后继续",
  ({ locale, sameSubmission, continuation, finish, header, obsolete }) => {
    const compiler = new FileNativePromptCompiler({ locale });
    const request = input({ playerInputPlacement: "append" });
    const current = builtinDefaultPlayPresetBinding(locale);
    const files = legacyDefaultPlayPresetFilesForLocale(locale);
    const parsed = parsePlayPresetFiles(files);
    if (parsed.kind !== "valid") throw parsed.error;
    const legacy = { ...current, definition: parsed.definition, files };
    for (const preset of [current, legacy]) {
      const bootstrap = compiler.compilePlayCallChain(
        request,
        preset,
      ).bootstrap;
      const text = bootstrap.logicalMessages
        .map(({ markdown }) => markdown)
        .join("\n");
      expect(text).toContain(sameSubmission);
      expect(text).toMatch(continuation);
      expect(text).toContain(finish);
      expect(text).not.toContain(obsolete);
      if (bootstrap.turnGuide)
        expect(bootstrap.turnGuide.text).toContain(header);
    }
  },
);

test("预加载目录索引覆盖分页、嵌套和空目录，句柄可直接用于工具", () => {
  const request = input({ playerInputPlacement: "append" });
  const files = request.world.documentSnapshot.files.map((file) => ({
    ...file,
  }));
  files.find(({ path }) => path === "control/frame.yaml")!.contents +=
    "  - slot: { kind: catalog, directory: empty/deep, maxEntries: 10, required: false }\n";
  for (let index = 0; index < 105; index += 1) {
    files.push({
      path: `state/目录${index}/nested/note.yaml`,
      contents: `$document:\n  id: note.${index}\n  ref: note-${index}\n  title: Note\n  summary: Index test\n  aliases: []\nvalue: initial\n`,
    });
  }
  request.world.documentSnapshot = WorldDocumentStore.open({
    layout: "world_state",
    files,
  });
  const compilation = new FileNativePromptCompiler().compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  ).bootstrap;
  const index = compilation.logicalMessages
    .flatMap(({ blocks }) => blocks)
    .find(({ source }) => source === "runtime:initial-directories")!.markdown;
  const documents = new FileNativePlayDocuments(
    Object.fromEntries(files.map(({ path, contents }) => [path, contents])),
  );
  documents.bindBootstrap(compilation);
  for (const directory of [
    "",
    "empty",
    "empty/deep",
    "目录0/nested",
    "目录104/nested",
  ]) {
    const handle = `@dir-/${directory.split("/").map(encodeURIComponent).join("/")}`;
    expect(index).toContain(`- ${handle}`);
    expect(
      documents.execute(
        {
          id: directory || "root",
          name: "state_list",
          arguments: { parent: handle },
        },
        [],
      ).ok,
    ).toBe(true);
  }
  expect(compilation.provider.preload?.markdown).toContain(index);
});

test("玩家视图的实际节点绑定在提示词和精确读取中标记且不进入可写正文", () => {
  const request = input();
  const files = [
    ...request.world.documentSnapshot.files,
    {
      path: "control/player-views.yaml",
      contents: `format: narraeon.player-views/v1
views:
  - id: status
    title: 状态
    items:
      - id: place
        label: 当前地点
        select: { document: situation.current, locator: { yaml: [地点] } }
      - id: clothes
        label: 衣着
        select: { document: '@alex', locator: { yaml: [衣着] } }
`,
    },
  ];
  request.world.documentSnapshot = WorldDocumentStore.open({
    layout: "world_state",
    files,
  });
  const compiled = new FileNativePromptCompiler().compileBootstrap(request);
  const block = compiled.logicalMessages
    .flatMap(({ blocks }) => blocks)
    .find(({ source }) => source === "runtime:player-view-bindings");
  expect(block?.markdown).toContain(
    '当前地点 → @current-situation#yaml:["地点"]',
  );
  expect(block?.markdown).toContain('衣着 → @alex#yaml:["衣着"]');
  const documents = new FileNativePlayDocuments(
    Object.fromEntries(files.map(({ path, contents }) => [path, contents])),
  );
  const result = documents.execute(
    {
      id: "read",
      name: "context_read",
      arguments: { documents: ["@current-situation"] },
    },
    [],
  );
  expect(result.ok).toBe(true);
  expect(result.markdown).toContain(
    '当前地点 → @current-situation#yaml:["地点"]',
  );
  const body = result.markdown
    .split("[Writable body starts; locators are relative to this point]")[1]
    ?.split("[Writable body ends]")[0];
  expect(body).not.toContain("当前地点 →");
  expect(result.markdown).not.toContain("衣着 →");
});

test("检查点原文按消息身份去重，完整保留大段和相同文本的不同消息", () => {
  const request = input({ playerInputPlacement: "append" });
  const text = "  未被写入状态的细节。".repeat(20000) + "\n\n";
  request.world.history = {
    "message.genesis.narrator": "玩家读过的开场",
    "message.1.1.player": "同一句输入",
    "message.2.1.narrator": text,
    "message.3.1.player": "同一句输入",
  };
  request.world.additionalMaterials = [
    { kind: "history_message", message: "message.2.1.narrator" },
    { kind: "history_commit", commit: "commit:2" },
  ];
  const compiled = new FileNativePromptCompiler().compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  ).bootstrap;
  const world = compiled.logicalMessages.find(
    ({ role }) => role === "world_context",
  )!;
  expect(
    world.blocks.filter(
      ({ source }) =>
        source === "runtime:checkpoint-history:message.2.1.narrator",
    ),
  ).toHaveLength(1);
  expect(world.markdown.split(text)).toHaveLength(2);
  expect(world.markdown.split("同一句输入")).toHaveLength(3);
  expect(world.markdown.split("玩家读过的开场")).toHaveLength(2);
});

test.each([
  { locale: "zh-CN" as const, rounds: 0, checkpoint: false },
  { locale: "zh-CN" as const, rounds: 1, checkpoint: false },
  { locale: "zh-CN" as const, rounds: 0, checkpoint: true },
  { locale: "en" as const, rounds: 0, checkpoint: false },
  { locale: "en" as const, rounds: 1, checkpoint: false },
  { locale: "en" as const, rounds: 0, checkpoint: true },
])(
  "真实玩法预览不附加检查点回合提示，玩家原文保持完整：$locale/$rounds/$checkpoint",
  ({ locale, rounds, checkpoint }) => {
    const request = input({
      playerInputPlacement: "append",
      playerInput: "  我等一会儿。\n",
    });
    request.world.history =
      rounds > 0 || checkpoint
        ? {
            "message.1.1.player": "先前输入",
            "message.2.1.narrator": "先前叙事",
          }
        : {};
    if (checkpoint)
      request.world.narrativeCheckpoint = {
        contextId: "earlier-context",
        head: "commit:2",
        historyMessageId: "message.2.1.narrator",
        completedPlayerRounds: 1,
      };
    const preview = new FileNativePromptCompiler({ locale }).preview(
      request,
      builtinDefaultPlayPresetBinding(locale),
    );
    const encoded = JSON.stringify(preview.compilation.provider);
    const authorPrompt = preview.compilation.logicalMessages
      .filter(({ role }) => role === "author_instruction")
      .map(({ markdown }) => markdown)
      .join("\n");
    const runtimePrompt = preview.compilation.logicalMessages
      .filter(({ role }) => role === "runtime_system")
      .map(({ markdown }) => markdown)
      .join("\n");
    const checkpointTool = preview.playPreset!.toolUniverse.find(
      ({ name }) => name === "world_checkpoint",
    )!;
    expect(authorPrompt).toContain(
      locale === "zh-CN"
        ? "随时可以整理文档，但整理不等于检查点"
        : "Consolidation can happen anytime and is not a checkpoint",
    );
    // The gap policy is an author block; the Runtime contract only defers to it.
    const gapPolicy =
      locale === "zh-CN"
        ? "`world_checkpoint` 只用于事件之间的自然空档"
        : "Use `world_checkpoint` only at natural gaps between events";
    const deferral =
      locale === "zh-CN"
        ? "何时登记由检查点政策块规定"
        : "The checkpoint policy block decides when to register";
    expect(authorPrompt).toContain(gapPolicy);
    expect(runtimePrompt).toContain(deferral);
    expect(runtimePrompt).not.toContain(gapPolicy);
    expect(encoded).toContain(gapPolicy);
    expect(encoded).toContain(deferral);
    expect(checkpointTool.description).toContain(
      locale === "zh-CN"
        ? "整理归并无需调用"
        : "Consolidation does not need this tool",
    );
    expect(checkpointTool.inputSchema).toEqual({
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    });
    expect(preview.initialAppend?.beforePlayer).toBeUndefined();
    expect(JSON.stringify(preview)).not.toContain("checkpoint_rounds");
    expect(JSON.stringify(preview)).not.toContain("距上次检查点已完成");
    expect(JSON.stringify(preview)).not.toContain(
      "Completed player rounds since the last checkpoint",
    );
    expect(preview.initialAppend?.logical.text).toBe("  我等一会儿。\n");
    expect(preview.initialAppend?.provider.content).toBe(
      playerInputText(locale, "  我等一会儿。\n"),
    );
  },
);

test("文档软上限只报告 UTF-8 体积，实际注入按去重材料计数", () => {
  const request = input();
  request.world.documentSnapshot = WorldDocumentStore.open({
    layout: "world_state",
    files: request.world.documentSnapshot.files.map((file) =>
      file.path === "control/frame.yaml"
        ? {
            ...file,
            contents:
              file.contents.replace(
                "kind: current_situation",
                "kind: current_situation, id: scene, advisoryBytes: 10",
              ) + "maintenance:\n  documents:\n    '@current-situation': 10\n",
          }
        : file,
    ),
  });
  const compiled = new FileNativePromptCompiler().compileBootstrap(request);
  const report = compiled.maintenance;
  const read = request.world.documentSnapshot.query({
    kind: "read_document",
    document: { shortRef: "current-situation" },
  });
  if (read.kind !== "read_document") throw new Error("Missing scene document");
  expect(report?.unit).toBe("utf8_bytes");
  expect(
    report?.documents.find(({ shortRef }) => shortRef === "current-situation"),
  ).toMatchObject({
    bodyBytes: Buffer.byteLength(read.body),
    advisoryBytes: 10,
    overAdvisory: true,
    baselineKind: "unavailable",
    baselineBytes: null,
    growthBytes: null,
    growthRatio: null,
  });
  expect(report?.slots.find(({ id }) => id === "scene")).toMatchObject({
    advisoryBytes: 10,
    overAdvisory: true,
  });
  expect(report?.worldMaterialsBytes).toBe(
    Buffer.byteLength(
      compiled.logicalMessages.find(({ role }) => role === "world_context")!
        .markdown,
    ),
  );
  expect(compiled.budget.status).toBe("not_checked");
  request.world.documentMaintenance = {
    "current-situation": {
      baselineKind: "document_creation",
      baselineBytes: 0,
      lastBodyWrite: null,
      lastMetadataWrite: null,
      bodyChangedContexts: 0,
      metadataChangedContexts: 0,
    },
  };
  expect(
    new FileNativePromptCompiler()
      .compileBootstrap(request)
      .maintenance?.documents.find(
        ({ shortRef }) => shortRef === "current-situation",
      ),
  ).toMatchObject({
    baselineKind: "document_creation",
    baselineBytes: 0,
    growthRatio: null,
  });
});

test.each(["en", "zh-CN"] as const)(
  "%s bootstrap and context_read omit document write positions while preserving diagnostics",
  (locale) => {
    const request = input();
    const compiler = new FileNativePromptCompiler({ locale });
    const original = compiler.compileBootstrap(request);
    request.world.documentMaintenance = {
      "current-situation": {
        baselineKind: "document_creation",
        baselineBytes: 0,
        lastBodyWrite: null,
        lastMetadataWrite: null,
        bodyChangedContexts: 0,
        metadataChangedContexts: 0,
      },
    };
    for (const reason of [undefined, "ledger unavailable"]) {
      request.world.documentMaintenanceUnavailableReason = reason;
      const compiled = compiler.compileBootstrap(request);
      expect(compiled.logicalMessages).toEqual(original.logicalMessages);
      expect(compiled.maintenance?.unavailableReason).toBe(reason);
      expect(
        compiled.maintenance?.documents.find(
          ({ shortRef }) => shortRef === "current-situation",
        )?.baselineKind,
      ).toBe("document_creation");
      const documents = new FileNativePlayDocuments(
        Object.fromEntries(
          request.world.documentSnapshot.files.map(({ path, contents }) => [
            path,
            contents,
          ]),
        ),
      );
      documents.bindBootstrap(compiled);
      const read = documents.execute(
        {
          id: "read",
          name: "context_read",
          arguments: { documents: ["@current-situation"] },
        },
        [],
      );
      expect(read.ok).toBe(true);
      expect(read.markdown).not.toMatch(
        /Last committed write|最近写入位置|ledger unavailable/u,
      );
      expect(read.markdown).toContain("current-situation");
    }
  },
);

test("主持块分别约束玩家代理权、事实裁决与默认叙事视角", () => {
  expect(defaultPresetHostFiles["blocks/agency-default.md"]).toContain(
    "Only the player's words determine",
  );
  expect(defaultPresetHostFiles["blocks/facts.md"]).toContain(
    "An attempt is not a success, a character's claim is not a fact",
  );
  // The person lives in its own block; the prose block no longer fixes it.
  expect(defaultPresetHostFiles["blocks/prose.md"]).not.toMatch(/["“]you["”]/u);
  expect(defaultPresetHostFiles["blocks/person-second.md"]).toContain(
    'Address the player character as "you"',
  );
});

function input(
  overrides: Partial<FileNativePromptInput> = {},
): FileNativePromptInput {
  const worldFiles = {
    "control/frame.yaml": `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
  - slot:
      kind: reference_targets
      from:
        document: situation.current
        locator: { yaml: [人物] }
      maxEntries: 12
      required: false
  - slot: { kind: catalog, directory: characters, maxEntries: 24 }
  - slot: { kind: additional_materials }
`,
    "control/blocks/world-style.md":
      "# World Rules\n\nWrite durable outcomes back to their natural owner.\n",
    "state/current-situation.yaml": `$document:
  id: situation.current
  ref: current-situation
  title: 当前情境
  summary: 宿舍里的当前局面。
  aliases: []
地点: 男生宿舍 302
人物:
  - $ref: character.alex
情况: Alex正在整理球衣。
`,
    "state/characters/alex.yaml": `$document:
  id: character.alex
  ref: alex
  title: Alex
  summary: 篮球队前锋，直率护短。
  aliases: [Al]
衣着: 白色运动背心，运动短裤，拖鞋
`,
    "state/rules/cultivation.md": `---
$document:
  id: rule.cultivation
  ref: cultivation
  title: 修炼规则
  summary: 修炼阶段的自然语言规则。
  aliases: []
---
# 修炼规则

## 金丹

金丹之后才可尝试元婴。
`,
  };
  return {
    endpoint: { id: "endpoint-internal", commit: "commit-internal" },
    hostBinding: {
      hostPresetId: "host-internal",
      files: {
        "frame.yaml": `format: narraeon.host-frame/v1
roles:
  runtime_system:
    - builtin: runtime.play-contract
    - builtin: runtime.tool-contract
    - builtin: runtime.operation-contract
  author_instruction:
    - markdown: blocks/style.md
    - include: world.instructions
  world_context:
    - builtin: runtime.coverage
    - include: world.context
`,
        "blocks/style.md":
          "# Host style\n\nBe restrained and specific. Do not act for the player.\n",
      },
    },
    world: {
      controlFingerprint: "control-internal",
      documentSnapshot: WorldDocumentStore.open({
        layout: "world_state",
        files: Object.entries(worldFiles).map(([path, contents]) => ({
          path,
          contents,
        })),
      }),
      additionalMaterials: [
        {
          kind: "node",
          document: "rule.cultivation",
          locator: { markdown: ["金丹"] },
        },
      ],
    },
    playerInputPlacement: "bootstrap",
    playerInput: "I ask Alex whether we are training tonight.",
    modelBinding: {
      provider: "chat_completions",
      modelId: "test-model",
      contextWindowTokens: 32_000,
      maxOutputTokens: 2_000,
    },
    ...overrides,
  };
}

function snapshotRecord(source: FileNativePromptInput): Record<string, string> {
  return Object.fromEntries(
    source.world.documentSnapshot.files.map(({ path, contents }) => [
      path,
      contents,
    ]),
  );
}

function bindSnapshot(
  source: FileNativePromptInput,
  files: Record<string, string>,
  layout: "content_package" | "world_state" = "world_state",
): void {
  source.world.documentSnapshot = WorldDocumentStore.open({
    layout,
    files: Object.entries(files).map(([path, contents]) => ({
      path,
      contents,
    })),
  });
}

function worldWithFiles(
  change: (files: Record<string, string>) => void,
): FileNativePromptInput["world"] {
  const source = input();
  const files = snapshotRecord(source);
  change(files);
  bindSnapshot(source, files);
  return source.world;
}

describe("文件原生 PromptCompiler", () => {
  test("世界材料固定在调用方绑定的不可变文档快照中", () => {
    const source = input();
    const files = snapshotRecord(source);
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: Object.entries(files).map(([path, contents]) => ({
        path,
        contents,
      })),
    });
    source.world.documentSnapshot = snapshot;
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace("Alex正在整理球衣", "调用方稍后改成了另一局面");

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const markdown = compiled.logicalMessages
      .map((message) => message.markdown)
      .join("\n");

    expect(markdown).toContain("Alex正在整理球衣");
    expect(markdown).not.toContain("调用方稍后改成了另一局面");
  });

  test("目录、整文档与精确节点只通过 WorldDocumentStore.query 取得", () => {
    const source = input();
    const snapshot = source.world.documentSnapshot;
    const queries: string[] = [];
    const observedSnapshot = {
      id: snapshot.id,
      layout: snapshot.layout,
      logicalRoot: snapshot.logicalRoot,
      files: snapshot.files,
      status: snapshot.status,
      query(request: Parameters<WorldDocumentStore["query"]>[0]) {
        queries.push(request.kind);
        return snapshot.query(request);
      },
    } as unknown as WorldDocumentStore;
    source.world.documentSnapshot = observedSnapshot;

    new FileNativePromptCompiler().compileBootstrap(source);

    expect(queries).toContain("catalog");
    expect(queries).toContain("read_document");
    expect(queries).toContain("select_node");
    expect(queries).not.toContain("literal_search");
  });

  test("内容包与运行中世界的固定快照编译出字节稳定的等价请求", () => {
    const compiler = new FileNativePromptCompiler();
    const worldState = input();
    const expected = compiler.compileBootstrap(worldState);
    const contentPackage = input();
    const packageFiles = Object.fromEntries(
      Object.entries(snapshotRecord(contentPackage)).map(([path, contents]) => [
        path.replace(/^state\//u, "world/"),
        contents,
      ]),
    );
    bindSnapshot(contentPackage, packageFiles, "content_package");

    const actual = compiler.compileBootstrap(contentPackage);

    expect(contentPackage.world.documentSnapshot.layout).toBe(
      "content_package",
    );
    expect(actual).toEqual(expected);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
  });

  test("catalog 上限如实投影为未完整 coverage，不把首屏冒充全部目录", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "directory: characters, maxEntries: 24",
      "directory: characters, maxEntries: 1",
    );
    files["state/characters/casey.yaml"] = `$document:
  id: character.casey
  ref: casey
  title: Casey
  summary: 篮球队的替补后卫。
  aliases: []
衣着: 蓝色训练服
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(compiled.coverage).toContainEqual({
      slot: "catalog",
      source: "characters",
      status: "paged_catalog",
      complete: false,
      continuation: "state_list",
      catalogEntries: ["alex"],
    });
    expect(worldContext).toContain("Showing 1/2.");
    expect(worldContext).toContain(
      "`incomplete` means coverage was not proven",
    );
    expect(worldContext).toContain(
      "`paged_catalog` means additional entries definitely were not listed",
    );
  });

  test("reference_targets 只展开所选节点的一层显式引用", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/characters/alex.yaml"] = `${files[
      "state/characters/alex.yaml"
    ]!.trim()}\n所在地点: { $ref: place.cafeteria }\n`;
    files["state/locations/cafeteria.yaml"] = `$document:
  id: place.cafeteria
  ref: cafeteria
  title: 学生食堂
  summary: 学生用餐的公共场所。
  aliases: []
状态: 只有二层展开才会看到这句
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(worldContext).toContain('所在地点:\n  $ref: "@cafeteria"');
    expect(worldContext).not.toContain("只有二层展开才会看到这句");
  });

  test("固定注入的人物恰好在场时只注入一次，离场后仍保持固定注入", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "context:\n",
      'context:\n  - slot: { kind: document, document: "@alex" }\n',
    );
    bindSnapshot(source, files);

    const presentContext = compiler
      .compileBootstrap(source)
      .logicalMessages.find(({ role }) => role === "world_context")?.markdown;
    expect(presentContext).toContain('$ref: "@alex"');
    expect(
      presentContext?.match(/白色运动背心，运动短裤，拖鞋/gu),
    ).toHaveLength(1);

    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace("人物:\n  - $ref: character.alex", "人物: []").replace(
      "情况: Alex正在整理球衣。",
      "情况: 宿舍暂时无人。",
    );
    bindSnapshot(source, files);

    const absentContext = compiler
      .compileBootstrap(source)
      .logicalMessages.find(({ role }) => role === "world_context")?.markdown;
    expect(absentContext).not.toContain('$ref: "@alex"');
    expect(absentContext?.match(/白色运动背心，运动短裤，拖鞋/gu)).toHaveLength(
      1,
    );
  });

  test("reference_targets 即使零命中也如实报告固定来源节点已经完整查询", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace("  - $ref: character.alex", "  []");
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);

    expect(compiled.coverage).toContainEqual({
      slot: "reference_targets",
      source: '@current-situation#yaml:["人物"]',
      status: "resolved",
      complete: true,
      continuation: "context_read",
    });
  });

  test("可选引用目标损坏时 coverage 只暴露目标短引用", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
  - slot:
      kind: reference_targets
      from:
        document: situation.current
        locator: { yaml: [人物] }
      maxEntries: 12
      required: false
`;
    files["state/characters/alex.yaml"] = `${files[
      "state/characters/alex.yaml"
    ]!.trim()}\n失效关联: { $ref: character.missing }\n`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(compiled.coverage).toContainEqual({
      slot: "reference_targets",
      source: "@alex",
      status: "optional_missing",
      complete: false,
      continuation: "state_list",
    });
    expect(worldContext).not.toContain("character.alex");
  });

  test("可选节点失败时从 module 结果报告短引用和精确 locator", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
  - slot:
      kind: node
      document: situation.current
      locator: { yaml: [不存在] }
      required: false
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(compiled.coverage).toContainEqual({
      slot: "node",
      source: "@current-situation · yaml:不存在",
      status: "optional_missing",
      complete: false,
      continuation: "context_read",
    });
    expect(worldContext).not.toContain("situation.current");
  });

  test("完全无法解析的可选文档范围使用闭合占位而不回显内部身份", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: document, document: secret.internal, required: false }
  - slot:
      kind: node
      document: secret.internal
      locator: { yaml: [状态] }
      required: false
  - slot:
      kind: reference_targets
      from:
        document: secret.internal
        locator: { yaml: [人物] }
      maxEntries: 12
      required: false
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const missing = compiled.coverage.filter(
      ({ status }) => status === "optional_missing",
    );
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(missing.map(({ source: coverageSource }) => coverageSource)).toEqual(
      [
        "(document unavailable)",
        "(document unavailable) · yaml:状态",
        '(document unavailable)#yaml:["人物"]',
      ],
    );
    expect(worldContext).not.toContain("secret.internal");
  });

  test("数组对象中的嵌套引用也只投影模型可见的短引用", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace(
      "  - $ref: character.alex",
      "  - 身份: 室友\n    指向: { $ref: character.alex }",
    );
    bindSnapshot(source, files);

    const worldContext = new FileNativePromptCompiler()
      .compileBootstrap(source)
      .logicalMessages.find(({ role }) => role === "world_context")?.markdown;

    expect(worldContext).toContain("身份: 室友");
    expect(worldContext).toContain('$ref: "@alex"');
    expect(worldContext).not.toContain("character.alex");
  });

  test("大于精确节点上限的有效 YAML 整文档仍可从固定快照编译", () => {
    const source = input({
      modelBinding: {
        provider: "chat_completions",
        modelId: "large-document-model",
        contextWindowTokens: 2_000_000,
        maxOutputTokens: 2_000,
      },
    });
    const files = snapshotRecord(source);
    const largeValue = "甲".repeat(400_000);
    files["state/current-situation.yaml"] = `$document:
  id: situation.current
  ref: current-situation
  title: 当前情境
  summary: 大型但仍有效的当前局面。
  aliases: []
记录: ${largeValue}
`;
    files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(
      Buffer.byteLength(files["state/current-situation.yaml"], "utf8"),
    ).toBeGreaterThan(1024 * 1024);
    expect(worldContext).toContain(`记录: ${largeValue.slice(0, 32)}`);
    expect(compiled.coverage).toContainEqual(
      expect.objectContaining({
        slot: "current_situation",
        status: "resolved",
        complete: true,
      }),
    );
  });

  test("同一个真实编译结果同时驱动逻辑Preview和 system/user provider 请求", () => {
    const compiler = new FileNativePromptCompiler();
    const preview = compiler.preview(input());
    const compiled = compiler.compileBootstrap(input());

    expect(preview.compilation).toEqual(compiled);
    expect(compiled.logicalMessages.map(({ role }) => role)).toEqual([
      "runtime_system",
      "author_instruction",
      "world_context",
      "player_input",
    ]);
    expect(compiled.provider.messages.map(({ role }) => role)).toEqual([
      "system",
      "user",
    ]);
    expect(
      compiled.logicalMessages.every(
        ({ markdown }) => !markdown.trim().startsWith("{"),
      ),
    ).toBe(true);
    expect(
      compiled.logicalMessages.map(({ markdown }) => markdown).join("\n"),
    ).toContain("## Alex [ref: @alex · YAML]");
    expect(compiled.coverage.map(({ status }) => status)).toEqual([
      "resolved",
      "resolved",
      "resolved",
      "resolved",
      "resolved",
    ]);
    expect(compiled.tools.map(({ name }) => name)).toContain("context_read");
    const runtimeSystem = compiled.logicalMessages.find(
      ({ role }) => role === "runtime_system",
    )?.markdown;
    expect(runtimeSystem).toContain(
      "Only Runtime can formally write an operation into the world",
    );
    expect(runtimeSystem).toContain(
      "Editable host, world, and play prompts determine story semantics",
    );
    expect(runtimeSystem).toContain("Runtime call-chain rules");
    expect(runtimeSystem).toContain(
      "A response that calls any tool is an intermediate step",
    );
    expect(runtimeSystem).toContain(
      "present this turn's still-unshown content in nonempty tool-free final prose",
    );
    expect(compiled.budget).toMatchObject({
      estimator: "disabled",
      status: "not_checked",
      requiredTokens: 0,
    });
    expect(compiled.cache.stablePrefixFingerprint).toMatch(
      /^sha256:[a-f0-9]{64}$/u,
    );
    expect(compiled.cache).toMatchObject({
      strategy: "provider_managed",
      breakpoints: [],
    });
    expect(compiled.cache.estimatedCacheableBytes).toBeGreaterThan(0);
    expect(preview.leakage.status).toBe("clean");
  });

  test("YAML 引用按目标文档声明的 @短引用投影，而不是猜测文档 id 后缀", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/current-situation.yaml"] = `$document:
  id: situation.current
  ref: current-situation
  title: 当前情境
  summary: 食堂里的当前局面。
  aliases: []
地点:
  $ref: doc.opaque-location-id
人物:
  - $ref: character.alex
情况: Alex正在打饭。
`;
    files["state/locations/cafeteria.yaml"] = `$document:
  id: doc.opaque-location-id
  ref: cafeteria
  title: 学生食堂
  summary: 学生用餐的公共场所。
  aliases: []
状态: 午餐时段
`;
    bindSnapshot(source, files);

    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    const prompt = compiled.logicalMessages
      .map(({ markdown }) => markdown)
      .join("\n");
    const blockSources = compiled.logicalMessages.flatMap(({ blocks }) =>
      blocks.map(({ source: blockSource }) => blockSource),
    );

    expect(prompt).toContain('$ref: "@cafeteria"');
    expect(prompt).not.toContain("[ref: @opaque-location-id]");
    expect(blockSources).toContain("slot:current_situation:@current-situation");
    expect(blockSources).toContain("slot:reference_targets:@alex");
    expect(blockSources).toContain(
      "slot:additional_materials:@cultivation:markdown:金丹",
    );
    expect(JSON.stringify(blockSources)).not.toMatch(
      /situation\.current|doc\.opaque-location-id|rule\.cultivation/u,
    );
  });

  test("Anthropic Messages 只改变 provider role 外壳，不改变逻辑 Markdown", () => {
    const compiler = new FileNativePromptCompiler();
    const chat = compiler.compileBootstrap(input());
    const anthropic = compiler.compileBootstrap(
      input({
        modelBinding: {
          provider: "anthropic_messages",
          modelId: "claude-test",
          contextWindowTokens: 32_000,
          maxOutputTokens: 2_000,
        },
      }),
    );

    expect(anthropic.logicalMessages).toEqual(chat.logicalMessages);
    expect(anthropic.provider.system).toHaveLength(2);
    expect(anthropic.provider.messages).toEqual([
      expect.objectContaining({ role: "user" }),
    ]);
    expect(anthropic.cache).toMatchObject({
      strategy: "explicit_anthropic_blocks",
      breakpoints: ["runtime_system", "author_instruction", "world_context"],
    });
    expect(
      (
        anthropic.provider.messages[0]?.content as {
          cache_control?: unknown;
        }[]
      )[0],
    ).toMatchObject({ cache_control: { type: "ephemeral" } });
  });

  test("CLIProxyAPI 方言把稳定前缀报告为代理原生显式缓存消息", () => {
    const compiled = new FileNativePromptCompiler().compileBootstrap(
      input({
        modelBinding: {
          provider: "openai_responses",
          modelId: "claude-through-proxy",
          contextWindowTokens: 32_000,
          maxOutputTokens: 2_000,
          cacheStrategy: "explicit_cliproxyapi_message",
        },
      }),
    );

    expect(compiled.cache).toMatchObject({
      strategy: "explicit_cliproxyapi_message",
      breakpoints: ["author_instruction", "world_context"],
    });
    expect(
      (
        compiled.provider.messages[1]?.content as {
          cache_control?: unknown;
        }[]
      )[0],
    ).toMatchObject({ cache_control: { type: "ephemeral" } });
  });

  test("显式缓存策略把冻结世界正文作为同一玩法链可复用的最长 breakpoint", () => {
    const compiler = new FileNativePromptCompiler();
    const firstInput = input({
      modelBinding: {
        provider: "anthropic_messages",
        modelId: "claude-test",
        contextWindowTokens: 32_000,
        maxOutputTokens: 2_000,
      },
    });
    const secondInput = input({
      modelBinding: {
        provider: "anthropic_messages",
        modelId: "claude-test",
        contextWindowTokens: 32_000,
        maxOutputTokens: 2_000,
      },
    });
    const files = snapshotRecord(secondInput);
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace("Alex正在整理球衣。", "Alex已经离开宿舍。");
    bindSnapshot(secondInput, files);

    const first = compiler.compilePlayCallChain(
      firstInput,
      builtinDefaultPlayPresetBinding(),
    ).bootstrap;
    const second = compiler.compilePlayCallChain(
      secondInput,
      builtinDefaultPlayPresetBinding(),
    ).bootstrap;

    expect(JSON.stringify(second.provider)).not.toBe(
      JSON.stringify(first.provider),
    );
    expect(second.cache.stablePrefixFingerprint).not.toBe(
      first.cache.stablePrefixFingerprint,
    );
    expect(first.cache.breakpoints).toContain("world_context");
    expect(first.provider.system?.at(-1)).toMatchObject({
      cache_control: { type: "ephemeral" },
    });
  });

  test("append 输入不嵌入 bootstrap 且冻结完整工具全集", () => {
    const compiled = new FileNativePromptCompiler().compileBootstrap(
      input({
        playerInputPlacement: "append",
        playerInput: "Append only once",
      }),
    );

    expect(compiled.logicalMessages.map(({ role }) => role)).toEqual([
      "runtime_system",
      "author_instruction",
      "world_context",
    ]);
    expect(JSON.stringify(compiled.provider)).not.toContain("Append only once");
    // Runtime fixes the complete tool set; player-input position does not split it.
    expect(compiled.tools.map(({ name }) => name)).toEqual([
      "state_list",
      "history_list",
      "history_search",
      "history_read",
      "context_search",
      "context_read",
      "world_patch",
      "world_create",
      "world_retire",
      "world_checkpoint",
      "media_propose",
      "artifact_emit",
      "artifact_clear",
    ]);
  });

  test("玩法预设按玩家输入位置复用同一份稳定 bootstrap", () => {
    const compiler = new FileNativePromptCompiler();
    const preset = builtinDefaultPlayPresetBinding();
    const embedded = compiler.compilePlayPreset(
      input({
        playerInputPlacement: "bootstrap",
        playerInput: "Embedded player text",
      }),
      preset,
    ).bootstrap;
    const appended = compiler.compilePlayPreset(
      input({
        playerInputPlacement: "append",
        playerInput: "Appended player text",
      }),
      preset,
    ).bootstrap;

    expect(appended.logicalMessages).toEqual(
      embedded.logicalMessages.filter(({ role }) => role !== "player_input"),
    );
    expect(appended.toolUniverse).toEqual(embedded.toolUniverse);
    expect(appended.cache.stablePrefixFingerprint).toBe(
      embedded.cache.stablePrefixFingerprint,
    );
    expect(JSON.stringify(appended.provider)).not.toContain(
      "Appended player text",
    );
  });

  test("state_list 整份列出目录，history_list 保留分页，context_read 只暴露完整精确读取", () => {
    const compiled = new FileNativePromptCompiler().compileBootstrap(input());
    const stateList = compiled.tools.find(({ name }) => name === "state_list");
    const historyList = compiled.tools.find(
      ({ name }) => name === "history_list",
    );
    const contextRead = compiled.tools.find(
      ({ name }) => name === "context_read",
    );

    expect(stateList?.inputSchema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["parent"],
      properties: {
        parent: { type: "string", minLength: 1 },
      },
    });
    expect(historyList?.inputSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: [],
      properties: {
        before: { type: "string", minLength: 1 },
        after: { type: "string", minLength: 1 },
        cursor: { type: "string", minLength: 1 },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
    });
    expect(historyList?.description).toContain(
      "Historical background reflects capture-time state only, not current world state",
    );
    expect(
      historyList?.description?.match(
        /neither certifies facts nor grants character knowledge/gu,
      ),
    ).toHaveLength(1);
    expect(contextRead?.inputSchema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["documents"],
      properties: {
        documents: {
          type: "array",
          minItems: 1,
          maxItems: 32,
          items: { type: "string", minLength: 1 },
        },
      },
    });
    expect(contextRead?.description).toContain(
      "without truncation or pagination",
    );
    expect(JSON.stringify([stateList, historyList])).not.toMatch(
      /"(?:oneOf|allOf|anyOf)"/u,
    );

    expect(compiled.logicalMessages[0]?.markdown).toContain(
      "Only Runtime can formally write an operation into the world",
    );
    expect(stateList?.description).toContain("@dir-/");
    expect(stateList?.description).toContain("state directory");
    expect(stateList?.description).toContain(
      "Empty catalog directories declared by the frozen frame stay usable",
    );
    expect(historyList?.description).toContain("oldest to newest");
    expect(historyList?.description).toContain("committed timeline history");
    expect(compiled.tools.map(({ name }) => name)).toContain("world_retire");

    const chinese = fileNativeToolsForNames(
      ["state_list", "history_list"],
      "zh-CN",
    );
    expect(chinese[0]?.description).toContain("状态目录");
    expect(chinese[0]?.description).toContain("@dir-*");
    expect(chinese[0]?.description).toContain("空 catalog 目录仍可用");
    expect(chinese[1]?.description).toContain("已提交历史");
    expect(chinese[1]?.description).toContain("由旧到新");
  });

  test.each(["oldest_first", "newest_first"])(
    "历史列表按 Authority 顺序分页：%s",
    (order) => {
      const documents = new FileNativePlayDocuments({});
      const paths = [
        "message.genesis.narrator",
        "message.1.1.player",
        "message.2.1.narrator",
        "message.10.1.player",
        "message.10.2.narrator",
        "message.10.10.narrator",
        "message.100.1.player",
        "message.101.1.narrator",
        "message.1002.1.player",
      ];
      const history = paths.map((path) => ({ path, contents: path }));
      const expected = order === "oldest_first" ? paths : [...paths].reverse();
      for (const name of ["history_list", "context_list"]) {
        const actual: string[] = [];
        let cursor: string | undefined;
        do {
          const result = documents.execute(
            {
              id: "history-page",
              name,
              arguments: {
                ...(name === "context_list" ? { source: "history" } : {}),
                order,
                limit: 2,
                ...(cursor === undefined ? {} : { cursor }),
              },
            },
            history,
          );
          expect(result.ok).toBe(true);
          actual.push(
            ...Array.from(
              result.markdown.matchAll(/^- @history-message-([^,]+),/gmu),
              (match) => match[1]!,
            ),
          );
          cursor = /Next-page cursor: (\S+)/u.exec(result.markdown)?.[1];
          expect(actual.length).toBeLessThanOrEqual(paths.length);
        } while (cursor !== undefined);
        expect(actual).toEqual(expected);
        expect(history.map(({ path }) => path)).toEqual(paths);
      }
    },
  );

  test("state_list 与 history_list 在 Runtime 执行接口拒绝另一工具的参数", () => {
    const snapshot = input().world.documentSnapshot;
    const documents = new FileNativePlayDocuments(
      Object.fromEntries(
        snapshot.files.map(({ path, contents }) => [path, contents]),
      ),
    );
    const call = (name: string, arguments_: Record<string, unknown>) =>
      documents.execute({ id: name, name, arguments: arguments_ }, []);

    expect(
      call("state_list", { parent: "@dir-/", order: "newest_first" }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      call("history_list", { order: "newest_first", parent: "@dir-/" }),
    ).toMatchObject({
      ok: false,
    });
    expect(call("state_list", { parent: "@dir-/" })).toMatchObject({
      ok: true,
    });
    expect(call("history_list", { order: "newest_first" })).toMatchObject({
      ok: true,
    });
    expect(
      call("context_list", { source: "state", parent: "@dir-/" }),
    ).toMatchObject({ ok: true });
    expect(
      call("context_list", { source: "history", order: "oldest_first" }),
    ).toMatchObject({ ok: true });
  });

  test("context_read 完整返回长文档、拒绝旧形态并立即授权不限大小的写入", () => {
    const source = input();
    const files = snapshotRecord(source);
    const originalTail = "ORIGINAL-TAIL-MUST-BE-READ";
    files["state/rules/long-record.md"] = `---
$document:
  id: rule.long-record
  ref: long-record
  title: Long record
  summary: A document longer than the former read page.
  aliases: []
---
# Long record

## Archive

${"original material\n".repeat(1_000)}${originalTail}
`;
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    documents.bindBootstrap(
      new FileNativePromptCompiler().compileBootstrap(source),
    );

    const read = documents.execute(
      {
        id: "full-read",
        name: "context_read",
        arguments: { documents: ["@long-record"] },
      },
      [],
    );
    expect(read).toMatchObject({
      ok: true,
      documentResults: [
        {
          target: "@long-record",
          ok: true,
          readAuthorization: { shortRef: "long-record", locator: null },
        },
      ],
    });
    expect(read.markdown).toContain(originalTail);
    expect(read.markdown).toContain("Complete: yes");
    expect(read.markdown).not.toMatch(/This page|Next-page cursor/u);
    expect(
      documents.execute(
        {
          id: "legacy-shaped-read",
          name: "context_read",
          arguments: {
            ref: "@long-record",
            cursor: "obsolete-cursor",
            maxBytes: 4,
          },
        },
        [],
      ),
    ).toMatchObject({ ok: false, failureKind: "protocol" });

    const nodeRead = documents.execute(
      {
        id: "node-read",
        name: "context_read",
        arguments: { documents: ["@long-record#/Archive"] },
      },
      [],
    );
    expect(nodeRead).toMatchObject({
      ok: true,
      documentResults: [
        {
          target: "@long-record#/Archive",
          ok: true,
          readAuthorization: {
            shortRef: "long-record",
            locator: { markdown: ["Archive"] },
          },
        },
      ],
    });
    expect(nodeRead.markdown).toContain(originalTail);
    expect(nodeRead.markdown).not.toMatch(/This page|Next-page cursor/u);

    const historyTail = "HISTORY-TAIL-MUST-BE-READ";
    const historyRead = documents.execute(
      {
        id: "history-read",
        name: "history_read",
        arguments: { ref: "@history-message-00000001-01-narrator-aaa" },
      },
      [
        {
          path: "00000001-01-narrator-aaa.md",
          contents: `${"old narrative\n".repeat(1_000)}${historyTail}`,
        },
      ],
    );
    expect(historyRead).toMatchObject({ ok: true });
    expect(historyRead.markdown).toContain(historyTail);
    expect(historyRead.markdown).not.toMatch(/This page|Next-page cursor/u);

    const replacementTail = "REPLACEMENT-TAIL-MUST-BE-WRITTEN";
    const replacement = `# Long record\n\n${"replacement material\n".repeat(4_000)}${replacementTail}\n`;
    expect(Buffer.byteLength(replacement, "utf8")).toBeGreaterThan(64 * 1024);
    expect(
      documents.execute(
        {
          id: "large-patch",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@long-record",
                edits: [{ op: "replace_body", markdown: replacement }],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
    const revised = documents.snapshot.query({
      kind: "read_document",
      document: { shortRef: "long-record" },
    });
    if (revised.kind !== "read_document")
      throw new Error("The large replacement was not readable");
    expect(revised.body).toContain(replacementTail);

    const createdBody = `# Created large record\n\n${"created material\n".repeat(20_000)}`;
    expect(Buffer.byteLength(createdBody, "utf8")).toBeGreaterThan(256 * 1024);
    expect(
      documents.execute(
        {
          id: "large-create",
          name: "world_create",
          arguments: {
            documents: [
              {
                parent: "@dir-/",
                codec: "markdown",
                ref: "created-large-record",
                title: "Created large record",
                summary: "A write larger than the former operation cap.",
                aliases: [],
                body: createdBody,
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
  });

  test("新建内容包允许首个事件建档，并在全新编译中发现", () => {
    const source = input();
    const files = Object.fromEntries(
      minimalFileNativeContentScaffold()
        .filter(({ path }) => path !== "opening.md")
        .map(({ path, contents }) => [
          path.replace(/^world\//u, "state/"),
          contents,
        ]),
    );
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    source.world.additionalMaterials = [];
    const compiler = new FileNativePromptCompiler();
    documents.bindBootstrap(compiler.compileBootstrap(source));
    expect(
      documents.execute(
        { id: "list", name: "state_list", arguments: { parent: "@dir-/" } },
        [],
      ).markdown,
    ).toContain("Directory @dir-/events");
    expect(
      documents.execute(
        {
          id: "first-event",
          name: "world_create",
          arguments: {
            documents: [
              {
                parent: "@dir-/events",
                codec: "yaml",
                ref: "flood-rescue",
                title: "Flood rescue",
                summary: "The rescue at the old bridge.",
                aliases: [],
                body: "account: A borrowed boat brought the stranded workers ashore.",
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
    source.world.documentSnapshot = documents.snapshot;
    expect(
      compiler
        .compileBootstrap(source)
        .logicalMessages.find(({ role }) => role === "world_context")?.markdown,
    ).toContain("Flood rescue [ref: @flood-rescue]");
  });

  test("state_list 一次返回超过 20 份文档的完整目录，并忽略旧 cursor／limit 参数", () => {
    const source = input();
    const files = snapshotRecord(source);
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    documents.bindBootstrap(
      new FileNativePromptCompiler().compileBootstrap(source),
    );
    const call = (arguments_: Record<string, unknown>) =>
      documents.execute(
        { id: "list", name: "state_list", arguments: arguments_ },
        [],
      );
    for (let index = 1; index <= 25; index += 1)
      expect(
        documents.execute(
          {
            id: `create-${index}`,
            name: "world_create",
            arguments: {
              documents: [
                {
                  parent: "@dir-/",
                  codec: "yaml",
                  ref: `bulk-record-${index}`,
                  title: `Bulk record ${index}`,
                  summary: `Bulk directory entry ${index}.`,
                  aliases: [],
                  body: `index: ${index}`,
                },
              ],
            },
          },
          [],
        ),
      ).toMatchObject({ ok: true });

    const full = call({ parent: "@dir-/" });
    expect(full).toMatchObject({ ok: true });
    expect(full.markdown.match(/^- Document @bulk-record-/gmu)).toHaveLength(
      25,
    );
    expect(full.markdown).toContain("Coverage: complete");
    expect(full.markdown).toContain("Complete: yes");
    expect(full.markdown).not.toContain("This page");
    expect(full.markdown).not.toContain("Next-page cursor");

    const legacy = call({ parent: "@dir-/", limit: 1, cursor: "obsolete" });
    expect(legacy).toMatchObject({ ok: true });
    expect(legacy.markdown).toBe(full.markdown);
  });

  test("frame 声明的空 catalog 目录可发现、可创建，未声明目录不可伪造", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "  - slot: { kind: additional_materials }",
      `  - slot: { kind: catalog, directory: items, maxEntries: 24, required: false }
  - slot: { kind: additional_materials }`,
    );
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    documents.bindBootstrap(
      new FileNativePromptCompiler().compileBootstrap(source),
    );
    const call = (name: string, arguments_: Record<string, unknown>) =>
      documents.execute({ id: name, name, arguments: arguments_ }, []);

    const root = call("state_list", { parent: "@dir-/" });
    expect(root).toMatchObject({ ok: true });
    expect(root.markdown).toContain("Directory @dir-/items");
    const emptyItems = call("state_list", { parent: "@dir-/items" });
    expect(emptyItems).toMatchObject({ ok: true });
    expect(emptyItems.markdown).toContain("(empty)");
    expect(
      call("context_list", { source: "state", parent: "@dir-/" }).markdown,
    ).toContain("Directory @dir-/items");
    expect(call("state_list", { parent: "@dir-/invented" })).toMatchObject({
      ok: false,
    });
    expect(
      call("world_create", {
        documents: [
          {
            parent: "@dir-/invented",
            codec: "yaml",
            ref: "forged",
            title: "伪造文档",
            summary: "不应当被创建。",
            aliases: [],
            body: "状态: 不存在",
          },
        ],
      }),
    ).toMatchObject({ ok: false });

    expect(
      call("world_create", {
        documents: [
          {
            parent: "@dir-/items",
            codec: "yaml",
            ref: "lantern",
            title: "提灯",
            summary: "一盏可持续追踪的提灯。",
            aliases: [],
            body: "状态: 完好",
          },
        ],
      }),
    ).toMatchObject({ ok: true });
    expect(call("state_list", { parent: "@dir-/items" }).markdown).toContain(
      "Document @lantern",
    );

    source.world.documentSnapshot = documents.snapshot;
    const recompiled = new FileNativePromptCompiler().compileBootstrap(source);
    expect(
      recompiled.logicalMessages.find(({ role }) => role === "world_context")
        ?.markdown,
    ).toContain("提灯 [ref: @lantern] — 一盏可持续追踪的提灯。");
  });

  test("游玩工具可细粒度删改数组节点，并让文档退役而不销毁", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/characters/veteran.yaml"] = `$document:
  id: character.veteran
  ref: veteran
  title: 退役守卫
  summary: 已经离开当前舞台的旧城守卫。
  aliases: []
临时标记: true
经历:
  - 守卫北门
  - 离开城镇
`;
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    const initial = new FileNativePromptCompiler().compileBootstrap(source);
    documents.bindBootstrap(initial);
    expect(
      initial.logicalMessages.find(({ role }) => role === "world_context")
        ?.markdown,
    ).toContain("退役守卫 [ref: @veteran]");

    expect(
      documents.execute(
        {
          id: "read-veteran",
          name: "context_read",
          arguments: { documents: ["@veteran"] },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
    expect(
      documents.execute(
        {
          id: "patch-veteran",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@veteran",
                edits: [
                  { op: "remove", path: ["临时标记"] },
                  {
                    op: "set",
                    path: ["经历", 0],
                    value: "曾守卫北门",
                  },
                ],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
    expect(
      documents.execute(
        {
          id: "retire-veteran",
          name: "world_retire",
          arguments: { documents: [{ target: "@veteran", retired: true }] },
        },
        [],
      ),
    ).toMatchObject({ ok: true });

    source.world.documentSnapshot = documents.snapshot;
    const fresh = new FileNativePromptCompiler().compileBootstrap(source);
    expect(
      fresh.logicalMessages.find(({ role }) => role === "world_context")
        ?.markdown,
    ).not.toContain("退役守卫 [ref: @veteran]");
    const list = documents.execute(
      {
        id: "list-retired",
        name: "state_list",
        arguments: { parent: "@dir-/characters" },
      },
      [],
    );
    expect(list).toMatchObject({ ok: true });
    expect(list.markdown).toContain("@veteran");
    expect(list.markdown).toContain("retired");
    expect(
      documents.execute(
        {
          id: "read-retired",
          name: "context_read",
          arguments: { documents: ["@veteran"] },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
  });

  test("已注入完整正文的文档可只更新 summary 并保留未展示的 aliases", () => {
    const source = input();
    const files = snapshotRecord(source);
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replace("aliases: []", 'aliases: [宿舍, "302"]');
    const documents = new FileNativePlayDocuments(files);
    source.world.documentSnapshot = documents.snapshot;
    const compiled = new FileNativePromptCompiler().compileBootstrap(source);
    documents.bindBootstrap(compiled);

    expect(
      documents.execute(
        {
          id: "partial-summary",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@current-situation",
                edits: [
                  {
                    op: "set_metadata",
                    summary: "夜里的宿舍局面。",
                  },
                ],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });

    expect(
      documents.snapshot.query({
        kind: "read_document",
        document: { shortRef: "current-situation" },
      }),
    ).toMatchObject({
      kind: "read_document",
      ok: true,
      document: {
        title: "当前情境",
        summary: "夜里的宿舍局面。",
        aliases: ["宿舍", "302"],
      },
    });
    const exactRead = documents.execute(
      {
        id: "read-after-partial-summary",
        name: "context_read",
        arguments: { documents: ["@current-situation"] },
      },
      [],
    );
    expect(exactRead.markdown).toContain(
      "set_metadata updates one or more fields and preserves omitted fields",
    );
    expect(exactRead.markdown).toContain(
      'summary: 夜里的宿舍局面。\naliases:\n  - 宿舍\n  - "302"',
    );
  });

  test("world_patch 公开 schema 允许 set_metadata 提交任一非空字段子集", () => {
    const patch = new FileNativePromptCompiler()
      .compileBootstrap(input())
      .tools.find(({ name }) => name === "world_patch");
    const schema = patch?.inputSchema as {
      properties?: {
        documents?: {
          items?: {
            properties?: {
              edits?: {
                items?: {
                  oneOf?: {
                    minProperties?: number;
                    required?: string[];
                    properties?: { op?: { const?: string } };
                  }[];
                };
              };
            };
          };
        };
      };
    };
    const metadataEdit =
      schema.properties?.documents?.items?.properties?.edits?.items?.oneOf?.find(
        ({ properties }) => properties?.op?.const === "set_metadata",
      );

    expect(metadataEdit).toMatchObject({
      minProperties: 2,
      required: ["op"],
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        aliases: { type: "array" },
      },
    });
  });

  test("提示编译不从 Provider 输出配置计算预留", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input({
      modelBinding: {
        provider: "chat_completions",
        modelId: "large-output-model",
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_384,
      },
    });
    const embedded = compiler.compileBootstrap(source);
    const appended = compiler.compileBootstrap({
      ...source,
      playerInputPlacement: "append",
    });
    expect(embedded.budget.outputReserveTokens).toBe(0);
    expect(embedded.budget.forcedTailReserveTokens).toBe(0);
    expect(appended.budget.outputReserveTokens).toBe(0);
    expect(appended.budget.forcedTailReserveTokens).toBe(0);
    expect(embedded.budget.status).toBe("not_checked");
    expect(appended.budget.status).toBe("not_checked");
  });

  test("Preview不改写输入或权威状态", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const before = structuredClone({
      world: source.world,
      endpoint: source.endpoint,
    });

    compiler.preview(source);

    expect({ world: source.world, endpoint: source.endpoint }).toEqual(before);
  });

  test("必需 catalog 只关联 state 目录的直接子文档，可选空目录会明确报告缺失", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings:
  currentSituation: situation.current
instructions:
  - markdown: blocks/world-style.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: catalog, directory: states, maxEntries: 24 }
  - slot: { kind: additional_materials }
`;
    files["state/state.sam.yaml"] = `$document:
  id: status.sam-root
  ref: sam-root
  title: Sam的根级状态
  summary: 文件名带点，但不在 states 目录中。
  aliases: []
体力: 80
`;
    bindSnapshot(source, files);

    expect(() => compiler.compileBootstrap(source)).toThrow(
      expect.objectContaining<Partial<PromptCompilationError>>({
        code: "required_slot_missing",
      }),
    );

    delete files["state/state.sam.yaml"];
    files["state/states/sam.yaml"] = `$document:
  id: status.sam
  ref: sam-status
  title: Sam的当前状态
  summary: Sam频繁变化的体力与法力。
  aliases: []
体力: 80
法力: 40
`;
    bindSnapshot(source, files);
    const resolved = compiler.compileBootstrap(source);
    expect(resolved.coverage).toContainEqual(
      expect.objectContaining({
        slot: "catalog",
        source: "states",
        status: "resolved",
        complete: true,
      }),
    );
    expect(
      resolved.logicalMessages.find(({ role }) => role === "world_context")
        ?.markdown,
    ).toContain("Sam的当前状态 [ref: @sam-status]");

    delete files["state/states/sam.yaml"];
    files["control/frame.yaml"] = files["control/frame.yaml"].replace(
      "maxEntries: 24 }",
      "maxEntries: 24, required: false }",
    );
    bindSnapshot(source, files);
    const optional = compiler.compileBootstrap(source);
    expect(optional.coverage).toContainEqual({
      slot: "catalog",
      source: "states",
      status: "optional_missing",
      complete: false,
      continuation: "state_list",
      catalogEntries: [],
    });
    const optionalWorldContext = optional.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;
    expect(optionalWorldContext).toContain(
      "An `optional_missing` location may have injected nothing",
    );
    expect(optionalWorldContext).toContain("it may have injected only part");

    files["state/states/sam.yaml"] = `$document:
  id: status.sam
  ref: sam-status
  title: Sam的当前状态
  summary: Sam频繁变化的体力与法力。
  aliases: []
体力: 80
法力: 40
`;
    files["state/states/damaged.yaml"] = "broken: [yaml\n";
    bindSnapshot(source, files);
    const mixed = compiler.compileBootstrap(source);
    expect(mixed.coverage).toContainEqual({
      slot: "catalog",
      source: "states",
      status: "optional_missing",
      complete: false,
      continuation: "state_list",
      catalogEntries: ["sam-status"],
    });
    const mixedWorldContext = mixed.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;
    expect(mixedWorldContext).toContain("Sam的当前状态 [ref: @sam-status]");
    expect(mixedWorldContext).toContain("it may have injected only part");
  });

  test.each([
    [
      "模型窗口缺失",
      {
        modelBinding: {
          provider: "chat_completions",
          modelId: "invalid-model",
          contextWindowTokens: 0,
          maxOutputTokens: 2_000,
        },
      },
      "model_context_window_invalid",
    ],
    [
      "必需 slot 缺失",
      {
        world: worldWithFiles((files) => {
          files["state/current-situation.yaml"] = "";
        }),
      },
      "required_slot_missing",
    ],
    [
      "作者 slot 之间范围重叠",
      {
        world: worldWithFiles((files) => {
          files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
            "  - slot: { kind: additional_materials }\n",
            "  - slot: { kind: additional_materials }\n  - slot:\n      kind: node\n      document: situation.current\n      locator: { yaml: [情况] }\n",
          );
        }),
      },
      "material_overlap",
    ],
  ])("%s 会在发送前明确失败", (_name, override, code) => {
    const compiler = new FileNativePromptCompiler();
    expect(() =>
      compiler.compileBootstrap(
        input(override as Partial<FileNativePromptInput>),
      ),
    ).toThrow(
      expect.objectContaining<Partial<PromptCompilationError>>({ code }),
    );
  });

  test("覆盖报告把已完整注入的条目标成可直接写入，而不是邀请重读", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "  - slot: { kind: additional_materials }\n",
      "  - slot: { kind: additional_materials }\n  - slot:\n      kind: node\n      document: rule.cultivation\n      locator: { markdown: [金丹] }\n",
    );
    bindSnapshot(source, files);
    const worldContext = compiler
      .compileBootstrap(source)
      .logicalMessages.find(({ role }) => role === "world_context")?.markdown;
    expect(worldContext).toMatch(
      /^- current_situation: @current-situation · resolved · complete · full body injected$/mu,
    );
    expect(worldContext).toMatch(
      /^- reference_targets: @alex · resolved · complete · full body injected$/mu,
    );
    expect(worldContext).toMatch(
      /^- node: @cultivation · markdown:金丹 · resolved · complete · node injected$/mu,
    );
    // Entries with write authorization no longer invite another context_read.
    expect(worldContext).not.toMatch(
      /^- (current_situation|document|node): .*continue with context_read$/mu,
    );
    expect(worldContext).toContain(
      "`full body injected`: write anywhere in its body without another read, and update document metadata.",
    );
    expect(worldContext).toContain(
      "`node injected`: write only within this node and its descendants.",
    );
    // Injected text is already writable; headings expose the codec needed for locators.
    expect(worldContext).toContain(
      "Each material heading identifies its codec",
    );
    expect(worldContext).toContain(
      "## 当前情境 [ref: @current-situation · YAML]",
    );
    expect(worldContext).toContain(
      "## 修炼规则 [ref: @cultivation · Markdown]",
    );
  });

  test("history slot 把最近几条已提交叙事带进全新上下文，取最新且与清单去重", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "  - slot: { kind: additional_materials }\n",
      "  - slot: { kind: history, recent: 2 }\n  - slot: { kind: additional_materials }\n",
    );
    bindSnapshot(source, files);
    // Runtime builds history records in Authority order, which the compiler preserves.
    source.world.history = {
      "history-message-00000001-01-narrator-aaa": "最早的一段，不该被带上。",
      "history-message-00000002-01-player-bbb": "我把充电线收进背包。",
      "history-message-00000003-01-narrator-ccc":
        "Alex把那根缠成麻花的充电线拎起来晃了晃。",
    };
    const compiled = compiler.compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(worldContext).toContain("我把充电线收进背包。");
    expect(worldContext).toContain("缠成麻花的充电线拎起来晃了晃");
    expect(worldContext).not.toContain("最早的一段，不该被带上。");
    expect(
      compiled.coverage.filter(({ slot }) => slot === "history"),
    ).toHaveLength(2);

    // Re-selecting an injected history entry is deduplicated from the body.
    const withDuplicate = compiler.compileBootstrap({
      ...source,
      world: {
        ...source.world,
        additionalMaterials: [
          {
            kind: "history_message",
            message: "history-message-00000003-01-narrator-ccc",
          },
        ],
      },
    });
    const duplicateContext = withDuplicate.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;
    expect(
      duplicateContext?.match(/缠成麻花的充电线拎起来晃了晃/gu),
    ).toHaveLength(1);
    expect(duplicateContext).toContain(
      "@history-message-00000003-01-narrator-ccc",
    );
  });

  test("history slot 按权威消息顺序取最近记录并提供可导航稳定句柄", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "  - slot: { kind: additional_materials }\n",
      "  - slot: { kind: history, recent: 2 }\n  - slot: { kind: additional_materials }\n",
    );
    bindSnapshot(source, files);
    const worldId = "world-8db5ee1717946c32b054ab17";
    source.world.history = {
      [`${worldId}.message.genesis.narrator`]: "开场白不应被当成最近消息。",
      [`${worldId}.message.9.player`]: "第九组玩家原文，不应被选中。",
      [`${worldId}.message.9.narrator`]: "第九组主持叙事，不应被选中。",
      [`${worldId}.message.15.player`]: "第十五组玩家原文。",
      [`${worldId}.message.15.narrator`]: "第十五组主持叙事。",
    };

    const compiled = compiler.compileBootstrap(source);
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;

    expect(worldContext).toContain("第十五组玩家原文。");
    expect(worldContext).toContain("第十五组主持叙事。");
    expect(worldContext).not.toContain("开场白不应被当成最近消息。");
    expect(worldContext).not.toContain("第九组");
    expect(worldContext).toContain(
      `@history-message-${worldId}.message.15.player`,
    );
    expect(worldContext).toContain("position 4 · role=player · Player input");
    expect(worldContext).toContain(
      "position 5 · role=narrator · Host narrative",
    );
  });

  test("只有 genesis 开场白时 history slot 如实报告为空且不重复注入开场白", () => {
    const compiler = new FileNativePromptCompiler();
    const source = input();
    const files = snapshotRecord(source);
    files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
      "  - slot: { kind: additional_materials }\n",
      "  - slot: { kind: history }\n  - slot: { kind: additional_materials }\n",
    );
    bindSnapshot(source, files);
    source.world.history = {
      "world-one.message.genesis.narrator":
        "这段开场白不能作为 recent history 再注入。",
    };
    source.playerInputPlacement = "append";
    source.world.additionalMaterials = [
      {
        kind: "history_message",
        message: "world-one.message.genesis.narrator",
      },
    ];
    const compiled = compiler.compileBootstrap(source);
    expect(compiled.coverage).toContainEqual({
      slot: "history",
      source: "most recent 2",
      status: "resolved",
      complete: true,
      continuation: null,
    });
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;
    expect(worldContext).not.toContain(
      "这段开场白不能作为 recent history 再注入。",
    );
    expect(worldContext).toContain("Recent committed conversation");
    expect(worldContext).toContain(
      "No non-opening originals selected for injection",
    );
    expect(worldContext).toContain(
      "Do not call history tools merely to look for a previous message",
    );
  });

  test("模型选中已被 slot 注入的材料时去重而不是让整轮失败", () => {
    const compiler = new FileNativePromptCompiler();
    const compiled = compiler.compileBootstrap(
      input({
        world: {
          ...input().world,
          additionalMaterials: [
            { kind: "document", document: "situation.current" },
            { kind: "document", document: "situation.current" },
            {
              kind: "node",
              document: "situation.current",
              locator: { yaml: ["情况"] },
            },
          ],
        },
      }),
    );
    const worldContext = compiled.logicalMessages.find(
      ({ role }) => role === "world_context",
    )?.markdown;
    expect(worldContext).toContain("Alex正在整理球衣。");
    expect(worldContext?.match(/Alex正在整理球衣。/gu)).toHaveLength(1);
    expect(
      compiled.coverage.filter(({ slot }) => slot === "current_situation"),
    ).toHaveLength(1);
  });

  test("稳定正文和缓存键不受 operation、宿主路径、本地身份或内部版本影响", () => {
    const compiler = new FileNativePromptCompiler();
    const first = compiler.compileBootstrap(input());
    const secondInput = input();
    secondInput.endpoint = {
      id: "another-endpoint",
      commit: "another-commit",
      operationId: "op-2",
    };
    secondInput.hostBinding.hostPresetId = "another-host-id";
    secondInput.world.controlFingerprint = "another-version";
    secondInput.world.hostPath = "/private/machine/path";
    const second = compiler.compileBootstrap(secondInput);

    expect(second.logicalMessages).toEqual(first.logicalMessages);
    expect(second.cache.stablePrefixFingerprint).toBe(
      first.cache.stablePrefixFingerprint,
    );
    expect(JSON.stringify(second.provider)).not.toMatch(
      /another-endpoint|another-commit|op-2|another-host-id|another-version|private\/machine/u,
    );
  });
});

test("recent 注入 ref 与完整历史位置共用快照，原生消息过滤后不重新编号", () => {
  const request = input({ playerInputPlacement: "append" });
  const files = snapshotRecord(request);
  files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
    "  - slot: { kind: additional_materials }",
    "  - slot: { kind: history, recent: 3 }\n  - slot: { kind: additional_materials }",
  );
  bindSnapshot(request, files);
  request.world.history = {
    "message.genesis.narrator": "开场白",
    "message.1.1.player": "旧请求",
    "message.9.1.narrator": "  相同正文\n\n ",
    "message.10.1.narrator": "  相同正文\n\n ",
    "message.15.1.player": "我递交钥匙，这是已完成的历史行动。",
  };
  request.world.historyAlreadyAppended = ["message.10.1.narrator"];
  request.world.additionalMaterials = [
    { kind: "history_message", message: "message.9.1.narrator" },
  ];
  const compiled = new FileNativePromptCompiler().compileBootstrap(request);
  const context = compiled.logicalMessages.find(
    ({ role }) => role === "world_context",
  )!.markdown;
  expect(context).toContain("position 3");
  expect(context).toContain("position 5");
  expect(context).not.toContain("position 4");
  expect(context.match(/ {2}相同正文\n\n /gu)).toHaveLength(1);
  expect(context).toContain("not the current request");
  const documents = new FileNativePlayDocuments({});
  const read = documents.execute(
    {
      id: "injected-ref",
      name: "history_read",
      arguments: {
        ref: "@history-message-message.9.1.narrator",
        before: 1,
        after: 1,
      },
    },
    Object.entries(request.world.history).map(([path, contents]) => ({
      path,
      contents,
    })),
  );
  expect(read.ok).toBe(true);
  expect(read.markdown).toContain("position 3");
  expect(read.markdown).toContain("  相同正文\n\n ");
  expect(context).toContain("@history-message-message.9.1.narrator");
});

test("历史附加材料保留作者顺序与全局位置，检查点补充去重后明确间隔", () => {
  const request = input({ playerInputPlacement: "append" });
  request.world.history = {
    "message.genesis.narrator": "开场白",
    "message.1.1.player": "第一个问题",
    "message.1.2.narrator": "  第一个回答\n\n ",
    "message.10.1.player": "第二个问题",
    "message.10.2.narrator": "  第二个回答\n ",
    "message.100.1.narrator": "第三个回答",
  };
  request.world.additionalMaterials = [
    { kind: "history_message", message: "message.100.1.narrator" },
    { kind: "history_commit", commit: "commit:1" },
  ];
  const compiler = new FileNativePromptCompiler();
  const additional = compiler
    .compileBootstrap(request)
    .logicalMessages.find(({ role }) => role === "world_context")!.markdown;
  expect(additional.indexOf("position 6")).toBeLessThan(
    additional.indexOf("position 2"),
  );
  expect(additional).toContain(
    "may be non-contiguous; author declaration order retained",
  );
  expect(additional).toContain("  第一个回答\n\n ");
  request.world.narrativeCheckpoint = {
    head: "commit:1",
    historyMessageId: "message.1.2.narrator",
    contextId: "previous",
    completedPlayerRounds: 1,
  };
  request.world.historyAlreadyAppended = ["message.10.1.player"];
  const production = compiler.compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  );
  const blocks = production.bootstrap.logicalMessages.flatMap(
    ({ blocks }) => blocks,
  );
  const replay = blocks
    .filter(({ source }) => source.startsWith("runtime:checkpoint-history"))
    .map(({ markdown }) => markdown)
    .join("\n");
  expect(replay).toContain("position 5");
  expect(replay).toContain("position 6");
  expect(replay).not.toContain("position 4");
  expect(replay).toContain("remaining positions may have gaps");
  expect(replay).toContain(
    "Explicit current world state and revisions take precedence",
  );
  expect(
    blocks
      .map(({ markdown }) => markdown)
      .join("\n")
      .match(/第三个回答/gu),
  ).toHaveLength(1);
  const preview = compiler.preview(request, builtinDefaultPlayPresetBinding());
  expect(JSON.stringify(preview)).toContain("history_read");
  expect(JSON.stringify(preview)).toContain(
    "@history-message-message.10.2.narrator",
  );
});

test("旧会话刷新编译仍保留冻结工具定义，新会话定义只声明专用历史入口", () => {
  const compiler = new FileNativePromptCompiler();
  const request = input({ playerInputPlacement: "append" });
  const old = compiler.compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  );
  const legacyTools = old.toolUniverse.filter(
    ({ name }) => name !== "history_search" && name !== "history_read",
  );
  legacyTools.find(({ name }) => name === "history_list")!.inputSchema = {
    type: "object",
    properties: {
      order: { enum: ["newest_first", "oldest_first"] },
      limit: { type: "integer" },
      cursor: { type: ["string", "null"] },
    },
    required: ["order"],
  };
  old.bootstrap.tools = structuredClone(legacyTools);
  old.bootstrap.toolUniverse = structuredClone(legacyTools);
  request.frozenWorldContext = old.bootstrap;
  const refreshed = compiler.compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  );
  expect(refreshed.toolUniverse).toEqual(legacyTools);
  expect(refreshed.bootstrap.tools).toEqual(
    legacyTools.filter(
      ({ name }) => name !== "artifact_emit" && name !== "artifact_clear",
    ),
  );
  delete request.frozenWorldContext;
  const fresh = compiler.compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  );
  expect(fresh.toolUniverse.map(({ name }) => name)).toContain(
    "history_search",
  );
  expect(fresh.toolUniverse.map(({ name }) => name)).toContain("history_read");
  expect(
    fresh.toolUniverse.find(({ name }) => name === "context_search")!
      .inputSchema,
  ).toMatchObject({ properties: { source: { const: "state" } } });
  expect(
    fresh.toolUniverse.find(({ name }) => name === "context_read")!.description,
  ).not.toContain("history-message");
});

test("附加材料选择 genesis 时，开场只通过世界起点的完整历史补入", () => {
  const request = input({ playerInputPlacement: "append" });
  request.world.history = {
    "message.genesis.narrator": "The first bell sounds.",
    "message.1.player": "An earlier action",
  };
  request.world.additionalMaterials = [
    { kind: "history_commit", commit: "genesis" },
  ];
  const compiled = new FileNativePromptCompiler().compilePlayCallChain(
    request,
    builtinDefaultPlayPresetBinding(),
  ).bootstrap;
  expect(
    compiled.provider.preload?.markdown.split("The first bell sounds."),
  ).toHaveLength(2);
  expect(
    compiled.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .filter(({ markdown }) => markdown.includes("The first bell sounds."))
      .map(({ source }) => source),
  ).toEqual(["runtime:checkpoint-history:message.genesis.narrator"]);
  request.world.history["message.2.1.narrator"] = "A checkpoint.";
  request.world.narrativeCheckpoint = {
    head: "commit:2",
    historyMessageId: "message.2.1.narrator",
    contextId: "previous",
    completedPlayerRounds: 1,
  };
  expect(
    new FileNativePromptCompiler().compilePlayCallChain(
      request,
      builtinDefaultPlayPresetBinding(),
    ).bootstrap.provider.preload?.markdown,
  ).not.toContain("The first bell sounds.");
});

test.each(["recent", "additional", "origin"] as const)(
  "%s 历史材料与真实 Prompt Preview 使用同一已保存背景，不连续项各自可解释",
  (kind) => {
    const request = input({ playerInputPlacement: "append" });
    request.world.history = {
      "message.genesis.narrator": "开场白",
      "message.1.1.player": "明天再来。",
      "message.2.1.narrator": "后天也在这里。",
      "message.3.1.player": "下次到这里。",
    };
    request.world.historyBackgrounds = {
      "message.genesis.narrator": { kind: "snapshot", value: "时间: 起点" },
      "message.1.1.player": {
        kind: "snapshot",
        value: "时间: 第一天\n地点: 客栈",
      },
      "message.2.1.narrator": {
        kind: "narrative",
        before: "时间: 第一天\n地点: 客栈",
        after: "时间: 第二天\n地点: 山门",
      },
      "message.3.1.player": {
        kind: "snapshot",
        value: "时间: 第二天\n地点: 山门",
      },
    };
    if (kind === "recent") {
      const files = snapshotRecord(request);
      files["control/frame.yaml"] = files["control/frame.yaml"]!.replace(
        "  - slot: { kind: additional_materials }",
        "  - slot: { kind: history, recent: 3 }\n  - slot: { kind: additional_materials }",
      );
      bindSnapshot(request, files);
    } else if (kind === "additional")
      request.world.additionalMaterials = [
        { kind: "history_message", message: "message.1.1.player" },
        { kind: "history_message", message: "message.3.1.player" },
      ];
    else {
      request.world.replayHistory = true;
      request.world.historyAlreadyAppended = ["message.2.1.narrator"];
    }
    const compiler = new FileNativePromptCompiler();
    const compilation = compiler.compileBootstrap(request);
    const preview = compiler.preview(request);
    const blocks = compilation.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .filter(
        ({ markdown }) =>
          markdown.startsWith("## ") && markdown.includes("@history-message-"),
      );
    expect(blocks.length).toBeGreaterThan(0);
    const text = blocks.map(({ markdown }) => markdown).join("\n");
    expect(text).toContain("时间: 第一天");
    expect(text).toContain("时间: 第二天");
    if (kind === "origin") expect(text).toContain("时间: 起点");
    else expect(text).not.toContain("时间: 起点");
    const entries = Object.entries(request.world.history).map(
      ([path, contents]) => ({
        path,
        contents,
        background: request.world.historyBackgrounds![path]!,
      }),
    );
    for (const { markdown } of blocks) {
      const ref = /@history-message-[^\s]+/u.exec(markdown)?.[0];
      if (ref === undefined) continue;
      const tool = new FileNativePlayDocuments({}).execute(
        { id: ref, name: "history_read", arguments: { ref } },
        entries,
      );
      expect(tool.ok).toBe(true);
      expect(tool.markdown).toContain(markdown);
      expect(JSON.stringify(preview)).toContain(
        JSON.stringify(markdown).slice(1, -1),
      );
    }
  },
);

test("提示编译接受显式单文档和含 YAML 指示符的注释，拒绝真正的别名", () => {
  const compiler = new FileNativePromptCompiler();
  const request = input();
  const source = snapshotRecord(request)["control/frame.yaml"];
  const world = (extra: string) =>
    worldWithFiles((files) => {
      files["control/frame.yaml"] = `---\n${source}\n${extra}\n...\n`;
    });
  expect(() =>
    compiler.inspectWorldMaterials(world("# **bold** &foo !note")),
  ).not.toThrow();
  expect(() =>
    compiler.inspectWorldMaterials(world("extra: [*missing]")),
  ).toThrowError(expect.objectContaining({ code: "unsafe_yaml" }));
});

describe("Batch 2B mechanics, history and shared tool description contracts (#247)", () => {
  test.each(["zh-CN", "en"] as const)(
    "%s production world revision preserves shared history_* guardrails without loading historyUseGuidance",
    (locale) => {
      const compiler = new FileNativePromptCompiler({ locale });
      const preset = builtinDefaultPlayPresetBinding(locale);
      const compiled = compiler.compileWorldRevision({
        gameplay: fictionGameplay,
        worldTitle: "Revision Guardrail Check",
        epoch: { id: "epoch-247", baseHead: "head-247" },
        playPreset: preset,
        modelBinding: input().modelBinding,
        tools: worldRevisionToolDefinitions(locale, fictionGameplay),
      });
      const historyList = compiled.tools.find(
        ({ name }) => name === "history_list",
      );
      const historySearch = compiled.tools.find(
        ({ name }) => name === "history_search",
      );
      const historyRead = compiled.tools.find(
        ({ name }) => name === "history_read",
      )?.description;

      for (const tool of [historyList, historySearch]) {
        expect(tool?.inputSchema).toHaveProperty(
          "properties.cursor.description",
          expect.stringContaining("history_changed"),
        );
      }
      expect(historyRead).toBeDefined();

      if (locale === "zh-CN") {
        expect(historyList?.description).toContain("Authority 接受顺序");
        expect(historyList?.description).toContain(
          "历史背景仅说明采集时刻状态",
        );
        expect(historyList?.description).toContain("不认证事实或授予角色知识");
        expect(historyList?.description).toContain("{cursor}");
        expect(historySearch?.description).toContain("零命中不证明事件未发生");
        expect(historySearch?.description).toContain("after 须早于 before");
        expect(historySearch?.description).toContain("{cursor}");
        expect(historyRead).toContain("无摘要、无截断、无正文分页");
        expect(historyRead).toContain("只传 latest，或传 ref");
        expect(historyRead).toContain("合计最多 20 条消息，另含锚点");
      } else {
        expect(historyList?.description).toContain(
          "Authority acceptance order",
        );
        expect(historyList?.description).toContain(
          "Historical background reflects capture-time state only",
        );
        expect(historyList?.description).toContain(
          "neither certifies facts nor grants character knowledge",
        );
        expect(historyList?.description).toContain("{cursor}");
        expect(historySearch?.description).toContain(
          "Zero matches do not prove an event never happened",
        );
        expect(historySearch?.description).toContain(
          "after must precede before",
        );
        expect(historySearch?.description).toContain("{cursor}");
        expect(historyRead).toContain(
          "without summaries, truncation or body pagination",
        );
        expect(historyRead).toContain("Pass latest alone or ref");
        expect(historyRead).toContain("at most 20 messages besides the anchor");
      }
    },
  );

  test.each(["zh-CN", "en"] as const)(
    "%s tool definitions own batch settlement and specify exact ref and add_section",
    (locale) => {
      const [patch, create] = fileNativeToolsForNames(
        ["world_patch", "world_create"],
        locale,
      );
      const compiled = new FileNativePromptCompiler({
        locale,
      }).compilePlayCallChain(
        input({ playerInputPlacement: "append" }),
        builtinDefaultPlayPresetBinding(locale),
      ).bootstrap;
      const runtimeText = compiled.logicalMessages
        .filter(({ role }) => role === "runtime_system")
        .map(({ markdown }) => markdown)
        .join("\n");
      expect(patch?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.edits.items.oneOf.4.properties.path.description",
        expect.stringContaining(
          locale === "zh-CN"
            ? "[] 用于添加顶层节"
            : "[] adds a top-level section",
        ),
      );
      expect(patch?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.edits.items.oneOf.0.properties.value.description",
        expect.stringContaining(
          locale === "zh-CN" ? '{$ref:"@短引用"}' : '{$ref:"@short-ref"}',
        ),
      );
      expect(create?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.body.type",
        "string",
      );
      expect(create?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.body.description",
        expect.stringContaining(
          locale === "zh-CN" ? '{$ref:"@短引用"}' : '{$ref:"@short-ref"}',
        ),
      );
      expect(create?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.parent.description",
        expect.stringContaining("state_list"),
      );
      expect(patch?.inputSchema).toHaveProperty(
        "properties.documents.items.properties.edits.description",
        expect.stringContaining(
          locale === "zh-CN"
            ? "仅补发回执列出的失败项"
            : "After partial success, resend only the failed edits",
        ),
      );
      if (locale === "zh-CN") {
        expect(patch?.description).toContain(
          "校验本组写入资格与 $ref 对象形态",
        );
        expect(patch?.description).toContain("零写入");
        expect(patch?.description).toContain("合法项按顺序独立结算");
        expect(create?.inputSchema).toHaveProperty(
          "properties.documents.items.properties.ref.description",
          expect.stringMatching(/唯一短引用.*ASCII.*短引用冲突时整批拒绝/u),
        );
        expect(runtimeText).not.toContain(
          "单次 world_patch 先校验目标、edits 数组、写入授权与 $ref 形态",
        );
        expect(runtimeText).not.toContain("单条 edit 格式或执行失败会被跳过");
        expect(runtimeText).toContain("以真实回执的结算状态为准");
      } else {
        expect(patch?.description).toContain(
          "Runtime checks write scope and $ref object shape before any writes",
        );
        expect(patch?.description).toContain(
          "rejection leaves that group unchanged",
        );
        expect(patch?.description).toContain("Valid edits settle in order");
        expect(create?.inputSchema).toHaveProperty(
          "properties.documents.items.properties.ref.description",
          expect.stringMatching(
            /Unique short reference.*ASCII.*entire batch is rejected on ref collision/u,
          ),
        );
        expect(runtimeText).not.toContain(
          "A single world_patch first checks target, the edits array, write authorization, and $ref handle syntax",
        );
        expect(runtimeText).not.toContain(
          "an invalid or failed individual edit is skipped while others apply",
        );
        expect(runtimeText).toContain("Actual receipts determine settlement");
      }
    },
  );

  test.each(["zh-CN", "en"] as const)(
    "%s legacy frozen history tools still swap structured historyUseGuidance cleanly",
    (locale) => {
      const compiler = new FileNativePromptCompiler({ locale });
      const preset = builtinDefaultPlayPresetBinding(locale);
      const baseRequest = input({ playerInputPlacement: "append" });
      const fresh = compiler.compilePlayCallChain(
        baseRequest,
        preset,
      ).bootstrap;
      const legacyTools = [
        {
          name: "context_list",
          description: "Legacy context list tool.",
          inputSchema: {
            type: "object",
            properties: { source: { enum: ["state", "history"] } },
            required: ["source"],
          },
        },
        ...fresh.tools.filter(({ name }) => name !== "state_list"),
      ];
      const resumed = compiler.compilePlayCallChain(
        {
          ...baseRequest,
          frozenWorldContext: {
            ...fresh,
            tools: legacyTools,
            toolUniverse: legacyTools,
          },
        },
        preset,
      ).bootstrap;
      const runtimeText = resumed.logicalMessages
        .filter(({ role }) => role === "runtime_system")
        .map(({ markdown }) => markdown)
        .join("\n");
      expect(runtimeText).not.toContain("history_read {latest:4}");
      expect(runtimeText).not.toContain("history_search queries");
      expect(runtimeText).toContain(
        locale === "zh-CN"
          ? "仅用本会话冻结的旧工具定义查读最近原文"
          : "use only this session's frozen legacy tool definitions for recent originals",
      );
    },
  );
});

function directReferenceInput(context: string) {
  const request = input();
  const files = snapshotRecord(request);
  files["control/frame.yaml"] = `format: narraeon.world-frame/v1
bindings: { currentSituation: "@current-situation" }
instructions:
  - markdown: blocks/world-style.md
context:
${context}
  - slot: { kind: additional_materials }
`;
  files["state/current-situation.yaml"] += `自身: { $ref: situation.current }
重复人物: { $ref: character.alex }
传闻: "Only text @other, not a reference"
`;
  files["state/characters/alex.yaml"] += `关系:
  - $ref: place.cafeteria
  - $ref: situation.current
额外: { $ref: place.other }
`;
  files["state/locations/cafeteria.yaml"] = `$document:
  id: place.cafeteria
  ref: cafeteria
  title: 学生食堂
  summary: 学生用餐的公共场所。
  aliases: []
状态: CAFETERIA-BODY
`;
  files["state/locations/other.yaml"] = `$document:
  id: place.other
  ref: other
  title: 其他地点
  summary: 另一处地点。
  aliases: []
状态: OTHER-BODY
`;
  request.world.additionalMaterials = [];
  bindSnapshot(request, files);
  return request;
}

describe("frame 显式展开一层直接引用", () => {
  test.each([undefined, false, true])(
    "只在标记为 true 的当前情境中展开，默认不改变（%s）",
    (expand) => {
      const request = directReferenceInput(
        `  - slot: { kind: current_situation${expand === undefined ? "" : `, expandReferences: ${expand}`} }`,
      );
      const compiler = new FileNativePromptCompiler();
      const preview = compiler.preview(
        request,
        builtinDefaultPlayPresetBinding(),
      );
      const source = preview.compilation.provider.preload?.markdown ?? "";
      const refs = preview.compilation.coverage.flatMap(
        ({ readAuthorization }) =>
          readAuthorization === undefined ? [] : [readAuthorization.shortRef],
      );
      expect(refs).toEqual(
        expand === true ? ["current-situation", "alex"] : ["current-situation"],
      );
      expect(source.includes("白色运动背心，运动短裤，拖鞋")).toBe(
        expand === true,
      );
      expect(source).not.toContain("CAFETERIA-BODY");
      expect(source).not.toContain("OTHER-BODY");
      expect(source.match(/\[ref: @current-situation · YAML\]/gu)).toHaveLength(
        1,
      );
    },
  );

  test("普通与媒体直接引用共存：全文位于世界材料区，媒体只作为索引叶子", () => {
    const request =
      directReferenceInput(`  - slot: { kind: current_situation, id: "actual-source", expandReferences: true }
  - slot: { kind: document, document: "@cultivation" }`);
    const files = snapshotRecord(request);
    files["state/current-situation.yaml"] +=
      "图片: { $ref: image-a }\n待生成插画: { $ref: image-b }\n";
    files["control/player-views.yaml"] = `format: narraeon.player-views/v1
views:
  - id: status
    title: 状态
    items:
      - id: clothes
        label: 衣着
        select: { document: "@alex", locator: { yaml: [衣着] } }
`;
    const documents = new FileNativePlayDocuments(files, [
      {
        id: "image-a",
        ref: "photo-a",
        title: "Photo A",
        description: "moonlight ".repeat(30) + "FULL-MEDIA-DESCRIPTION-TAIL",
        retired: false,
        state: "ready",
      },
      {
        id: "image-b",
        ref: "photo-b",
        title: "Planned B",
        description:
          "morning clouds ".repeat(30) + "PLANNED-MEDIA-DESCRIPTION-TAIL",
        retired: false,
        state: "planned",
      },
    ]);
    request.world.documentSnapshot = documents.snapshot;
    request.world.replayHistory = true;
    request.world.history = {
      "message.genesis.narrator": "already opened",
      "message.1.1.player": "past input",
      "message.1.2.narrator": "past narrative",
    };
    request.world.additionalMaterials = [
      { kind: "document", document: "@cultivation" },
      { kind: "history_message", message: "message.1.2.narrator" },
    ];

    const compiler = new FileNativePromptCompiler();
    const materials = compiler.inspectWorldMaterials(request.world);
    const sources = materials.blocks.map(({ source }) => source);
    expect(sources).toEqual([
      "slot:current_situation:@current-situation",
      "slot:document:@cultivation",
      "slot:expanded_reference:@alex",
      "runtime:player-view-bindings",
      "runtime:checkpoint-history:notice",
      "runtime:checkpoint-history:message.genesis.narrator",
      "runtime:checkpoint-history:message.1.1.player",
      "runtime:checkpoint-history:message.1.2.narrator",
    ]);
    expect(materials.coverage.map(({ slot }) => slot)).toEqual([
      "current_situation",
      "document",
      "expanded_reference",
      "checkpoint_history",
    ]);
    expect(
      materials.coverage.flatMap(({ readAuthorization }) =>
        readAuthorization === undefined ? [] : [readAuthorization.shortRef],
      ),
    ).toEqual(["current-situation", "cultivation", "alex"]);
    expect(materials.maintenance.slots).toContainEqual(
      expect.objectContaining({
        id: "actual-source",
        documents: ["current-situation", "alex"],
      }),
    );

    const { compilation } = compiler.preview(
      request,
      builtinDefaultPlayPresetBinding(),
    );
    const preload = compilation.provider.preload?.markdown ?? "";
    expect(preload.match(/@photo-a｜Photo A｜[^\n]+｜ready/gu)).toHaveLength(1);
    expect(
      preload.match(/@photo-b｜Planned B｜[^\n]+｜planned/gu),
    ).toHaveLength(1);
    expect(preload).not.toContain("FULL-MEDIA-DESCRIPTION-TAIL");
    expect(preload).not.toContain("PLANNED-MEDIA-DESCRIPTION-TAIL");
    expect(preload).not.toContain("[ref: @photo-a · Markdown]");
    expect(preload).not.toContain("[ref: @photo-b · Markdown]");
    expect(preload).not.toContain("CAFETERIA-BODY");
    expect(preload).not.toContain("OTHER-BODY");
    expect(preload.match(/past narrative/gu)).toHaveLength(1);
    documents.bindBootstrap(compilation);
    expect(
      documents.execute(
        {
          id: "media-edit",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@photo-a",
                edits: [{ op: "set_metadata", summary: "Modified" }],
              },
              {
                target: "@photo-b",
                edits: [{ op: "set_metadata", summary: "Modified" }],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: false });
  });

  test("独立标记人物时才扩展其直接引用；重复来源和双向关系不重复", () => {
    const request =
      directReferenceInput(`  - slot: { kind: current_situation, expandReferences: true }
  - slot: { kind: document, document: "@alex", expandReferences: true }`);
    const materials = new FileNativePromptCompiler().inspectWorldMaterials(
      request.world,
    );
    expect(
      materials.coverage.flatMap(({ readAuthorization }) =>
        readAuthorization === undefined ? [] : [readAuthorization.shortRef],
      ),
    ).toEqual(["current-situation", "alex", "cafeteria", "other"]);
    const body = materials.blocks.map(({ markdown }) => markdown).join("\n");
    expect(body.match(/白色运动背心，运动短裤，拖鞋/gu)).toHaveLength(1);
    expect(body).toContain("CAFETERIA-BODY");
    expect(body).toContain("OTHER-BODY");
  });

  test("标记节点仅展开该节点的引用，普通文字与 Markdown 不展开", () => {
    const request = directReferenceInput(`  - slot: { kind: current_situation }
  - slot: { kind: node, document: "@alex", locator: { yaml: [关系] }, expandReferences: true }
  - slot: { kind: document, document: "@cultivation", expandReferences: true }`);
    const files = snapshotRecord(request);
    files["state/rules/cultivation.md"] +=
      '\nPlain @other and { $ref: "@other" }\n';
    bindSnapshot(request, files);
    const materials = new FileNativePromptCompiler().inspectWorldMaterials(
      request.world,
    );
    const body = materials.blocks.map(({ markdown }) => markdown).join("\n");
    expect(body).toContain("CAFETERIA-BODY");
    expect(body).not.toContain("OTHER-BODY");
    expect(body).not.toContain("白色运动背心，运动短裤，拖鞋");
    expect(materials.coverage).toContainEqual(
      expect.objectContaining({
        readAuthorization: { shortRef: "alex", locator: { yaml: ["关系"] } },
      }),
    );
  });

  test("自动全文合并局部节点，保留最早位置并授予实际读取的全文写资格", () => {
    const request =
      directReferenceInput(`  - slot: { kind: node, document: "@alex", locator: { yaml: [衣着] } }
  - slot: { kind: current_situation, expandReferences: true }
  - slot: { kind: node, document: "@alex", locator: { yaml: [关系] }, expandReferences: false }`);
    request.world.additionalMaterials = [
      { kind: "node", document: "@alex", locator: { yaml: ["额外"] } },
    ];
    const compiler = new FileNativePromptCompiler();
    const documents = new FileNativePlayDocuments(snapshotRecord(request));
    request.world.documentSnapshot = documents.snapshot;
    const compiled = compiler.compileBootstrap(request);
    const material =
      compiled.logicalMessages.find(({ role }) => role === "world_context")
        ?.markdown ?? "";
    expect(material.match(/\[ref: @alex · YAML\]/gu)).toHaveLength(1);
    expect(material.indexOf("[ref: @alex · YAML]")).toBeLessThan(
      material.indexOf("[ref: @current-situation · YAML]"),
    );
    expect(material).toContain("白色运动背心，运动短裤，拖鞋");
    expect(material).toContain('$ref: "@other"');
    expect(material).not.toContain("CAFETERIA-BODY");
    expect(material).not.toContain("OTHER-BODY");
    expect(
      compiled.coverage.filter(
        ({ readAuthorization }) => readAuthorization?.shortRef === "alex",
      ),
    ).toEqual([
      expect.objectContaining({
        readAuthorization: { shortRef: "alex", locator: null },
      }),
    ]);
    documents.bindBootstrap(compiled);
    expect(
      documents.execute(
        {
          id: "edit-injected",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@alex",
                edits: [{ op: "set_metadata", summary: "New summary" }],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: true });
    expect(
      documents.execute(
        {
          id: "edit-not-injected",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@cafeteria",
                edits: [{ op: "set", path: ["状态"], value: "Unknown" }],
              },
            ],
          },
        },
        [],
      ),
    ).toMatchObject({ ok: false });
  });

  test("原始手工全文与局部重叠仍然拒绝", () => {
    const request =
      directReferenceInput(`  - slot: { kind: current_situation, expandReferences: true }
  - slot: { kind: document, document: "@alex" }
  - slot: { kind: node, document: "@alex", locator: { yaml: [衣着] } }`);
    expect(() =>
      new FileNativePromptCompiler().inspectWorldMaterials(request.world),
    ).toThrow(
      expect.objectContaining<Partial<PromptCompilationError>>({
        code: "material_overlap",
      }),
    );
  });

  test("旧会话继续使用冻结材料，新上下文才展开当前引用", () => {
    const request = directReferenceInput(
      "  - slot: { kind: current_situation, expandReferences: true }",
    );
    const compiler = new FileNativePromptCompiler();
    const preset = builtinDefaultPlayPresetBinding();
    const initial = compiler.compilePlayCallChain(request, preset).bootstrap;
    request.frozenWorldContext = initial;
    const files = snapshotRecord(request);
    files["state/current-situation.yaml"] = files[
      "state/current-situation.yaml"
    ]!.replaceAll("character.alex", "place.cafeteria");
    bindSnapshot(request, files);
    const continued = compiler.compilePlayCallChain(request, preset).bootstrap;
    expect(continued.coverage).toEqual(initial.coverage);
    expect(continued.provider.preload?.markdown).not.toContain(
      "CAFETERIA-BODY",
    );
    delete request.frozenWorldContext;
    const fresh = compiler.compilePlayCallChain(request, preset).bootstrap;
    expect(fresh.provider.preload?.markdown).toContain("CAFETERIA-BODY");
    expect(
      fresh.coverage.some(
        ({ readAuthorization }) => readAuthorization?.shortRef === "alex",
      ),
    ).toBe(false);
  });

  test("内容包作者预览和真实读取授权均覆盖自动注入的全文", () => {
    const request = directReferenceInput(
      "  - slot: { kind: current_situation, expandReferences: true }",
    );
    const files = Object.fromEntries(
      Object.entries(snapshotRecord(request)).map(([path, contents]) => [
        path.replace(/^state\//u, "world/"),
        contents,
      ]),
    );
    bindSnapshot(request, files, "content_package");
    const preview = new FileNativePromptCompiler().preview(
      request,
      builtinDefaultPlayPresetBinding(),
    );
    const preload = buildAuthoringPreload({
      snapshot: WorldDocumentStore.open({
        layout: "content_package",
        files: Object.entries(files).map(([path, contents]) => ({
          path,
          contents,
        })),
      }),
      surface: contentPackageAuthoringSurface,
      locale: "en",
      revision: "test-revision",
      sourcePrefix: "preload",
      preview,
    });
    expect(preload.record.worldDocumentIds).toEqual([
      "character.alex",
      "situation.current",
    ]);
    expect(
      preload.blocks.some(({ markdown }) =>
        markdown.includes("白色运动背心，运动短裤，拖鞋"),
      ),
    ).toBe(true);
    expect(
      preload.blocks.some(({ markdown }) =>
        markdown.includes("CAFETERIA-BODY"),
      ),
    ).toBe(false);
  });
});
