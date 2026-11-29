import type {
  ObjectPromptSurface,
  PromptSwitch,
} from "../../protocol/objectPreferences.ts";
import type {
  BuiltinPlayPrompt,
  OrderedPlayPrompt,
  PromptGroup,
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
    if (entry.kind !== "builtin") continue;
    const group = catalog.find(({ id }) => id === entry.builtin)?.group;
    if (group !== undefined && local.get(promptArrangementKey(entry)) === true)
      selected.set(group, entry.builtin);
  }
  return entries.map((entry) => {
    if (entry.kind === "world") return entry;
    const key = promptArrangementKey(entry);
    const builtin =
      entry.kind === "builtin"
        ? catalog.find(({ id }) => id === entry.builtin)
        : undefined;
    if (builtin?.required) return entry;
    const groupChoice =
      builtin?.group === undefined ? undefined : selected.get(builtin.group);
    return {
      ...entry,
      enabled:
        groupChoice === undefined
          ? (local.get(key) ?? entry.enabled)
          : builtin?.id === groupChoice,
    };
  });
}
