import type {
  ObjectPromptSurface,
  PromptSwitch,
} from "../../protocol/objectPreferences.ts";
import {
  type BuiltinPlayPrompt,
  type OrderedPlayPrompt,
  type PromptGroup,
  orderedPromptGroup,
} from "../../shared/ordered-play-prompts.ts";
import { promptArrangementKey } from "../../shared/prompt-arrangement.ts";

export function applyObjectPromptSwitches(
  entries: OrderedPlayPrompt[],
  catalog: readonly BuiltinPlayPrompt[],
  surface: ObjectPromptSurface,
  switches?: readonly PromptSwitch[],
): OrderedPlayPrompt[] {
  if (switches === undefined) return entries;
  const local = new Map(
    switches
      .filter((item) => item.surface === surface)
      .map((item) => [item.entry, item.enabled]),
  );
  const selected = new Map<PromptGroup, string>();
  for (const entry of entries) {
    const group = orderedPromptGroup(entry, catalog);
    if (group !== undefined && local.get(promptArrangementKey(entry)) === true)
      selected.set(group, promptArrangementKey(entry));
  }
  return entries.map((entry) => {
    if (entry.kind === "world") return entry;
    const key = promptArrangementKey(entry);
    const builtin =
      entry.kind === "builtin"
        ? catalog.find(({ id }) => id === entry.builtin)
        : undefined;
    if (builtin?.required) return entry;
    const group = orderedPromptGroup(entry, catalog);
    const groupChoice = group === undefined ? undefined : selected.get(group);
    return {
      ...entry,
      enabled:
        groupChoice === undefined
          ? (local.get(key) ?? entry.enabled)
          : key === groupChoice,
    };
  });
}
