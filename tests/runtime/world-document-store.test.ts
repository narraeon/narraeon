import { describe, expect, test } from "vitest";

import { mediaProposalRefs } from "../../src/runtime/image/MediaProposalTools.ts";
import { WorldDocumentStore } from "../../src/runtime/world/WorldDocumentStore.ts";

describe("WorldDocumentStore open/query Interface", () => {
  test("字面搜索将组合字符、emoji 与兼容展开映射到完整原文字形", () => {
    const line = "青铜钥匙 👩🏽‍🚀 e\u0301 ﬃ İ ΟΣ ㄱㅏ";
    const contents = markdownDocument() + "\n" + line + "\n";
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [{ path: "state/rules.md", contents }],
    });
    for (const [query, text] of [
      ["🚀", "👩🏽‍🚀"],
      ["É", "e\u0301"],
      ["f", "ﬃ"],
      ["i\u0307", "İ"],
      ["οσ", "ΟΣ"],
    ] as const) {
      const start = contents.indexOf(text);
      const end = start + text.length;
      expect(snapshot.query({ kind: "literal_search", query })).toMatchObject({
        ok: true,
        page: { total: 1 },
        matches: [
          {
            text,
            range: {
              start: {
                offset: start,
                byteOffset: Buffer.byteLength(contents.slice(0, start)),
                column: line.indexOf(text) + 1,
              },
              end: {
                offset: end,
                byteOffset: Buffer.byteLength(contents.slice(0, end)),
                column: line.indexOf(text) + 1 + text.length,
              },
            },
            excerpt: { text: line },
          },
        ],
      });
    }
    for (const query of ["ος", "가"])
      expect(snapshot.query({ kind: "literal_search", query })).toMatchObject({
        ok: true,
        page: { total: 0 },
      });
  });

  test.each([
    {
      layout: "content_package" as const,
      logicalRoot: "world" as const,
      path: "world/hero.yaml",
      opaquePath: "state/ignored.yaml",
      contents: yamlDocument(),
      codec: "yaml" as const,
    },
    {
      layout: "world_state" as const,
      logicalRoot: "state" as const,
      path: "state/rules.md",
      opaquePath: "world/ignored.md",
      contents: markdownDocument(),
      codec: "markdown" as const,
    },
  ])(
    "$layout 只解析 $logicalRoot 布局并在入口冻结完整文件集",
    ({ layout, logicalRoot, path, opaquePath, contents, codec }) => {
      const files = [
        { path, contents },
        { path: opaquePath, contents: "这不是对应布局下的世界文档。" },
        {
          path: "assets/portrait.bin",
          contents: "AAEC",
          encoding: "base64" as const,
        },
      ];
      const snapshot = WorldDocumentStore.open({ layout, files });

      files[0]!.path = `${logicalRoot}/mutated.yaml`;
      files[0]!.contents = "调用方随后改写";
      files.push({
        path: `${logicalRoot}/late.yaml`,
        contents: yamlDocument(),
      });

      expect(snapshot).toMatchObject({
        layout,
        logicalRoot,
        status: "usable",
        diagnostics: [],
      });
      expect(snapshot.files).toEqual([
        { path, contents },
        { path: opaquePath, contents: "这不是对应布局下的世界文档。" },
        {
          path: "assets/portrait.bin",
          contents: "AAEC",
          encoding: "base64",
        },
      ]);

      const result = snapshot.query({
        kind: "catalog",
        directory: "",
        limit: 10,
      });
      expect(result).toMatchObject({
        kind: "catalog",
        ok: true,
        snapshotId: snapshot.id,
        snapshotStatus: "usable",
        scope: { layout, logicalRoot, directory: "" },
        coverage: { status: "complete", excludedDocuments: 0 },
        page: {
          unit: "entries",
          start: 0,
          end: 1,
          total: 1,
          complete: true,
          nextCursor: null,
        },
        entries: [
          {
            kind: "document",
            logicalPath: path,
            status: "queryable",
            document: {
              documentId: codec === "yaml" ? "character.hero" : "rule.lore",
              shortRef: codec === "yaml" ? "hero" : "lore",
              title: codec === "yaml" ? "主角" : "世界规则",
              codec,
              logicalPath: path,
            },
            diagnostics: [],
          },
        ],
      });
    },
  );

  test("相邻文档快照重新检查未改动文档的引用和身份", () => {
    const hero = { path: "state/hero.yaml", contents: yamlDocument() };
    const gate = {
      path: "state/gate.yaml",
      contents: yamlDocument({
        id: "place.gate",
        ref: "gate",
        title: "城门",
        body: "守卫: { $ref: character.hero }\n",
      }),
    };
    const valid = WorldDocumentStore.open({
      layout: "world_state",
      files: [hero, gate],
    });
    expect(valid.diagnostics).toEqual([]);

    const missing = valid.withFiles([gate]);
    expect(missing.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "document_reference_invalid",
        logicalPath: gate.path,
      }),
    );
    const duplicate = valid.withFiles([
      hero,
      gate,
      { ...hero, path: "state/duplicate.yaml" },
    ]);
    expect(duplicate.diagnostics).toContainEqual(
      expect.objectContaining({
        code: "document_identity_duplicate",
        logicalPath: hero.path,
      }),
    );
    expect(missing.withFiles([gate, hero]).diagnostics).toEqual([]);
    expect(duplicate.withFiles([gate, hero]).diagnostics).toEqual([]);
    expect(valid.diagnostics).toEqual([]);
  });

  test("待修复快照用稳定诊断隔离损坏文档，目录仍可观察合法文档", () => {
    const snapshot = WorldDocumentStore.open({
      layout: "content_package",
      files: [
        { path: "world/valid.yaml", contents: yamlDocument() },
        {
          path: "world/dangling.yaml",
          contents: yamlDocument({
            id: "place.gate",
            ref: "gate",
            title: "城门",
            body: "守卫: { $ref: character.missing }\n",
          }),
        },
        {
          path: "world/duplicate-a.yaml",
          contents: yamlDocument({ id: "item.key", ref: "key", title: "钥匙" }),
        },
        {
          path: "world/duplicate-b.yaml",
          contents: yamlDocument({
            id: "item.key",
            ref: "key",
            title: "备用钥匙",
          }),
        },
        {
          path: "world/bad-header.yaml",
          contents: `$document:\n  id: INVALID ID\n  ref: Bad Ref\n  title: 损坏\n  summary: 技术头损坏。\n正文: true\n`,
        },
        {
          path: "world/unsafe.yaml",
          contents: `${yamlDocument()}危险: !include /etc/passwd\n`,
        },
        {
          path: "world/ambiguous.md",
          contents: markdownDocument().replace(
            "魔法需要媒介。",
            "魔法需要媒介。\n\n## 魔法\n\n第二段同名章节。",
          ),
        },
        {
          path: "world/binary.yaml",
          contents: "AAEC",
          encoding: "base64",
        },
        { path: "world/image.png", contents: "not a document" },
        {
          path: "world/deep.yaml",
          contents: `${yamlDocument({ id: "place.deep", ref: "deep", title: "深处", body: "" })}${nestedYaml(66)}`,
        },
      ],
    });

    expect(snapshot.status).toBe("needs_repair");
    expect(new Set(snapshot.diagnostics.map(({ code }) => code))).toEqual(
      new Set([
        "capacity_exceeded",
        "document_header_invalid",
        "document_identity_duplicate",
        "document_identity_invalid",
        "document_reference_invalid",
        "document_short_ref_duplicate",
        "document_short_ref_invalid",
        "locator_ambiguous",
        "world_document_binary",
        "world_document_codec_unsupported",
        "yaml_invalid",
      ]),
    );
    expect(
      snapshot.diagnostics.find(
        ({ code, logicalPath }) =>
          code === "document_reference_invalid" &&
          logicalPath === "world/dangling.yaml",
      ),
    ).toMatchObject({
      documentId: "place.gate",
      locator: { yaml: ["守卫"] },
      range: {
        start: { line: 7, column: 7 },
        end: { line: 7 },
      },
    });
    expect(
      snapshot.diagnostics.every(
        ({ range }) =>
          range === undefined ||
          (range.start.offset <= range.end.offset &&
            range.start.byteOffset <= range.end.byteOffset),
      ),
    ).toBe(true);

    const catalog = snapshot.query({ kind: "catalog", directory: "" });
    if (catalog.kind !== "catalog" || !catalog.ok)
      throw new Error("Directory query failed unexpectedly");
    expect(catalog.entries).toContainEqual(
      expect.objectContaining({
        logicalPath: "world/valid.yaml",
        status: "queryable",
      }),
    );
    expect(catalog.entries).toContainEqual(
      expect.objectContaining({
        logicalPath: "world/dangling.yaml",
        status: "damaged",
        diagnostics: [
          expect.objectContaining({ code: "document_reference_invalid" }),
        ],
      }),
    );
    expect(catalog.coverage).toEqual({
      status: "complete",
      excludedDocuments: 0,
    });
  });

  test("待修复文档仍可读取、搜索和选择未受损节点", () => {
    const markdown = markdownDocument().replace(
      "魔法需要媒介。",
      "魔法需要媒介。\n\n## 魔法\n\n重复标题。\n\n## 地理\n\n北境仍可查询。",
    );
    const dangling = yamlDocument({
      id: "place.gate",
      ref: "gate",
      title: "城门",
      body: `守卫: { $ref: character.missing }
天气: 晴朗
`,
    });
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        { path: "state/rules.md", contents: markdown },
        { path: "state/gate.yaml", contents: dangling },
      ],
    });

    expect(snapshot.status).toBe("needs_repair");
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "lore" },
        locator: { markdown: ["地理"] },
      }),
    ).toMatchObject({
      kind: "select_node",
      ok: true,
      node: { markdown: "## 地理\n\n北境仍可查询。" },
    });
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "lore" },
        locator: { markdown: ["魔法"] },
      }),
    ).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "locator_ambiguous" })],
    });
    expect(
      snapshot.query({
        kind: "literal_search",
        query: "北境仍可查询",
        within: { document: { shortRef: "lore" } },
      }),
    ).toMatchObject({
      kind: "literal_search",
      ok: true,
      coverage: { status: "complete", excludedDocuments: 0 },
      page: { total: 1 },
    });
    expect(
      snapshot.query({
        kind: "read_document",
        document: { shortRef: "lore" },
      }),
    ).toMatchObject({ kind: "read_document", ok: true });
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "gate" },
        locator: { yaml: ["天气"] },
      }),
    ).toMatchObject({
      kind: "select_node",
      ok: true,
      node: { value: "晴朗" },
    });
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "gate" },
        locator: { yaml: ["守卫"] },
      }),
    ).toMatchObject({
      kind: "error",
      diagnostics: [
        expect.objectContaining({ code: "document_reference_invalid" }),
      ],
    });
  });

  test("Markdown locator 忽略 fenced code block 中的伪标题", () => {
    const markdown = markdownDocument().replace(
      "魔法需要媒介。",
      "魔法需要媒介。\n\n```md\n## 伪标题\n```\n\n## 地理\n\n北境。",
    );
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [{ path: "state/rules.md", contents: markdown }],
    });

    expect(snapshot.status).toBe("usable");
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "lore" },
        locator: { markdown: ["伪标题"] },
      }),
    ).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "locator_not_found" })],
    });
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "lore" },
        locator: { markdown: ["地理"] },
      }),
    ).toMatchObject({
      kind: "select_node",
      ok: true,
      node: { markdown: "## 地理\n\n北境。" },
    });
  });

  test("读取、字面搜索和精确节点只投影目标内容与整文档引用", () => {
    const hero = yamlDocument({
      body: `衣着: Ａ级斗篷
盟友: { $ref: place.gate }
背包:
  - 名称: 水晶
    数量: 2
`,
    });
    const rules = markdownDocument().replace(
      "魔法需要媒介。",
      "魔法需要媒介。\n\n### 媒介\n\n水晶可以稳定施法。",
    );
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        { path: "state/characters/hero.yaml", contents: hero },
        {
          path: "state/places/gate.yaml",
          contents: yamlDocument({
            id: "place.gate",
            ref: "gate",
            title: "城门",
            body: "状态: 开放\n",
          }),
        },
        { path: "state/rules/lore.md", contents: rules },
        {
          path: "state/broken.yaml",
          contents: `${yamlDocument({ id: "item.broken", ref: "broken" })}危险: !load now\n`,
        },
        { path: "control/frame.yaml", contents: "opaque: true\n" },
      ],
    });

    const read = snapshot.query({
      kind: "read_document",
      document: { shortRef: "hero" },
    });
    expect(read).toMatchObject({
      kind: "read_document",
      ok: true,
      snapshotId: snapshot.id,
      document: {
        documentId: "character.hero",
        shortRef: "hero",
        title: "主角",
        summary: "故事的主角。",
        aliases: ["旅人"],
      },
      codec: "yaml",
      body: `衣着: Ａ级斗篷
盟友: { $ref: place.gate }
背包:
  - 名称: 水晶
    数量: 2
`,
    });

    const projectedRead = snapshot.query({
      kind: "read_document",
      document: { shortRef: "hero" },
      referenceProjection: "short_ref",
    });
    expect(projectedRead.kind).toBe("read_document");
    if (projectedRead.kind !== "read_document")
      throw new Error("Expected a projected document read");
    expect(projectedRead.body).toContain('盟友: { $ref: "@gate" }');
    expect(projectedRead.body).not.toContain("place.gate");

    const yamlNode = snapshot.query({
      kind: "select_node",
      document: { documentId: "character.hero" },
      locator: { yaml: ["盟友"] },
    });
    expect(yamlNode).toMatchObject({
      kind: "select_node",
      ok: true,
      snapshotId: snapshot.id,
      node: {
        codec: "yaml",
        locator: { yaml: ["盟友"] },
        value: {
          $ref: "place.gate",
          target: {
            documentId: "place.gate",
            shortRef: "gate",
            title: "城门",
          },
        },
      },
      references: [
        {
          locator: { yaml: ["盟友"] },
          target: {
            documentId: "place.gate",
            shortRef: "gate",
            title: "城门",
          },
        },
      ],
    });

    const markdownNode = snapshot.query({
      kind: "select_node",
      document: { logicalPath: "state/rules/lore.md" },
      locator: { markdown: ["魔法", "媒介"] },
    });
    expect(markdownNode).toMatchObject({
      kind: "select_node",
      ok: true,
      node: {
        codec: "markdown",
        locator: { markdown: ["魔法", "媒介"] },
        markdown: "### 媒介\n\n水晶可以稳定施法。",
        range: {
          start: { offset: rules.indexOf("### 媒介"), line: 15, column: 1 },
        },
      },
    });

    const search = snapshot.query({
      kind: "literal_search",
      query: "a级",
      caseSensitive: false,
      limit: 10,
    });
    expect(search).toMatchObject({
      kind: "literal_search",
      ok: true,
      snapshotId: snapshot.id,
      scope: {
        layout: "world_state",
        logicalRoot: "state",
        query: "a级",
        caseSensitive: false,
        within: null,
      },
      coverage: { status: "partial", excludedDocuments: 1 },
      page: {
        unit: "matches",
        start: 0,
        end: 1,
        total: 1,
        complete: true,
      },
      matches: [
        {
          document: { documentId: "character.hero", shortRef: "hero" },
          text: "Ａ级",
          range: {
            start: {
              offset: hero.indexOf("Ａ级"),
              byteOffset: Buffer.byteLength(
                hero.slice(0, hero.indexOf("Ａ级")),
                "utf8",
              ),
              line: 7,
              column: 5,
            },
            end: { line: 7, column: 7 },
          },
        },
      ],
      diagnostics: [expect.objectContaining({ code: "yaml_invalid" })],
    });

    const referenceSearch = snapshot.query({
      kind: "literal_search",
      query: "place.gate",
      within: { document: { shortRef: "hero" } },
    });
    expect(referenceSearch).toMatchObject({
      kind: "literal_search",
      ok: true,
      matches: [
        {
          text: "place.gate",
          excerpt: { text: "盟友: { $ref: place.gate }" },
          referenceProjection: {
            text: "@gate",
            excerpt: "盟友: { $ref: @gate }",
          },
        },
      ],
    });

    const literalIdText = yamlDocument({
      id: "note.literal-id",
      ref: "literal-id",
      title: "普通文本",
      body: "备注: place.gate\n",
    });
    const literalSnapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        { path: "state/note.yaml", contents: literalIdText },
        {
          path: "state/gate.yaml",
          contents: yamlDocument({ id: "place.gate", ref: "gate" }),
        },
      ],
    });
    expect(
      literalSnapshot.query({ kind: "literal_search", query: "place.gate" }),
    ).toMatchObject({
      kind: "literal_search",
      ok: true,
      matches: [
        {
          text: "place.gate",
          referenceProjection: {
            text: "place.gate",
            excerpt: "备注: place.gate",
          },
        },
      ],
    });

    const invalidReferenceSnapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        {
          path: "state/secret.yaml",
          contents: yamlDocument({
            id: "note.secret",
            ref: "secret",
            body: "线索: { $ref: missing.secret-id }\n",
          }),
        },
      ],
    });
    expect(
      invalidReferenceSnapshot.query({
        kind: "literal_search",
        query: "missing.secret-id",
      }),
    ).toMatchObject({
      kind: "literal_search",
      ok: true,
      coverage: { status: "partial", excludedDocuments: 1 },
      page: { total: 0, complete: true },
      matches: [],
      diagnostics: [
        expect.objectContaining({ code: "document_reference_invalid" }),
      ],
    });

    const damaged = snapshot.query({
      kind: "read_document",
      document: { logicalPath: "state/broken.yaml" },
    });
    expect(damaged).toMatchObject({
      kind: "error",
      requestKind: "read_document",
      ok: false,
      snapshotId: snapshot.id,
      diagnostics: [expect.objectContaining({ code: "yaml_invalid" })],
    });

    const technicalHeaderSearch = snapshot.query({
      kind: "literal_search",
      query: "character.hero",
      within: { document: { shortRef: "hero" } },
    });
    expect(technicalHeaderSearch).toMatchObject({
      kind: "literal_search",
      ok: true,
      matches: [],
      page: { total: 0, complete: true },
    });
    const titleSearch = snapshot.query({
      kind: "literal_search",
      query: "主角",
      within: { document: { shortRef: "hero" } },
    });
    if (titleSearch.kind !== "literal_search" || !titleSearch.ok)
      throw new Error("Metadata literal search failed");
    expect(
      titleSearch.matches.some(
        ({ text, range }) =>
          text === "主角" &&
          range.start.line === 4 &&
          range.start.column === 10,
      ),
    ).toBe(true);
  });

  test("声明的空目录参与 catalog 的层级、排序与分页，但不成为持久文件", () => {
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        {
          path: "state/current.yaml",
          contents: yamlDocument({
            id: "situation.current",
            ref: "current",
            title: "当前情境",
          }),
        },
      ],
    });
    const query = {
      kind: "catalog" as const,
      declaredDirectories: ["lore/factions", "items", "items"],
      limit: 2,
    };

    const first = snapshot.query(query);
    if (first.kind !== "catalog" || !first.ok)
      throw new Error("The declared-directory catalog page failed");
    expect(first).toMatchObject({
      page: { start: 0, end: 2, total: 3, complete: false },
      entries: [
        { kind: "document", logicalPath: "state/current.yaml" },
        { kind: "directory", logicalPath: "state/items" },
      ],
    });
    expect(
      snapshot.query({ ...query, cursor: first.page.nextCursor }),
    ).toMatchObject({
      kind: "catalog",
      ok: true,
      page: { start: 2, end: 3, total: 3, complete: true },
      entries: [{ kind: "directory", logicalPath: "state/lore" }],
    });
    expect(
      snapshot.query({
        ...query,
        declaredDirectories: ["items"],
        cursor: first.page.nextCursor,
      }),
    ).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "cursor_invalid" })],
    });
    expect(
      snapshot.query({
        kind: "catalog",
        directory: "lore",
        declaredDirectories: query.declaredDirectories,
      }),
    ).toMatchObject({
      kind: "catalog",
      ok: true,
      entries: [{ kind: "directory", logicalPath: "state/lore/factions" }],
    });
    expect(snapshot.files).toEqual([
      expect.objectContaining({ path: "state/current.yaml" }),
    ]);
    for (const declaredDirectories of ["items", ["../items"]])
      expect(
        snapshot.query({
          kind: "catalog",
          declaredDirectories,
        } as never),
      ).toMatchObject({
        kind: "error",
        diagnostics: [expect.objectContaining({ code: "query_invalid" })],
      });
  });

  test("opaque cursor 只绑定 catalog 与 search，精确文档读取始终完整", () => {
    const files = [
      {
        path: "state/a.yaml",
        contents: yamlDocument({
          id: "place.alpha",
          ref: "alpha",
          title: "甲地",
          body: "描述: 红色斗篷在门边。\n",
        }),
      },
      {
        path: "state/b.yaml",
        contents: yamlDocument({
          id: "place.beta",
          ref: "beta",
          title: "乙地",
          body: "描述: 蓝色斗篷在窗边。\n",
        }),
      },
      {
        path: "state/c.yaml",
        contents: yamlDocument({
          id: "place.gamma",
          ref: "gamma",
          title: "丙地",
          body: "描述: 一切安静。\n",
        }),
      },
    ];
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files,
    });
    const otherSnapshot = WorldDocumentStore.open({
      layout: "world_state",
      files,
    });

    const firstCatalog = snapshot.query({ kind: "catalog", limit: 1 });
    if (firstCatalog.kind !== "catalog" || !firstCatalog.ok)
      throw new Error("The first directory page failed");
    expect(firstCatalog.page).toMatchObject({
      start: 0,
      end: 1,
      total: 3,
      complete: false,
    });
    expect(firstCatalog.page.nextCursor).toEqual(expect.any(String));
    const firstCursor = firstCatalog.page.nextCursor!;
    const secondCatalog = snapshot.query({
      kind: "catalog",
      limit: 1,
      cursor: firstCursor,
    });
    expect(secondCatalog).toMatchObject({
      kind: "catalog",
      ok: true,
      page: { start: 1, end: 2, total: 3, complete: false },
    });
    expect(firstCatalog.page.start).toBe(0);

    for (const rejected of [
      snapshot.query({ kind: "catalog", limit: 2, cursor: firstCursor }),
      snapshot.query({
        kind: "catalog",
        directory: "other",
        limit: 1,
        cursor: firstCursor,
      }),
      snapshot.query({
        kind: "catalog",
        limit: 1,
        cursor: `${firstCursor.slice(0, -1)}x`,
      }),
      snapshot.query({
        kind: "catalog",
        limit: 1,
        cursor: `${firstCursor}!`,
      }),
      otherSnapshot.query({
        kind: "catalog",
        limit: 1,
        cursor: firstCursor,
      }),
    ])
      expect(rejected).toMatchObject({
        kind: "error",
        ok: false,
        diagnostics: [expect.objectContaining({ code: "cursor_invalid" })],
      });

    const firstSearch = snapshot.query({
      kind: "literal_search",
      query: "斗篷",
      limit: 1,
    });
    if (firstSearch.kind !== "literal_search" || !firstSearch.ok)
      throw new Error("The first search page failed");
    expect(firstSearch.page).toMatchObject({
      start: 0,
      end: 1,
      total: 2,
      complete: false,
    });
    expect(
      snapshot.query({
        kind: "literal_search",
        query: "安静",
        limit: 1,
        cursor: firstSearch.page.nextCursor,
      }),
    ).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "cursor_invalid" })],
    });

    const exactRead = snapshot.query({
      kind: "read_document",
      document: { shortRef: "alpha" },
    });
    expect(exactRead).toMatchObject({
      kind: "read_document",
      ok: true,
      body: "描述: 红色斗篷在门边。\n",
    });
    expect("page" in exactRead).toBe(false);
    expect(
      snapshot.query({
        kind: "read_document",
        document: { shortRef: "alpha" },
        maxBytes: 16,
      } as never),
    ).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "query_invalid" })],
    });

    expect(snapshot.query({ kind: "unknown" } as never)).toMatchObject({
      kind: "error",
      requestKind: null,
      diagnostics: [expect.objectContaining({ code: "query_invalid" })],
    });
  });

  test("文档与逻辑节点不因字节大小被拒绝或截断", () => {
    const tail = "COMPLETE-LARGE-DOCUMENT-TAIL";
    const largeSection = `${"x".repeat(4 * 1024 * 1024 + 1)}${tail}`;
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [
        {
          path: "state/large.md",
          contents: `---
$document:
  id: rule.large
  ref: large
  title: Large document
  summary: Larger than the former document and node byte limits.
  aliases: []
---
# Large document

## Archive

${largeSection}
`,
        },
      ],
    });

    expect(snapshot.status).toBe("usable");
    const read = snapshot.query({
      kind: "read_document",
      document: { shortRef: "large" },
    });
    if (read.kind !== "read_document")
      throw new Error("The large document was not readable");
    expect(read.body.endsWith(`${tail}\n`)).toBe(true);
    expect("page" in read).toBe(false);

    const selected = snapshot.query({
      kind: "select_node",
      document: { shortRef: "large" },
      locator: { markdown: ["Archive"] },
    });
    if (selected.kind !== "select_node" || selected.node.codec !== "markdown")
      throw new Error("The large Markdown node was not selectable");
    expect(selected.node.markdown).toContain(tail);
    expect(Buffer.byteLength(selected.node.markdown, "utf8")).toBeGreaterThan(
      4 * 1024 * 1024,
    );
  });

  test("封闭请求拒绝额外字段，locator 诊断稳定且查询不冻结调用方输入", () => {
    const snapshot = WorldDocumentStore.open({
      layout: "world_state",
      files: [{ path: "state/hero.yaml", contents: yamlDocument() }],
    });
    const locator = { yaml: ["衣着"] };
    const selected = snapshot.query({
      kind: "select_node",
      document: { shortRef: "hero" },
      locator,
    });

    expect(Object.isFrozen(locator)).toBe(false);
    expect(Object.isFrozen(locator.yaml)).toBe(false);
    locator.yaml[0] = "调用方后来改写";
    expect(selected).toMatchObject({
      kind: "select_node",
      ok: true,
      scope: { locator: { yaml: ["衣着"] } },
      node: { locator: { yaml: ["衣着"] }, value: "灰色斗篷" },
    });

    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "hero" },
        locator: { markdown: ["衣着"] },
      }),
    ).toMatchObject({
      kind: "error",
      requestKind: "select_node",
      diagnostics: [
        expect.objectContaining({
          code: "locator_invalid",
          logicalPath: "state/hero.yaml",
          documentId: "character.hero",
        }),
      ],
    });
    const missingLocator = snapshot.query({
      kind: "select_node",
      document: { shortRef: "hero" },
      locator: { yaml: ["不存在"] },
    });
    expect(missingLocator).toMatchObject({
      kind: "error",
      diagnostics: [expect.objectContaining({ code: "locator_not_found" })],
    });
    if (missingLocator.kind !== "error")
      throw new Error("A missing locator should return a structured failure");
    expect(missingLocator.document?.shortRef).toBe("hero");

    const extraFieldRequest = { kind: "catalog", limit: 10, semantic: true };
    expect(snapshot.query(extraFieldRequest as never)).toMatchObject({
      kind: "error",
      requestKind: "catalog",
      diagnostics: [expect.objectContaining({ code: "query_invalid" })],
    });
    expect(Object.isFrozen(extraFieldRequest)).toBe(false);

    expect(
      snapshot.query({
        kind: "literal_search",
        query: "主角",
        within: null,
      } as never),
    ).toMatchObject({
      kind: "error",
      requestKind: "literal_search",
      diagnostics: [expect.objectContaining({ code: "query_invalid" })],
    });
    expect(
      snapshot.query({
        kind: "select_node",
        document: { shortRef: "hero" },
      } as never),
    ).toMatchObject({
      kind: "error",
      requestKind: "select_node",
      diagnostics: [expect.objectContaining({ code: "query_invalid" })],
    });
  });
});

function yamlDocument(
  options: {
    id?: string;
    ref?: string;
    title?: string;
    body?: string;
  } = {},
): string {
  return `$document:
  id: ${options.id ?? "character.hero"}
  ref: ${options.ref ?? "hero"}
  title: ${options.title ?? "主角"}
  summary: 故事的主角。
  aliases: [旅人]
${options.body ?? "衣着: 灰色斗篷\n"}`;
}

function markdownDocument(): string {
  return `---
$document:
  id: rule.lore
  ref: lore
  title: 世界规则
  summary: 世界运行的长篇规则。
  aliases: []
---
# 世界规则

## 魔法

魔法需要媒介。
`;
}

function nestedYaml(depth: number): string {
  return `${Array.from({ length: depth }, (_, index) => `${"  ".repeat(index)}层${index}:`).join("\n")}\n${"  ".repeat(depth)}值: 到达\n`;
}

test("media metadata is part of unified references and search but never an editable document", () => {
  const media = {
    id: "image-a",
    ref: "photo-a",
    title: "Night street",
    description: "A wet street under moonlight",
    state: "ready" as const,
    retired: false,
  };
  const files = [
    {
      path: "state/hero.yaml",
      contents: yamlDocument({ body: "肖像: { $ref: image-a }\n" }),
    },
  ];
  const snapshot = WorldDocumentStore.open({
    layout: "world_state",
    files,
    mediaAssets: [media],
  });
  expect(snapshot.status).toBe("usable");
  expect(snapshot.files).toEqual(files);
  expect(
    snapshot.query({
      kind: "select_node",
      document: { shortRef: "hero" },
      locator: { yaml: ["肖像"] },
    }),
  ).toMatchObject({
    ok: true,
    references: [
      {
        target: {
          shortRef: "photo-a",
          documentId: "image-a",
          mediaAsset: true,
        },
      },
    ],
  });
  expect(
    snapshot.query({
      kind: "read_document",
      document: { shortRef: "photo-a" },
    }),
  ).toMatchObject({
    ok: true,
    body: "Night street\n\nA wet street under moonlight\n\nImage status: ready",
    document: { mediaAsset: true },
  });
  expect(
    snapshot.query({ kind: "literal_search", query: "moonlight" }),
  ).toMatchObject({
    ok: true,
    matches: [{ document: { shortRef: "photo-a", mediaAsset: true } }],
  });
  const catalog = snapshot.query({ kind: "catalog", includeMedia: true });
  if (!catalog.ok || !("entries" in catalog))
    throw new Error("Expected media catalog");
  expect(catalog.entries).toContainEqual({
    kind: "directory",
    logicalPath: "media",
  });
  expect(
    snapshot.query({ kind: "catalog", directory: "/media" }),
  ).toMatchObject({
    ok: true,
    entries: [
      { kind: "document", document: { shortRef: "photo-a", mediaAsset: true } },
    ],
  });
  expect(
    snapshot.query({
      kind: "literal_search",
      query: "moonlight",
      within: { directory: "/media" },
    }),
  ).toMatchObject({
    ok: true,
    matches: [{ document: { shortRef: "photo-a" } }],
  });
  const revised = snapshot.revise({
    commands: [
      {
        kind: "patch",
        document: { shortRef: "hero" },
        edits: [
          {
            op: "replace",
            locator: { yaml: ["肖像"] },
            value: { $ref: "@photo-a" },
          },
        ],
      },
    ],
  });
  expect(revised.ok).toBe(true);
  const rejected = snapshot.revise({
    commands: [
      { kind: "retire", document: { shortRef: "photo-a" }, retired: true },
    ],
  });
  expect(rejected.ok).toBe(false);
  const duplicate = snapshot.withFiles([
    ...files,
    {
      path: "state/duplicate.yaml",
      contents: yamlDocument({ id: "different-id", ref: "photo-a" }),
    },
  ]);
  expect(duplicate.status).toBe("needs_repair");
  expect(
    duplicate.diagnostics.some(
      (d) => d.code === "document_short_ref_duplicate",
    ),
  ).toBe(true);
  const duplicateId = snapshot.withFiles([
    ...files,
    {
      path: "state/duplicate.yaml",
      contents: yamlDocument({ id: media.id, ref: "different-ref" }),
    },
  ]);
  expect(
    duplicateId.diagnostics.some(
      (d) => d.code === "document_identity_duplicate",
    ),
  ).toBe(true);
  const retired = snapshot.withMediaAssets([{ ...media, retired: true }]);
  expect(retired.status).toBe("usable");
  expect(
    retired.query({ kind: "read_document", document: { shortRef: "photo-a" } }),
  ).toMatchObject({ ok: true, document: { retired: true } });
});

test("failed same-response media proposals reject only explicit new references, not code or prior uses", () => {
  const snapshot = WorldDocumentStore.open({
    layout: "world_state",
    files: [
      {
        path: "state/lore.md",
        contents: markdownDocument() + "\n![Previously registered](@photo-a)\n",
      },
      {
        path: "state/hero.yaml",
        contents: yamlDocument({ body: "肖像: { $ref: image-a }\n" }),
      },
    ],
    mediaAssets: [
      {
        id: "image-a",
        ref: "photo-a",
        title: "Old image",
        description: "Old description",
        state: "planned",
        retired: false,
      },
      {
        id: "image-b",
        ref: "photo-a-2",
        title: "New image",
        description: "New description",
        state: "planned",
        retired: false,
      },
    ],
  });
  const failed = new Map([["photo-a", null]]);
  const create = {
    kind: "create" as const,
    temporaryName: "new-lore",
    logicalPath: "state/new-lore.md",
    codec: "markdown" as const,
    refHint: "new-lore",
    title: "New lore",
    summary: "New lore",
    aliases: [],
    body: '# New lore\n\n![Title](<@photo-a> "New image")',
  };
  const rejected = snapshot.revise({ commands: [create] }, failed);
  expect(rejected.ok).toBe(false);
  expect(rejected.diagnostics[0]).toMatchObject({ targetShortRef: "photo-a" });
  expect(snapshot.revise({ commands: [create] }).ok).toBe(true);
  const renamed = snapshot.revise(
    { commands: [create] },
    new Map([["photo-a", "photo-a-2"]]),
  );
  expect(renamed.ok).toBe(true);
  if (!renamed.ok) throw new Error("Expected suffixed alias resolution");
  expect(
    renamed.files.find(({ path }) => path === "state/new-lore.md")?.contents,
  ).toContain('![Title](@photo-a-2 "New image")');
  expect(
    renamed.files.find(({ path }) => path === "state/lore.md")?.contents,
  ).toContain("![Previously registered](@photo-a)");
  const harmless =
    "# New lore\n\nOrdinary @photo-a and [link](@photo-a).\n\n`![example](@photo-a)`\n\n\\![escaped](@photo-a)\n\n~~~md\n![fenced](@photo-a)\n~~~";
  expect(
    snapshot.revise({ commands: [{ ...create, body: harmless }] }, failed).ok,
  ).toBe(true);
  const untouched = snapshot.revise(
    { commands: [{ ...create, body: harmless }] },
    new Map([["photo-a", "photo-a-2"]]),
  );
  expect(untouched.ok).toBe(true);
  if (!untouched.ok) throw new Error("Expected harmless mention");
  expect(
    untouched.files.find(({ path }) => path === "state/new-lore.md")?.contents,
  ).toContain(harmless);
  const edited = snapshot.revise(
    {
      commands: [
        {
          kind: "patch",
          document: { shortRef: "lore" },
          edits: [
            {
              op: "replace_section",
              locator: { markdown: ["魔法"] },
              markdown: '## 魔法\n\n![New](<@photo-a> "New image")',
            },
            {
              op: "replace_section",
              locator: { markdown: ["魔法"] },
              markdown: "## 魔法\n\nIndependent rule.",
            },
          ],
        },
      ],
    },
    failed,
  );
  expect(edited.ok).toBe(true);
  expect(edited.editOutcomes.map(({ status }) => status)).toEqual([
    "failed",
    "applied",
  ]);
  if (!edited.ok) throw new Error("Expected independent success");
  expect(
    edited.files.find(({ path }) => path === "state/lore.md")?.contents,
  ).toContain("Independent rule.");
  expect(
    edited.files.find(({ path }) => path === "state/hero.yaml")?.contents,
  ).toContain("$ref: image-a");
});

test("one requested image ref maps to its allocated asset only for this response", () => {
  const aliases = mediaProposalRefs(
    new Map([
      [
        "old-collision",
        { ok: true, markdown: "", requestedRef: "inn", actualRef: "inn-2" },
      ],
      [
        "twice-one",
        { ok: true, markdown: "", requestedRef: "rain", actualRef: "rain" },
      ],
      [
        "twice-two",
        { ok: true, markdown: "", requestedRef: "rain", actualRef: "rain-2" },
      ],
      ["invalid", { ok: false, markdown: "", requestedRef: "tree" }],
    ]),
  );
  expect(aliases.get("inn")).toBe("inn-2");
  expect(aliases.get("rain")).toBeNull();
  expect(aliases.get("rain-2")).toBeUndefined();
  expect(aliases.get("tree")).toBeNull();
  expect(mediaProposalRefs(new Map()).size).toBe(0);
});
