import { expect, test, vi } from "vitest";

import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { FileNativeModelHost } from "../../src/runtime/model/FileNativeModelAdapters.ts";
import { ModelHostFailureError } from "../../src/runtime/model/ModelHost.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { worldRevisionToolDefinitions } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";

const providers = [
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
  "google_interactions",
] as const;
const locales = ["en", "zh-CN"] as const;
const surfaces = ["play", "setting", "world_revision"] as const;
interface WireTool {
  name: string;
  parameters?: object;
  input_schema?: object;
  function?: WireTool;
}

test.each(
  providers.flatMap((provider) =>
    locales.flatMap((locale) =>
      surfaces.map((surface) => [provider, locale, surface] as const),
    ),
  ),
)(
  "%s %s %s sends only the current batch document schema",
  async (provider, locale, surface) => {
    const fetch_ = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("synthetic transport stop", { status: 400 }),
      );
    const connection = {
      provider,
      baseUrl: "https://provider.invalid/v1",
      apiKey: "synthetic-key",
      modelId: "synthetic-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 2_048,
    };
    const host = new FileNativeModelHost(connection, fetch_);
    const compiler = new FileNativePromptCompiler({ locale });
    const playPreset = builtinDefaultPlayPresetBinding(locale);
    const common = {
      gameplay: fictionGameplay,
      playPreset,
      modelBinding: host.binding(),
    };
    const bootstrap =
      surface === "play"
        ? compiler.compilePlayCallChain(
            createMinimalFileNativePreviewInput({
              ...connection,
              playerInput: "Fixture",
              playerInputPlacement: "append",
              locale,
            }),
            playPreset,
          ).bootstrap
        : surface === "setting"
          ? compiler.compileSettingImprovement({
              ...common,
              contentPackageTitle: "Fixture",
              tools: settingImprovementToolDefinitions(locale, fictionGameplay),
            })
          : compiler.compileWorldRevision({
              ...common,
              worldTitle: "Fixture",
              tools: worldRevisionToolDefinitions(locale, fictionGameplay),
            });

    const request = host.freezeRequest({
      bootstrap,
      tools: bootstrap.tools,
      toolUniverse: bootstrap.toolUniverse,
      allowedTools: bootstrap.tools.map(({ name }) => name),
      toolStrategy: bootstrap.toolStrategy,
      appended: [
        surface === "play"
          ? { kind: "player", text: "Fixture" }
          : { kind: "user", text: "Fixture" },
      ],
      maxOutputTokens: connection.maxOutputTokens,
    });
    await expect(host.exchange(request)).rejects.toBeInstanceOf(
      ModelHostFailureError,
    );
    expect(fetch_).toHaveBeenCalledTimes(1);
    const { tools } = JSON.parse(fetch_.mock.calls[0]![1]!.body as string) as {
      tools: WireTool[];
    };
    const wire = tools.map((tool) => {
      const declaration =
        provider === "chat_completions" ? tool.function! : tool;
      return {
        name: declaration.name,
        schema: declaration.input_schema ?? declaration.parameters,
      };
    });
    const names =
      surface === "play"
        ? ["context_read", "world_create", "world_patch", "world_retire"]
        : ["read", "create", "patch", "write_file", "move", "delete"].map(
            (operation) => `${surface}_${operation}`,
          );
    for (const name of names) {
      const transmitted = wire.filter((tool) => tool.name === name);
      expect(transmitted).toHaveLength(1);
      const schema = transmitted[0]!.schema;
      expect(schema).toEqual(
        bootstrap.tools.find((tool) => tool.name === name)?.inputSchema,
      );
      expect(schema).toMatchObject({
        type: "object",
        required: ["documents"],
        additionalProperties: false,
        properties: {
          documents: { type: "array", minItems: 1, maxItems: 32 },
        },
      });
      expect(
        Object.keys((schema as { properties: object }).properties),
      ).toEqual(["documents"]);
    }
    if (surface === "play") {
      const create = wire.find(({ name }) => name === "world_create")!.schema;
      expect(create).toHaveProperty(
        "properties.documents.items.properties.ref",
      );
      expect(create).not.toHaveProperty(
        "properties.documents.items.properties.refHint",
      );
      const patch = wire.find(({ name }) => name === "world_patch")!.schema;
      expect(patch).toHaveProperty(
        "properties.documents.items.properties.edits.items.oneOf",
      );
    }
  },
);
