import { expect, test } from "vitest";
import { parse, stringify } from "yaml";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";
import {
  builtinDefaultPlayPresetBinding,
  presetHostBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { FileNativePromptCompiler } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";

type PatchEdit = Record<string, unknown>;

function files() {
  return {
    ...Object.fromEntries(
      minimalFileNativeContentScaffold("en")
        .filter(({ path }) => path !== "opening.md")
        .map(({ path, contents }) => [
          path.replace(/^world\//u, "state/"),
          contents,
        ]),
    ),
    "state/characters/qin.yaml": stringify({
      $document: {
        id: "person.qin",
        ref: "qin",
        title: "Qin",
        summary: "A courier.",
        aliases: [],
      },
      relationship: "Just met",
      knowledge: "A private suspicion",
      location: "Ferry",
    }),
  };
}

function compile(documents: FileNativePlayDocuments) {
  const preset = builtinDefaultPlayPresetBinding();
  return new FileNativePromptCompiler().compilePlayCallChain(
    {
      endpoint: { id: "test", commit: "commit:0" },
      hostBinding: presetHostBinding(preset),
      modelBinding: {
        provider: "chat_completions",
        modelId: "test",
        contextWindowTokens: 64000,
        maxOutputTokens: 2000,
      },
      playerInput: "Continue",
      playerInputPlacement: "append",
      world: {
        documentSnapshot: documents.snapshot,
        controlFingerprint: "test",
        additionalMaterials: [],
        history: {},
      },
    },
    preset,
  ).bootstrap;
}

function patch(documents: FileNativePlayDocuments, key: string, value: string) {
  return documents.execute(
    {
      id: `patch-${key}`,
      name: "world_patch",
      arguments: {
        documents: [
          {
            target: "@qin",
            edits: [{ op: "set", path: [key], value }],
          },
        ],
      },
    },
    [],
  );
}

test("a refreshed prefix merges exact old scopes with new material without granting siblings or old directories", () => {
  const original = new FileNativePlayDocuments(files());
  original.bindBootstrap(compile(original));
  expect(
    original.execute(
      {
        id: "read",
        name: "context_read",
        arguments: { documents: ["@qin#/relationship"] },
      },
      [],
    ).ok,
  ).toBe(true);
  expect(patch(original, "relationship", "Lent an umbrella").ok).toBe(true);
  original.acceptCommittedState();
  const current = Object.fromEntries(
    original.snapshot.files.map(({ path, contents }) => [path, contents]),
  );
  current["control/frame.yaml"] = current["control/frame.yaml"]!.replace(
    "  - slot: { kind: catalog, directory: items, maxEntries: 24, required: false }\n",
    "",
  ).replace(
    "context:\n",
    "context:\n  - slot: { kind: node, document: '@qin', locator: { yaml: [location] } }\n",
  );
  const refreshed = new FileNativePlayDocuments(current);
  refreshed.bindBootstrap(compile(refreshed));
  // A refreshed prefix does not carry the old read proof; the read is repeated.
  expect(
    patch(refreshed, "relationship", "Trust after keeping a promise").ok,
  ).toBe(false);
  expect(
    refreshed.execute(
      {
        id: "reread",
        name: "context_read",
        arguments: { documents: ["@qin#/relationship"] },
      },
      [],
    ).ok,
  ).toBe(true);
  expect(
    patch(refreshed, "relationship", "Trust after keeping a promise").ok,
  ).toBe(true);
  expect(patch(refreshed, "location", "Clinic").ok).toBe(true);
  expect(patch(refreshed, "knowledge", "Forged knowledge").ok).toBe(false);
  expect(
    refreshed.execute(
      {
        id: "create",
        name: "world_create",
        arguments: {
          documents: [
            {
              parent: "@dir-/items",
              codec: "yaml",
              ref: "umbrella",
              title: "Umbrella",
              summary: "An umbrella",
              aliases: [],
              body: "owner: player",
            },
          ],
        },
      },
      [],
    ).ok,
  ).toBe(false);
});

test("a changed state tree or a fresh context cannot reuse an old read authorization", () => {
  const original = new FileNativePlayDocuments(files());
  original.bindBootstrap(compile(original));
  expect(
    original.execute(
      { id: "read", name: "context_read", arguments: { documents: ["@qin"] } },
      [],
    ).ok,
  ).toBe(true);
  const changed = files();
  changed["state/characters/qin.yaml"] = changed[
    "state/characters/qin.yaml"
  ].replace("Just met", "Explicitly revised");
  const refreshed = new FileNativePlayDocuments(changed);
  refreshed.bindBootstrap(compile(refreshed));
  expect(patch(refreshed, "relationship", "Stale overwrite").ok).toBe(false);
  const fresh = new FileNativePlayDocuments(files());
  fresh.bindBootstrap(compile(fresh));
  expect(patch(fresh, "relationship", "Unauthorized").ok).toBe(false);
});

test.each([
  {
    name: "removed map node",
    contents: "pending: Clinic visit\n",
    ref: "@qin#/pending",
    edit: { op: "remove", path: ["pending"] },
  },
  {
    name: "removed array item",
    contents: "tasks: [Clinic visit, Private delivery]\n",
    ref: "@qin#/tasks/0",
    edit: { op: "remove", path: ["tasks", 0] },
  },
  {
    name: "renamed Markdown section",
    contents: "# Qin\n\n## Pending\nClinic visit\n\n## Private\nDelivery\n",
    ref: "@qin#/Pending",
    edit: {
      op: "rename_section",
      path: ["Pending"],
      title: "Done",
    },
  },
] satisfies {
  name: string;
  contents: string;
  ref: string;
  edit: PatchEdit;
}[])("$name cannot leave a stale scope in a read authorization", (scenario) => {
  const current: Record<string, string> = files();
  const header =
    current["state/characters/qin.yaml"]!.split("relationship:")[0]!;
  if (scenario.name === "renamed Markdown section") {
    delete current["state/characters/qin.yaml"];
    current["state/characters/qin.md"] =
      `---\n${header}---\n${scenario.contents}`;
  } else current["state/characters/qin.yaml"] += scenario.contents;
  const original = new FileNativePlayDocuments(current);
  original.bindBootstrap(compile(original));
  const denied = original.execute(
    {
      id: "denied",
      name: "world_patch",
      arguments: { documents: [{ target: "@qin", edits: [scenario.edit] }] },
    },
    [],
    { locale: "zh-CN" },
  );
  expect(denied.markdown).toContain(
    JSON.stringify({ documents: [scenario.ref] }),
  );
  expect(denied.markdown).not.toContain("Clinic visit");
  expect(
    original.execute(
      {
        id: "read",
        name: "context_read",
        arguments: { documents: [scenario.ref] },
      },
      [],
    ).ok,
  ).toBe(true);
  expect(
    original.execute(
      {
        id: "remove",
        name: "world_patch",
        arguments: { documents: [{ target: "@qin", edits: [scenario.edit] }] },
      },
      [],
    ).ok,
  ).toBe(true);
  const refreshed = new FileNativePlayDocuments(
    Object.fromEntries(
      original.snapshot.files.map(({ path, contents }) => [path, contents]),
    ),
  );
  expect(() => refreshed.bindBootstrap(compile(refreshed))).not.toThrow();
  expect(patch(refreshed, "knowledge", "Unseen").ok).toBe(false);
  if (scenario.name === "removed array item") {
    expect(
      refreshed.execute(
        {
          id: "shifted",
          name: "world_patch",
          arguments: {
            documents: [
              {
                target: "@qin",
                edits: [
                  {
                    op: "set",
                    path: ["tasks", 0],
                    value: "Overwritten",
                  },
                ],
              },
            ],
          },
        },
        [],
      ).ok,
    ).toBe(false);
  }
});

test("a batch cannot use a removed array scope to overwrite its unread successor", () => {
  const current = files();
  current["state/characters/qin.yaml"] +=
    "tasks: [Clinic visit, Private delivery]\n";
  const documents = new FileNativePlayDocuments(current);
  expect(
    documents.execute(
      {
        id: "read",
        name: "context_read",
        arguments: { documents: ["@qin#/tasks/0"] },
      },
      [],
    ).ok,
  ).toBe(true);
  expect(
    documents.execute(
      {
        id: "batch",
        name: "world_patch",
        arguments: {
          documents: [
            {
              target: "@qin",
              edits: [
                { op: "remove", path: ["tasks", 0] },
                {
                  op: "set",
                  path: ["tasks", 0],
                  value: "Overwritten",
                },
              ],
            },
          ],
        },
      },
      [],
    ).ok,
  ).toBe(false);
  expect(
    documents.snapshot.files.find(({ path }) => path.endsWith("qin.yaml"))!
      .contents,
  ).toContain("[Clinic visit, Private delivery]");
});

function patchCall(edits: unknown) {
  return {
    id: "patch-string-edits",
    name: "world_patch",
    arguments: { documents: [{ target: "@qin", edits }] },
  };
}

function storedQin(documents: FileNativePlayDocuments) {
  documents.acceptCommittedState();
  const file = documents.snapshot.files.find(
    ({ path }) => path === "state/characters/qin.yaml",
  );
  return parse(file!.contents) as Record<string, unknown>;
}

test("world_patch executes edits sent as a JSON string and notes the repair", () => {
  const documents = new FileNativePlayDocuments(files());
  documents.bindBootstrap(compile(documents));
  expect(
    documents.execute(
      { id: "read", name: "context_read", arguments: { documents: ["@qin"] } },
      [],
    ).ok,
  ).toBe(true);
  const call = patchCall(
    '[{"op":"set","path":["relationship"],"value":"Lent an umbrella"}]',
  );
  const result = documents.execute(call, []);
  expect(result.ok).toBe(true);
  expect(result.markdown).toMatch(/Runtime note[^\n]*"documents\[0\]\.edits"/u);
  expect(call.arguments.documents[0]!.edits).toBe(
    '[{"op":"set","path":["relationship"],"value":"Lent an umbrella"}]',
  );
  expect(storedQin(documents).relationship).toBe("Lent an umbrella");
});

test("a value that looks like JSON inside an edit stays a string", () => {
  const documents = new FileNativePlayDocuments(files());
  documents.bindBootstrap(compile(documents));
  expect(
    documents.execute(
      { id: "read", name: "context_read", arguments: { documents: ["@qin"] } },
      [],
    ).ok,
  ).toBe(true);
  const result = documents.execute(
    patchCall([{ op: "set", path: ["relationship"], value: "[1,2]" }]),
    [],
  );
  expect(result.ok).toBe(true);
  expect(result.markdown ?? "").not.toContain("Runtime note");
  expect(storedQin(documents).relationship).toBe("[1,2]");
});

test.each([
  {
    edits: [{ op: "set", path: '["relationship"]', value: "[1,2]" }],
    paths: '"documents[0].edits[0].path"',
  },
  {
    edits: JSON.stringify([
      JSON.stringify({ op: "set", path: '["relationship"]', value: "[1,2]" }),
    ]),
    paths:
      '"documents[0].edits", "documents[0].edits[0]", "documents[0].edits[0].path"',
  },
])(
  "world_patch repairs $paths and preserves literal content and the original call",
  ({ edits, paths }) => {
    const documents = new FileNativePlayDocuments(files());
    documents.bindBootstrap(compile(documents));
    expect(
      documents.execute(
        {
          id: "read",
          name: "context_read",
          arguments: { documents: ["@qin#/relationship"] },
        },
        [],
      ).ok,
    ).toBe(true);
    const call = patchCall(edits);
    const original = structuredClone(call);
    const result = documents.execute(call, []);
    expect(result.ok).toBe(true);
    expect(result.markdown).toContain(`parsed for this call: ${paths}.`);
    expect(call).toEqual(original);
    expect(storedQin(documents)).toMatchObject({
      relationship: "[1,2]",
      knowledge: "A private suspicion",
    });

    const denied = documents.execute(
      patchCall([{ op: "set", path: '["knowledge"]', value: "Forged" }]),
      [],
    );
    expect(denied.ok).toBe(false);
    expect(denied.markdown).toContain("before writing it");
    expect(storedQin(documents).knowledge).toBe("A private suspicion");
  },
);

test.each([
  [
    { op: "set", locator: { path: ["relationship"] }, value: "invalid" },
    "locator is not supported",
  ],
  [
    { op: "replace", locator: { yaml: ["relationship"] }, value: "invalid" },
    "Unsupported world_patch op",
  ],
  [{ op: "set", value: "invalid" }, "Missing required field path"],
  [{ op: "set", path: ["relationship"] }, "Missing required field value"],
  [
    { op: "set", path: '{"yaml":["relationship"]}', value: "invalid" },
    "path must be a JSON array",
  ],
  [
    { op: "set", path: '["relationship",-1]', value: "invalid" },
    "path must be a JSON array",
  ],
  [
    { op: "set", path: '["relationship",9007199254740992]', value: "invalid" },
    "path must be a JSON array",
  ],
  [
    { op: "set", path: ["$document", "title"], value: "invalid" },
    "technical header",
  ],
  [{ op: "set", path: [], value: { $document: {} } }, "technical header"],
  [{ op: "remove", path: [] }, "only set accepts an empty path"],
  [
    { op: "remove_section", path: ["Qin"] },
    "does not match the target document's yaml format",
  ],
])(
  "reports invalid edit shape before checking write access (%j)",
  (edit, message) => {
    for (const scope of ["@qin", "@qin#/relationship", null]) {
      const documents = new FileNativePlayDocuments(files());
      documents.bindBootstrap(compile(documents));
      if (scope !== null)
        expect(
          documents.execute(
            {
              id: "read",
              name: "context_read",
              arguments: { documents: [scope] },
            },
            [],
          ).ok,
        ).toBe(true);
      const result = documents.execute(patchCall([edit]), []);
      expect(result.ok).toBe(false);
      expect(result.markdown).toContain(message);
      expect(result.markdown).toContain("edit #1");
      expect(result.markdown).toContain("Example:");
      expect(result.markdown).toContain("Zero writes");
      expect(result.markdown).not.toMatch(
        /whole body\)|context_read\(|Runtime note/u,
      );
      expect(documents.stateChanges()).toEqual([]);
      expect(storedQin(documents)).toMatchObject({
        relationship: "Just met",
        knowledge: "A private suspicion",
      });
    }
  },
);

test("a receipt without recorded effects cannot retain an exact-read scope", () => {
  const documents = new FileNativePlayDocuments(files());
  documents.bindBootstrap(compile(documents));
  expect(documents.replayRead("qin", { yaml: ["relationship"] })).toBe(true);
  documents.replayPatch({
    ok: true,
    markdown: "@qin write succeeded · 1/2 edits applied",
  });
  expect(patch(documents, "relationship", "Not authorized").ok).toBe(false);
});

test.each(["en", "zh-CN"] as const)(
  "world_patch diagnoses malformed stringified edits and wrong decoded types (%s)",
  (locale) => {
    const docs = new FileNativePlayDocuments(files());
    for (const [edits, message] of [
      ["not json", locale === "en" ? "JSON syntax error" : "JSON 语法错误"],
      [
        '{"op":"replace"}',
        locale === "en" ? "decoding to object" : "解析后为对象",
      ],
    ]) {
      const result = docs.execute(patchCall(edits), [], { locale });
      expect(result.ok).toBe(false);
      expect(result.markdown).toContain(message);
      expect(result.markdown).toContain("documents[0].edits");
      expect(result.markdown).not.toContain("context_read(");
      expect(docs.stateChanges()).toEqual([]);
    }
  },
);

test("world_create names the JSON-array requirement for a non-parseable aliases string", () => {
  const documents = new FileNativePlayDocuments(files());
  documents.bindBootstrap(compile(documents));
  const result = documents.execute(
    {
      id: "create-bad-aliases",
      name: "world_create",
      arguments: {
        documents: [
          {
            parent: "@dir-/items",
            codec: "yaml",
            ref: "umbrella",
            title: "Umbrella",
            summary: "An umbrella",
            aliases: "brolly",
            body: "owner: player",
          },
        ],
      },
    },
    [],
  );
  expect(result.ok).toBe(false);
  expect(result.markdown).toContain(
    "world_create.aliases must be a JSON array of strings, not a string",
  );
});

test("history tools are not repaired and never gain a Runtime note", () => {
  const documents = new FileNativePlayDocuments(files());
  documents.bindBootstrap(compile(documents));
  const result = documents.execute(
    { id: "history", name: "history_list", arguments: {} },
    [],
  );
  expect(result.markdown ?? "").not.toContain("Runtime note");
});

test("preflight points to the unread edit and leaves the entire batch retryable", () => {
  const docs = new FileNativePlayDocuments(files());
  const read = (ref: string) =>
    docs.execute(
      { id: "r", name: "context_read", arguments: { documents: [ref] } },
      [],
    );
  read("@qin#/location");
  const batch = () =>
    docs.execute(
      {
        id: "w",
        name: "world_patch",
        arguments: {
          documents: [
            {
              target: "@qin",
              edits: [
                { op: "set", path: ["location"], value: "Port" },
                {
                  op: "set",
                  path: ["relationship"],
                  value: "Friend",
                },
              ],
            },
          ],
        },
      },
      [],
    );
  expect(batch().markdown).toContain("edit #2");
  expect(batch().markdown).toContain(
    'context_read({"documents":["@qin#/relationship"]})',
  );
  expect(docs.stateChanges()).toEqual([]);
  expect(read("@qin#/relationship").ok).toBe(true);
  expect(batch().ok).toBe(true);
  expect(docs.stateChanges()).toHaveLength(1);
});

test("缺失子字段提示已有父节点，元数据提示整文档", () => {
  const docs = new FileNativePlayDocuments(files());
  const denied = (edit: PatchEdit) =>
    docs.execute(
      {
        id: "w",
        name: "world_patch",
        arguments: { documents: [{ target: "@qin", edits: [edit] }] },
      },
      [],
      { locale: "zh-CN" },
    ).markdown;
  expect(denied({ op: "set_metadata", title: "Q" })).toContain(
    'context_read({"documents":["@qin"]})',
  );
  expect(denied({ op: "set", path: ["location", "new"], value: 1 })).toContain(
    'context_read({"documents":["@qin#/location"]})',
  );
});

test("settlement reflects the last resource balance and only flags surviving new mapping keys", () => {
  const docs = new FileNativePlayDocuments(files());
  docs.execute(
    { id: "r", name: "context_read", arguments: { documents: ["@qin"] } },
    [],
  );
  const first = patch(docs, "coins", "8").documentResults![0]!.candidateWrite!;
  const last = patch(docs, "coins", "6").documentResults![0]!.candidateWrite!;
  expect(docs.settledWriteReceipt(first, true)).toContain('coins = "6"');
  expect(docs.settledWriteReceipt(first, true)).not.toContain("new key");
  expect(docs.settledWriteReceipt(last, true, "zh-CN")).toContain("最终");
  expect(docs.settledWriteReceipt(last, false)).not.toContain("6");
  const created = patch(docs, "coin", "4").documentResults![0]!.candidateWrite!;
  expect(docs.settledWriteReceipt(created, true)).toContain("new key");
  expect(docs.settledWriteReceipt(created, true)).not.toContain(
    "private suspicion",
  );
});

test("append then remove reports only final length and no transient item or array contents", () => {
  const docs = new FileNativePlayDocuments(files());
  docs.execute(
    { id: "r", name: "context_read", arguments: { documents: ["@qin"] } },
    [],
  );
  const write = (edit: PatchEdit) =>
    docs.execute(
      {
        id: "w",
        name: "world_patch",
        arguments: { documents: [{ target: "@qin", edits: [edit] }] },
      },
      [],
    ).documentResults![0]!.candidateWrite!;
  const path = ["bag"];
  const added = write({ op: "append", path, value: "private" });
  const append = write({ op: "append", path, value: "transient" });
  write({ op: "remove", path: ["bag", 1] });
  expect(docs.settledWriteReceipt(added, true)).not.toContain("new key");
  expect(docs.settledWriteReceipt(append, true)).toBe(
    "@qin unchanged\nFinal: yaml:bag (length 1)",
  );
});

test("settlement respects shifted duplicate array items, removed siblings and failed commits", () => {
  const current = files();
  current["state/characters/qin.yaml"] += "items: [1, 1]\nwallet: {a: 1}\n";
  const docs = new FileNativePlayDocuments(current);
  docs.execute(
    { id: "r", name: "context_read", arguments: { documents: ["@qin"] } },
    [],
  );
  const write = (...edits: PatchEdit[]) =>
    docs.execute(
      {
        id: "w",
        name: "world_patch",
        arguments: { documents: [{ target: "@qin", edits }] },
      },
      [],
    ).documentResults![0]!.candidateWrite!;
  const removal = write({ op: "remove", path: ["items", 0] });
  expect(docs.settledWriteReceipt(removal, true)).toContain("write succeeded");
  const replace = write(
    { op: "remove", path: ["wallet", "a"] },
    { op: "set", path: ["wallet", "b"], value: 2 },
  );
  expect(docs.settledWriteReceipt(replace, true)).not.toContain("new key");
  const mixed = write(
    { op: "set", path: ["location"], value: "Park" },
    { op: "append", path: ["location"], value: 3 },
  );
  expect(docs.settledWriteReceipt(mixed, false)).not.toMatch(
    /edits applied|Resend/,
  );
});

test.each(["@qin", "@qin#/背景", null])(
  "v2 set respects whole-document, exact-node and unread scopes (%s)",
  (scope) => {
    const current = files();
    current["state/characters/qin.yaml"] += "背景: 夜晚\n地点: 旧码头\n";
    const docs = new FileNativePlayDocuments(current);
    const read = (ref: string) =>
      docs.execute(
        { id: "r", name: "context_read", arguments: { documents: [ref] } },
        [],
      );
    if (scope !== null) expect(read(scope).ok).toBe(true);
    const call = patchCall([
      { op: "set", path: ["背景"], value: "清晨" },
      { op: "set", path: ["地点"], value: "第一食堂" },
    ]);
    const edited = docs.execute(call, [], { locale: "zh-CN" });
    if (scope !== "@qin") {
      expect(edited.ok).toBe(false);
      expect(edited.markdown).toContain(
        scope === null ? "第 1 条编辑" : "第 2 条编辑",
      );
      expect(edited.markdown).toContain("零写入");
      expect(docs.stateChanges()).toEqual([]);
      if (scope === null) expect(read("@qin#/背景").ok).toBe(true);
      expect(read("@qin#/地点").ok).toBe(true);
      expect(docs.execute(call, []).ok).toBe(true);
    } else expect(edited.ok).toBe(true);
    expect(read("@qin#/背景").markdown).toContain("清晨");
    expect(read("@qin#/地点").markdown).toContain("第一食堂");
    expect(storedQin(docs)).toMatchObject({ 背景: "清晨", 地点: "第一食堂" });
  },
);

test.each([
  ["en", "YAML"],
  ["zh-CN", "YAML"],
  ["en", "Markdown"],
  ["zh-CN", "Markdown"],
] as const)(
  "unknown world_patch ops explain the %s %s vocabulary at the original edit number",
  (locale, codec) => {
    const current: Record<string, string> = files();
    const markdown = codec === "Markdown";
    const yamlPath = "state/characters/qin.yaml";
    const path = markdown ? "state/characters/qin.md" : yamlPath;
    if (markdown) {
      const header = current[yamlPath]!.split("relationship:")[0]!;
      current[path] = `---\n${header}---\n# Qin\n\n## Notes\n\nOld note.\n`;
      delete current[yamlPath];
    }
    const docs = new FileNativePlayDocuments(current);
    const zh = locale === "zh-CN";
    const typo = { op: "typo" };
    const checkDiagnostic = (receipt: string, index: number) => {
      expect(receipt).toContain(
        zh ? `第 ${index} 条编辑失败：不支持` : `edit #${index}: Unsupported`,
      );
      expect(receipt).toContain(
        zh ? `${codec} 正文请用` : `${codec} content edits use`,
      );
      const correctOps = markdown
        ? [
            "add_section",
            "replace_section",
            "rename_section",
            "remove_section",
            "replace_body",
            "replace_preamble",
          ]
        : ["set", "append", "remove"];
      expect(receipt).toContain(correctOps.join(zh ? "、" : ", "));
      expect(receipt).toContain("set_metadata");
      expect(receipt).not.toContain(markdown ? "YAML" : "Markdown");
      expect(receipt).toContain(
        `${zh ? "示例：" : "Example: "}{"op":"${markdown ? "replace_section" : "set"}","path":[`,
      );
      expect(receipt).not.toContain("context_read(");
    };
    const failed = docs.execute(patchCall([typo]), [], { locale });
    expect(failed.ok).toBe(false);
    checkDiagnostic(failed.markdown, 1);
    expect(docs.stateChanges()).toEqual([]);

    expect(
      docs.execute(
        {
          id: "read",
          name: "context_read",
          arguments: { documents: ["@qin"] },
        },
        [],
      ).ok,
    ).toBe(true);
    const valid = markdown
      ? {
          op: "replace_section",
          path: ["Notes"],
          markdown: "## Notes\n\nNew note.",
        }
      : { op: "set", path: ["location"], value: "New harbor" };
    const result = docs.execute(patchCall([valid, typo]), [], { locale });
    expect(result.ok).toBe(true);
    const receipt = docs.settledWriteReceipt(
      result.documentResults![0]!.candidateWrite!,
      true,
      locale,
    );
    checkDiagnostic(receipt, 2);
    expect(receipt).toContain(zh ? "已应用 1/2 条编辑" : "1/2 edits applied");
    expect(
      docs.snapshot.files.find((file) => file.path === path)?.contents,
    ).toContain(markdown ? "New note." : "location: New harbor");
  },
);

test("mixed v2 batches preserve original positions in preflight, settlement and replay", () => {
  const current = files();
  current["state/characters/qin.yaml"] += "bag: [first, second]\n";
  const docs = new FileNativePlayDocuments(current);
  const read = (ref: string) =>
    docs.execute(
      { id: "r", name: "context_read", arguments: { documents: [ref] } },
      [],
    );
  read("@qin#/bag/0");
  read("@qin#/bag/1");
  const unknown = { op: "replace", path: ["knowledge"], value: 4 };
  const oldShape = { op: "remove", locator: { yaml: ["bag", 0] } };
  const first = { op: "remove", path: ["bag", 0] };
  const relation = { op: "set", path: ["relationship"], value: "Friend" };
  const denial = docs.execute(
    patchCall([unknown, first, oldShape, relation]),
    [],
  );
  expect(denial.ok).toBe(false);
  expect(denial.markdown).toContain("Missing scope for edit #4");
  expect(denial.markdown).toContain(
    'context_read({"documents":["@qin#/relationship"]})',
  );
  expect(denial.markdown).toContain("zero writes");
  expect(denial.markdown).toContain("edit #1: Unsupported");
  expect(denial.markdown).toContain("edit #3: locator");
  expect(docs.stateChanges()).toEqual([]);

  read("@qin#/relationship");
  const result = docs.execute(
    patchCall([
      unknown,
      first,
      oldShape,
      relation,
      { op: "append", path: ["relationship"], value: 4 },
    ]),
    [],
  );
  expect(result.ok).toBe(true);
  const receipt = docs.settledWriteReceipt(
    result.documentResults![0]!.candidateWrite!,
    true,
  );
  expect(receipt).toContain("2/5 edits applied");
  expect(receipt).toContain("edit #1: Unsupported");
  expect(receipt).toContain("edit #3: locator");
  expect(receipt).toContain("edit #5 (relationship): YAML append needs");
  expect(receipt).toContain("Resend only rejected edits");
  expect(result.documentResults![0]!.patchAuthorization?.edits).toEqual([
    { op: "remove", locator: { yaml: ["bag", 0] } },
    { op: "replace", locator: { yaml: ["relationship"] } },
  ]);
  expect(storedQin(docs)).toMatchObject({
    bag: ["second"],
    relationship: "Friend",
  });
  expect(
    docs.execute(
      patchCall([{ op: "set", path: ["bag", 0], value: "forged" }]),
      [],
    ).ok,
  ).toBe(false);
});

test("mixed shape errors do not exempt an invalid $ref from whole-batch preflight", () => {
  // Bad reference shape is diagnosed even without read authorization.
  const docs = new FileNativePlayDocuments(files());
  const result = docs.execute(
    patchCall([
      { op: "set", path: ["relationship"], value: "Friend" },
      { op: "unknown", value: { $ref: "qin" } },
    ]),
    [],
  );
  expect(result.ok).toBe(false);
  expect(result.markdown).toContain("$ref must use an @short-ref");
  expect(result.markdown).toContain("zero writes");
  expect(result.markdown).not.toContain("context_read");
  expect(docs.stateChanges()).toEqual([]);
});

test("append initializes only absent map keys and respects prior edits in the same batch", () => {
  const current = files();
  current["state/characters/qin.yaml"] +=
    "bag: {empty: null, occupied: [old]}\n";
  const docs = new FileNativePlayDocuments(current);
  docs.execute(
    { id: "r", name: "context_read", arguments: { documents: ["@qin"] } },
    [],
  );
  const result = docs.execute(
    patchCall([
      { op: "append", path: ["bag", "new"], value: "one" },
      { op: "append", path: ["bag", "new"], value: "two" },
      { op: "append", path: ["bag", "empty"], value: "forbidden" },
      { op: "append", path: ["bag", "occupied"], value: "extra" },
      { op: "append", path: ["bag", "missing", "nested"], value: "forbidden" },
      { op: "append", path: ["bag", "occupied", 2], value: "forbidden" },
    ]),
    [],
  );
  expect(result.ok).toBe(true);
  const receipt = docs.settledWriteReceipt(
    result.documentResults![0]!.candidateWrite!,
    true,
  );
  expect(receipt).toContain("3/6 edits applied");
  expect(receipt).toContain("length 2");
  for (const index of [3, 5, 6]) expect(receipt).toContain(`edit #${index}`);
  expect(result.documentResults![0]!.patchAuthorization?.edits).toEqual([]);
  expect(storedQin(docs).bag).toEqual({
    new: ["one", "two"],
    empty: null,
    occupied: ["old", "extra"],
  });
});

test("Chinese append type errors explain null and give a flat correction example without asking to re-read", () => {
  const current = files();
  current["state/characters/qin.yaml"] += "清单: null\n";
  const docs = new FileNativePlayDocuments(current);
  docs.execute(
    { id: "r", name: "context_read", arguments: { documents: ["@qin"] } },
    [],
  );
  const result = docs.execute(
    patchCall([{ op: "append", path: ["清单"], value: "钥匙" }]),
    [],
    { locale: "zh-CN" },
  );
  expect(result.ok).toBe(false);
  expect(result.markdown).toContain("第 1 条编辑 (清单)");
  expect(result.markdown).toContain("不会覆盖 null");
  expect(result.markdown).toContain('示例：{"op":"append","path":["物品"]');
  expect(result.markdown).not.toMatch(/must be|context_read/u);
  expect(docs.stateChanges()).toEqual([]);
  expect(storedQin(docs).清单).toBeNull();
});

function createRequest(
  ref: string,
  body: string,
  codec: "yaml" | "markdown" = "yaml",
) {
  return {
    parent: "@dir-/",
    codec,
    ref,
    title: ref,
    summary: `${ref} summary.`,
    aliases: [],
    body,
  };
}

function documentCall(
  docs: FileNativePlayDocuments,
  name: "world_create" | "world_patch" | "world_retire" | "context_read",
  documents: unknown[],
) {
  return docs.execute({ id: "batch", name, arguments: { documents } }, []);
}

test("one create batch resolves forward, cyclic, self and Markdown references before publication", () => {
  const docs = new FileNativePlayDocuments(files());
  const alpha = createRequest(
    "alpha",
    'peer: {$ref: "@beta"}\nself: {$ref: "@alpha"}\nlore: {$ref: "@chronicle"}',
  );
  const beta = createRequest("beta", 'peer: {$ref: "@alpha"}');
  const chronicle = createRequest(
    "chronicle",
    "# chronicle\n\nA tale.",
    "markdown",
  );
  const result = documentCall(docs, "world_create", [alpha, beta, chronicle]);
  expect(result.ok).toBe(true);
  expect(
    result.documentResults?.map(({ target, candidateWrite }) => [
      target,
      candidateWrite?.shortRef,
    ]),
  ).toEqual([
    ["@alpha", "alpha"],
    ["@beta", "beta"],
    ["@chronicle", "chronicle"],
  ]);
  expect(docs.stateChanges()).toHaveLength(3);
  const read = documentCall(docs, "context_read", [
    "@alpha",
    "@beta",
    "@chronicle",
    "@missing",
  ]);
  expect(read.ok).toBe(true);
  expect(read.documentResults?.map(({ ok }) => ok)).toEqual([
    true,
    true,
    true,
    false,
  ]);
  expect(read.documentResults?.[0]?.markdown).toContain("@beta");
  expect(read.documentResults?.[0]?.markdown).toContain("@chronicle");
  expect(read.documentResults?.[1]?.markdown).toContain("@alpha");
  expect(read.documentResults?.[2]?.markdown).toContain("A tale.");

  const before = docs.stateChanges();
  const bad = documentCall(docs, "world_create", [
    createRequest("gamma", 'peer: {$ref: "@missing"}'),
    createRequest("delta", 'peer: {$ref: "@gamma"}'),
  ]);
  expect(bad.ok).toBe(false);
  expect(bad.markdown).toContain("@gamma");
  expect(bad.markdown).toContain("@missing");
  expect(bad.markdown).toContain("peer");
  expect(bad.markdown).toContain("zero writes");
  expect(docs.stateChanges()).toEqual(before);
  const duplicate = documentCall(docs, "world_create", [
    createRequest("gamma", "x: 1"),
    createRequest("gamma", "x: 2"),
  ]);
  expect(duplicate.ok).toBe(false);
  expect(duplicate.markdown).toContain("@gamma");
  expect(docs.stateChanges()).toEqual(before);
});

test("world_create only avoids Runtime filename collisions; retired ref remains occupied", () => {
  const docs = new FileNativePlayDocuments({
    ...files(),
    "state/alpha.yaml": stringify({
      $document: {
        id: "person.other",
        ref: "another",
        title: "Other",
        summary: "Someone else",
        aliases: [],
      },
      value: 1,
    }),
  });
  expect(
    documentCall(docs, "world_create", [
      createRequest("alpha", 'peer: {$ref: "@alpha-2"}'),
      createRequest("alpha-2", 'peer: {$ref: "@alpha"}'),
    ]).ok,
  ).toBe(true);
  expect(
    docs
      .stateChanges()
      .map(({ stableShortRef, relativePath }) => [
        stableShortRef,
        relativePath,
      ]),
  ).toEqual([
    ["alpha-2", "alpha-2-2.yaml"],
    ["alpha", "alpha-2.yaml"],
  ]);
  expect(
    documentCall(docs, "world_retire", [{ target: "@alpha", retired: true }])
      .ok,
  ).toBe(true);
  const before = docs.stateChanges();
  const refused = documentCall(docs, "world_create", [
    createRequest("alpha", "value: 0"),
  ]);
  expect(refused.ok).toBe(false);
  expect(refused.markdown).toContain("@alpha");
  expect(docs.stateChanges()).toEqual(before);
});

test("grouped patch preflights each target and evolves actual read scopes in input order", () => {
  const docs = new FileNativePlayDocuments({
    ...files(),
    "state/dynamic.yaml": stringify({
      $document: {
        id: "person.dynamic",
        ref: "dynamic",
        title: "Dynamic",
        summary: "A friend",
        aliases: [],
      },
      tasks: ["first", "second"],
    }),
  });
  expect(
    documentCall(docs, "world_create", [
      createRequest("alpha", "status: waiting"),
      createRequest("beta", "status: waiting"),
    ]).ok,
  ).toBe(true);
  const read = documentCall(docs, "context_read", [
    "@dynamic#/tasks/0",
    "@dynamic#/tasks/1",
    "@oops",
  ]);
  expect(read.ok).toBe(true);
  expect(
    read.documentResults?.map(({ ok, readAuthorization }) => [
      ok,
      readAuthorization?.shortRef,
    ]),
  ).toEqual([
    [true, "dynamic"],
    [true, "dynamic"],
    [false, undefined],
  ]);
  const result = documentCall(docs, "world_patch", [
    {
      target: "@alpha",
      edits: [{ op: "set", path: ["status"], value: "done" }],
    },
    {
      target: "@qin",
      edits: [{ op: "set", path: ["location"], value: "wrong" }],
    },
    {
      target: "@beta",
      edits: [{ op: "set", path: ["status"], value: { $ref: "not-a-handle" } }],
    },
    { target: "@dynamic", edits: [{ op: "remove", path: ["tasks", 0] }] },
    {
      target: "@dynamic",
      edits: [{ op: "set", path: ["tasks", 0], value: "stale" }],
    },
    {
      target: "@alpha",
      edits: [{ op: "set", path: ["status"], value: "done" }],
    },
  ]);
  expect(result.ok).toBe(true);
  expect(result.documentResults?.map(({ ok }) => ok)).toEqual([
    true,
    false,
    false,
    true,
    false,
    true,
  ]);
  expect(result.markdown).toContain("Document #2");
  expect(result.markdown).toContain("Document #5");
  expect(result.documentResults?.[5]?.candidateWrite?.changed).toBe(false);
  expect(
    (
      parse(
        docs.snapshot.files.find(({ path }) => path === "state/dynamic.yaml")!
          .contents,
      ) as Record<string, unknown>
    ).tasks,
  ).toEqual(["second"]);
  const retired = documentCall(docs, "world_retire", [
    { target: "@alpha", retired: true },
    { target: "@missing", retired: true },
    { target: "@beta", retired: false },
  ]);
  expect(retired.ok).toBe(true);
  expect(retired.documentResults?.map(({ ok }) => ok)).toEqual([
    true,
    false,
    true,
  ]);
  expect(retired.documentResults?.[2]?.candidateWrite?.changed).toBe(false);
});

test("document batch limits and obsolete singleton inputs reject before modifying state", () => {
  const docs = new FileNativePlayDocuments(files());
  const before = docs.stateChanges();
  expect(documentCall(docs, "context_read", Array(33).fill("@qin")).ok).toBe(
    false,
  );
  const over = documentCall(docs, "world_patch", [
    {
      target: "@qin",
      edits: Array(32).fill({ op: "set", path: ["location"], value: "wrong" }),
    },
    {
      target: "@qin",
      edits: [{ op: "set", path: ["location"], value: "wrong" }],
    },
  ]);
  expect(over.ok).toBe(false);
  expect(over.markdown).toContain("across all document groups");
  for (const [name, args] of [
    ["context_read", { ref: "@qin" }],
    [
      "world_patch",
      {
        target: "@qin",
        edits: [{ op: "set", path: ["location"], value: "wrong" }],
      },
    ],
    ["world_create", createRequest("alpha", "x: 1")],
    ["world_retire", { target: "@qin", retired: true }],
  ] as const) {
    expect(docs.execute({ id: name, name, arguments: args }, []).ok).toBe(
      false,
    );
  }
  expect(docs.stateChanges()).toEqual(before);
});

test.each(["en", "zh-CN"] as const)(
  "malformed document groups fail locally without replaying accepted groups (%s)",
  (locale) => {
    const docs = new FileNativePlayDocuments(files());
    expect(documentCall(docs, "context_read", ["@qin"]).ok).toBe(true);
    const append = {
      target: "@qin",
      edits: [{ op: "append", path: ["tasks"], value: "one" }],
    };
    const invalid = [
      { target: "@qin", edits: [] },
      { target: "@qin", edits: "not an edits array" },
      { target: "@qin" },
      { edits: [{ op: "set", path: ["location"], value: "wrong" }] },
      { target: "@qin", edits: append.edits, op_note: "extra" },
    ];
    const call = (groups: unknown[]) =>
      docs.execute(
        { id: "patch", name: "world_patch", arguments: { documents: groups } },
        [],
        { locale },
      );
    const result = call([
      append,
      ...invalid,
      {
        target: "@qin",
        edits: JSON.stringify([
          { op: "append", path: ["tasks"], value: "two" },
        ]),
      },
    ]);
    expect(result.ok).toBe(true);
    expect(result.documentResults?.map((item) => item.ok)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(result.markdown).toContain(
      locale === "en" ? "(missing target)" : "（缺少 target）",
    );
    expect(result.markdown).toContain("documents[4]");
    expect(result.markdown).toContain("op_note");
    expect(result.markdown).toContain("documents[6].edits");
    expect(result.markdown).not.toContain("(invalid ref)");
    expect(result.markdown).not.toContain("context_read(");
    expect(storedQin(docs).tasks).toEqual(["one", "two"]);
    const before = docs.stateChanges();
    expect(call(invalid).ok).toBe(false);
    expect(docs.stateChanges()).toEqual(before);
    // Include malformed targets and malformed edit items in the global cap.
    expect(call([append, { edits: Array(32).fill(null) }]).ok).toBe(false);
    expect(docs.stateChanges()).toEqual(before);
    expect(
      call([
        {
          target: "@qin",
          edits: [{ op: "set", path: ["location"], value: "Dock" }],
        },
      ]).ok,
    ).toBe(true);
    expect(storedQin(docs)).toMatchObject({
      tasks: ["one", "two"],
      location: "Dock",
    });
  },
);

test.each(["en", "zh-CN"] as const)(
  "tool argument diagnostics separate syntax, top-level fields, missing fields, unknown refs, and append type (%s)",
  (locale) => {
    const docs = new FileNativePlayDocuments(files());
    expect(documentCall(docs, "context_read", ["@qin"]).ok).toBe(true);
    const call = (arguments_: unknown, name = "world_patch") =>
      docs.execute({ id: "bad", name, arguments: arguments_ }, [], { locale });
    for (const name of ["world_patch", "state_list", "history_list"]) {
      const result = call(
        { $invalidToolArgumentsJson: '{"documents":[' },
        name,
      );
      expect(result.ok).toBe(false);
      expect(result.markdown).toContain(
        locale === "en" ? "JSON syntax error" : "JSON 语法错误",
      );
    }
    // A provider syntax message may quote literal argument values. The
    // public diagnostic is a category and position, not a second copy of them.
    const privateValue = "fixture-private-value-no-receipt-echo";
    const malformed = '{"value":"' + privateValue;
    const syntaxReceipt = call({ $invalidToolArgumentsJson: malformed });
    expect(syntaxReceipt.markdown).toContain(
      locale === "en" ? "unterminated string" : "字符串未闭合",
    );
    expect(syntaxReceipt.markdown).toContain(
      locale === "en" ? "character offset" : "字符位置",
    );
    expect(syntaxReceipt.markdown).not.toContain(privateValue);
    const nested = call({
      documents: [{ target: "@qin", edits: '[{"value":"' + privateValue }],
    });
    expect(nested.ok).toBe(false);
    expect(nested.markdown).toContain("documents[0].edits");
    expect(nested.markdown).not.toContain(privateValue);

    expect(call({}).markdown).toContain(
      locale === "en"
        ? "missing required field documents"
        : "缺少必填字段 documents",
    );
    expect(call({ documents: [], target: "@qin" }).markdown).toContain(
      "documents[i]",
    );
    expect(call({ documents: [], op_note: "unexpected" }).markdown).toContain(
      "op_note",
    );
    const edit = { op: "set", path: ["location"], value: "Dock" };
    expect(
      call({ documents: [{ target: "@qin#/location", edits: [edit] }] })
        .markdown,
    ).toContain(
      locale === "en" ? "invalid short-ref syntax" : "短引用格式无效",
    );
    expect(
      call({ documents: [{ target: "@missing", edits: [edit] }] }).markdown,
    ).toContain(
      locale === "en"
        ? "Target @missing does not exist."
        : "目标 @missing 不存在。",
    );
    const scalar = call({
      documents: [
        {
          target: "@qin",
          edits: [{ op: "append", path: ["relationship"], value: "x" }],
        },
      ],
    });
    expect(scalar.ok).toBe(false);
    expect(scalar.markdown).toContain(
      locale === "en" ? "Actual target type: string" : "当前目标类型：字符串",
    );
    expect(scalar.markdown).toContain(
      locale === "en" ? "Use set instead of append" : "请使用 set，而非 append",
    );
    expect(docs.stateChanges()).toEqual([]);
  },
);

test.each(["zh-CN", "en"] as const)(
  "%s batch reference failures keep the actual ref and locator",
  (locale) => {
    const docs = new FileNativePlayDocuments(files());
    const call = (
      name: "world_create" | "world_patch" | "context_read",
      documents: unknown[],
    ) =>
      docs.execute({ id: "batch", name, arguments: { documents } }, [], {
        locale,
      });
    const missing = "missing-peer";
    const missingMessage =
      locale === "zh-CN"
        ? `引用的世界文档 @${missing} 不存在`
        : `Target world document does not exist in the snapshot: @${missing}`;
    const duplicateMessage =
      locale === "zh-CN" ? "ref @qin 已存在" : "Create ref @qin already exists";

    const create = call("world_create", [
      createRequest("alpha", "status: waiting"),
      createRequest("broken", 'peer: {$ref: "@missing-peer"}'),
    ]);
    expect(create.ok).toBe(false);
    expect(create.markdown).toContain("@broken");
    expect(create.markdown).toContain(missingMessage);
    expect(create.markdown).toContain("(peer)");
    expect(docs.stateChanges()).toEqual([]);

    const duplicate = call("world_create", [
      createRequest("alpha", "status: waiting"),
      createRequest("qin", "status: waiting"),
    ]);
    expect(duplicate.ok).toBe(false);
    expect(duplicate.markdown).toContain(duplicateMessage);
    expect(docs.stateChanges()).toEqual([]);

    expect(call("context_read", ["@qin"]).ok).toBe(true);
    const bad = {
      target: "@qin",
      edits: [
        { op: "set", path: ["relationship"], value: { $ref: "@missing-peer" } },
      ],
    };
    const patch = call("world_patch", [bad]);
    expect(patch.ok).toBe(false);
    expect(patch.markdown).toContain("@qin");
    expect(patch.markdown).toContain("(relationship)");
    expect(patch.markdown).toContain(missingMessage);
    expect(docs.stateChanges()).toEqual([]);

    const mixed = call("world_patch", [
      {
        target: "@qin",
        edits: [{ op: "set", path: ["location"], value: "Dock" }],
      },
      bad,
    ]);
    expect(mixed.ok).toBe(true);
    expect(mixed.documentResults?.map(({ ok }) => ok)).toEqual([true, false]);
    expect(mixed.documentResults?.[1]?.markdown).toContain(missingMessage);
    expect(mixed.documentResults?.[1]?.markdown).toContain("(relationship)");
    expect(docs.stateChanges()).toHaveLength(1);
    expect(storedQin(docs).location).toBe("Dock");
    expect(storedQin(docs).relationship).toBe("Just met");
  },
);
