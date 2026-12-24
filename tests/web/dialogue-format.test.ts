import { expect, test } from "vitest";
import {
  dialogueTextFormat,
  parseDialogue,
  parseNarrative,
} from "../../src/shared/dialogue-format.ts";

const original =
  "[频道：旅店群聊]\r\n[09:30] [Dr. Lin]: (nods）Yes!\n[阿·B]：（握住钥匙）我明白了。\n[阿·B]: （点头)\n（门外下雨）\n天气：阴\n[事件：铃响]\n[Channel: Private chat]\n[09:32] [Unknown]: hello\n\n[Dr. Lin]：(";

test("explicit bilingual dialogue and channel markers share one non-destructive projection", () => {
  const nodes = parseDialogue(original);
  expect(nodes.map(({ source }) => source).join("")).toBe(original);
  let offset = 0;
  for (const node of nodes) {
    expect(node.start).toBe(offset);
    offset += node.source.length;
  }
  expect(nodes).toMatchObject([
    { kind: "channel", text: "旅店群聊" },
    {
      kind: "speech",
      speaker: "Dr. Lin",
      time: "09:30",
      stage: "(nods）",
      text: "Yes!",
      channel: "旅店群聊",
    },
    {
      kind: "speech",
      speaker: "阿·B",
      stage: "（握住钥匙）",
      text: "我明白了。",
      channel: "旅店群聊",
    },
    { kind: "action", speaker: "阿·B", text: "（点头)" },
    { kind: "action", text: "（门外下雨）" },
    { kind: "narration", text: "天气：阴" },
    { kind: "event", text: "铃响" },
    { kind: "channel", channel: "Private chat" },
    {
      kind: "speech",
      speaker: "Unknown",
      time: "09:32",
      channel: "Private chat",
      text: "hello",
    },
    { kind: "raw", text: "" },
    { kind: "raw", text: "[Dr. Lin]：(" },
  ]);
});

test("legacy formats, implicit names, malformed syntax and fenced text remain raw or narration", () => {
  const raw = "[Dr. Lin]: Hello\n天气：阴";
  expect(parseNarrative(raw)).toEqual([
    { kind: "raw", start: 0, source: raw, text: raw },
  ]);
  const body =
    "Dr. Lin: Hello\n[Dr. Lin: hello\n[Name]:   \n```\n[Name]: not speech\n```\n(Name (nested))\n[Unknown]: Hi";
  const nodes = parseNarrative(body, dialogueTextFormat);
  expect(nodes.map(({ source }) => source).join("")).toBe(body);
  expect(nodes.map(({ kind }) => kind)).toEqual([
    "narration",
    "raw",
    "raw",
    "raw",
    "raw",
    "raw",
    "action",
    "speech",
  ]);
});

test("appending or settling a partial stream only transforms its final provisional line", () => {
  const final = "[频道：A]\n[Dr. Lin]: (nods) Hello\n[阿·B]: Hi";
  const prefix = "[频道：A]\n[Dr. Lin]: (nods) Hello\n[阿·B]: H";
  const live = parseDialogue(prefix, true);
  const settled = parseDialogue(final);
  expect(live.slice(0, -1)).toEqual(settled.slice(0, -1));
  expect(live.at(-1)).toMatchObject({
    kind: "raw",
    source: "[阿·B]: H",
    text: "[阿·B]: H",
  });
  expect(settled.at(-1)).toMatchObject({
    kind: "speech",
    speaker: "阿·B",
    text: "Hi",
  });
  expect(parseDialogue(final + "\n", true).map(({ kind }) => kind)).toEqual(
    settled.map(({ kind }) => kind),
  );
  for (let i = 0; i <= final.length; i++) {
    const slice = final.slice(0, i);
    expect(
      parseDialogue(slice, true)
        .map(({ source }) => source)
        .join(""),
    ).toBe(slice);
  }
});
