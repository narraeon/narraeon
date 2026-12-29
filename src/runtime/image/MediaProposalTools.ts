import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { MediaAsset, MediaProposalInput } from "../../protocol/media.ts";
import { isRecord } from "../../shared/world-documents/WorldDocumentSource.ts";
import type { ModelHostToolCall } from "../model/ModelHost.ts";
import { mediaIndex, type MediaIndexUpdate } from "../prompt/MediaIndex.ts";
import { resolveToolName } from "../prompt/ToolNameAlias.ts";

export const mediaProposalToolName = "media_propose";

/** Register a future image, not a request to a paid image provider. */
export function mediaProposalToolDefinition(locale: AppLocale) {
  const zh = locale === "zh-CN";
  return {
    name: mediaProposalToolName,
    description: mediaProposalGuidance(locale),
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        ref: {
          type: "string",
          pattern: "^[a-z][a-z0-9-]{1,31}$",
          description: zh
            ? "语义短引用，不带 @；冲突需另选，不自动改名。"
            : "Meaningful short ref without @; choose another on collision, never automatically renamed.",
        },
        title: { type: "string", minLength: 1, maxLength: 512 },
        description: {
          type: "string",
          minLength: 1,
          maxLength: 16384,
          description: zh
            ? "实际生成前的预期画面；写清素材用途，不将其当作世界事实。"
            : "Intended visual content before generation; clarify the resource's use, not an established world fact.",
        },
        prompt: { type: "string", minLength: 1, maxLength: 65536 },
        aspect: {
          type: "string",
          pattern: "^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$",
        },
      },
      required: ["ref", "title", "description", "prompt"],
    },
  };
}

export function mediaProposalGuidance(locale: AppLocale): string {
  return locale === "zh-CN"
    ? '需要新图片时可调用 media_propose 登记预期画面（不生成、不收费），其短引用立即成为可用的只读素材；成功登记的图片可在同批世界文档修改中使用 {$ref:"@ref"}，或在普通正文中写 ![图注](@ref)。玩家点击才生成，也可上传填补；未填补是合法待生成状态。'
    : 'Use media_propose to register a new intended image (no generation or charge). Its ref becomes a read-only resource immediately upon success; reference it in world-document writes in the same response using {$ref:"@ref"} or in ordinary prose as ![caption](@ref). Only a player action generates or uploads its image; an unfilled image is a valid planned resource.';
}

export interface MediaProposalResult {
  ok: boolean;
  markdown: string;
  mediaIndexUpdate?: MediaIndexUpdate;
  failedRef?: string;
}

function proposalArguments(args: unknown): MediaProposalInput | undefined {
  if (
    !isRecord(args) ||
    !Object.keys(args).every((key) =>
      ["ref", "title", "description", "prompt", "aspect"].includes(key),
    )
  )
    return undefined;
  if (
    typeof args.ref !== "string" ||
    !/^[a-z][a-z0-9-]{1,31}$/u.test(args.ref) ||
    typeof args.title !== "string" ||
    !args.title.trim() ||
    typeof args.description !== "string" ||
    !args.description.trim() ||
    typeof args.prompt !== "string" ||
    !args.prompt.trim() ||
    (args.aspect !== undefined &&
      (typeof args.aspect !== "string" ||
        !/^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$/u.test(args.aspect)))
  )
    return undefined;
  return {
    ref: args.ref,
    title: args.title,
    description: args.description,
    prompt: args.prompt,
    ...(args.aspect === undefined ? {} : { aspect: args.aspect }),
  };
}

/** Only complete, actually provided tool calls may publish independent media.
 * Pre-register in response order so ordinary document calls may reference even
 * a later proposal. Return receipts at their original positions in settlement.
 */
export async function settleMediaProposals(
  calls: readonly ModelHostToolCall[],
  provided: readonly string[],
  locale: AppLocale,
  scope: readonly (string | number)[],
  propose: (
    input: MediaProposalInput,
    operation: string,
  ) => Promise<MediaAsset>,
): Promise<Map<string, MediaProposalResult>> {
  const results = new Map<string, MediaProposalResult>();
  const zh = locale === "zh-CN";
  for (const call of calls) {
    const resolved = resolveToolName(call.name, provided);
    if (resolved.kind === "rejected" || resolved.name !== mediaProposalToolName)
      continue;
    const args = proposalArguments(call.arguments);
    if (!args) {
      results.set(call.id, {
        ok: false,
        ...(isRecord(call.arguments) &&
        typeof call.arguments.ref === "string" &&
        /^[a-z][a-z0-9-]{1,31}$/u.test(call.arguments.ref)
          ? { failedRef: call.arguments.ref }
          : {}),
        markdown: zh
          ? "图片登记参数无效。请提供合法的 ref、title、description、prompt 和可选 aspect。"
          : "Invalid image proposal. Provide valid ref, title, description, prompt and optional aspect.",
      });
      continue;
    }
    try {
      const asset = await propose(args, JSON.stringify([...scope, call.id]));
      const row = mediaIndex([asset])[0];
      const status = asset.retired
        ? zh
          ? "已退役"
          : "retired"
        : asset.state === "planned"
          ? zh
            ? "待生成"
            : "planned"
          : zh
            ? "已有图片"
            : "ready";
      results.set(call.id, {
        ok: true,
        markdown: [
          zh
            ? "已登记图片，不调用生图模型。"
            : "Image registered; no image provider called.",
          `@${asset.ref} · ${asset.title} · ${status}`,
          asset.description,
        ].join("\n"),
        mediaIndexUpdate: {
          upsert: row === undefined ? [] : [row],
          remove: asset.retired ? [asset.ref] : [],
        },
      });
    } catch (error) {
      results.set(call.id, {
        ok: false,
        ...(args.ref === undefined ? {} : { failedRef: args.ref }),
        markdown: `${zh ? "图片登记失败：" : "Image proposal rejected: "}${error instanceof Error ? error.message : zh ? "无法登记图片。" : "Unable to register image."}`,
      });
    }
  }
  return results;
}

/** A failed proposal makes its incoming reference ambiguous for this response
 * only. Explicit references in unrelated reads and later responses still work. */
export function failedMediaProposalRefs(
  proposals: ReadonlyMap<string, MediaProposalResult>,
): ReadonlySet<string> {
  return new Set(
    [...proposals.values()].flatMap(({ failedRef }) =>
      failedRef === undefined ? [] : [failedRef],
    ),
  );
}
