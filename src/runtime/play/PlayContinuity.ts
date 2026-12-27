import {
  historyMessageRef,
  type HistoryMessage,
  type HistorySearchContext,
} from "../history/HistoryQuery.ts";
import {
  createHistoryQuery,
  historyRefsInToolResults,
  type HistoryEntry,
} from "../history/HistoryTools.ts";
import type {
  V1PlayCallChainEvent,
  V1PlayerActionIdentity,
} from "../../protocol/v1.ts";
import {
  renderHistoryMessage,
  renderHistoryInjectionNotice,
} from "../history/HistoryRendering.ts";
import { turnGuideText, turnNoteSource } from "../../shared/turn-guide.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type {
  ModelHostAppendItem,
  ModelHostExchange,
} from "../model/ModelHost.ts";
import type { PromptCompilation } from "../prompt/FileNativePromptCompiler.ts";

export interface NarrativeCheckpointDeclaration {
  contextId: string;
  completedPlayerRounds: number;
}

export interface NarrativeCheckpoint extends NarrativeCheckpointDeclaration {
  head: string;
  historyMessageId: string;
}

/** Narrative history contains only committed original inputs and final prose. */
export function completedPlayerRounds(
  history: Readonly<Record<string, string>>,
): number {
  let pending = false;
  let completed = 0;
  for (const id of Object.keys(history)) {
    if (id.includes("message.genesis")) continue;
    if (id.endsWith(".player")) pending = true;
    else if (id.endsWith(".narrator") && pending) {
      completed += 1;
      pending = false;
    }
  }
  return completed;
}

export function checkpointHistory(
  history: readonly HistoryMessage[],
  checkpoint?: NarrativeCheckpoint,
): readonly HistoryMessage[] {
  if (checkpoint === undefined) return history;
  const cutoff = history.findIndex(
    ({ id }) =>
      id === checkpoint.historyMessageId ||
      id.endsWith(`.${checkpoint.historyMessageId}`),
  );
  if (cutoff < 0)
    throw new Error(
      "The narrative checkpoint is not reachable in this history.",
    );
  return history.slice(cutoff + 1);
}

export function playHistorySearchContext(
  {
    worldId,
    chainId,
    history,
    historyVersion,
    events,
  }: {
    worldId: string;
    chainId: string;
    history: readonly HistoryEntry[];
    historyVersion: string;
    events: readonly V1PlayCallChainEvent[];
  },
  request: ModelHostExchange,
): HistorySearchContext {
  let historyQuery: ReturnType<typeof createHistoryQuery> | undefined;
  const completeRefs = historyRefsInToolResults(
    request.appended,
    () =>
      (historyQuery ??= createHistoryQuery(worldId, history, historyVersion)),
  );
  const committed = new Map<string, HistoryEntry | null>();
  const historyIds = new Set<string>();
  for (const entry of history) {
    const id = entry.path.replace(/\.md$/u, "");
    historyIds.add(id);
    const identity = /(?:^|\.)message\.(\d+)\.\d+\.(player|narrator)$/u.exec(
      id,
    );
    if (identity !== null) {
      const key = `${identity[1]}.${identity[2]}`;
      committed.set(key, committed.has(key) ? null : entry);
    }
  }
  for (const message of request.bootstrap.logicalMessages) {
    if (message.role !== "world_context") continue;
    for (const { source } of message.blocks) {
      const material =
        /^(?:runtime:(?:opening|checkpoint-history)|slot:(?:history|additional_materials)):(.+)$/u.exec(
          source,
        );
      if (material !== null && historyIds.has(material[1]!))
        completeRefs.add(historyMessageRef(material[1]!));
    }
  }

  // The transcript and durable events use the same story order, even when a
  // request reuses only a retained prefix. Authority supplies each identity.
  const originals = request.appended.flatMap((item) => {
    if (item.kind === "player") return [{ role: "player", text: item.text }];
    if (
      item.kind === "assistant" &&
      item.toolCalls.length === 0 &&
      item.text.trim() !== ""
    )
      return [{ role: "narrator", text: item.text }];
    if (item.kind === "runtime_notice" && item.notice === "accepted_partial")
      return [
        {
          role: "narrator",
          text: item.text.slice(item.text.indexOf("\n\n") + 2),
        },
      ];
    return [];
  });
  let next = 0;
  for (const event of events) {
    const item = originals[next];
    if (item === undefined) break;
    if (event.kind !== "player" && event.kind !== "assistant") continue;
    const role = event.kind === "player" ? "player" : "narrator";
    const turn = event.committedHead?.match(/^commit:(\d+)$/u)?.[1];
    const entry = committed.get(`${turn}.${role}`);
    if (
      event.kind === "assistant" &&
      event.responseKind !== "narrative" &&
      !(
        event.responseKind === undefined &&
        event.status === "completed" &&
        entry?.contents === event.text
      )
    )
      continue;
    if (item.role !== role || item.text !== event.text) break;
    next++;
    if (entry?.contents === item.text)
      completeRefs.add(historyMessageRef(entry.path));
  }
  return { id: `play:${chainId}`, completeRefs };
}

/** Retain released markers when reconstructing frozen transcript prefixes. */
export function isPlayerRoundMarker(
  item: ModelHostAppendItem | undefined,
): item is Extract<ModelHostAppendItem, { kind: "runtime_notice" }> {
  return item?.kind === "runtime_notice" && item.notice === "checkpoint_rounds";
}

export function acceptedPartialNotice(
  locale: AppLocale,
  text: string,
): Extract<ModelHostAppendItem, { kind: "runtime_notice" }> {
  const heading =
    locale === "zh-CN"
      ? "[Runtime 故事记录] 玩家已采用下列主持正文，本轮已结束。后续从这段正文的结尾继续。"
      : "[Runtime story record] The player accepted the following narrator prose as the end of this turn. Continue from where it ends.";
  return {
    kind: "runtime_notice",
    notice: "accepted_partial",
    text: heading + "\n\n" + text,
  };
}

export function continuationNotice(
  locale: AppLocale,
): Extract<ModelHostAppendItem, { kind: "runtime_notice" }> {
  return {
    kind: "runtime_notice",
    notice: "continuation",
    text:
      locale === "zh-CN"
        ? "[Runtime 续写提示]\n本次是普通续写，没有追加新的玩家原文，也没有新的角色托管请求。已有的最终主持正文已展示并提交为历史；本次响应接在其后，从那段正文的最后局面继续，沿着已经成立的局面推进：不重新回答已经回应的问题，不复位已完成的递接或走动，不把旧玩家输入再演一次。回复提交不表示世界内活动已经结束。"
        : "[Runtime continuation]\nThis is ordinary continuation, with no new player input or character delegation request. Existing final narrator prose has been displayed and committed as history; this response follows it, resuming from that prose's final situation and advancing from the established situation: do not answer an already answered question again, reset a completed handover or movement, or perform the old player input again. A committed reply does not mean an in-world activity has ended.",
  };
}

/** Freeze the guide with the request while keeping it outside the transcript. */
export function turnGuideNotice(
  guide: NonNullable<PromptCompilation["turnGuide"]>,
  protocol: PromptCompilation["provider"]["protocol"],
  locale: AppLocale,
): Extract<ModelHostAppendItem, { kind: "runtime_notice" }> {
  const notice = {
    kind: "runtime_notice",
    notice: "turn_guide",
    text: guide.text,
  } as const;
  if (protocol !== "openai_responses") return notice;
  const fixed = guide.lines.filter(({ source }) => source !== turnNoteSource);
  const player = guide.lines.find(({ source }) => source === turnNoteSource);
  return {
    ...notice,
    responsesInstructions: {
      fixed:
        fixed.length > 0 ? turnGuideText(locale, fixed, "conditional") : "",
      player: player?.text ?? "",
    },
  };
}

export function toolStepNotice(
  locale: AppLocale,
): Extract<ModelHostAppendItem, { kind: "runtime_notice" }> {
  return {
    kind: "runtime_notice",
    notice: "tool_step",
    text:
      locale === "zh-CN"
        ? "[Runtime 结算提示]\n上一响应的文字尚未展示或提交，工具已按回执结算。若还需读取、判定或写入可继续调用（勿重复已成功写入）；否则依据回执输出本轮尚未展示的最终正文，不扩大叙事范围。"
        : "[Runtime settlement]\nThe previous response's text is not shown or committed; tools settled per their receipts. Call more tools if needed (do not repeat succeeded writes), or output this turn's unshown final prose without expanding scope.",
  };
}

export function playerInputAppend(
  text: string,
  locale: AppLocale,
  action?: V1PlayerActionIdentity,
): ModelHostAppendItem[] {
  return [
    {
      kind: "player",
      text,
      inputBoundary: action?.locale ?? locale,
      ...(action === undefined ? {} : { action: structuredClone(action) }),
    },
  ];
}

export function checkpointReplayBlocks(
  total: number,
  entries: readonly HistoryMessage[],
  checkpoint: NarrativeCheckpoint | undefined,
  locale: AppLocale,
): { key: string; source: string; markdown: string }[] {
  const zh = locale === "zh-CN";
  const fromOrigin = checkpoint === undefined;
  const introduction = fromOrigin
    ? zh
      ? "# 从世界起点补入的已提交原文\n\n当前时间线尚无生效检查点，从世界起点按顺序补入已提交历史。开场白是玩家已经读过的第一段叙事。"
      : "# Committed history from the world origin\n\nThis timeline has no effective checkpoint, so committed history is supplied in order from the world origin. The opening is the first narrative already seen by the player."
    : zh
      ? "# 检查点后的已提交原文\n\n以下是当前时间线上最近一次已生效检查点之后的玩家原文与最终主持叙事。"
      : "# Committed history after the checkpoint\n\nThese are the current timeline’s original player inputs and final narratives after its last effective checkpoint.";
  const guidance = zh
    ? "部分结果可能已写入当前文档；这些记录用于核对连续性，已发生的事件无需重演。以当前明确的世界状态与修订为准。"
    : "Some results may already be in current documents. Use these records to maintain continuity. Do not reenact past events. Explicit current world state and revisions take precedence over old narrative.";
  return [
    {
      key: "history:checkpoint-notice",
      source: "runtime:checkpoint-history:notice",
      markdown: `${introduction} ${guidance}\n\n${renderHistoryInjectionNotice(total, entries, "replay", locale)}`,
    },
    ...entries.map((message) => ({
      key: `history_message:${message.id}`,
      source: `runtime:checkpoint-history:${message.id}`,
      markdown: renderHistoryMessage(message, locale),
    })),
  ];
}
