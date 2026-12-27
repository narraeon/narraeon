import { useId, useState } from "react";
import type { Gameplay, ResolutionScheme } from "../protocol/gameplay.ts";
import {
  resolutionChoiceValue,
  resolutionToolChoices,
  resolutionToolsLabel,
} from "./gameplayChoices.ts";
import { uiText } from "./i18n.ts";

/** The package's mechanical tools can be changed while authoring is idle.
 * Already created worlds always retain their own fixed identity. */
export function PackageGameplaySection({
  gameplay,
  disabled,
  onChangeScheme,
}: {
  gameplay: Gameplay;
  disabled: boolean;
  onChangeScheme: (scheme: ResolutionScheme | null) => Promise<void>;
}): React.JSX.Element {
  const id = useId();
  // undefined means idle; null is an actual selection (no mechanical tools).
  const [pendingScheme, setPendingScheme] = useState<ResolutionScheme | null>();
  const locked = disabled || pendingScheme !== undefined;
  const scheme = resolutionChoiceValue(gameplay);

  async function change(choice: ResolutionScheme | null): Promise<void> {
    if (locked || scheme === choice) return;
    setPendingScheme(choice);
    try {
      await onChangeScheme(choice);
    } finally {
      setPendingScheme(undefined);
    }
  }

  return (
    <section className="package-gameplay" aria-label={uiText("判定工具")}>
      <details>
        <summary>
          {uiText("判定工具")} <strong>{resolutionToolsLabel(gameplay)}</strong>
        </summary>
        <div className="package-gameplay-options">
          <p className="field-note">
            {uiText(
              "切换后下次设定完善使用新上下文。请按需整理世界规则；已有世界和历史不受影响。",
            )}
          </p>
          <fieldset className="package-gameplay-scheme" disabled={locked}>
            <legend>{uiText("判定工具")}</legend>
            {resolutionToolChoices().map((choice) => (
              <div
                className="package-gameplay-choice"
                key={choice.scheme ?? "none"}
              >
                <label>
                  <input
                    type="radio"
                    name={`${id}-scheme`}
                    value={choice.scheme ?? "none"}
                    checked={
                      (pendingScheme === undefined ? scheme : pendingScheme) ===
                      choice.scheme
                    }
                    aria-describedby={`${id}-${choice.scheme ?? "none"}-description`}
                    onChange={() => void change(choice.scheme)}
                  />
                  <span>{choice.label}</span>
                </label>
                <p
                  className="field-note"
                  id={`${id}-${choice.scheme ?? "none"}-description`}
                >
                  {choice.description}
                </p>
              </div>
            ))}
          </fieldset>
        </div>
      </details>
    </section>
  );
}
