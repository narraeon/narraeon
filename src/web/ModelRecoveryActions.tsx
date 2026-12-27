import type { FreshContextReason } from "../protocol/playFailure.ts";
import { uiText } from "./i18n.ts";

export type ComposerFreshContextReason = FreshContextReason | "imported_world";

export interface AcceptPartialAction {
  disabled: boolean;
  onClick: () => void;
}

const reasons: Record<ComposerFreshContextReason, string> = {
  play_tool_protocol_changed:
    "游玩工具已升级，已提交的世界进度会保留。下一次行动将开启全新上下文。",
  authoring_tool_protocol_changed:
    "文档工具已升级，已保存的创作工作会保留。请开启全新上下文继续。",
  snapshot_missing: "缺少这次请求的历史记录，无法还原原请求。",
  continuation_unavailable: "原上下文的模型续传记录缺失或已损坏。",
  files_changed: "相关文件已经改变，无法从上次保存的位置恢复。",
  world_changed: "世界已在当前上下文之外更新；下一次行动会从新上下文开始。",
  imported_world: "世界从备份导入；下一次行动会从新上下文开始",
  revision_closed: "这次世界修订已应用或放弃。",
  resolution_tools_changed:
    "判定工具已经更改。此对话仅供查阅，请用新上下文继续设定完善。",
};

export function ModelRecoveryActions({
  freshContextReason,
  disabled,
  continueDisabled = disabled,
  resendDisabled = disabled,
  onContinue,
  acceptPartial,
  onResend,
  resendLabel = "重新发送",
  onFreshContext,
  children,
}: {
  freshContextReason?: ComposerFreshContextReason | undefined;
  disabled: boolean;
  continueDisabled?: boolean | undefined;
  resendDisabled?: boolean | undefined;
  onContinue?: (() => void) | undefined;
  acceptPartial?: AcceptPartialAction | undefined;
  onResend?: (() => void) | undefined;
  resendLabel?: string;
  onFreshContext?: (() => void) | undefined;
  children?: React.ReactNode;
}): React.JSX.Element | null {
  if (freshContextReason !== undefined)
    return (
      <>
        <p>{uiText(reasons[freshContextReason])}</p>
        {onFreshContext !== undefined && (
          <div className="play-failure-actions">
            <button type="button" disabled={disabled} onClick={onFreshContext}>
              {uiText("用新上下文")}
            </button>
          </div>
        )}
      </>
    );
  if (!onContinue && !acceptPartial && !onResend && !children) return null;
  return (
    <div className="play-failure-actions">
      {onContinue && (
        <button type="button" disabled={continueDisabled} onClick={onContinue}>
          {uiText("续写")}
        </button>
      )}
      {acceptPartial && (
        <button
          type="button"
          disabled={acceptPartial.disabled}
          onClick={acceptPartial.onClick}
          title={uiText("将上面的文字保存为本轮故事，可以直接发下一步行动。")}
        >
          {uiText("采用这段正文")}
        </button>
      )}
      {onResend && (
        <button type="button" disabled={resendDisabled} onClick={onResend}>
          {uiText(resendLabel)}
        </button>
      )}
      {children}
    </div>
  );
}
