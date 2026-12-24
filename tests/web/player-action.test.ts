import { expect, test } from "vitest";
import {
  actorChoices,
  matchingActorChoices,
  actionRequestField,
  readPlayerAction,
} from "../../src/web/player-action.ts";
import type { ContentTreeFile } from "../../src/protocol/v1.ts";

function document(
  id: string,
  ref: string,
  name: string,
  body: string,
): ContentTreeFile {
  return {
    path: `state/${id}.yaml`,
    contents: `$document:
  id: ${id}
  ref: ${ref}
  title: ${name}
  summary: A fixture
  aliases: [Other name]
${body}
`,
  };
}

test("actor suggestions use current situation links without requiring a character schema", () => {
  const state = [
    document(
      "scene-id",
      "current-situation",
      "Market",
      "present: [{ $ref: person-bo }]",
    ),
    document("person-aya", "aya", "Aya", "goal: Bread"),
    document("person-bo", "bo", "Bo", "goal: Keys"),
  ];
  const roster = actorChoices(state, [
    {
      path: "control/frame.yaml",
      contents: 'bindings: { currentSituation: "@current-situation" }',
    },
  ]);
  expect(roster).toHaveLength(3);
  expect(matchingActorChoices(roster, "").map(({ ref }) => ref)).toEqual([
    "@bo",
  ]);
  expect(matchingActorChoices(roster, "aya").map(({ ref }) => ref)).toEqual([
    "@aya",
  ]);
  expect(matchingActorChoices(roster, "other name")).toHaveLength(3);
});

test("default protagonist sends no action field; observe and explicit identities do", () => {
  expect(actionRequestField({ intent: "roleplay" })).toEqual({});
  expect(actionRequestField({ intent: "observe" })).toEqual({
    action: { intent: "observe" },
  });
  expect(
    actionRequestField({
      intent: "roleplay",
      actorRef: "@bo",
      actorName: "Bo",
      channel: "Market A",
    }),
  ).toEqual({
    action: {
      intent: "roleplay",
      actorRef: "@bo",
      actorName: "Bo",
      channel: "Market A",
    },
  });
  expect(readPlayerAction({ intent: "observe", actorName: "Bo" })).toBeNull();
  expect(
    readPlayerAction({ intent: "roleplay", actorRef: "@bo", actorName: "Bo" }),
  ).toEqual({ intent: "roleplay", actorRef: "@bo", actorName: "Bo" });
});
