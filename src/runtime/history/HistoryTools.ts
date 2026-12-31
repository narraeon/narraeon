import { invalidToolArgumentsProblem } from "../model/ToolArgumentDiagnostics.ts";
import {
  playHistoryMetadata,
  type PlayHistoryMetadata,
} from "../../shared/action-identity.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { ModelHostAppendItem } from "../model/ModelHost.ts";
import type { HistoryBackground } from "./HistoryBackground.ts";
import {
  HistoryQuery,
  historyInputs,
  type HistorySearchContext,
} from "./HistoryQuery.ts";
import {
  renderHistoryResult,
  restoredHistoryReadRefs,
} from "./HistoryRendering.ts";

export const historyToolNames = [
  "history_list",
  "history_search",
  "history_read",
] as const;

export interface HistoryEntry extends PlayHistoryMetadata {
  path: string;
  contents: string;
  background?: HistoryBackground;
}

export function isHistoryToolName(name: string): boolean {
  return (historyToolNames as readonly string[]).includes(name);
}

export function historyEntries(
  history: Readonly<Record<string, string>>,
  backgrounds: Readonly<Record<string, HistoryBackground>> = {},
  metadata: Readonly<Record<string, PlayHistoryMetadata>> = {},
): HistoryEntry[] {
  return Object.entries(history).map(([path, contents]) => ({
    path,
    contents,
    ...playHistoryMetadata(metadata[path] ?? {}),
    ...(backgrounds[path] === undefined
      ? {}
      : { background: structuredClone(backgrounds[path]) }),
  }));
}

/** Read-only committed-history navigation shared by play and world revision. */
export function createHistoryQuery(
  scope: string,
  entries: readonly HistoryEntry[],
  version?: string,
): HistoryQuery {
  return new HistoryQuery(scope, historyInputs(entries), version);
}

export function runHistoryTool(
  query: HistoryQuery,
  call: { name: string; arguments: unknown },
  locale: AppLocale,
  context?: HistorySearchContext,
) {
  const invalidJson = invalidToolArgumentsProblem(call.arguments, locale);
  if (invalidJson !== null) return { ok: false, markdown: invalidJson };
  const result =
    call.name === "history_search"
      ? query.search(call.arguments, { context })
      : call.name === "history_read"
        ? query.read(call.arguments)
        : query.list(call.arguments);
  return renderHistoryToolResult(result, locale);
}

export function renderHistoryToolResult(
  result: Parameters<typeof renderHistoryResult>[0],
  locale: AppLocale,
  legacyRead = false,
) {
  return {
    ...renderHistoryResult(result, locale, legacyRead),
    ...(result.ok && result.kind === "read"
      ? { completeHistoryRefs: result.messages.map(({ ref }) => ref) }
      : {}),
  };
}

/** Only a tool result in the dispatched transcript can add full read coverage. */
export function historyRefsInToolResults(
  transcript: readonly ModelHostAppendItem[],
  history: () => HistoryQuery,
): Set<string> {
  const refs = new Set<string>();
  let readCalls = new Set<string>();
  for (const item of transcript) {
    if (item.kind === "assistant") {
      readCalls = new Set(
        item.toolCalls
          .filter(({ name }) =>
            /(?:^|_)(?:history_read|context_read)$/u.test(name),
          )
          .map(({ id }) => id),
      );
    } else if (item.kind === "tool" && !item.isError) {
      const readRefs =
        item.completeHistoryRefs ??
        (readCalls.has(item.toolCallId)
          ? restoredHistoryReadRefs(item.markdown, () => history().messages)
          : []);
      for (const ref of readRefs) refs.add(ref);
    }
  }
  return refs;
}
