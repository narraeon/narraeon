import type { ContentTreeFile, V1PlayerActionInput } from "../protocol/v1.ts";
import { parseRestrictedYamlDocument } from "../shared/restricted-yaml.ts";
import { uiText } from "./i18n.ts";
import { inspectDocumentFile } from "../shared/world-documents/WorldDocumentCodec.ts";

import {
  isDefaultPlayerAction,
  playerActionInput,
} from "../shared/action-identity.ts";

export {
  defaultPlayerAction,
  playerActionIntents,
  playerActionEqual,
  playerActionInput,
  isDefaultPlayerAction,
  readPlayerAction,
} from "../shared/action-identity.ts";

export interface ActorChoice {
  ref: string;
  name: string;
  aliases: readonly string[];
  path: string;
  nearby: boolean;
}

export type ReadActorChoices = () => Promise<readonly ActorChoice[]>;

export function actionRequestField(action: V1PlayerActionInput) {
  return isDefaultPlayerAction(action)
    ? {}
    : { action: playerActionInput(action) };
}

export function actorChoices(
  state: readonly ContentTreeFile[],
  controls: readonly ContentTreeFile[],
): ActorChoice[] {
  const frame = controls.find(
    ({ path }) => path === "control/frame.yaml" || path === "frame.yaml",
  );
  const parsed =
    frame === undefined
      ? undefined
      : parseRestrictedYamlDocument(frame.contents, {
          rejectRawControlCharacters: true,
        }).document;
  const binding: unknown = parsed?.getIn(["bindings", "currentSituation"]);
  const indexed = state.map((file) =>
    inspectDocumentFile(
      {
        ...file,
        path: file.path.startsWith("state/") ? file.path : `state/${file.path}`,
      },
      "state",
    ),
  );
  // Stored document links use durable document IDs. The speaker picker deals
  // with public @refs and titles, not storage identities or document schemas.
  const situation = indexed.find(
    ({ descriptor }) =>
      descriptor !== undefined &&
      (binding === `@${descriptor.shortRef}` ||
        binding === descriptor.documentId),
  );
  const nearby = new Set(
    situation?.references.map(({ targetId }) => targetId) ?? [],
  );
  return indexed
    .flatMap(({ descriptor }) => {
      if (!descriptor) return [];
      return [
        {
          ref: `@${descriptor.shortRef}`,
          name: descriptor.title || `@${descriptor.shortRef}`,
          aliases: descriptor.aliases,
          path: descriptor.logicalPath,
          nearby:
            nearby.has(descriptor.documentId) ||
            nearby.has(`@${descriptor.shortRef}`) ||
            nearby.has(descriptor.shortRef),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.nearby) - Number(a.nearby) || a.name.localeCompare(b.name),
    );
}

export function matchingActorChoices(
  choices: readonly ActorChoice[],
  query: string,
): ActorChoice[] {
  const term = query.trim().normalize("NFKC").toLocaleLowerCase();
  if (term === "") {
    const nearby = choices.filter((choice) => choice.nearby);
    return nearby.length === 0 ? choices.slice(0, 8) : nearby.slice(0, 8);
  }
  return choices.filter((choice) =>
    [choice.name, choice.ref, choice.path, ...choice.aliases].some((value) =>
      value.normalize("NFKC").toLocaleLowerCase().includes(term),
    ),
  );
}

export const playerActionLabels: Record<V1PlayerActionInput["intent"], string> =
  {
    roleplay: "扮演角色",
    director_event: "导演 / 事件",
    observe: "旁观推演",
    ooc: "场外",
  };

export function playerActionLabel(action: V1PlayerActionInput): string {
  return action.intent === "roleplay" && (action.actorName || action.actorRef)
    ? uiText("扮演：{name}", {
        name: action.actorName ?? action.actorRef ?? "",
      })
    : uiText(playerActionLabels[action.intent]);
}
