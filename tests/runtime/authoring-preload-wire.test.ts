import { expect, test } from "vitest";
import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { previewAnthropic } from "../../src/runtime/model/anthropic.ts";
import { resolveConnection } from "../../src/runtime/model/FileNativeModelConnection.ts";
import { previewGoogle } from "../../src/runtime/model/google-interactions.ts";
import { previewChat } from "../../src/runtime/model/openai-chat.ts";
import { previewResponses } from "../../src/runtime/model/openai-responses.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { compileOrchestrationPreview } from "../../src/runtime/play/OrchestrationPreview.ts";
import {
  FileNativePromptCompiler,
  retargetFrozenCompilation,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { validPromptCompilation } from "../../src/runtime/prompt/PromptCompilationCodec.ts";

function nativeCall(protocol: (typeof protocols)[number][0]) {
  const id = "runtime_initial_world_context";
  const name = "setting_list";
  switch (protocol) {
    case "anthropic_messages":
      return { protocol, content: [{ type: "tool_use", id, name, input: {} }] };
    case "google_interactions":
      return {
        protocol,
        steps: [{ type: "function_call", id, name, arguments: {} }],
      };
    case "openai_responses":
      return {
        protocol,
        output: [{ type: "function_call", call_id: id, name, arguments: "{}" }],
      };
    case "chat_completions":
      return {
        protocol,
        assistantMessage: {
          role: "assistant",
          content: null,
          tool_calls: [
            { id, type: "function", function: { name, arguments: "{}" } },
          ],
        },
      };
  }
}
const protocols = [
  ["anthropic_messages", previewAnthropic],
  ["google_interactions", previewGoogle],
  ["openai_responses", previewResponses],
  ["chat_completions", previewChat],
] as const;

for (const [provider, encode] of protocols)
  for (const locale of ["en", "zh-CN"] as const)
    for (const authorTarget of ["setting", "world-revision"] as const)
      for (const trailingUser of [true, false])
        test(`${provider} ${locale} ${authorTarget} trailing User ${trailingUser} isolates only Runtime material`, () => {
          const compiler = new FileNativePromptCompiler({ locale });
          const playPreset = builtinDefaultPlayPresetBinding(locale);
          const entries = playPreset.definition.authorPrompts!;
          const reference = entries.find(
            (entry) =>
              entry.kind === "builtin" &&
              entry.builtin === "author.play-reference",
          )!;
          if (reference.kind !== "builtin")
            throw new Error("Missing play reference");
          reference.enabled = true;
          if (trailingUser)
            entries.push({
              kind: "user",
              id: "last",
              name: "Last",
              enabled: true,
              messageRole: "user",
              body: "CUSTOM_FINAL",
            });
          const modelBinding = resolveConnection({
            provider,
            modelId: "fixture",
            baseUrl: "https://fixture.invalid/v1",
            apiKey: "offline",
            contextWindowTokens: 128000,
            maxOutputTokens: 4096,
          });
          const preview = compileOrchestrationPreview({
            binding: playPreset,
            locale,
            gameplay: fictionGameplay,
            surface: "author",
            authorTarget,
            connection: { provider },
          });
          expect(preview.protocol.status).toBe("compatible");
          expect(preview.messages.flatMap((m) => m.entryIds)).not.toContain(
            "runtime.preload",
          );
          const compile = (value: string) => {
            const input = {
              modelPrompt: {
                connectionName: "fixture",
                markdown: "CONNECTION_MARKER",
              },
              playPreset,
              gameplay: fictionGameplay,
              modelBinding,
              tools: [],
              preload: value ? [{ source: "fixture", markdown: value }] : [],
            };
            return authorTarget === "setting"
              ? compiler.compileSettingImprovement({
                  ...input,
                  contentPackageTitle: "A",
                })
              : compiler.compileWorldRevision({ ...input, worldTitle: "A" });
          };
          const plain = compile("");
          for (const value of ["", "TREE_MARKER"]) {
            const bootstrap = compile(value);
            expect(validPromptCompilation(bootstrap)).toBe(true);
            expect(bootstrap.provider.messages).toEqual(
              plain.provider.messages,
            );
            expect(bootstrap.provider.system).toEqual(plain.provider.system);
            expect(bootstrap.cache).toEqual(compile(value).cache);
            const wire = encode(
              modelBinding,
              {
                bootstrap,
                tools: [],
                maxOutputTokens: 4096,
                appended: [{ kind: "user", text: "START_REQUEST" }],
              },
              false,
            );
            const body = JSON.stringify(wire.body);
            expect(body.match(/TREE_MARKER/g)?.length ?? 0).toBe(value ? 1 : 0);
            expect(body).toContain("CONNECTION_MARKER");
            expect(body.includes("CUSTOM_FINAL")).toBe(trailingUser);
            expect(body.includes("runtime_load_context")).toBe(Boolean(value));
            if (value) {
              expect(body.indexOf(value)).toBeLessThan(
                body.indexOf("START_REQUEST"),
              );
              expect(bootstrap.cache.stablePrefixFingerprint).not.toBe(
                compile("OTHER_TREE").cache.stablePrefixFingerprint,
              );
            }
            if (provider === "google_interactions")
              expect(
                wire.systemInstructionSources?.flatMap((s) => s.sources),
              ).toContain("play-preset:author-reference");
          }
          const bootstrap = compile("TREE_MARKER");
          const collision = encode(
            modelBinding,
            {
              bootstrap,
              tools: [],
              maxOutputTokens: 4096,
              appended: [
                { kind: "user", text: "START_REQUEST" },
                {
                  kind: "assistant",
                  text: "",
                  toolCalls: [
                    {
                      id: "runtime_initial_world_context",
                      name: "setting_list",
                      arguments: {},
                    },
                  ],
                  providerState: nativeCall(provider),
                },
                {
                  kind: "tool",
                  toolCallId: "runtime_initial_world_context",
                  markdown: "REAL_RECEIPT",
                },
              ],
            },
            false,
          );
          const encoded = JSON.stringify(collision.body);
          expect(
            encoded.match(/"runtime_initial_world_context_1"/g),
          ).toHaveLength(2);
          expect(
            encoded.match(/"runtime_initial_world_context"/g),
          ).toHaveLength(2);
          expect(encoded.indexOf("TREE_MARKER")).toBeLessThan(
            encoded.indexOf("REAL_RECEIPT"),
          );
          expect(encoded).toContain("REAL_RECEIPT");
          expect(bootstrap.provider.preload?.callId).toBe(
            "runtime_initial_world_context",
          );
          if (
            trailingUser &&
            (provider === "google_interactions" ||
              provider === "anthropic_messages")
          ) {
            entries.push({
              kind: "user",
              id: "late",
              name: "Late",
              enabled: true,
              messageRole: "system",
              body: "LATE_SYSTEM",
            });
            expect(() => compile("TREE_MARKER")).toThrow(
              expect.objectContaining({
                code: "prompt_role_order_unsupported",
              }),
            );
          }
        });

test("an old inline snapshot stays inline on restore", () => {
  const modelBinding = {
    provider: "anthropic_messages" as const,
    modelId: "fixture",
    contextWindowTokens: 128000,
    maxOutputTokens: 4096,
  };
  const old = new FileNativePromptCompiler().compileAuthoringMessages({
    modelBinding,
    tools: [],
    mergeConsecutiveMessages: true,
    logicalMessages: [
      {
        role: "world_context",
        messageRole: "system",
        promptId: "runtime.preload",
        markdown: "OLD_TREE",
        blocks: [{ source: "fixture", markdown: "OLD_TREE" }],
      },
    ],
  });
  const restored: unknown = JSON.parse(JSON.stringify(old));
  if (!validPromptCompilation(restored))
    throw new Error("Invalid legacy bootstrap");
  const replay = retargetFrozenCompilation(restored, modelBinding);
  expect(replay.provider).toEqual(old.provider);
  expect(replay.provider.preload).toBeUndefined();
  expect(JSON.stringify(replay.provider.system)).toContain("OLD_TREE");
});
