import type { V1NarrativeTextFormat } from "../protocol/v1.ts";

export const dialogueTextFormat: V1NarrativeTextFormat = "dialogue-v1";

export function isNarrativeTextFormat(
  value: unknown,
): value is V1NarrativeTextFormat {
  return value === dialogueTextFormat;
}

/** Presentation-only nodes. Joining source fields reconstructs the input exactly. */
export interface DialogueNode {
  kind: "speech" | "action" | "narration" | "event" | "channel" | "raw";
  start: number;
  source: string;
  text: string;
  speaker?: string;
  time?: string;
  stage?: string;
  channel?: string;
}

const channelMarker = /^\[(?:频道|Channel)\s*[:：]\s*([^[\]\r\n]+)\]\s*$/iu;
const eventMarker = /^\[(?:事件|Event)\s*[:：]\s*([^[\]\r\n]+)\]\s*$/iu;
const speakerLine =
  /^(?:\[([^[\]\r\n]+)\][ \t]+)?\[([^[\]\r\n:：]+)\][ \t]*[:：][ \t]*(\S.*)$/u;
const fenceLine = /^ {0,3}(`{3,}|~{3,})/u;

/** Parenthetical stage prefix, including nested and mixed-width parentheses. */
function stagePrefix(text: string): { stage: string; rest: string } | null {
  if (!text.startsWith("(") && !text.startsWith("（")) return null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "(" || char === "（") depth++;
    else if (char === ")" || char === "）") {
      if (--depth === 0)
        return {
          stage: text.slice(0, i + 1),
          rest: text.slice(i + 1).trimStart(),
        };
    }
  }
  return null;
}

/** Each completed line has one deterministic node. Only the streaming final
 * line is provisional; settling it does not reinterpret earlier lines. */
export function parseDialogue(text: string, streaming = false): DialogueNode[] {
  const nodes: DialogueNode[] = [];
  let channel: string | undefined;
  let fence: string | undefined;
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\n|\r|$)/gu)) {
    const source = match[0];
    if (source === "") continue;
    const start = match.index;
    const line = source.replace(/(?:\r\n|\n|\r)$/u, "");
    const complete = line !== source || !streaming;
    const base = {
      start,
      source,
      ...(channel === undefined ? {} : { channel }),
    };
    const raw: DialogueNode = { ...base, kind: "raw", text: line };
    if (!complete) {
      nodes.push(raw);
      continue;
    }
    const fenceMatch = fenceLine.exec(line)?.[1];
    if (fence !== undefined) {
      nodes.push(raw);
      if (
        fenceMatch !== undefined &&
        fenceMatch.startsWith(fence.charAt(0)) &&
        fenceMatch.length >= fence.length
      )
        fence = undefined;
      continue;
    }
    if (fenceMatch !== undefined) {
      fence = fenceMatch;
      nodes.push(raw);
      continue;
    }
    const nextChannel = channelMarker.exec(line)?.[1]?.trim();
    if (nextChannel) {
      channel = nextChannel;
      nodes.push({ ...base, kind: "channel", text: channel, channel });
      continue;
    }
    const event = eventMarker.exec(line)?.[1]?.trim();
    if (event) {
      nodes.push({ ...base, kind: "event", text: event });
      continue;
    }
    const speaker = speakerLine.exec(line);
    if (speaker) {
      const name = speaker[2]!.trim();
      const content = speaker[3]!;
      if (!name || (speaker[1] !== undefined && !speaker[1].trim())) {
        nodes.push(raw);
        continue;
      }
      const speakerBase = {
        ...base,
        speaker: name,
        ...(speaker[1] === undefined ? {} : { time: speaker[1].trim() }),
      };
      const stage = stagePrefix(content);
      if (content.startsWith("(") || content.startsWith("（")) {
        if (stage === null) {
          nodes.push(raw);
          continue;
        }
        nodes.push(
          stage.rest === ""
            ? { ...speakerBase, kind: "action", text: stage.stage }
            : {
                ...speakerBase,
                kind: "speech",
                stage: stage.stage,
                text: stage.rest,
              },
        );
      } else nodes.push({ ...speakerBase, kind: "speech", text: content });
      continue;
    }
    const stage = stagePrefix(line);
    if (stage?.rest === "")
      nodes.push({ ...base, kind: "action", text: stage.stage });
    else if (/^\s*[[(（]/u.test(line) || line.trim() === "") nodes.push(raw);
    else nodes.push({ ...base, kind: "narration", text: line });
  }
  return nodes;
}

export function parseNarrative(
  text: string,
  textFormat?: V1NarrativeTextFormat,
  streaming = false,
): DialogueNode[] {
  return textFormat === dialogueTextFormat
    ? parseDialogue(text, streaming)
    : text === ""
      ? []
      : [{ kind: "raw", start: 0, source: text, text }];
}
