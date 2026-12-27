import type {
  BuiltinPlayPrompt,
  OrderedPlayPrompt,
} from "../shared/ordered-play-prompts.ts";
import { promptArrangementKey } from "../shared/prompt-arrangement.ts";

/** One UI choice specifies the exact enabled set among its managed member keys. */
export interface PromptCombination {
  id: string;
  enabled: readonly string[];
}

/**
 * A choice family owns only the listed members in the scheme. It has no
 * independent persisted value; ungrouped prompts and tails are independent.
 */
export interface PromptCombinationFamily {
  managed: readonly string[];
  choices: readonly PromptCombination[];
}

export interface EffectiveBuiltinSwitch {
  builtin: string;
  enabled: boolean;
}

export function effectiveBuiltinSwitches(
  entries: readonly OrderedPlayPrompt[],
): EffectiveBuiltinSwitch[] {
  return entries.flatMap((entry) =>
    entry.kind === "builtin"
      ? [{ builtin: entry.builtin, enabled: entry.enabled }]
      : [],
  );
}

/** Builtin IDs stay compatible with the recommended combinations. User options
 * have their own namespaced arrangement keys; no builtin identity is inferred. */
export function promptChoiceKey(entry: OrderedPlayPrompt): string | undefined {
  return entry.kind === "builtin"
    ? entry.builtin
    : entry.kind === "user"
      ? promptArrangementKey(entry)
      : undefined;
}

export function effectiveChoiceSwitches(
  entries: readonly OrderedPlayPrompt[],
): EffectiveBuiltinSwitch[] {
  return entries.flatMap((entry) => {
    const key = promptChoiceKey(entry);
    return key === undefined || entry.kind === "world"
      ? []
      : [{ builtin: key, enabled: entry.enabled }];
  });
}

/** Unknown, absent, duplicated or mixed managed entries don't match a choice. */
export function classifyPromptCombination(
  entries: readonly EffectiveBuiltinSwitch[],
  family: PromptCombinationFamily,
): string | undefined {
  if (
    !family.managed.every(
      (id) => entries.filter((entry) => entry.builtin === id).length === 1,
    )
  )
    return undefined;
  const enabled = entries
    .filter((entry) => family.managed.includes(entry.builtin) && entry.enabled)
    .map((entry) => entry.builtin);
  const matching = family.choices.filter(
    (choice) =>
      choice.enabled.length === enabled.length &&
      choice.enabled.every((id) => enabled.includes(id)),
  );
  return matching.length === 1 ? matching[0]?.id : undefined;
}

/** Only an explicit user choice changes managed entries; preserve the list verbatim otherwise. */
export function applyPromptCombination(
  entries: OrderedPlayPrompt[],
  family: PromptCombinationFamily,
  choiceId: string,
  catalog: readonly BuiltinPlayPrompt[],
): OrderedPlayPrompt[] {
  const choice = family.choices.find((candidate) => candidate.id === choiceId);
  if (
    !choice ||
    !family.managed.every((id) =>
      entries.some(
        (entry) =>
          promptChoiceKey(entry) === id &&
          (entry.kind === "user" ||
            (entry.kind === "builtin" &&
              catalog.some(
                (item) => item.id === entry.builtin && !item.required,
              ))),
      ),
    )
  )
    return entries;
  return entries.map((entry) => {
    const key = promptChoiceKey(entry);
    if (
      key === undefined ||
      entry.kind === "world" ||
      !family.managed.includes(key)
    )
      return entry;
    const enabled = choice.enabled.includes(key);
    return entry.enabled === enabled ? entry : { ...entry, enabled };
  });
}

/** A warning is specifically declared for known builtin semantics, not user prose. */
export interface PromptSoftConflict {
  id: string;
  enabledTogether: readonly string[];
  /** One proposed repair, expressed as a known block to turn off. */
  turnOff: string;
}

export function promptSoftConflicts(
  entries: readonly EffectiveBuiltinSwitch[],
  conflicts: readonly PromptSoftConflict[],
): PromptSoftConflict[] {
  return conflicts.filter(({ enabledTogether }) =>
    enabledTogether.every((id) =>
      entries.some((entry) => entry.builtin === id && entry.enabled),
    ),
  );
}
