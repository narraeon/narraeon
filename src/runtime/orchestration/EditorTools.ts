import { isDeepStrictEqual } from "node:util";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import { parseGameplay } from "../../protocol/gameplay.ts";
import type { OrchestrationPreviewEntry } from "../../protocol/orchestrationPreview.ts";
import type {
  OrchestrationSurface,
  V1OrchestrationChangeSet,
} from "../../protocol/orchestrationSession.ts";
import {
  defaultEnabledBuiltin,
  orderedPromptBehavior,
} from "../../shared/ordered-play-prompts.ts";
import type {
  ModelConnectionPrompt,
  ModelHostBinding,
  ModelHostToolCall,
} from "../model/ModelHost.ts";
import {
  parsePlayPresetFiles,
  revisionForPlayPresetFiles,
  type OrchestrationDraftTarget,
  type PlayPresetBinding,
} from "../play/FileNativePlayPresetStore.ts";
import {
  compareOrchestrationPreviews,
  compileOrchestrationPreview,
} from "../play/OrchestrationPreview.ts";
import type { PromptCompilation } from "../prompt/FileNativePromptCompiler.ts";
import { orchestrationEditorSystem } from "./EditorSystem.ts";
import {
  applyEditOperation,
  editOperationsSchema,
  editorEntry,
  editorEntryDiff,
  editorSurface,
  editorSurfaces,
  parseEditOperation,
  promptCatalog,
  readEditorEntries,
  record,
  validId,
  writeEditorEntries,
  type EditOperation,
  type EditorEntries,
  type EditorMove,
  type EntryRead,
} from "./EditorOperations.ts";

interface ToolResult {
  kind: "tool";
  toolCallId: string;
  markdown: string;
  isError?: true;
}

export interface OrchestrationEditorExtension {
  readonly tools: PromptCompilation["tools"];
  localizedTools?(locale: AppLocale): PromptCompilation["tools"];
  readonly provenanceSchema?: object;
  readonly requiresSourceSnapshot?: true;
  summarize(
    presetId: string,
  ): Promise<Record<string, string | number> | undefined>;
  read(input: {
    presetId: string;
    sourceSnapshotId?: string | undefined;
    locale?: AppLocale;
    call: ModelHostToolCall;
    evidence: readonly unknown[];
  }): Promise<{ data: unknown; evidence?: unknown }>;
  validateProvenance(input: {
    presetId: string;
    sourceSnapshotId?: string | undefined;
    surface: OrchestrationSurface;
    operation: EditOperation;
    evidence: readonly unknown[];
  }): Promise<unknown>;
  validatePublication?(input: {
    presetId: string;
    revision: string;
    entries: V1OrchestrationChangeSet["entries"];
    provenance: NonNullable<V1OrchestrationChangeSet["provenance"]>;
  }): Promise<void>;
}

export interface EditorAuthorization {
  revision: string;
  epoch: string;
  head: string;
  reads: EntryRead[];
  sourceEvidence: unknown[];
  sourceSnapshotId?: string;
}

interface EditorPublication {
  files: Record<string, string>;
  revision: string;
  surface: OrchestrationSurface;
  operationIds: string[];
  entries: V1OrchestrationChangeSet["entries"];
  provenance: { operationId: string; entryId: string; value: unknown }[];
}

export interface EditorSettlement {
  results: ToolResult[];
  authorization: EditorAuthorization;
  publication?: EditorPublication;
}

const surfaceProperty = { type: "string", enum: editorSurfaces };
const textProperty = { type: "string" };
const numberProperty = { type: "integer", minimum: 0 };
const maxEntryReadLength = 16_384;
const maxBatchReadEntries = 8;
const maxBatchReadBytes = 64 * 1024;
const defaultBatchEntryLength = 6144;
const fallbackBatchEntryLength = 4096;

function definition(
  name: string,
  description: string,
  properties: object,
  required: string[] = [],
) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    },
  };
}

export function orchestrationEditorTools(
  extension?: OrchestrationEditorExtension,
  locale: AppLocale = "en",
): PromptCompilation["tools"] {
  const zh = locale === "zh-CN";
  const hint = (description: string) => ({ ...textProperty, description });
  const surface = {
    ...surfaceProperty,
    description: zh ? "游玩面或作者面。" : "Play or author prompts.",
  };
  const authorTarget = {
    type: "string",
    enum: ["setting", "world-revision"],
    description: zh
      ? "仅用于 authorPrompts。默认 setting（内容包），世界修订选 world-revision。"
      : "Only for authorPrompts. Defaults to setting (package). Use world-revision for a running world.",
  };
  const revision = hint(
    zh
      ? "目录返回的有效 revision。"
      : "Effective revision from orchestration_list.",
  );
  const offset = {
    ...numberProperty,
    description: zh
      ? "UTF-16 起点，续读传 nextOffset。"
      : "UTF-16 start. Resume at nextOffset.",
  };
  const limit = {
    type: "integer",
    minimum: 1,
    maximum: maxEntryReadLength,
    description: zh
      ? "每条最多读取的 UTF-16 单元数。"
      : "Maximum UTF-16 units per entry.",
  };
  return [
    definition(
      "orchestration_list",
      zh
        ? "列出有效版本、已应用版本和有序摘要。省略 surface 列出两面，authorTarget 仅影响作者面。先按摘要筛选。内置项省略 builtin、defaultEnabled 时分别等于 id、enabled。省略 turnGuideOverride 继承默认行，空串清空。目录不授予编辑权。"
        : "Read effective and applied revisions plus ordered prompt summaries. Omit surface for both playPrompts and authorPrompts. For advice, start with summaries and read bodies as needed. For kind=builtin, omitted builtin and defaultEnabled equal id and enabled respectively. A missing turnGuideOverride inherits defaultTurnGuide; an empty string clears it. Use entry IDs for draft tools and builtin IDs for default references. Listing grants no edit authorization.",
      { surface, authorTarget },
    ),
    definition(
      "orchestration_read",
      zh
        ? "按条目 ID 精读同一面和版本。用户块和尾部返回保存原文，内置块按目标展开。批量共用 UTF-16 起点和长度，按 nextOffset 在同一目标续读。编辑前须在此前响应中完整读完每个目标条目。"
        : "Precisely read one entry (entryId) or up to 8 explicit entries (entryIds) in the same surface and revision. User and tail text is saved verbatim. Builtins expand for the selected target. Keep the same target across pages. Offset and limit apply to each entry and count UTF-16 code units. Continue a partial body using nextOffset, or independent single reads if offsets differ. Editing requires complete reads of each entry.",
      {
        surface,
        authorTarget,
        revision,
        entryId: hint(
          zh
            ? "单条条目 ID，与 entryIds 二选一。"
            : "Single entry ID. Choose entryId or entryIds.",
        ),
        entryIds: {
          description: zh
            ? "同一面最多 8 个不同条目 ID。"
            : "Up to eight distinct IDs on one surface.",
          type: "array",
          items: textProperty,
          minItems: 1,
          maxItems: maxBatchReadEntries,
          uniqueItems: true,
        },
        offset,
        limit,
      },
      ["surface", "revision"],
    ),
    definition(
      "orchestration_preview",
      zh
        ? "按玩法和目标预览顺序、角色、适用范围、协议诊断和相对已应用版的差异。作者面包含已启用的未来游玩参考。实例材料用占位符，正文用 orchestration_read 核对。"
        : "Check one surface's compiled order, roles, gameplay scope, and protocol diagnostics against the applied revision. Preview authorPrompts to see the enabled future-play reference for the chosen authorTarget and gameplay. World and author materials remain placeholders. Use orchestration_read for saved bodies.",
      {
        surface,
        authorTarget,
        revision,
        gameplay: {
          description: zh
            ? "默认互动小说。"
            : "Defaults to interactive fiction.",
          type: "string",
          enum: ["interactive-fiction", "d20", "d100", "bag"],
        },
      },
      ["surface", "revision"],
    ),
    definition(
      "orchestration_reference_read",
      zh
        ? "按内置 ID 查阅所选目标的默认正文，或查阅静态宏参考、编辑指南。仅内置参考可指定作者目标。参考不授予编辑权。"
        : "Read a builtin's current default body, the SillyTavern static macro reference, or a section of the editing guide. Only builtin accepts authorTarget. References grant no edit rights.",
      {
        topic: {
          description: zh
            ? "内置正文、静态宏或编辑指南。"
            : "Builtin body, static macros or editing guide.",
          type: "string",
          enum: ["builtin", "sillytavern-macros", "runtime-guide"],
        },
        surface,
        authorTarget,
        builtinId: hint(
          zh
            ? "内置参考需要内置 ID 和 surface。"
            : "Builtin references require a builtin ID and surface.",
        ),
        offset,
        limit,
      },
      ["topic"],
    ),
    ...(extension?.localizedTools?.(locale) ?? extension?.tools ?? []),
    definition(
      "orchestration_edit",
      zh
        ? "一次提交同一面的草稿操作。用 replace_builtin 替换允许改写的内置前缀。游玩用户块可声明选项组及匹配的行为属性，null 清除用户组或属性覆写；内置组只读。由作者应用草稿。"
        : "Publish one validated draft batch on one surface. Use replace_builtin for changes to replaceable builtin prefix text. Set a matching play group and behavior attributes; null clears a user group or behavior override. Builtin groups are read-only. The author applies the draft.",
      {
        surface,
        expectedRevision: revision,
        operations: editOperationsSchema(extension?.provenanceSchema, locale),
      },
      ["surface", "expectedRevision", "operations"],
    ),
  ];
}

export async function settleEditorTools(input: {
  target: OrchestrationDraftTarget;
  calls: readonly ModelHostToolCall[];
  allowedTools: ReadonlySet<string>;
  authorization: EditorAuthorization;
  modelBinding: ModelHostBinding;
  modelPrompt?: ModelConnectionPrompt;
  locale: AppLocale;
  extension?: OrchestrationEditorExtension;
  operationAlreadyUsed: (id: string) => boolean;
}): Promise<EditorSettlement> {
  const { target, locale } = input;
  const auth = structuredClone(input.authorization);
  const results = new Map<string, ToolResult>();
  const edits: ModelHostToolCall[] = [];
  const allowed = input.allowedTools;
  const inspect = () => (currentEntries ??= readEditorEntries(target.files));
  let currentEntries: EditorEntries | undefined;
  for (const call of input.calls) {
    if (!allowed.has(call.name)) {
      results.set(
        call.id,
        failure(
          call,
          "This tool is outside the orchestration editor's frozen tool scope",
        ),
      );
      continue;
    }
    try {
      switch (call.name) {
        case "orchestration_reference_read":
          results.set(
            call.id,
            success(call, reference(call.arguments, locale)),
          );
          break;
        case "orchestration_list":
          assertCurrent(target, auth);
          results.set(
            call.id,
            success(call, list(call.arguments, target, inspect(), locale)),
          );
          break;
        case "orchestration_read":
          assertCurrent(target, auth);
          results.set(
            call.id,
            success(
              call,
              read(call.arguments, target, inspect(), auth, locale),
            ),
          );
          break;
        case "orchestration_preview":
          assertCurrent(target, auth);
          results.set(
            call.id,
            success(
              call,
              preview(
                call.arguments,
                target,
                input.modelBinding,
                input.modelPrompt,
                locale,
              ),
            ),
          );
          break;
        case "orchestration_edit":
          edits.push(call);
          break;
        default: {
          if (!input.extension?.tools.some(({ name }) => name === call.name))
            throw new Error("Unknown orchestration editor tool");
          const read = await input.extension.read({
            presetId: target.id,
            sourceSnapshotId: auth.sourceSnapshotId,
            locale,
            call,
            evidence: auth.sourceEvidence,
          });
          if (read.evidence !== undefined)
            auth.sourceEvidence.push(read.evidence);
          results.set(call.id, success(call, read.data));
        }
      }
    } catch (error) {
      results.set(call.id, failure(call, errorMessage(error)));
    }
  }

  let publication: EditorPublication | undefined;
  if (edits.length > 0) {
    try {
      assertCurrent(target, auth);
      const before = inspect();
      const after = structuredClone(before);
      let surface: OrchestrationSurface | undefined;
      const operationIds = new Set<string>();
      const allocatedEntryIds = new Set<string>();
      const moves: EditorMove[] = [];
      const provenance: EditorPublication["provenance"] = [];
      for (const call of edits) {
        const args = fields(call.arguments, [
          "surface",
          "expectedRevision",
          "operations",
        ]);
        const editSurface = editorSurface(args.surface);
        if (surface !== undefined && surface !== editSurface)
          throw new Error(
            "A complete response may publish edits on only one surface",
          );
        if (surface === undefined)
          for (const { id } of before[editSurface]) allocatedEntryIds.add(id);
        surface = editSurface;
        assertRevision(args.expectedRevision, target.revision);
        if (
          !Array.isArray(args.operations) ||
          args.operations.length === 0 ||
          operationIds.size + args.operations.length > 32
        )
          throw new Error("Send 1 to 32 operations for the complete response");
        const catalog = promptCatalog(surface, locale);
        for (const raw of args.operations) {
          const operation = parseEditOperation(raw);
          if (
            operationIds.has(operation.operationId) ||
            input.operationAlreadyUsed(operation.operationId)
          )
            throw new Error(
              `Operation identity ${operation.operationId} has already been used`,
            );
          operationIds.add(operation.operationId);
          const newId =
            operation.op === "create"
              ? operation.entryId
              : operation.op === "replace_builtin"
                ? operation.newEntryId
                : undefined;
          if (newId !== undefined && allocatedEntryIds.has(newId))
            throw new Error(
              "New prompts require an unused entry ID within the batch",
            );
          if (newId !== undefined) allocatedEntryIds.add(newId);
          if (operation.provenance !== undefined) {
            if (!input.extension?.provenanceSchema)
              throw new Error("No source provenance capability is available");
            const value = await input.extension.validateProvenance({
              presetId: target.id,
              sourceSnapshotId: auth.sourceSnapshotId,
              surface,
              operation,
              evidence: input.authorization.sourceEvidence,
            });
            provenance.push({
              operationId: operation.operationId,
              entryId: operation.newEntryId ?? operation.entryId,
              value,
            });
          }
          const move = applyEditOperation({
            entries: after[surface],
            operation,
            catalog,
            surface,
            wasRead: (entryId) =>
              completelyRead(input.authorization, editSurface, entryId),
          });
          if (move !== undefined) moves.push(move);
        }
      }
      const editedSurface = surface!;
      const entries = editorEntryDiff({
        before: before[editedSurface],
        after: after[editedSurface],
        surface: editedSurface,
        locale,
        moves,
      });
      if (
        provenance.some(
          ({ entryId }) =>
            !entries.some(
              (entry) => entry.entryId === entryId && entry.after !== null,
            ),
        )
      )
        throw new Error(
          "A source annotation must accompany an actual prompt edit",
        );
      await input.extension?.validatePublication?.({
        presetId: target.id,
        revision: target.revision,
        entries,
        provenance,
      });
      const files =
        entries.length === 0
          ? target.files
          : writeEditorEntries(target.files, before, after);
      const revision = revisionForPlayPresetFiles(files);
      if (revision !== target.revision) {
        publication = {
          files,
          revision,
          entries,
          surface: editedSurface,
          operationIds: [...operationIds],
          provenance,
        };
        auth.revision = revision;
        auth.reads = [];
      }
      for (const call of edits)
        results.set(
          call.id,
          success(call, {
            status: publication ? "draft_saved" : "unchanged",
            beforeRevision: target.revision,
            revision,
            changedEntryIds: entries.map(({ entryId }) => entryId),
          }),
        );
    } catch (error) {
      for (const call of edits)
        results.set(call.id, failure(call, errorMessage(error)));
    }
  }
  return {
    results: input.calls.map(({ id }) => results.get(id)!),
    authorization: auth,
    ...(publication === undefined ? {} : { publication }),
  };
}

function assertCurrent(
  target: OrchestrationDraftTarget,
  auth: EditorAuthorization,
): void {
  assertRevision(
    auth.epoch === target.epoch && auth.head === target.head
      ? auth.revision
      : null,
    target.revision,
  );
}

function assertRevision(expected: unknown, revision: string): void {
  if (expected !== revision)
    throw new Error(
      `The saved draft revision changed (current: ${revision}); ask the author to reload and send a new message`,
    );
}

function resolveTarget(
  surface: OrchestrationSurface,
  value: unknown,
): EntryRead["authorTarget"] {
  if (surface === "playPrompts") {
    if (value !== undefined)
      throw new Error("Author target is only available for author prompts");
    return undefined;
  }
  if (value === undefined || value === "setting") return "setting";
  if (value === "world-revision") return value;
  throw new Error("Invalid author target");
}

function list(
  raw: unknown,
  target: OrchestrationDraftTarget,
  entries: EditorEntries,
  locale: AppLocale,
) {
  const args = fields(raw, ["surface", "authorTarget"]);
  const surfaces =
    args.surface === undefined ? editorSurfaces : [editorSurface(args.surface)];
  return {
    revision: target.revision,
    currentRevision: target.currentRevision,
    surfaces: surfaces.map((surface) => {
      const authorTarget = resolveTarget(
        surface,
        args.surface === undefined && surface === "playPrompts"
          ? undefined
          : args.authorTarget,
      );
      const catalog = promptCatalog(surface, locale, authorTarget);
      return {
        authorTarget,
        surface,
        entries: entries[surface].map((entry, index) => {
          const {
            id,
            kind,
            name,
            enabled,
            messageRole,
            text,
            turnGuide,
            gameplay,
            group,
            behavior,
            behaviorOverrides,
          } = editorEntry(entry, index, catalog, worldName(locale));
          const summary = {
            id,
            kind,
            name,
            enabled,
            messageRole,
            bodyLength: text.length,
            gameplay: gameplay ?? undefined,
            group,
            behavior,
            behaviorOverrides,
          };
          if (entry.kind !== "builtin")
            return { ...summary, turnGuide: turnGuide ?? undefined };
          const builtin = catalog.find(({ id }) => id === entry.builtin)!;
          const defaultEnabled = defaultEnabledBuiltin(builtin, catalog);
          return {
            ...summary,
            builtin: builtin.id === id ? undefined : builtin.id,
            category: builtin.category,
            group: builtin.group,
            required: builtin.required || undefined,
            dynamic: builtin.dynamic,
            authorSummary: builtin.authorSummary,
            defaultEnabled:
              defaultEnabled === enabled ? undefined : defaultEnabled,
            messageRoleOverride: entry.messageRole,
            defaultTurnGuide: builtin.turnGuide,
            turnGuideOverride: entry.turnGuide,
          };
        }),
      };
    }),
  };
}

function read(
  raw: unknown,
  target: OrchestrationDraftTarget,
  entries: EditorEntries,
  auth: EditorAuthorization,
  locale: AppLocale,
) {
  const args = fields(raw, [
    "surface",
    "entryId",
    "entryIds",
    "authorTarget",
    "revision",
    "offset",
    "limit",
  ]);
  const surface = editorSurface(args.surface);
  assertRevision(args.revision, target.revision);
  const authorTarget = resolveTarget(surface, args.authorTarget);
  const scope = {
    authorTarget,
    surface,
    entries: entries[surface],
    catalog: promptCatalog(surface, locale, authorTarget),
    worldLabel: worldName(locale),
    revision: target.revision,
  };
  if (!Object.hasOwn(args, "entryIds"))
    return readEntry(args.entryId, args, scope, auth);
  if (Object.hasOwn(args, "entryId"))
    throw new Error("Choose entryId or entryIds for this read");
  const ids: unknown = args.entryIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.length > maxBatchReadEntries ||
    new Set(ids).size !== ids.length
  )
    throw new Error(
      `Read 1 to ${maxBatchReadEntries} distinct entry IDs in one batch`,
    );

  const limits =
    args.limit === undefined
      ? [defaultBatchEntryLength, fallbackBatchEntryLength]
      : [args.limit ?? fallbackBatchEntryLength];
  for (const limit of limits) {
    // Each attempt starts from delivered evidence, including after fallback.
    const candidate = { ...auth, reads: structuredClone(auth.reads) };
    const range = { offset: args.offset, limit };
    const result = {
      authorTarget,
      surface,
      revision: target.revision,
      entries: ids.map((id: unknown) => readEntry(id, range, scope, candidate)),
    };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > maxBatchReadBytes)
      continue;
    auth.reads = candidate.reads;
    return result;
  }
  throw new Error(
    "Batch read exceeds 64 KiB. Use fewer entry IDs or a smaller limit.",
  );
}

function readEntry(
  entryId: unknown,
  args: Record<string, unknown>,
  scope: {
    authorTarget: EntryRead["authorTarget"];
    surface: OrchestrationSurface;
    entries: EditorEntries[OrchestrationSurface];
    catalog: ReturnType<typeof promptCatalog>;
    worldLabel: string;
    revision: string;
  },
  auth: EditorAuthorization,
) {
  const { authorTarget, surface, entries, catalog, worldLabel, revision } =
    scope;
  if (!validId(entryId)) throw new Error("Invalid entry ID");
  const index = entries.findIndex(({ id }) => id === entryId);
  const entry = entries[index];
  if (!entry) throw new Error("No such entry on the requested surface");
  const details = editorEntry(entry, index, catalog, worldLabel);
  const part = slice(details.text, args);
  let read = auth.reads.find(
    (item) =>
      item.surface === surface &&
      item.entryId === entryId &&
      (item.authorTarget ??
        (surface === "authorPrompts" ? "setting" : undefined)) === authorTarget,
  );
  if (read === undefined) {
    read = {
      authorTarget,
      surface,
      entryId,
      length: details.text.length,
      ranges: [],
    };
    auth.reads.push(read);
  }
  read.ranges = mergeRanges([...read.ranges, [part.offset, part.end]]);
  return {
    ...details,
    authorTarget,
    bodySource:
      entry.kind === "builtin"
        ? "builtin"
        : entry.kind === "world"
          ? "placeholder"
          : "saved",
    ...part,
    revision,
    completeForEditing: fullRange(read),
    ...(entry.kind === "builtin" ? { builtin: entry.builtin } : {}),
  };
}

function preview(
  raw: unknown,
  target: OrchestrationDraftTarget,
  binding: ModelHostBinding,
  modelPrompt: ModelConnectionPrompt | undefined,
  locale: AppLocale,
) {
  const args = fields(raw, ["surface", "revision", "gameplay", "authorTarget"]);
  assertRevision(args.revision, target.revision);
  const selectedSurface = editorSurface(args.surface);
  const surface = selectedSurface === "playPrompts" ? "play" : "author";
  const authorTarget = resolveTarget(selectedSurface, args.authorTarget);
  const gameplay = parseGameplay(
    args.gameplay === undefined || args.gameplay === "interactive-fiction"
      ? { mode: "interactive-fiction" }
      : { mode: "tabletop", scheme: args.gameplay },
  );
  const compile = (files: Record<string, string>, revision: string) =>
    compileOrchestrationPreview({
      binding: promptBinding(target, files, revision),
      surface,
      gameplay,
      locale,
      includeExactSavedText: true,
      ...(authorTarget === undefined ? {} : { authorTarget }),
      connection: {
        provider: binding.provider,
        ...(modelPrompt === undefined ? {} : { modelPrompt }),
      },
    });
  const selected = compile(target.files, target.revision);
  const current =
    target.currentRevision === target.revision
      ? selected
      : compile(target.currentFiles, target.currentRevision);
  const comparison = compareOrchestrationPreviews(current, selected);
  return {
    ...selected,
    entries: selected.entries.map((entry) => {
      const structure = {
        id: entry.id,
        enabled: entry.enabled,
        applies: entry.applies,
        messageRole: entry.messageRole,
        gameplay: entry.gameplay,
        group: entry.group,
        behavior: entry.behavior,
        behaviorOverrides: entry.behaviorOverrides,
      };
      // Keep generated author target capabilities and semantics available
      // without exposing saved prompts or binding a real instance.
      if (
        (entry.builtin !== "author.play-reference" &&
          entry.builtin !== "author.target") ||
        entry.markdown === undefined
      )
        return structure;
      const reference = slice(entry.markdown, { limit: maxEntryReadLength });
      return {
        ...structure,
        builtin: entry.builtin,
        markdown: reference.text,
        ...(reference.nextOffset === null ? {} : { referenceTruncated: true }),
      };
    }),
    comparison: {
      ...comparison,
      changes: comparison.changes.map(({ identity, before, after }) => {
        const bodyChanged = previewBodyChanged(before, after);
        return {
          identity,
          before: previewChangeSide(before, after, bodyChanged),
          after: previewChangeSide(after, before, bodyChanged),
          ...(bodyChanged ? { bodyChanged: true } : {}),
        };
      }),
    },
  };
}

const previewChangeFields = [
  "name",
  "kind",
  "position",
  "enabled",
  "applies",
  "messageRole",
  "gameplay",
  "configuredTurnGuide",
  "group",
  "behavior",
  "behaviorOverrides",
] as const;

function previewChangeSide(
  entry: OrchestrationPreviewEntry | undefined,
  other: OrchestrationPreviewEntry | undefined,
  bodyChanged: boolean,
) {
  if (entry === undefined) return null;
  return {
    id: entry.id,
    ...Object.fromEntries(
      previewChangeFields
        .filter((field) => !isDeepStrictEqual(entry[field], other?.[field]))
        .map((field) => [field, entry[field] ?? null]),
    ),
    ...(bodyChanged
      ? { bodyLength: (entry.configuredMarkdown ?? entry.markdown)?.length }
      : {}),
  };
}

function previewBodyChanged(
  before: OrchestrationPreviewEntry | undefined,
  after: OrchestrationPreviewEntry | undefined,
): boolean {
  if (before === undefined || after === undefined) return false;
  if (before.kind === "user" || before.kind === "tail")
    return before.configuredMarkdown !== after.configuredMarkdown;
  return (
    before.markdown !== undefined &&
    after.markdown !== undefined &&
    before.markdown !== after.markdown
  );
}

function promptBinding(
  target: OrchestrationDraftTarget,
  files: Record<string, string>,
  revision: string,
): PlayPresetBinding {
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind === "invalid") throw parsed.error;
  return {
    id: target.id,
    name: target.name,
    files,
    revision,
    definition: parsed.definition,
    scriptsEnabled: false,
  };
}

function reference(raw: unknown, locale: AppLocale) {
  const args = fields(raw, [
    "topic",
    "surface",
    "builtinId",
    "authorTarget",
    "offset",
    "limit",
  ]);
  if (args.topic !== "builtin" && args.authorTarget !== undefined)
    throw new Error("Author target requires a builtin reference");
  let body: string;
  switch (args.topic) {
    case "builtin": {
      const surface = editorSurface(args.surface);
      const authorTarget = resolveTarget(surface, args.authorTarget);
      const catalog = promptCatalog(surface, locale, authorTarget);
      const entry = catalog.find(({ id }) => id === args.builtinId);
      if (!entry) throw new Error("Unknown builtin reference");
      return {
        topic: args.topic,
        surface,
        authorTarget,
        builtinId: entry.id,
        gameplay: entry.gameplay,
        group: entry.group,
        ...(surface === "playPrompts" && entry.group !== undefined
          ? {
              behavior: orderedPromptBehavior(
                {
                  id: entry.id,
                  kind: "builtin",
                  builtin: entry.id,
                  enabled: true,
                },
                catalog,
              ),
            }
          : {}),
        bodySource: "builtin",
        ...slice(entry.body, args),
      };
    }
    case "sillytavern-macros":
      body = locale === "zh-CN" ? macroReference.zh : macroReference.en;
      break;
    case "runtime-guide":
      body = orchestrationEditorSystem(locale);
      break;
    default:
      throw new Error("Unknown versioned reference topic");
  }
  return { topic: args.topic, ...slice(body, args) };
}

const macroReference = {
  zh: "SillyTavern 宏静态参考（1.19.0）\n\n角色与上下文：user、char、persona、group、charDescription、charPersonality；聊天：lastMessage、lastUserMessage、lastCharMessage、lastMessageId；局部与全局变量：setvar、getvar、addvar、deletevar、setglobalvar、getglobalvar；条件：if、else；格式：space、newline、trim、noop、//；随机：random、pick、roll；时间：date、time、weekday、datetimeformat；模型与扩展：model、systemPrompt、original、hasExtension、outlet。新宏引擎支持嵌套和区块，旧引擎按类别替换。聊天局部变量依赖聊天状态。目录顺序不能证明求值顺序。本工具只供静态阅读，扩展可增补宏。",
  en: "SillyTavern static macro reference (1.19.0)\n\nCharacter and context: user, char, persona, group, charDescription, charPersonality. Chat: lastMessage, lastUserMessage, lastCharMessage, lastMessageId. Local and global variables: setvar, getvar, addvar, deletevar, setglobalvar, getglobalvar. Conditions: if, else. Formatting: space, newline, trim, noop, //. Random: random, pick, roll. Time: date, time, weekday, datetimeformat. Models and extensions: model, systemPrompt, original, hasExtension, outlet. The newer engine supports nesting and blocks. The old engine ran by macro category. Local chat variables depend on chat state. Preset ordering cannot establish evaluation order. Static reference only. Extensions can add macros.",
};

function worldName(locale: AppLocale): string {
  return locale === "zh-CN"
    ? "完整世界提示占位"
    : "Full world prompt placeholder";
}

function slice(body: string, args: Record<string, unknown>) {
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 8192;
  if (
    typeof offset !== "number" ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > body.length ||
    typeof limit !== "number" ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > maxEntryReadLength
  )
    throw new Error(
      `Invalid body range (maximum ${maxEntryReadLength} UTF-16 code units per entry)`,
    );
  const end = Math.min(body.length, offset + limit);
  return {
    text: body.slice(offset, end),
    offset,
    end,
    length: body.length,
    nextOffset: end === body.length ? null : end,
  };
}

function mergeRanges(ranges: EntryRead["ranges"]): EntryRead["ranges"] {
  const merged: EntryRead["ranges"] = [];
  for (const [first, last] of ranges.sort(([a], [b]) => a - b)) {
    const previous = merged.at(-1);
    if (previous && previous[1] >= first)
      previous[1] = Math.max(previous[1], last);
    else merged.push([first, last]);
  }
  return merged;
}

function completelyRead(
  auth: EditorAuthorization,
  surface: OrchestrationSurface,
  entryId: string,
): boolean {
  return auth.reads.some(
    (item) =>
      item.surface === surface && item.entryId === entryId && fullRange(item),
  );
}

function fullRange(entry: EntryRead) {
  return entry.ranges[0]?.[0] === 0 && entry.ranges[0][1] === entry.length;
}

function fields(value: unknown, accepted: string[]) {
  const args = record(value);
  if (Object.keys(args).some((key) => !accepted.includes(key)))
    throw new Error("Unexpected orchestration tool argument");
  return args;
}

function success(call: ModelHostToolCall, value: unknown): ToolResult {
  return { kind: "tool", toolCallId: call.id, markdown: JSON.stringify(value) };
}

export function failure(call: ModelHostToolCall, message: string): ToolResult {
  return {
    kind: "tool",
    toolCallId: call.id,
    markdown: JSON.stringify({ error: message }),
    isError: true,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "Orchestration tool rejected the request";
}
