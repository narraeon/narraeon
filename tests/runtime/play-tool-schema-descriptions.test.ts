import { createHash } from "node:crypto";
import { expect, test, vi } from "vitest";

import type { ModelProviderKind } from "../../src/protocol/modelConnections.ts";
import { FileNativeModelHost } from "../../src/runtime/model/FileNativeModelAdapters.ts";
import { ModelHostFailureError } from "../../src/runtime/model/ModelHost.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";

const providers = [
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
  "google_interactions",
] as const;
const locales = ["en", "zh-CN"] as const;
const toolNames = [
  "history_list",
  "history_search",
  "history_read",
  "context_search",
  "world_patch",
  "world_create",
  "world_retire",
] as const;

interface Schema {
  description?: string;
  const?: string;
  enum?: string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
  oneOf?: Schema[];
}

type FieldDescription = [path: string, description: string | undefined];

function fieldDescriptions(schema: Schema, path: string): FieldDescription[] {
  return [
    ...Object.entries(schema.properties ?? {}).flatMap<FieldDescription>(
      ([name, field]) => {
        const fieldPath = `${path}.${name}`;
        return [
          [fieldPath, field.description],
          ...fieldDescriptions(field, fieldPath),
        ];
      },
    ),
    ...(schema.items === undefined
      ? []
      : fieldDescriptions(schema.items, `${path}[]`)),
    ...(schema.oneOf ?? []).flatMap<FieldDescription>((branch, index) => {
      const branchPath = `${path}.oneOf[${index}]`;
      return [
        [branchPath, branch.description],
        ...fieldDescriptions(branch, branchPath),
      ];
    }),
  ];
}

interface WireTool {
  name: string;
  description: string;
  parameters?: Schema;
  input_schema?: Schema;
}

function wireTools(body: string, provider: ModelProviderKind) {
  const { tools } = JSON.parse(body) as {
    tools: (WireTool & { function?: WireTool })[];
  };
  return tools.map((tool) => {
    const definition = provider === "chat_completions" ? tool.function! : tool;
    return {
      name: definition.name,
      description: definition.description,
      inputSchema:
        provider === "anthropic_messages"
          ? definition.input_schema!
          : definition.parameters!,
    };
  });
}

function withoutDescriptions(schema: object): Schema {
  return JSON.parse(
    JSON.stringify(schema, (key, value: unknown) =>
      key === "description" ? undefined : value,
    ),
  ) as Schema;
}

test.each(
  providers.flatMap((provider) =>
    locales.map((locale) => [provider, locale] as const),
  ),
)(
  "%s sends %s play tool field descriptions and preserves frozen definitions",
  async (provider, locale) => {
    const fetch_ = vi.fn<typeof fetch>().mockImplementation(() => {
      // The test transport stops after recording the request body.
      return Promise.resolve(
        new Response("synthetic response", { status: 400 }),
      );
    });
    const connection = {
      provider,
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic-key",
      modelId: "synthetic-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_048,
    };
    const host = new FileNativeModelHost(connection, fetch_);
    const playerInput = "I look around.";
    const { bootstrap } = new FileNativePromptCompiler({
      locale,
    }).compilePlayCallChain(
      createMinimalFileNativePreviewInput({
        ...connection,
        playerInput,
        playerInputPlacement: "append",
        locale,
      }),
      builtinDefaultPlayPresetBinding(locale),
    );
    const request = host.freezeRequest({
      bootstrap,
      tools: bootstrap.tools,
      toolUniverse: bootstrap.toolUniverse,
      allowedTools: bootstrap.tools.map(({ name }) => name),
      toolStrategy: bootstrap.toolStrategy,
      appended: [{ kind: "player", text: playerInput }],
      maxOutputTokens: connection.maxOutputTokens,
    });
    await expect(host.exchange(request)).rejects.toBeInstanceOf(
      ModelHostFailureError,
    );
    expect(fetch_).toHaveBeenCalledTimes(1);
    const sent = wireTools(fetch_.mock.calls[0]![1]!.body as string, provider);
    expect(sent).toEqual(bootstrap.toolUniverse);
    const patch = sent.find(({ name }) => name === "world_patch")!;
    const zh = locale === "zh-CN";
    // Assert the actual provider request offers one flat patch protocol.
    expect(sent.filter(({ name }) => name === "world_patch")).toHaveLength(1);
    for (const name of [
      "world_patch",
      "world_create",
      "world_retire",
      "context_read",
    ]) {
      const schema = sent.find((tool) => tool.name === name)!.inputSchema;
      expect(Object.keys(schema.properties!)).toEqual(["documents"]);
      expect(schema.required).toEqual(["documents"]);
      expect(schema.properties!.documents).toMatchObject({
        minItems: 1,
        maxItems: 32,
      });
    }
    const batchDescription =
      patch.inputSchema.properties!.documents!.description!;
    expect(batchDescription).toContain(
      zh ? "完整参数示例" : "Example complete arguments",
    );
    const example: unknown = JSON.parse(
      batchDescription.slice(
        batchDescription.indexOf('{"documents"'),
        batchDescription.lastIndexOf("}") + 1,
      ),
    );
    expect(example).toEqual({
      documents: [
        {
          target: "@scene",
          edits: [
            {
              op: "set",
              path: [zh ? "地点" : "location"],
              value: zh ? "食堂" : "Cafeteria",
            },
          ],
        },
      ],
    });
    const branches =
      patch.inputSchema.properties!.documents!.items!.properties!.edits!.items!
        .oneOf!;
    const ops = branches.flatMap(({ properties }) => {
      const op = properties!.op!;
      return op.const === undefined ? op.enum! : [op.const];
    });
    expect(ops).toEqual([
      "set",
      "append",
      "remove",
      "replace_section",
      "add_section",
      "rename_section",
      "remove_section",
      "set_metadata",
      "replace_body",
      "replace_preamble",
    ]);
    for (const branch of branches) {
      expect(branch.properties?.locator).toBeUndefined();
      if (branch.properties?.path !== undefined)
        expect(branch.required).toContain("path");
    }
    expect(branches[0]?.description).toContain(
      zh ? '"path":["地点"]' : '"path":["location"]',
    );
    expect(branches[3]?.description).toContain(
      zh ? '"path":["人物关系","室友"]' : '"path":["Relationships","Roommate"]',
    );
    const renameTitle = branches.find(
      ({ properties }) => properties?.op?.const === "rename_section",
    )?.properties?.title?.description;
    expect(renameTitle).toContain("CR/LF");
    expect(renameTitle).toContain(
      zh ? "前后空白" : "leading/trailing whitespace",
    );
    expect(renameTitle).toContain(
      zh ? "1–120 个 Unicode 码点" : "1–120 Unicode code points",
    );
    const historySearch = sent.find(({ name }) => name === "history_search")!;
    const contextSearch = sent.find(({ name }) => name === "context_search")!;
    const read = sent.find(({ name }) => name === "context_read")!;
    expect(patch.description).toContain(
      zh ? "合法项按顺序独立结算" : "Valid edits settle in order",
    );
    expect(historySearch.description).toContain(
      zh
        ? "零命中不证明事件未发生"
        : "Zero matches do not prove an event never happened",
    );
    expect(contextSearch.description).toContain(
      zh
        ? "零命中不证明事实不存在"
        : "Zero matches do not prove that a fact is absent",
    );
    expect(
      read.inputSchema.properties?.documents?.items?.description,
    ).toContain(
      zh
        ? "已有材料只在需要补齐正文"
        : "Re-read available material only for missing content",
    );
    const wirePrompt = JSON.parse(fetch_.mock.calls[0]![1]!.body as string) as {
      tools?: WireTool[];
    };
    delete wirePrompt.tools;
    const promptText = JSON.stringify(wirePrompt);
    expect(promptText).not.toMatch(
      /零命中|搜索未命中不代表|zero (?:literal-search )?matches|逐条独立结算|settles edits independently/iu,
    );
    expect(promptText).toContain(
      zh
        ? "只在缺少必要证据或写入授权时读取"
        : "reading only for missing evidence or required write authorization",
    );

    const tools = toolNames.map((name) =>
      sent.find((tool) => tool.name === name)!,
    );
    const shapes = tools.map(({ name, inputSchema }) => ({
      name,
      inputSchema: withoutDescriptions(inputSchema),
    }));
    const shapeHash = createHash("sha256")
      .update(JSON.stringify(shapes))
      .digest("hex");
    // Actual batched wire schemas, with descriptions omitted at every depth.
    expect(shapeHash).toBe(
      "00bd423394a0ea4253afa180d2583c427b46f9d69e0847878308b5be4c2c1f51",
    );

    const missing = tools.flatMap(({ name, inputSchema }) =>
      fieldDescriptions(inputSchema, name)
        .filter(
          ([, description]) =>
            typeof description !== "string" ||
            !description.trim() ||
            /\p{Script=Han}/u.test(description) !== (locale === "zh-CN"),
        )
        .map(([path]) => path),
    );
    expect(missing).toEqual([]);
    for (const { name, description } of tools) {
      const sentences = description.match(/[.!?](?:\s|$)|[。！？]/gu) ?? [];
      expect(sentences.length, name).toBeGreaterThanOrEqual(2);
      expect(sentences.length, name).toBeLessThanOrEqual(3);
    }

    // Simulate persisted definitions from before field annotations existed.
    const oldTools = sent.map((tool) => {
      const shape = shapes.find(({ name }) => name === tool.name);
      return shape === undefined
        ? tool
        : { ...shape, description: `Frozen description for ${tool.name}` };
    });
    const oldAllowedTools = oldTools.filter(({ name }) =>
      request.allowedTools?.includes(name),
    );
    const frozen = JSON.stringify({
      ...request,
      bootstrap: {
        ...bootstrap,
        tools: oldAllowedTools,
        toolUniverse: oldTools,
      },
      tools: oldAllowedTools,
      toolUniverse: oldTools,
    });
    const saved = JSON.parse(frozen) as typeof request;
    await expect(host.exchange(saved)).rejects.toBeInstanceOf(
      ModelHostFailureError,
    );
    expect(fetch_).toHaveBeenCalledTimes(2);
    expect(
      wireTools(fetch_.mock.calls[1]![1]!.body as string, provider),
    ).toEqual(oldTools);
    expect(JSON.stringify(saved)).toBe(frozen);
  },
);
