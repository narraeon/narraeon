import type { AppLocale } from "../../protocol/appPreferences.ts";
import { isRecord } from "./ProviderValues.ts";
import { shortRefPattern } from "../../shared/world-documents/WorldDocumentSource.ts";

export function argumentTypeName(value: unknown, locale: AppLocale): string {
  const kind =
    value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (locale === "en") return kind;
  return (
    (
      {
        array: "数组",
        object: "对象",
        string: "字符串",
        number: "数字",
        boolean: "布尔值",
        undefined: "未提供",
        null: "null",
      } as Record<string, string>
    )[kind] ?? kind
  );
}

/** Show the actual syntax error, without reflecting the entire malformed
 * payload back to the model. JSON.parse's message may include source text;
 * bound it to a short excerpt near the indicated position. */
function jsonSyntaxError(
  source: string,
  label: string,
  locale: AppLocale,
): string | null {
  try {
    JSON.parse(source);
    return null;
  } catch (error) {
    const message = error instanceof SyntaxError ? error.message : "";
    const position = /\bposition (\d+)/u.exec(message)?.[1];
    const offset =
      position === undefined
        ? /unexpected end/iu.test(message)
          ? source.length
          : undefined
        : Number(position);
    const from = offset === undefined ? 0 : Math.max(0, offset - 24);
    const snippet = JSON.stringify(source.slice(from, from + 64));
    const where =
      offset === undefined
        ? ""
        : locale === "zh-CN"
          ? `（字符位置 ${offset}）`
          : ` (character offset ${offset})`;
    return locale === "zh-CN"
      ? `${label} 的 JSON 语法错误${where}，无法解析。附近片段：${snippet}。请修正 JSON 语法后重发。`
      : `${label}: JSON syntax error${where}; could not parse. Nearby text: ${snippet}. Correct the JSON syntax and resend.`;
  }
}

/** The providers preserve malformed argument JSON as a sentinel. This
 * failure must reach the tool receipt before ordinary field validation. */
export function invalidToolArgumentsProblem(
  args: unknown,
  locale: AppLocale,
): string | null {
  if (!isRecord(args) || typeof args.$invalidToolArgumentsJson !== "string")
    return null;
  return (
    jsonSyntaxError(
      args.$invalidToolArgumentsJson,
      locale === "zh-CN" ? "工具参数" : "Tool arguments",
      locale,
    ) ??
    (locale === "zh-CN"
      ? "工具参数 JSON 解析失败，请重发完整 JSON 对象。"
      : "Tool arguments: JSON parse failed. Resend the complete JSON object.")
  );
}

type ArgumentCheck<T> = { value: T } | { problem: string };

function unknownKeys(
  record: Record<string, unknown>,
  allowed: string[],
): string[] {
  return Object.keys(record).filter((key) => !allowed.includes(key));
}

function keyList(keys: string[]): string {
  return keys.map((key) => JSON.stringify(key)).join(", ");
}

function arrayProblem(
  value: unknown,
  field: string,
  locale: AppLocale,
): string {
  if (typeof value === "string") {
    const syntax = jsonSyntaxError(value, field, locale);
    if (syntax !== null)
      return (
        syntax +
        (locale === "zh-CN"
          ? " 该字段应直接传原生 JSON 数组。"
          : " Send this field as a native JSON array.")
      );
    const parsed: unknown = JSON.parse(value);
    return locale === "zh-CN"
      ? `${field} 必须是包含 1 至 32 项的原生 JSON 数组，收到字符串（解析后为${argumentTypeName(parsed, locale)}）。`
      : `${field} must be a native JSON array of 1 to 32 items; received a string decoding to ${argumentTypeName(parsed, locale)}.`;
  }
  return locale === "zh-CN"
    ? `${field} 必须是包含 1 至 32 项的 JSON 数组，收到 ${argumentTypeName(value, locale)}。`
    : `${field} must be a JSON array of 1 to 32 items; received ${argumentTypeName(value, locale)}.`;
}

export function checkDocumentBatch(
  args: unknown,
  name: string,
  locale: AppLocale,
): ArgumentCheck<unknown[]> {
  const zh = locale === "zh-CN";
  if (!isRecord(args))
    return {
      problem: zh
        ? `${name} 参数必须是 JSON 对象，收到 ${argumentTypeName(args, locale)}。`
        : `${name} requires a JSON argument object; received ${argumentTypeName(args, locale)}.`,
    };
  const extra = unknownKeys(args, ["documents"]);
  if (extra.length > 0) {
    const misplaced = extra.filter(
      (key) => name.endsWith("_patch") && (key === "target" || key === "edits"),
    );
    const correction =
      misplaced.length === 0
        ? ""
        : zh
          ? ` ${keyList(misplaced)} 应放在 documents[i] 对象内，不在顶层。`
          : ` Move ${keyList(misplaced)} inside documents[i], not at the top level.`;
    return {
      problem:
        (zh
          ? `${name} 顶层有未声明字段：${keyList(extra)}。顶层仅接受 documents。`
          : `${name} has unexpected top-level fields: ${keyList(extra)}. Only documents is allowed at the top level.`) +
        correction,
    };
  }
  if (!Object.hasOwn(args, "documents"))
    return {
      problem: zh
        ? `${name} 缺少必填字段 documents（1 至 32 项的 JSON 数组）。`
        : `${name} is missing required field documents (a JSON array of 1 to 32 items).`,
    };
  if (!Array.isArray(args.documents))
    return { problem: arrayProblem(args.documents, "documents", locale) };
  if (args.documents.length < 1 || args.documents.length > 32)
    return {
      problem: zh
        ? `documents 必须包含 1 至 32 项，实际 ${args.documents.length} 项。`
        : `documents must contain 1 to 32 items, got ${args.documents.length}.`,
    };
  return { value: args.documents };
}

/** Count before validating any group. Malformed groups with recognizable edit
 * arrays count towards the same execution bound, even if no edit will apply. */
export function patchEditCountProblem(
  groups: readonly unknown[],
  tool: string,
  locale: AppLocale,
): string | null {
  const count = groups.reduce<number>(
    (total, group) =>
      total +
      (isRecord(group) && Array.isArray(group.edits) ? group.edits.length : 0),
    0,
  );
  if (count <= 32) return null;
  return locale === "zh-CN"
    ? `${tool} 所有文档组合计最多 32 条编辑，实际 ${count} 条，整批拒绝，零写入。`
    : `${tool} permits at most 32 edits across all document groups, got ${count}. Entire batch rejected; zero writes.`;
}

export function checkPatchGroup(
  group: unknown,
  index: number,
  locale: AppLocale,
  shortRefOnly: boolean,
): ArgumentCheck<{ target: string; edits: unknown[] }> {
  const zh = locale === "zh-CN";
  const field = `documents[${index}]`;
  if (!isRecord(group))
    return {
      problem: zh
        ? `${field} 必须是包含 target 和 edits 的 JSON 对象，收到 ${argumentTypeName(group, locale)}。`
        : `${field} must be a JSON object with target and edits; received ${argumentTypeName(group, locale)}.`,
    };
  const missing = ["target", "edits"].filter(
    (key) => !Object.hasOwn(group, key),
  );
  if (missing.length > 0)
    return {
      problem: zh
        ? `${field} 缺少必填字段 ${missing.join("、")}。`
        : `${field} is missing required field${missing.length === 1 ? "" : "s"} ${missing.join(", ")}.`,
    };
  const extra = unknownKeys(group, ["target", "edits"]);
  if (extra.length > 0)
    return {
      problem: zh
        ? `${field} 有未声明字段：${keyList(extra)}。只接受 target 和 edits。`
        : `${field} has unexpected fields: ${keyList(extra)}. Only target and edits are allowed.`,
    };
  if (typeof group.target !== "string" || group.target.trim() === "") {
    return {
      problem: zh
        ? `${field}.target 必须是非空字符串，收到 ${argumentTypeName(group.target, locale)}。`
        : `${field}.target must be a nonempty string; received ${argumentTypeName(group.target, locale)}.`,
    };
  }
  if (shortRefOnly || group.target.startsWith("@")) {
    const ref = group.target.slice(1);
    if (
      !group.target.startsWith("@") ||
      ref.length < 2 ||
      ref.length > 32 ||
      !shortRefPattern.test(ref)
    )
      return {
        problem: zh
          ? `${field}.target 的短引用格式无效。使用 @ref（ref 为 2 至 32 位小写 ASCII 字母、数字或连字符，以字母开头），不要把节点路径放在 target 内。`
          : `${field}.target has invalid short-ref syntax. Use @ref (2 to 32 lowercase ASCII letters, digits or hyphens starting with a letter); do not put the node path inside target.`,
      };
  }
  if (!Array.isArray(group.edits))
    return { problem: arrayProblem(group.edits, `${field}.edits`, locale) };
  if (group.edits.length < 1)
    return {
      problem: zh
        ? `${field}.edits 至少需要一条编辑，实际为空数组。`
        : `${field}.edits must contain at least one edit; received an empty array.`,
    };
  return { value: { target: group.target, edits: group.edits } };
}

export function patchGroupTitle(group: unknown, locale: AppLocale): string {
  if (
    isRecord(group) &&
    typeof group.target === "string" &&
    group.target.trim() !== ""
  )
    return group.target;
  return isRecord(group) && !Object.hasOwn(group, "target")
    ? locale === "zh-CN"
      ? "（缺少 target）"
      : "(missing target)"
    : locale === "zh-CN"
      ? "（目标参数无效）"
      : "(invalid target argument)";
}
