import { parseDocument } from "yaml";
import { firstPartyStatusPanelPresetFilesForLocale } from "../../src/shared/first-party-player-view.ts";
import { validPlayFollowup } from "../../src/runtime/prompt/PromptCompilationCodec.ts";
import { buildPlayPresetWorkbenchSnapshot } from "../../src/runtime/play/PlayPresetWorkbench.ts";
import { FileNativeArtifactStore } from "../../src/runtime/artifact/FileNativeArtifactStore.ts";
import { ScriptedModelHost } from "../../src/runtime/model/ModelHost.ts";
import { runPlayFollowupRequests } from "../../src/runtime/play/PlayFollowupRequests.ts";
import { projectArtifactForFrontend } from "../../src/runtime/extension/FrontendExtensionBundle.ts";
import * as builtinCatalog from "../../src/shared/ordered-followups.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test, vi } from "vitest";
import { firstPartyActionChoicesPresetFiles } from "../../src/shared/first-party-action-choices.ts";
import { validatePlayPresetArtifactPayload } from "../../src/shared/artifact-payload-contract.ts";
import { appLocales } from "../../src/protocol/appPreferences.ts";
import {
  FileNativePlayPresetStore,
  applyPlayPresetStructuredEditor,
  isFrozenArtifactPresentation,
  isPlayPresetBinding,
  parsePlayPresetFiles,
  toPlayPresetStructuredEditor,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  FileNativePromptCompiler,
  createMinimalFileNativePreviewInput,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";

describe("后置请求编排", () => {
  test("停用保留旧定义及资源，保存后的实际编译不派发，重新启用恢复", () => {
    const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
    if (parsed.kind !== "valid") throw parsed.error;
    const structure = toPlayPresetStructuredEditor(parsed.definition);
    expect(structure.followupItems).toEqual([
      { id: "player_options", kind: "user", enabled: true },
      { id: "builtin:summary", kind: "builtin", enabled: false },
      { id: "package:followups", kind: "content-package", enabled: true },
      { id: "builtin:action-choices", kind: "builtin", enabled: false },
      { id: "builtin:generic-panels", kind: "builtin", enabled: false },
      { id: "builtin:artifact-debugger", kind: "builtin", enabled: false },
    ]);
    structure.followupItems![0]!.enabled = false;
    const files = applyPlayPresetStructuredEditor(
      firstPartyActionChoicesPresetFiles,
      structure,
    );
    const saved = parsePlayPresetFiles(files);
    if (saved.kind !== "valid") throw saved.error;
    expect(saved.definition.followups).toEqual(parsed.definition.followups);
    expect(files["prompts/action-choices.md"]).toBe(
      firstPartyActionChoicesPresetFiles["prompts/action-choices.md"],
    );
    const preview = new FileNativePromptCompiler().previewPlayPreset(
      createMinimalFileNativePreviewInput({
        provider: "chat_completions",
        modelId: "test",
        contextWindowTokens: 128000,
        maxOutputTokens: 16000,
        playerInput: "hello",
        playerInputPlacement: "append",
      }),
      {
        id: "test",
        name: "test",
        revision: "test",
        files,
        definition: saved.definition,
        scriptsEnabled: true,
      },
    );
    expect(preview.playPreset?.followups).toEqual([]);
  });
});

test("系统引用及组不能删除或伪造正文；编排只允许引用完整用户定义", () => {
  const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  if (parsed.kind !== "valid") throw parsed.error;
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  for (const kind of ["builtin", "content-package", "user"]) {
    expect(() =>
      applyPlayPresetStructuredEditor(firstPartyActionChoicesPresetFiles, {
        ...structure,
        followupItems: structure.followupItems!.filter(
          (item) => item.kind !== kind,
        ),
      }),
    ).toThrow();
  }
  const files = applyPlayPresetStructuredEditor(
    firstPartyActionChoicesPresetFiles,
    structure,
  );
  expect(
    parsePlayPresetFiles({
      ...files,
      "call-chain.yaml": files["call-chain.yaml"]!.replace(
        "kind: builtin",
        "kind: builtin\n    body: forged",
      ),
    }).kind,
  ).toBe("invalid");
  expect(
    parsePlayPresetFiles({
      ...files,
      "call-chain.yaml": files["call-chain.yaml"]!.replace(
        "enabled: false",
        "enabled: wrong",
      ),
    }).kind,
  ).toBe("invalid");
});

test("系统示例和用户请求按位置编译，空内容包不增加派发，旧绑定保持精确结构", () => {
  const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  if (parsed.kind !== "valid") throw parsed.error;
  const original = structuredClone(parsed.definition);
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  structure.followupItems = [
    { id: "builtin:summary", kind: "builtin", enabled: true },
    { id: "package:followups", kind: "content-package", enabled: true },
    { id: "player_options", kind: "user", enabled: true },
  ];
  const files = applyPlayPresetStructuredEditor(
    firstPartyActionChoicesPresetFiles,
    structure,
  );
  const saved = parsePlayPresetFiles(files);
  if (saved.kind !== "valid") throw saved.error;
  const compiler = new FileNativePromptCompiler();
  const preview = compiler.previewPlayPreset(
    createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "test",
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
      playerInput: "hello",
      playerInputPlacement: "append",
    }),
    {
      id: "test",
      name: "test",
      revision: "test",
      files,
      definition: saved.definition,
      scriptsEnabled: true,
    },
  );
  expect(preview.playPreset?.followups.map((item) => item.id)).toEqual([
    "builtin:summary",
    "player_options",
  ]);
  expect(
    preview.playPreset?.followups[0]?.logicalMessages[0]?.markdown,
  ).toContain("brief scene recap");
  expect(preview.playPreset?.followups[0]?.allowedTools).toEqual([
    "artifact_emit",
    "artifact_clear",
  ]);
  expect(parsed.definition).toEqual(original);
  const restored = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  expect(restored).toEqual({ kind: "valid", definition: original });
});

test("已迁移预设拒绝原始保存降级删除系统示例，重启和导出保留关闭定义", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-ordered-followups-"));
  try {
    const store = new FileNativePlayPresetStore(root);
    await store.initialize();
    const created = await store.create(
      "Ordered followups",
      firstPartyActionChoicesPresetFiles,
    );
    const structure = created.preset.structure!;
    structure.followupItems![0]!.enabled = false;
    const saved = await store.save({
      presetId: created.preset.id,
      name: created.preset.name,
      files: created.preset.files,
      structure,
    });
    await store.apply(created.preset.id);
    await store.select(created.preset.id);
    const legacy = parseDocument(
      firstPartyActionChoicesPresetFiles["call-chain.yaml"]!,
    );
    legacy.set("format", "narraeon.play-call-chain/v1");
    legacy.delete("followupItems");
    await expect(
      store.save({
        presetId: created.preset.id,
        name: created.preset.name,
        files: {
          ...(saved.preset.draft?.files ?? saved.preset.files),
          "call-chain.yaml": legacy.toString(),
        },
      }),
    ).rejects.toThrow();
    const restarted = new FileNativePlayPresetStore(root);
    const binding = await restarted.bindRevision(created.preset.id);
    expect(binding.definition.followupItems?.[0]?.enabled).toBe(false);
    expect(binding.files).toEqual(
      saved.preset.draft?.files ?? saved.preset.files,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("内置更新改变新编译，用户克隆及已编译快照仍保留原文", () => {
  const example = builtinCatalog.builtinFollowupExample("en");
  const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  if (parsed.kind !== "valid") throw parsed.error;
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  structure.followups.push({
    ...example.definition,
    id: "my_copy",
    prompt: { role: "author_instruction", path: "prompts/my-copy.md" },
    artifacts: example.definition.artifacts.map((artifact) => ({
      ...artifact,
      channel: "my.copy",
    })),
  });
  structure.followupItems!.push({ id: "my_copy", kind: "user", enabled: true });
  structure.followupItems!.find((item) => item.kind === "builtin")!.enabled =
    true;
  const files = applyPlayPresetStructuredEditor(
    {
      ...firstPartyActionChoicesPresetFiles,
      "prompts/my-copy.md": example.body,
    },
    structure,
  );
  const saved = parsePlayPresetFiles(files);
  if (saved.kind !== "valid") throw saved.error;
  const binding = {
    id: "test",
    name: "test",
    revision: "test",
    files,
    definition: saved.definition,
    scriptsEnabled: true,
  };
  const input = createMinimalFileNativePreviewInput({
    provider: "chat_completions",
    modelId: "test",
    contextWindowTokens: 128000,
    maxOutputTokens: 16000,
    playerInput: "hello",
    playerInputPlacement: "append",
  });
  const compiler = new FileNativePromptCompiler();
  const previous = compiler.previewPlayPreset(input, binding).playPreset!;
  const spy = vi
    .spyOn(builtinCatalog, "builtinFollowupExample")
    .mockReturnValue({ ...example, body: "UPDATED APPLICATION EXAMPLE" });
  try {
    const current = compiler.previewPlayPreset(input, binding).playPreset!;
    expect(
      current.followups.find((item) => item.id === "builtin:summary")!
        .logicalMessages[0]!.markdown,
    ).toContain("UPDATED APPLICATION EXAMPLE");
    expect(
      current.followups.find((item) => item.id === "my_copy")!
        .logicalMessages[0]!.markdown,
    ).toContain(example.body);
    expect(
      previous.followups.find((item) => item.id === "builtin:summary")!
        .logicalMessages[0]!.markdown,
    ).toContain(example.body);
    expect(
      previous.followups.find((item) => item.id === "builtin:summary")!
        .logicalMessages[0]!.markdown,
    ).not.toContain("UPDATED APPLICATION EXAMPLE");
  } finally {
    spy.mockRestore();
  }
});

test("系统身份实际派发并冷恢复产物；应用修改产物声明不改变历史显示", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-builtin-followup-"));
  const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  if (parsed.kind !== "valid") throw parsed.error;
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  structure.followupItems!.forEach((item) => {
    item.enabled =
      item.id === "builtin:summary" || item.kind === "content-package";
  });
  const files = applyPlayPresetStructuredEditor(
    firstPartyActionChoicesPresetFiles,
    structure,
  );
  const saved = parsePlayPresetFiles(files);
  if (saved.kind !== "valid") throw saved.error;
  const binding = {
    id: "test",
    name: "test",
    revision: "test",
    files,
    definition: saved.definition,
    scriptsEnabled: false,
  };
  const preview = new FileNativePromptCompiler().previewPlayPreset(
    createMinimalFileNativePreviewInput({
      provider: "chat_completions",
      modelId: "test",
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
      playerInput: "hello",
      playerInputPlacement: "append",
    }),
    binding,
  );
  const frozen = structuredClone(preview.playPreset!.followups[0]!);
  expect(validPlayFollowup(frozen)).toBe(true);
  expect(
    validPlayFollowup({
      ...frozen,
      frozenResources: { files: {}, mount: ["story"] },
    }),
  ).toBe(false);
  expect(
    isFrozenArtifactPresentation({
      declaration: frozen.artifacts[0],
      files: {},
      mount: ["story"],
    }),
  ).toBe(false);
  expect(
    validPlayFollowup({
      ...frozen,
      frozenResources: { files: {}, mount: "invalid" },
    }),
  ).toBe(false);
  expect(
    validPlayFollowup({
      ...frozen,
      frozenResources: { files: { "x.css": 1 }, mount: "story" },
    }),
  ).toBe(false);
  const host = new ScriptedModelHost({
    binding: {
      provider: "chat_completions",
      endpointFingerprint: "test",
      modelId: "test",
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
      protocolConfigFingerprint: "test",
    },
    steps: [
      {
        outcome: "response",
        toolCalls: [
          {
            id: "emit",
            name: "artifact_emit",
            arguments: { output: "recap", payload: "Frozen recap" },
          },
        ],
      },
    ],
  });
  try {
    const run = await runPlayFollowupRequests({
      artifacts: new FileNativeArtifactStore(root),
      modelHost: host,
      followups: preview.playPreset!.followups,
      bootstrap: preview.compilation,
      prefix: [],
      toolStrategy: preview.compilation.toolStrategy,
      context: {
        worldId: "world",
        parentHead: "genesis",
        operationId: "run",
        playPresetId: binding.id,
        playPresetRevision: binding.revision,
        playPresetScriptsEnabled: false,
      },
      head: "commit:1",
      maxOutputTokens: 16000,
    });
    expect(run.outcomes).toMatchObject([
      { id: "builtin:summary", toolCalls: [{ ok: true }] },
    ]);
    const example = builtinCatalog.builtinFollowupExample("en");
    const spy = vi
      .spyOn(builtinCatalog, "builtinFollowupExample")
      .mockReturnValue({
        ...example,
        definition: {
          ...example.definition,
          artifacts: [
            { ...example.definition.artifacts[0]!, name: "new_output" },
          ],
        },
      });
    try {
      const records = await new FileNativeArtifactStore(
        root,
      ).readActiveProjection("world");
      expect(records).toHaveLength(1);
      expect(records[0]?.requestId).toBe("builtin:summary");
      expect(projectArtifactForFrontend(records[0]!, binding)).toMatchObject({
        status: "ready",
        mount: "story",
        declaration: { outputName: "recap" },
      });
      expect(projectArtifactForFrontend(records[0]!, null)).toMatchObject({
        status: "ready",
        mount: "story",
        declaration: { outputName: "recap" },
      });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("旧推荐方案稳定保留，内置默认范围经便携导入导出保留且不授予方案脚本权限", async () => {
  const root = await mkdtemp(
    join(tmpdir(), "narraeon-builtin-extensions-portable-"),
  );
  try {
    const store = new FileNativePlayPresetStore(root);
    const source = (
      await store.create(
        "Old complete action choices",
        firstPartyActionChoicesPresetFiles,
      )
    ).preset;
    const legacy = await store.bindRevision(source.id, source.revision);
    const structure = toPlayPresetStructuredEditor(legacy.definition);
    expect(isPlayPresetBinding(legacy)).toBe(true);
    expect(
      legacy.definition.followupItems?.find(
        (item) => item.id === "builtin:action-choices",
      ),
    ).toBeUndefined();
    expect(
      structure.followupItems?.find(
        (item) => item.id === "builtin:action-choices",
      ),
    ).toMatchObject({ enabled: false });
    const preview = (binding: typeof legacy) =>
      new FileNativePromptCompiler().previewPlayPreset(
        createMinimalFileNativePreviewInput({
          provider: "chat_completions",
          modelId: "test",
          contextWindowTokens: 64000,
          maxOutputTokens: 8192,
          playerInput: "Hello",
          playerInputPlacement: "append",
        }),
        binding,
      ).playPreset!;
    expect(preview(legacy).followups.map(({ id }) => id)).toEqual([
      "player_options",
    ]);
    structure.followupItems!.find(
      (item) => item.id === "builtin:generic-panels",
    )!.enabled = true;
    structure.statusPanelEnabled = true;
    const saved = await store.save({
      presetId: source.id,
      files: source.files,
      structure,
      name: source.name,
    });
    const exported = await store.exportPortable(saved.preset.id);
    const imported = (
      await store.importPortable({ name: "Portable", files: exported })
    ).preset;
    const restored = await store.bindRevision(imported.id, imported.revision);
    expect(restored.scriptsEnabled).toBe(false);
    expect(restored.definition.statusPanelEnabled).toBe(true);
    expect(restored.definition.followups).toEqual(legacy.definition.followups);
    expect(restored.files["scripts/player-options.js"]).toBe(
      legacy.files["scripts/player-options.js"],
    );
    const compiled = preview(restored);
    expect(compiled.followups.map(({ id }) => id)).toEqual([
      "player_options",
      "builtin:generic-panels",
    ]);
    expect(compiled.followups.every(validPlayFollowup)).toBe(true);
    expect(
      compiled.mounts.filter(({ channel }) =>
        channel.startsWith("builtin:generic-panels:"),
      ),
    ).toEqual([
      { channel: "builtin:generic-panels:generic.markdown", mount: "story" },
      { channel: "builtin:generic-panels:generic.html", mount: "sidebar" },
      { channel: "builtin:generic-panels:generic.debug", mount: "debug" },
    ]);
    const draft = toPlayPresetStructuredEditor(restored.definition);
    draft.followupItems!.find(
      ({ id }) => id === "builtin:action-choices",
    )!.enabled = true;
    for (const locale of appLocales) {
      const workbench = buildPlayPresetWorkbenchSnapshot(
        restored,
        undefined,
        { files: restored.files, structure: draft },
        locale,
      );
      const shipped = workbench.artifactPreviews.find(
        ({ requestId }) => requestId === "builtin:action-choices",
      )!;
      expect(shipped).toMatchObject({
        mount: "composer_above",
        renderer: { trustedLocalCode: true },
      });
      expect(
        validatePlayPresetArtifactPayload(
          shipped.declaration.payloadContract,
          shipped.rawPayload,
        ),
      ).toMatchObject({ ok: true });
      expect(
        workbench.artifactPreviews.find(
          ({ requestId }) => requestId === "player_options",
        )?.renderer,
      ).toMatchObject({ scripts: [], trustedLocalCode: false });
    }
    expect(
      parsePlayPresetFiles({
        ...restored.files,
        "orchestration.yaml": restored.files["orchestration.yaml"]!.replace(
          "statusPanelEnabled: true",
          "statusPanelEnabled: yes",
        ),
      }).kind,
    ).toBe("invalid");
    expect(isPlayPresetBinding(legacy)).toBe(true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("仅样式的产物在工作台保留与生产相同资源", () => {
  const parsed = parsePlayPresetFiles(firstPartyActionChoicesPresetFiles);
  if (parsed.kind !== "valid") throw parsed.error;
  const structure = toPlayPresetStructuredEditor(parsed.definition);
  structure.followups[0]!.artifacts = [
    {
      ...builtinCatalog.builtinFollowupExample("en").definition.artifacts[0]!,
      channel: "css.only",
      assets: ["assets/only.css"],
    },
  ];
  structure.extensionRefs.push("assets/only.css");
  const files = applyPlayPresetStructuredEditor(
    {
      ...firstPartyActionChoicesPresetFiles,
      "assets/only.css": "body { color: red; }",
    },
    structure,
  );
  const saved = parsePlayPresetFiles(files);
  if (saved.kind !== "valid") throw saved.error;
  const binding = {
    id: "test",
    name: "test",
    revision: "test",
    files,
    definition: saved.definition,
    scriptsEnabled: false,
  };
  const preview = buildPlayPresetWorkbenchSnapshot(
    binding,
  ).artifactPreviews.find((item) => item.requestId === "player_options")!;
  expect(preview.renderer).toEqual({
    mode: "document",
    scripts: [],
    assets: [{ id: "assets/only.css", source: "body { color: red; }" }],
    trustedLocalCode: false,
  });
});

test("作者、游玩、后置与纯界面连续结构化保存互相保留，关闭定义及资源可再启用", () => {
  let files = firstPartyStatusPanelPresetFilesForLocale("en");
  const parse = () => {
    const result = parsePlayPresetFiles(files);
    if (result.kind !== "valid") throw result.error;
    return toPlayPresetStructuredEditor(result.definition);
  };
  const structure = parse();
  structure.authorPrompts!.push({
    kind: "user",
    id: "author-integration",
    name: "Author",
    enabled: true,
    body: "AUTHOR RETAINED",
  });
  structure.playPrompts!.push({
    kind: "user",
    id: "play-integration",
    name: "Play",
    enabled: true,
    body: "PLAY RETAINED",
  });
  const example = builtinCatalog.builtinFollowupExample("en");
  structure.extensionRefs.push("assets/saved-user.css");
  structure.followups.push({
    ...example.definition,
    id: "saved-user",
    prompt: { role: "author_instruction", path: "prompts/saved-user.md" },
    artifacts: example.definition.artifacts.map((artifact) => ({
      ...artifact,
      channel: "saved.user",
      assets: ["assets/saved-user.css"],
    })),
  });
  structure.followupItems!.push({
    kind: "user",
    id: "saved-user",
    enabled: false,
  });
  files = applyPlayPresetStructuredEditor(
    {
      ...files,
      "prompts/saved-user.md": "SAVED FOLLOWUP",
      "assets/saved-user.css": "body { color: red; }",
    },
    structure,
  );
  const interfaceEdit = parse();
  interfaceEdit.playerViewPanels[0]!.config.title = "Edited interface";
  files = applyPlayPresetStructuredEditor(files, interfaceEdit);
  const authorEdit = parse();
  expect(authorEdit.authorPrompts).toEqual(structure.authorPrompts);
  expect(authorEdit.playPrompts).toEqual(structure.playPrompts);
  expect(authorEdit.followups).toEqual(structure.followups);
  expect(authorEdit.followupItems).toEqual(structure.followupItems);
  const author = authorEdit.authorPrompts!.find(
    (item) => item.id === "author-integration",
  )!;
  if (author.kind !== "user") throw new Error("Missing author fixture");
  author.enabled = false;
  files = applyPlayPresetStructuredEditor(files, authorEdit);
  const followupEdit = parse();
  expect(followupEdit.playerViewPanels).toEqual(interfaceEdit.playerViewPanels);
  expect(followupEdit.authorPrompts).toEqual(authorEdit.authorPrompts);
  followupEdit.followupItems!.find(
    (item) => item.id === "saved-user",
  )!.enabled = true;
  files = applyPlayPresetStructuredEditor(files, followupEdit);
  expect(parse().followups).toEqual(structure.followups);
  expect(parse().playerViewPanels).toEqual(interfaceEdit.playerViewPanels);
  expect(files["assets/saved-user.css"]).toBe("body { color: red; }");
  expect(files["prompts/saved-user.md"]).toBe("SAVED FOLLOWUP");
});
