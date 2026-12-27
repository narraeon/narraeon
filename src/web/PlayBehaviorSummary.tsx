import type { PlayBehavior } from "../shared/ordered-play-prompts.ts";
import { uiText } from "./i18n.ts";
import {
  behaviorFields,
  behaviorFieldLabels,
  behaviorFieldValue,
} from "./play-behavior-display.ts";

/** Display only explicitly resolved fields for a member, or the complete
 * Runtime-resolved behavior for a preview. No UI-side inference. */
export function PlayBehaviorSummary({
  behavior,
  overrides,
}: {
  behavior: Partial<PlayBehavior>;
  overrides?: Partial<PlayBehavior> | undefined;
}) {
  return (
    <dl className="orchestration-change-fields">
      {behaviorFields.map((field) => {
        const value = behavior[field];
        if (value === undefined) return null;
        return (
          <div key={field}>
            <dt>{uiText(behaviorFieldLabels[field])}</dt>
            <dd>
              {behaviorFieldValue(field, value)}
              {overrides?.[field] !== undefined && <> · {uiText("已覆写")}</>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
