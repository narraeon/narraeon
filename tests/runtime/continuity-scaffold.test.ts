import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContentWorkspace } from "../../src/runtime/content/ContentWorkspace.ts";
import { sampleContentPackageIds } from "../../src/protocol/sampleContentPackages.ts";
import { builtinDefaultPlayPresetBinding } from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { gameplayFile } from "../../src/protocol/gameplay.ts";
import { expect, test } from "vitest";

import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import { inspectContentPackageCurrentTree } from "../../src/runtime/content/FileNativeContentTree.ts";
import { FileNativePlayDocuments } from "../../src/runtime/play/PlayDocumentTools.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { sampleContentPackageForLocale } from "../../src/shared/sample-packages/index.ts";

for (const locale of ["en", "zh-CN"] as const) {
  for (const source of [
    "new",
    "tabletop",
    ...sampleContentPackageIds,
  ] as const) {
    test.each(["default", "without optional rules"])(
      `${locale} ${source} continuity (%s)`,
      (mode) => {
        const files =
          source !== "new" && source !== "tabletop"
            ? sampleContentPackageForLocale(locale, source).files
            : [
                ...minimalFileNativeContentScaffold(locale),
                ...(source === "tabletop"
                  ? [gameplayFile({ mode: "tabletop", scheme: "d20" })]
                  : []),
              ];
        expect(inspectContentPackageCurrentTree(files).issues).toEqual([]);
        const worldBlock =
          files.find(({ path }) => path === "control/blocks/world.md")
            ?.contents ?? "";
        if (locale === "zh-CN") {
          expect(worldBlock).not.toContain("叙事提交前");
          expect(worldBlock).toContain("## 连续性文档与保存位置");
          expect(worldBlock).toContain(
            "持续变化需要保存时，写回对应主体文档。",
          );
          expect(worldBlock).toContain("有效的承诺、约定和未决事项");
          expect(worldBlock).toContain("移出已兑现、撤销或失效的条目");
          expect(worldBlock).toContain("`@pending-matters` 的“未了事项”");
          expect(worldBlock).toContain(
            'context_read({documents: ["@relationships#/人物/人物键"]})',
          );
          expect(worldBlock).toContain(
            'context_read({documents: ["@important-events#/事件/事件键"]})',
          );
          expect(worldBlock).toContain("新增键前须已读取父节点");
          expect(worldBlock).toContain(
            "人物文档的“认知”段只记影响该人物行动的内容",
          );
        } else {
          expect(worldBlock).not.toContain("Before submitting narration");
          expect(worldBlock).toContain(
            "## Continuity documents and save locations",
          );
          expect(worldBlock).toContain(
            "When a lasting change needs to be saved, update its owning document.",
          );
          expect(worldBlock).toContain(
            "active promises, arrangements and unresolved matters",
          );
          expect(worldBlock).toContain(
            "Remove fulfilled, withdrawn or invalidated entries",
          );
          expect(worldBlock).toContain(
            "In @pending-matters, the pending mapping",
          );
          expect(worldBlock).toContain(
            'context_read({documents: ["@relationships#/people/person-key"]})',
          );
          expect(worldBlock).toContain(
            'context_read({documents: ["@important-events#/events/event-key"]})',
          );
          expect(worldBlock).toContain(
            "Before adding keys, ensure the parent node has been read",
          );
          expect(worldBlock).toContain(
            "A character document's Knowledge section records only what affects that character's actions",
          );
        }
        const events = locale === "en" ? "events" : "事件";
        const people = locale === "en" ? "people" : "人物";
        const pending = locale === "en" ? "pending" : "未了事项";
        const state = Object.fromEntries(
          files.map(({ path, contents }) => [
            path.replace(/^world\//u, "state/"),
            contents
              .replace(
                `${events}: {}`,
                `${events}:\n  old-promise:\n    account: EVENT_PRIVATE_ACCOUNT\n  unrelated:\n    account: EVENT_UNRELATED_ACCOUNT`,
              )
              .replace(
                `${people}: {}`,
                `${people}:\n  alex:\n    trust: RELATION_PRIVATE_REASON\n  robin:\n    trust: RELATION_UNRELATED_REASON`,
              )
              .replace(
                `${pending}: {}`,
                `${pending}:\n  return-key: ACTIVE_RETURN_KEY`,
              ),
          ]),
        );
        const documents = new FileNativePlayDocuments(state);
        const input = createMinimalFileNativePreviewInput({
          locale,
          provider: "chat_completions",
          modelId: "continuity-test",
          contextWindowTokens: 128000,
          maxOutputTokens: 4096,
          playerInput: "Return the key.",
          playerInputPlacement: "append",
        });
        input.world.documentSnapshot = documents.snapshot;
        const binding = builtinDefaultPlayPresetBinding(locale);
        const rules = [
          "play.facts",
          "play.save-timing",
          "play.ownership",
          "play.situation",
        ];
        if (mode === "without optional rules") {
          for (const entry of binding.definition.playPrompts!) {
            if (entry.kind === "builtin" && rules.includes(entry.builtin))
              entry.enabled = false;
          }
        }
        const compiled = new FileNativePromptCompiler({
          locale,
        }).compilePlayCallChain(input, binding).bootstrap;
        const sources = compiled.logicalMessages.flatMap(({ blocks }) =>
          blocks.map(({ source }) => source),
        );
        for (const rule of rules)
          expect(sources.includes("runtime:ordered/" + rule)).toBe(
            mode === "default",
          );
        const text = compiled.logicalMessages
          .map(({ markdown }) => markdown)
          .join("\n");
        expect(text).toContain(worldBlock.trim());
        for (const ref of [
          "@important-events",
          "@relationships",
          "@pending-matters",
          "@current-situation",
        ])
          expect(text).toContain(ref);
        expect(text).toContain(
          locale === "zh-CN"
            ? "按人物稳定键保存各人对彼此的信任、立场、义务、边界及依据（单向分开记录）。"
            : "One-way trust, stance, obligations, boundaries, and reasons indexed by stable person keys.",
        );
        expect(text).toContain("ACTIVE_RETURN_KEY");
        for (const secret of [
          "EVENT_PRIVATE_ACCOUNT",
          "EVENT_UNRELATED_ACCOUNT",
          "RELATION_PRIVATE_REASON",
          "RELATION_UNRELATED_REASON",
        ])
          expect(text).not.toContain(secret);
        documents.bindBootstrap(compiled);
        const execute = (name: string, args: unknown) =>
          documents.execute({ id: name, name, arguments: args }, [], {
            locale,
          });
        for (const [ref, key, value, unrelated] of [
          [
            "important-events",
            events,
            "EVENT_PRIVATE_ACCOUNT",
            "EVENT_UNRELATED_ACCOUNT",
          ],
          [
            "relationships",
            people,
            "RELATION_PRIVATE_REASON",
            "RELATION_UNRELATED_REASON",
          ],
        ]) {
          const entry = ref === "important-events" ? "old-promise" : "alex";
          const replace = {
            target: "@" + ref,
            edits: [
              {
                op: "set",
                path: [key, entry],
                value: { reason: "Updated" },
              },
            ],
          };
          expect(execute("world_patch", { documents: [replace] }).ok).toBe(
            false,
          );
          const receipt = execute("context_read", {
            documents: [`@${ref}#/${key}/${entry}`],
          });
          expect(receipt.ok).toBe(true);
          expect(receipt.markdown).toContain(value);
          expect(receipt.markdown).not.toContain(unrelated);
          expect(execute("world_patch", { documents: [replace] }).ok).toBe(
            true,
          );
          const add = (name: string) => ({
            target: `@${ref}`,
            edits: [
              {
                op: "set",
                path: [key, name],
                value: { reason: "New established result" },
              },
            ],
          });
          expect(
            execute("world_patch", { documents: [add("new-entry")] }).ok,
          ).toBe(false);
          expect(
            execute("context_read", { documents: [`@${ref}#/${key}`] }).ok,
          ).toBe(true);
          for (const name of ["new-entry", "another-entry"])
            expect(execute("world_patch", { documents: [add(name)] }).ok).toBe(
              true,
            );
        }
        expect(
          execute("world_patch", {
            documents: [
              {
                target: "@pending-matters",
                edits: [{ op: "remove", path: [pending, "return-key"] }],
              },
            ],
          }).ok,
        ).toBe(true);
      },
    );
  }
}

test.each(["en", "zh-CN"] as const)(
  "%s ordinary creation routes publish continuity files",
  async (locale) => {
    const root = await mkdtemp(join(tmpdir(), "narraeon-continuity-"));
    try {
      const workspace = new ContentWorkspace(root, { locale: () => locale });
      for (const create of [
        () => workspace.createCurrentTreeContentPackage(),
        () =>
          workspace.createCurrentTreeContentPackage({
            mode: "tabletop",
            scheme: "d20",
          }),
        () => workspace.createSampleContentPackage(locale),
      ]) {
        const created = await create();
        const detail = await workspace.readCurrentTreeContentPackage(
          created.localId,
        );
        expect(detail.status).toBe("usable");
        expect(detail.documents.map(({ path }) => path)).toEqual(
          expect.arrayContaining([
            "world/continuity/important-events.yaml",
            "world/continuity/relationships.yaml",
            "world/continuity/pending-matters.yaml",
          ]),
        );
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
