import type { ContentTreeFile, V1PlayerActionInput } from "../protocol/v1.ts";
import { parseRestrictedYamlDocument } from "../shared/restricted-yaml.ts";
import { uiText } from "./i18n.ts";
import { inspectDocumentFile } from "../shared/world-documents/WorldDocumentCodec.ts";

export const defaultPlayerAction: V1PlayerActionInput = { intent: "roleplay" };
export const playerActionIntents = [
  "roleplay",
  "director_event",
  "observe",
  "ooc",
] as const;

export interface ActorChoice {
  ref: string;
  name: string;
  aliases: readonly string[];
  path: string;
  nearby: boolean;
}

export type ReadActorChoices = () => Promise<readonly ActorChoice[]>;

/** Extract only input fields, never the historical presentation/locale. */
export function playerActionInput(
  value: V1PlayerActionInput,
): V1PlayerActionInput {
  return {
    intent: value.intent,
    ...(value.intent !== "roleplay" || !value.actorRef
      ? {}
      : { actorRef: value.actorRef }),
    ...(value.intent !== "roleplay" || !value.actorName
      ? {}
      : { actorName: value.actorName }),
    ...(value.channel?.trim() ? { channel: value.channel.trim() } : {}),
  };
}

export function isDefaultPlayerAction(action: V1PlayerActionInput): boolean {
  return (
    action.intent === "roleplay" &&
    !action.actorRef &&
    !action.actorName &&
    !action.channel?.trim()
  );
}

export function actionRequestField(action: V1PlayerActionInput) {
  return isDefaultPlayerAction(action)
    ? {}
    : { action: playerActionInput(action) };
}

export function playerActionEqual(
  left: V1PlayerActionInput,
  right: V1PlayerActionInput,
): boolean {
  return (
    JSON.stringify(playerActionInput(left)) ===
    JSON.stringify(playerActionInput(right))
  );
}

/** For local drafts and the extension bridge. The host still validates requests. */
export function readPlayerAction(value: unknown): V1PlayerActionInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const input = value as Record<string, unknown>;
  const intent = playerActionIntents.find((choice) => choice === input.intent);
  if (intent === undefined) return null;
  const action: V1PlayerActionInput = { intent };
  for (const key of ["actorRef", "actorName", "channel"] as const) {
    const item = input[key];
    if (item === undefined) continue;
    if (typeof item !== "string" || /[\r\n\0]/u.test(item)) return null;
    action[key] = item;
  }
  if (action.actorRef && !action.actorRef.startsWith("@")) return null;
  if (intent !== "roleplay" && (action.actorRef || action.actorName))
    return null;
  return action;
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
