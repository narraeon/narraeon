import type {
  V1NarrativeTextFormat,
  V1PlayerActionIdentity,
  V1PlayTimelineItem,
} from "../protocol/v1.ts";
import {
  parseNarrative,
  type DialogueNode,
} from "../shared/dialogue-format.ts";
import {
  assistantResponseKind,
  hasInterruptedStoryText,
} from "./WorldPlayStore.ts";

/** Only the currently loaded, user-visible story, never tool arguments,
 * reasoning, hidden resolutions or model input wrappers. */
export interface StoryPresentationItem {
  id: string;
  role: "player" | "narrator";
  text: string;
  streaming: boolean;
  action?: V1PlayerActionIdentity;
  textFormat?: V1NarrativeTextFormat;
  nodes: DialogueNode[];
}

export function readStoryPresentation(
  items: readonly V1PlayTimelineItem[],
): StoryPresentationItem[] {
  return items.flatMap((item): StoryPresentationItem[] => {
    if (item.kind === "genesis")
      return [
        {
          id: item.messageId,
          role: item.role,
          text: item.exactText,
          streaming: false,
          nodes: parseNarrative(item.exactText),
        },
      ];
    if (item.kind !== "event") return [];
    const { event } = item;
    const id = `${item.chainId}:${event.id}`;
    if (event.kind === "player") {
      // Player input is always raw, even in dialogue. Frozen performance
      // semantics tell an extension whether to render a player bubble or cue.
      return [
        {
          id,
          role: "player",
          text: event.text,
          streaming: false,
          ...(event.action === undefined ? {} : { action: event.action }),
          ...(event.textFormat === undefined
            ? {}
            : { textFormat: event.textFormat }),
          nodes: parseNarrative(event.text),
        },
      ];
    }
    if (
      event.kind !== "assistant" ||
      event.text.length === 0 ||
      event.hasToolFragment ||
      (event.status !== "streaming" &&
        assistantResponseKind(event) !== "narrative" &&
        !hasInterruptedStoryText(event))
    )
      return [];
    const streaming = event.status === "streaming";
    return [
      {
        id,
        role: "narrator",
        text: event.text,
        streaming,
        ...(event.textFormat === undefined
          ? {}
          : { textFormat: event.textFormat }),
        nodes: parseNarrative(
          event.text,
          event.textFormat,
          streaming || event.status === "interrupted",
        ),
      },
    ];
  });
}
