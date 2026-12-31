import { argumentTypeName } from "../model/ToolArgumentDiagnostics.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import {
  isRecord,
  markdownHeadingTitleMaxCodePoints,
  validMarkdownHeadingTitle,
} from "../../shared/world-documents/WorldDocumentSource.ts";
import { type CoercedToolArguments } from "../model/ToolArgumentCoercion.ts";
import { parseArguments } from "../model/ProviderValues.ts";
import {
  validMarkdownLocator,
  validYamlLocator,
  type WorldDocumentDescriptor,
  type WorldDocumentDiagnostic,
  type WorldDocumentEditOutcome,
  type WorldDocumentRevisionEdit,
  type WorldDocumentValue,
} from "../world/WorldDocumentStore.ts";
import { worldDocumentReferenceFailureMessage } from "../world/WorldStateRevision.ts";

const yamlOps = ["set", "append", "remove"] as const;
const markdownSectionOps = [
  "add_section",
  "replace_section",
  "rename_section",
  "remove_section",
] as const;
const markdownBodyOps = ["replace_body", "replace_preamble"] as const;
const metadataKeys = ["title", "summary", "aliases"] as const;
const metadataOp = "set_metadata" as const;

type PatchOp =
  | (typeof yamlOps)[number]
  | (typeof markdownSectionOps)[number]
  | (typeof markdownBodyOps)[number]
  | typeof metadataOp;

function oneOf<T extends string>(
  choices: readonly T[],
  value: unknown,
): value is T {
  return (
    typeof value === "string" && choices.some((choice) => choice === value)
  );
}

function isPatchOp(value: unknown): value is PatchOp {
  return (
    oneOf(yamlOps, value) ||
    oneOf(markdownSectionOps, value) ||
    oneOf(markdownBodyOps, value) ||
    value === metadataOp
  );
}

function yamlPath(op: (typeof yamlOps)[number], path: unknown) {
  const locator = { yaml: path };
  return validYamlLocator(locator) &&
    (op === "set" || locator.yaml.length > 0) &&
    locator.yaml[0] !== "$document"
    ? locator
    : null;
}

function markdownPath(op: (typeof markdownSectionOps)[number], path: unknown) {
  const locator = { markdown: path };
  return validMarkdownLocator(locator, op === "add_section") ? locator : null;
}

/** Repair an operation-specific path only when it is a valid flat path. */
export function repairPlayPatchPaths(repaired: CoercedToolArguments): void {
  const args = repaired.arguments;
  if (
    !isRecord(args) ||
    !Array.isArray(args.documents) ||
    args.documents.length > 32
  )
    return;
  const documents: unknown[] = args.documents;
  let next = documents;
  for (const [groupIndex, group] of documents.entries()) {
    if (
      !isRecord(group) ||
      !Array.isArray(group.edits) ||
      group.edits.length > 32
    )
      continue;
    const edits: unknown[] = group.edits;
    let nextEdits = edits;
    for (const [index, edit] of edits.entries()) {
      if (
        !isRecord(edit) ||
        typeof edit.path !== "string" ||
        Object.hasOwn(edit, "locator")
      )
        continue;
      const path = parseArguments(edit.path);
      const valid = oneOf(yamlOps, edit.op)
        ? yamlPath(edit.op, path)
        : oneOf(markdownSectionOps, edit.op)
          ? markdownPath(edit.op, path)
          : null;
      if (valid === null) continue;
      if (nextEdits === edits) nextEdits = [...edits];
      nextEdits[index] = { ...edit, path };
      repaired.coerced.push(`documents[${groupIndex}].edits[${index}].path`);
    }
    if (nextEdits !== edits) {
      if (next === documents) next = [...documents];
      next[groupIndex] = { ...group, edits: nextEdits };
    }
  }
  if (next !== documents) repaired.arguments = { ...args, documents: next };
}

function withExample(reason: string, op: PatchOp, locale: AppLocale): string {
  const zh = locale === "zh-CN";
  const section = zh ? "关系" : "Relationships";
  const sectionText = zh ? "新内容" : "New content";
  const item = zh ? "物品" : "items";
  const examples: Record<PatchOp, object> = {
    set: { path: [zh ? "地点" : "location"], value: zh ? "食堂" : "Cafeteria" },
    append: { path: [item], value: zh ? "钥匙" : "key" },
    remove: { path: [item, 0] },
    set_metadata: { summary: zh ? "简短介绍" : "Short summary" },
    rename_section: { path: [section], title: zh ? "新标题" : "New title" },
    remove_section: { path: [section] },
    replace_preamble: { markdown: zh ? "新前言" : "New preamble" },
    replace_body: {
      markdown: `# ${zh ? "原有标题" : "Existing title"}\n\n${sectionText}`,
    },
    add_section: { path: [], markdown: `## ${section}\n\n${sectionText}` },
    replace_section: {
      path: [section],
      markdown: `## ${section}\n\n${sectionText}`,
    },
  };
  const example = JSON.stringify({ op, ...examples[op] });
  return zh ? `${reason} 示例：${example}` : `${reason} Example: ${example}`;
}

/** Format execution failures as the public op vocabulary, never internal locators. */
export function explainPlayPatchExecutionFailure(
  edit: WorldDocumentRevisionEdit,
  diagnostic: WorldDocumentDiagnostic,
  locale: AppLocale,
): WorldDocumentDiagnostic {
  const op = edit.op === "add" || edit.op === "replace" ? "set" : edit.op;
  const chinese: Partial<Record<WorldDocumentDiagnostic["code"], string>> = {
    document_header_invalid: "无法应用文档元数据；核对字段的内容与长度。",
    document_reference_invalid:
      "无法解析本条编辑的文档引用；用已知的 @短引用，或改用普通文本。",
    document_not_found: "目标世界文档不存在；请核对引用。",
    locator_ambiguous: "此路径对应多个候选标题，无法精确定位。",
    locator_not_found: "指定的节点或父节不存在；核对其精确路径。",
    locator_invalid:
      op === "append"
        ? "append 需要已有序列，或已有映射中的缺失键；不会覆盖 null 或其他值，也不会创建缺失父级或数组位置。"
        : op === "set"
          ? "无法在该路径写入。现有父级必须是映射或序列，路径段须匹配容器类型。"
          : "该路径与现有标题的层级或 Markdown 内容不匹配。",
    markdown_invalid: "Markdown 正文或章节无效；核对标题、层级及技术头边界。",
    yaml_invalid: "YAML 值无法写入；核对该位置支持的类型和文档格式。",
    query_invalid: "该编辑不符合操作规则。",
  };
  const reason =
    locale === "zh-CN"
      ? (worldDocumentReferenceFailureMessage(diagnostic, locale) ??
        chinese[diagnostic.code] ??
        "候选文档未通过写入校验，请检查本条编辑。")
      : op === "set" && diagnostic.code === "locator_invalid"
        ? "YAML set requires an existing parent to be a map or sequence and the path segment to match its type."
        : diagnostic.message;
  const appendType = diagnostic.appendTargetType;
  const hint =
    op === "append" && appendType !== undefined && appendType !== "missing"
      ? locale === "zh-CN"
        ? ` 当前目标类型：${{ string: "字符串", number: "数字", boolean: "布尔值", map: "映射", missing: "缺失", null: "null", other: "其他" }[appendType]}。若确实要改写该值，请使用 set，而非 append。`
        : ` Actual target type: ${appendType}. Use set instead of append if you intend to replace that value.`
      : "";
  return { ...diagnostic, message: withExample(reason + hint, op, locale) };
}

export function normalizePlayPatchEdits(
  edits: readonly unknown[],
  codec: WorldDocumentDescriptor["codec"],
  locale: AppLocale,
): {
  readonly accepted: { index: number; edit: WorldDocumentRevisionEdit }[];
  readonly rejected: WorldDocumentEditOutcome[];
} {
  const accepted: { index: number; edit: WorldDocumentRevisionEdit }[] = [];
  const rejected: WorldDocumentEditOutcome[] = [];
  for (const [index, edit] of edits.entries()) {
    const result = normalizePlayPatchEdit(edit, codec, locale);
    if ("message" in result)
      rejected.push({
        commandIndex: 0,
        editIndex: index,
        status: "failed",
        diagnostic: { code: "query_invalid", message: result.message },
      });
    else accepted.push({ index, edit: result });
  }
  return { accepted, rejected };
}

function normalizePlayPatchEdit(
  edit: unknown,
  codec: WorldDocumentDescriptor["codec"],
  locale: AppLocale,
): WorldDocumentRevisionEdit | { message: string } {
  const defaultOp = codec === "yaml" ? "set" : "replace_section";
  const fail = (en: string, cn: string, op: PatchOp = defaultOp) => ({
    message: withExample(locale === "zh-CN" ? cn : en, op, locale),
  });
  if (!isRecord(edit))
    return fail(
      "Each edit must be a JSON object.",
      "每条编辑都须为 JSON 对象。",
    );
  if (!Object.hasOwn(edit, "op"))
    return fail("Missing required field op.", "缺少必填字段 op。");
  const { op } = edit;
  if (!isPatchOp(op)) {
    const format = codec === "yaml" ? "YAML" : "Markdown";
    const contentOps =
      codec === "yaml" ? yamlOps : [...markdownSectionOps, ...markdownBodyOps];
    return fail(
      `Unsupported world_patch op. ${format} content edits use ${contentOps.join(", ")}. Use ${metadataOp} for metadata.`,
      `不支持此 world_patch 操作。${format} 正文请用 ${contentOps.join("、")}；修改元数据请用 ${metadataOp}。`,
    );
  }
  const yaml = oneOf(yamlOps, op);
  const markdownSection = oneOf(markdownSectionOps, op);
  const markdownBody = oneOf(markdownBodyOps, op);
  if (
    (yaml && codec !== "yaml") ||
    ((markdownSection || markdownBody) && codec !== "markdown")
  )
    return fail(
      `The ${op} operation does not match the target document's ${codec} format.`,
      `${op} 不适用于目标文档的 ${codec} 格式。`,
    );
  if (Object.hasOwn(edit, "locator"))
    return fail(
      "locator is not supported; use the operation's flat fields, with path for location edits.",
      "不支持 locator；请用该操作的扁平字段，定位操作使用 path。",
      op,
    );

  const required =
    yaml || markdownSection
      ? [
          "path",
          ...(op === "set" || op === "append"
            ? ["value"]
            : op === "rename_section"
              ? ["title"]
              : op === "add_section" || op === "replace_section"
                ? ["markdown"]
                : []),
        ]
      : markdownBody
        ? ["markdown"]
        : [];
  const missing = required.find((key) => !Object.hasOwn(edit, key));
  if (missing !== undefined)
    return fail(
      `Missing required field ${missing}.`,
      `缺少必填字段 ${missing}。`,
      op,
    );
  const allowed =
    op === "set_metadata" ? (metadataKeys as readonly string[]) : required;
  const unexpected = Object.keys(edit).filter(
    (key) => key !== "op" && !allowed.includes(key),
  );
  if (unexpected.length > 0)
    return fail(
      `An undeclared field was supplied for this op: ${unexpected.join(", ")}.`,
      `提供了此操作未声明的字段：${unexpected.join("、")}。`,
      op,
    );

  if (op === "set_metadata") {
    const fields = metadataKeys.filter((field) => Object.hasOwn(edit, field));
    if (fields.length === 0)
      return fail(
        "Supply at least one of title, summary, or aliases.",
        "请至少提供 title、summary、aliases 之一。",
        op,
      );
    const { title, summary, aliases } = edit;
    if (
      (fields.includes("title") &&
        (typeof title !== "string" || title.length === 0)) ||
      (fields.includes("summary") &&
        (typeof summary !== "string" || summary.length === 0)) ||
      (fields.includes("aliases") &&
        (!Array.isArray(aliases) ||
          aliases.some((alias) => typeof alias !== "string")))
    )
      return fail(
        "title and summary must be non-empty strings; aliases must be an array of strings.",
        "title 与 summary 须为非空字符串；aliases 须为字符串数组。",
        op,
      );
    return {
      op,
      ...(typeof title === "string" ? { title } : {}),
      ...(typeof summary === "string" ? { summary } : {}),
      ...(Array.isArray(aliases) ? { aliases: aliases as string[] } : {}),
    };
  }
  if (yaml) {
    if (Array.isArray(edit.path) && edit.path[0] === "$document")
      return fail(
        "A path cannot target the $document technical header; use set_metadata for editable metadata.",
        "path 不得指向 $document 技术头；可编辑的元数据用 set_metadata。",
        op,
      );
    const locator = yamlPath(op, edit.path);
    if (locator === null)
      return fail(
        `path must be a JSON array of exact string keys and non-negative integer indexes; only set accepts an empty path. Received ${argumentTypeName(edit.path, "en")}.`,
        `path 须为精确字符串键和非负整数下标组成的 JSON 数组；仅 set 接受空路径。收到 ${argumentTypeName(edit.path, "zh-CN")}。`,
        op,
      );
    if (op === "remove") return { op, locator };
    if (
      locator.yaml.length === 0 &&
      (!isRecord(edit.value) || Object.hasOwn(edit.value, "$document"))
    )
      return fail(
        "A whole YAML body must be a map without the $document technical header.",
        "完整 YAML 正文须为不含 $document 技术头的映射。",
        op,
      );
    return {
      op: op === "set" ? "replace" : "append",
      locator,
      value: edit.value as WorldDocumentValue,
    };
  }
  if (markdownBody) {
    if (typeof edit.markdown !== "string")
      return fail("markdown must be a string.", "markdown 须为字符串。", op);
    if (op === "replace_body" && /^\s*---(?:\r?\n|$)/u.test(edit.markdown))
      return fail(
        "Do not include the Markdown technical front matter.",
        "不得包含 Markdown 技术头。",
        op,
      );
    return { op, markdown: edit.markdown };
  }
  const locator = markdownPath(op, edit.path);
  if (locator === null)
    return fail(
      "path must be a JSON array of exact non-empty heading titles; only add_section accepts an empty path.",
      "path 须为精确的非空标题文字组成的 JSON 数组；仅 add_section 接受空路径。",
      op,
    );
  if (op === "remove_section") return { op, locator };
  if (op === "rename_section") {
    if (!validMarkdownHeadingTitle(edit.title))
      return fail(
        `title must be a single-line heading with no CR/LF or leading/trailing whitespace (1–${markdownHeadingTitleMaxCodePoints} Unicode code points).`,
        `title 须为单行标题文字，不含 CR/LF 或前后空白（长度 1–${markdownHeadingTitleMaxCodePoints} 个 Unicode 码点）。`,
        op,
      );
    return { op, locator, title: edit.title };
  }
  if (typeof edit.markdown !== "string")
    return fail("markdown must be a string.", "markdown 须为字符串。", op);
  return { op, locator, markdown: edit.markdown };
}
