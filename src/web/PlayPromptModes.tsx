import {
  defaultEnabledBuiltin,
  type BuiltinPlayPrompt,
  type OrderedPlayPrompt,
} from "../shared/ordered-play-prompts.ts";
import { uiText } from "./i18n.ts";
import {
  applyPromptCombination,
  classifyPromptCombination,
  effectiveBuiltinSwitches,
  effectiveChoiceSwitches,
  promptSoftConflicts,
  type PromptCombinationFamily,
  type PromptSoftConflict,
} from "./play-prompt-projection.ts";

export interface PromptModeChoiceFamily extends PromptCombinationFamily {
  label: string;
  secondary?: boolean;
  choices: readonly { id: string; enabled: readonly string[]; label: string }[];
}

export interface PromptModeConflict extends PromptSoftConflict {
  label: string;
  repair?: { family: PromptCombinationFamily; choiceId: string; label: string };
}

/** This ordinary view is entirely a projection of the workbench's playPrompts draft. */
export function PlayPromptModes({
  entries,
  catalog,
  families,
  conflicts,
  onChange,
  readOnly = false,
}: {
  entries: OrderedPlayPrompt[];
  catalog: readonly BuiltinPlayPrompt[];
  families: readonly PromptModeChoiceFamily[];
  conflicts: readonly PromptModeConflict[];
  onChange: (entries: OrderedPlayPrompt[]) => void;
  readOnly?: boolean;
}) {
  const switches = effectiveChoiceSwitches(entries);
  const enabledOrder = entries.flatMap((entry) =>
    entry.kind === "world"
      ? ["world"]
      : entry.kind === "builtin" && entry.enabled
        ? [entry.builtin]
        : [],
  );
  const standardOrder = [...catalog.map(({ id }) => id), "world"].filter((id) =>
    enabledOrder.includes(id),
  );
  const hasCustom =
    enabledOrder.some((id, index) => standardOrder[index] !== id) ||
    entries.some((entry) => {
      if (entry.kind === "builtin") {
        const item = catalog.find(({ id }) => id === entry.builtin);
        if (
          item?.category === "policy" &&
          entry.enabled !== defaultEnabledBuiltin(item, catalog)
        )
          return true;
      }
      return (
        (entry.kind === "world" || entry.enabled) &&
        ((entry.messageRole !== undefined && entry.messageRole !== "system") ||
          entry.kind === "user" ||
          entry.kind === "tail" ||
          (entry.kind === "builtin" &&
            (entry.turnGuide !== undefined ||
              entry.defaultIntent !== undefined ||
              entry.showIdentitySelector !== undefined ||
              entry.offerObserveShortcut !== undefined ||
              entry.playerPresentation !== undefined ||
              entry.textFormat !== undefined)))
      );
    });
  const conflictIds = new Set(
    promptSoftConflicts(effectiveBuiltinSwitches(entries), conflicts).map(
      ({ id }) => id,
    ),
  );
  const familyGrid = (items: readonly PromptModeChoiceFamily[]) => (
    <div className="play-prompt-mode-grid">
      {items
        .filter((family) => family.choices.length > 0)
        .map((family) => {
          const selection = classifyPromptCombination(switches, family);
          if (family.managed.length === 1) {
            const item = family.choices.find((choice) =>
              choice.enabled.includes(family.managed[0]!),
            );
            if (item !== undefined)
              return (
                <label key={family.label}>
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={selection === item.id}
                    onChange={(event) =>
                      onChange(
                        applyPromptCombination(
                          entries,
                          family,
                          event.target.checked ? item.id : "none",
                          catalog,
                        ),
                      )
                    }
                  />
                  {item.label}
                </label>
              );
          }
          return (
            <label key={family.label}>
              {family.label}
              <select
                disabled={readOnly}
                value={selection ?? ""}
                onChange={(event) =>
                  onChange(
                    applyPromptCombination(
                      entries,
                      family,
                      event.target.value,
                      catalog,
                    ),
                  )
                }
              >
                <option value="" disabled>
                  {uiText("自定义/混合")}
                </option>
                {family.choices.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
    </div>
  );
  return (
    <section className="play-prompt-modes" aria-label={uiText("常用玩法设置")}>
      {!readOnly && !hasCustom && (
        <p>{uiText("切换组合保留高级自定义内容与顺序。")}</p>
      )}
      {!readOnly && hasCustom && (
        <p role="status">
          {uiText("保留自定义设置，实际效果以完整编排为准。")}
        </p>
      )}
      {familyGrid(families.filter((family) => !family.secondary))}
      {families.some(
        (family) => family.secondary && family.choices.length > 0,
      ) && (
        <details>
          <summary>{uiText("更多玩法选项")}</summary>
          {familyGrid(families.filter((family) => family.secondary))}
        </details>
      )}
      {conflicts
        .filter(({ id }) => conflictIds.has(id))
        .map((conflict) => (
          <div
            role="status"
            key={conflict.id}
            className="play-prompt-soft-conflict"
          >
            <span>{conflict.label}</span>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                const repair = conflict.repair;
                if (repair) {
                  onChange(
                    applyPromptCombination(
                      entries,
                      repair.family,
                      repair.choiceId,
                      catalog,
                    ),
                  );
                  return;
                }
                onChange(
                  entries.map((entry) =>
                    entry.kind === "builtin" &&
                    entry.builtin === conflict.turnOff &&
                    !catalog.find(({ id }) => id === entry.builtin)?.required
                      ? { ...entry, enabled: false }
                      : entry,
                  ),
                );
              }}
            >
              {conflict.repair?.label ??
                uiText("关闭 {name}", {
                  name:
                    catalog.find(({ id }) => id === conflict.turnOff)?.name ??
                    conflict.turnOff,
                })}
            </button>
          </div>
        ))}
      {entries.some(
        (entry) =>
          entry.kind === "builtin" &&
          catalog.find(({ id }) => id === entry.builtin)?.category === "style",
      ) && (
        <details>
          <summary>
            {uiText("文风（已选 {count} 项）", {
              count: String(
                entries.filter(
                  (entry) =>
                    entry.kind === "builtin" &&
                    entry.enabled &&
                    catalog.find(({ id }) => id === entry.builtin)?.category ===
                      "style",
                ).length,
              ),
            })}
          </summary>
          <div className="play-prompt-style-list">
            {entries.flatMap((entry) => {
              if (entry.kind !== "builtin") return [];
              const item = catalog.find(({ id }) => id === entry.builtin);
              if (item?.category !== "style") return [];
              return [
                <label key={entry.id}>
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={entry.enabled}
                    onChange={(event) =>
                      onChange(
                        entries.map((current) =>
                          current.id === entry.id
                            ? { ...entry, enabled: event.target.checked }
                            : current,
                        ),
                      )
                    }
                  />
                  {item.name}
                </label>,
              ];
            })}
          </div>
        </details>
      )}
    </section>
  );
}
