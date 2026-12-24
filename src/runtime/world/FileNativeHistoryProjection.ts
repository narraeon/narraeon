import {
  playHistoryMetadata,
  type PlayHistoryMetadata,
} from "../../shared/action-identity.ts";
import { createHash } from "node:crypto";

import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import type { HistoryBackground } from "../history/HistoryBackground.ts";
import type { HistoryEntry } from "../history/HistoryTools.ts";

export interface FileNativeHistoryProjectionMessage extends PlayHistoryMetadata {
  messageId: string;
  role: "player" | "narrator";
  exactText: string;
  background?: HistoryBackground;
}

export function committedHistoryEntries(
  messages: readonly FileNativeHistoryProjectionMessage[],
): HistoryEntry[] {
  return messages.map(({ messageId, exactText, background, ...metadata }) => ({
    ...playHistoryMetadata(metadata),
    path: messageId,
    contents: exactText,
    ...(background === undefined ? {} : { background }),
  }));
}

export function historyMetadataRecord(
  messages: readonly FileNativeHistoryProjectionMessage[],
): Record<string, PlayHistoryMetadata> {
  return Object.fromEntries(
    messages
      .filter(
        ({ action, textFormat }) =>
          action !== undefined || textFormat !== undefined,
      )
      .map((message) => [message.messageId, playHistoryMetadata(message)]),
  );
}

export function historyBackgroundRecord(
  messages: readonly FileNativeHistoryProjectionMessage[],
): Record<string, HistoryBackground> {
  return Object.fromEntries(
    messages.flatMap((message) =>
      message.background === undefined
        ? []
        : [[message.messageId, structuredClone(message.background)]],
    ),
  );
}

export function projectHistoryBackgrounds(
  messages: readonly FileNativeHistoryProjectionMessage[],
): ContentTreeFile[] {
  return Object.entries(historyBackgroundRecord(messages)).map(
    ([id, background]) => ({
      path: `${id}.json`,
      contents: `${JSON.stringify(background)}\n`,
    }),
  );
}

export function fileNativeHistoryMessageIdFromProjectionPath(
  path: string,
): string | null {
  const match = /^(\d{8})-(\d+)-(player|narrator)-[a-f0-9]{12}\.md$/u.exec(
    path,
  );
  if (match === null) return null;
  const sequence = Number.parseInt(match[1]!, 10);
  const index = Number.parseInt(match[2]!, 10);
  const role = match[3]!;
  return sequence === 0
    ? index === 1 && role === "narrator"
      ? "message.genesis.narrator"
      : `message.genesis.${String(index)}.${role}`
    : `message.${String(sequence)}.${String(index)}.${role}`;
}

export function projectFileNativeHistorySurface(
  messages: readonly FileNativeHistoryProjectionMessage[],
  invalidIdentity: (messageId: string) => never,
): ContentTreeFile[] {
  return messages.map((message) => {
    const genesis =
      /(?:^|\.)message\.genesis(?:\.([1-9][0-9]*))?\.(player|narrator)$/u.exec(
        message.messageId,
      );
    const committed =
      /(?:^|\.)message\.([1-9][0-9]*)\.([1-9][0-9]*)\.(player|narrator)$/u.exec(
        message.messageId,
      );
    const sequence =
      genesis !== null ? 0 : Number.parseInt(committed?.[1] ?? "", 10);
    const index =
      genesis !== null
        ? Number.parseInt(genesis[1] ?? "1", 10)
        : Number.parseInt(committed?.[2] ?? "", 10);
    const role = genesis?.[2] ?? committed?.[3];
    if (
      !Number.isSafeInteger(sequence) ||
      sequence < 0 ||
      !Number.isSafeInteger(index) ||
      index < 1 ||
      role !== message.role
    )
      return invalidIdentity(message.messageId);
    const suffix = createHash("sha256")
      .update(message.messageId)
      .digest("hex")
      .slice(0, 12);
    return {
      path: `${String(sequence).padStart(8, "0")}-${String(index).padStart(2, "0")}-${message.role}-${suffix}.md`,
      contents: message.exactText,
    };
  });
}
