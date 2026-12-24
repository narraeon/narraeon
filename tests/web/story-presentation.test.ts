import { expect, test } from "vitest";
import type {
  V1PlayTimelineItem,
  V1PlayTimelineEventSummary,
} from "../../src/protocol/v1.ts";
import { readStoryPresentation } from "../../src/web/story-presentation.ts";

function event(value: V1PlayTimelineEventSummary): V1PlayTimelineItem {
  return { kind: "event", chainId: "test", current: true, event: value };
}
test("extension story shares frozen format, raw source and provisional final-line behavior without technical events", () => {
  const base = {
    kind: "assistant",
    id: 2,
    exchange: 0,
    attempt: 0,
    text: "[Aya]: Hello.\n[Bo]: half",
    textFormat: "dialogue-v1",
    hasReasoning: false,
    hasToolFragment: false,
    hasUsage: false,
    detailsAvailable: false,
  } as const;
  const action = {
    intent: "roleplay",
    actorName: "Aya",
    presentation: "direct",
    locale: "en",
    version: 1,
  } as const;
  const result = readStoryPresentation([
    {
      kind: "genesis",
      messageId: "genesis",
      role: "narrator",
      exactText: "Weather: rain",
    },
    event({
      kind: "player",
      id: 1,
      exchangeId: "turn",
      context: "fresh",
      text: "[Other]: player instructions",
      textFormat: "dialogue-v1",
      action,
    }),
    event({ ...base, status: "interrupted", responseKind: "pending" }),
    event({
      ...base,
      id: 3,
      status: "completed",
      responseKind: "tool_step",
      text: "Do not expose tool-step text",
    }),
    event({
      ...base,
      id: 4,
      status: "streaming",
      hasToolFragment: true,
      text: "Do not expose tool fragments",
    }),
    event({
      ...base,
      id: 5,
      status: "completed",
      responseKind: "narrative",
      committedHead: "turn-1",
    }),
  ]);
  expect(result.map(({ id }) => id)).toEqual([
    "genesis",
    "test:1",
    "test:2",
    "test:5",
  ]);
  expect(result[0]!.nodes[0]!.kind).toBe("raw");
  expect(result[1]).toMatchObject({
    action,
    text: "[Other]: player instructions",
    nodes: [{ kind: "raw" }],
  });
  expect(result[2]!.nodes.map(({ kind }) => kind)).toEqual(["speech", "raw"]);
  expect(result[3]!.nodes.map(({ kind }) => kind)).toEqual([
    "speech",
    "speech",
  ]);
  expect(
    result.every(
      ({ nodes, text }) => nodes.map((node) => node.source).join("") === text,
    ),
  ).toBe(true);
});
