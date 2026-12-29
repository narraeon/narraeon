import { storyNarrativeMessageId } from "../protocol/storyImages.ts";
import {
  StoryImageProvider,
  StoryIllustrateMenuItem,
  StoryWithImages,
} from "./StoryImageWorkspace.tsx";
import type { V1PlayerActionInput } from "../protocol/v1.ts";
import {
  defaultPlayerAction,
  playerActionInput,
  isDefaultPlayerAction,
  type ReadActorChoices,
} from "./player-action.ts";
import { PlayerActionSelector } from "./PlayerActionSelector.tsx";
import styles from "./PlayTimeline.module.css";
import {
  Fragment,
  useCallback,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import type {
  V1PlayCallChainEvent,
  V1PlayCallChainView,
  V1PlayTimelineEventSummary,
  V1PlayTimelineItem,
} from "../protocol/v1.ts";
import { ArtifactExtensionMount } from "./ArtifactExtensionHost.tsx";
import { uiText } from "./i18n.ts";
import { ModelRetryStatus } from "./ModelRetryStatus.tsx";
import {
  PlayFailureNotice,
  type PlayFailureRecovery,
} from "./PlayFailureNotice.tsx";
import { PlayTurnCallDetails } from "./PlayTurnCallDetails.tsx";
import { ResolutionCard } from "./ResolutionCard.tsx";
import {
  PlayerStoryInput,
  defaultStorySkin,
  playerStoryArrangement,
  playerStoryLabel,
  type StorySkin,
  type StoryAvatars,
} from "./StoryDialogue.tsx";
import { useStoryAvatars } from "./StoryAvatars.ts";
import { dialogueTextFormat } from "../shared/dialogue-format.ts";
import type {
  V1NarrativeTextFormat,
  V1PlayerActionIdentity,
} from "../protocol/v1.ts";
import { StorySourceCopy } from "./StorySourceCopy.tsx";
import { SyncNotice } from "./SyncNotice.tsx";
import { TimelineMessageMenu } from "./TimelineMessageMenu.tsx";
import { useReadTarget } from "./useReadTarget.ts";
import {
  assistantResponseKind,
  hasInterruptedStoryText,
  requestRuntime,
  type PlayerRevisionContinuation,
  type WorldPageClient,
  type WorldMessage,
} from "./WorldPlayStore.ts";

export type ReplayableNarrative = Extract<
  V1PlayTimelineEventSummary,
  { kind: "assistant" }
> & {
  generationStart: NonNullable<
    Extract<
      V1PlayTimelineEventSummary,
      { kind: "assistant" }
    >["generationStart"]
  >;
};

function isReplayableNarrative(
  event: V1PlayTimelineEventSummary,
): event is ReplayableNarrative {
  return (
    event.kind === "assistant" &&
    event.status === "completed" &&
    assistantResponseKind(event) === "narrative" &&
    event.committedHead !== undefined &&
    event.generationStart !== undefined
  );
}

export function PlayTimeline({
  activeFailure,
  liveChain,
  failureRecovery,
  client,
  worldId,
  items,
  restartDisabled,
  freshContextDisabled,
  hideRegeneration = false,
  showTechnicalInfo,
  skin = defaultStorySkin,
  regenerationTriggerRef,
  onRestartFrom,
  onEditPlayer,
  readActorChoices,
  onReplayGeneration,
  onRegenerateNarrative,
}: {
  client: WorldPageClient;
  worldId: string;
  items: readonly V1PlayTimelineItem[];
  liveChain: V1PlayCallChainView | null;
  activeFailure?: { chainId: string; eventId: number } | undefined;
  failureRecovery?: (PlayFailureRecovery & { chainId: string }) | undefined;
  restartDisabled: boolean;
  freshContextDisabled: boolean;
  hideRegeneration?: boolean;
  showTechnicalInfo: boolean;
  skin?: StorySkin;
  regenerationTriggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  onRestartFrom: (head: string) => void;
  readActorChoices?: ReadActorChoices | undefined;
  onEditPlayer: (
    chainId: string,
    eventId: number,
    editedText: string,
    continuation: PlayerRevisionContinuation,
    turnNote: string,
    action?: V1PlayerActionInput,
  ) => void;
  onRegenerateNarrative: (chainId: string, eventId: number) => void;
  onReplayGeneration: (
    chainId: string,
    event: ReplayableNarrative,
    opener: HTMLButtonElement | null,
  ) => void;
}): React.JSX.Element {
  const avatars = useStoryAvatars(
    client,
    worldId,
    skin === "bubbles" &&
      items.some(
        (item) =>
          item.kind === "event" &&
          (item.event.kind === "assistant" || item.event.kind === "player") &&
          item.event.textFormat === dialogueTextFormat,
      ),
  );
  const groups = groupPlayTimelineItems(items);
  const latestNarrativeIndex = items.findLastIndex(
    (item) =>
      item.kind === "event" &&
      item.event.kind === "assistant" &&
      item.event.status === "completed" &&
      assistantResponseKind(item.event) === "narrative" &&
      item.event.committedHead !== undefined,
  );
  const latestNarrative = items[latestNarrativeIndex];
  const lastActiveItem = items.findLast(
    (item) =>
      item.kind === "event" && item.chainId === failureRecovery?.chainId,
  );
  return (
    <StoryImageProvider
      client={client}
      worldId={worldId}
      revision={
        latestNarrative?.kind === "event" &&
        latestNarrative.event.kind === "assistant"
          ? (latestNarrative.event.committedHead ?? "genesis")
          : "genesis"
      }
    >
      <ol
        className={`call-chain-events play-timeline-events ${styles.events}`}
        aria-label={uiText("模型调用链")}
      >
        {groups.map((group) => {
          if (group.kind === "turn") {
            return (
              <Fragment key={group.key}>
                {group.items.map((item) =>
                  item.event.kind !== "followup" &&
                  timelineEventBelongsInStory(item.event) &&
                  (item.event.kind !== "failure" ||
                    (activeFailure?.chainId === item.chainId &&
                      activeFailure.eventId === item.event.id)) ? (
                    <TimelineEvent
                      key={`${item.chainId}:${item.event.id}`}
                      client={client}
                      worldId={worldId}
                      chainId={item.chainId}
                      event={item.event}
                      skin={skin}
                      avatars={avatars}
                      requiresFreshContext={item.requiresFreshContext}
                      toolProtocolChanged={
                        item.freshContextReason === "play_tool_protocol_changed"
                      }
                      restartDisabled={restartDisabled}
                      freshContextDisabled={freshContextDisabled}
                      showTechnicalInfo={showTechnicalInfo}
                      actionsTriggerRef={
                        item === latestNarrative
                          ? regenerationTriggerRef
                          : undefined
                      }
                      onRestartFrom={onRestartFrom}
                      onEditPlayer={onEditPlayer}
                      readActorChoices={readActorChoices}
                      onRegenerateNarrative={
                        !hideRegeneration &&
                        item === latestNarrative &&
                        item.freshContextReason !== "play_tool_protocol_changed"
                          ? () =>
                              onRegenerateNarrative(item.chainId, item.event.id)
                          : undefined
                      }
                      onReplay={
                        isReplayableNarrative(item.event)
                          ? (event, opener) =>
                              onReplayGeneration(item.chainId, event, opener)
                          : undefined
                      }
                      failureRecovery={
                        lastActiveItem === item ? failureRecovery : undefined
                      }
                    />
                  ) : null,
                )}
                {Array.from(
                  new Set(
                    group.items
                      .filter(
                        (item) =>
                          item.event.kind === "followup" && item.event.failed,
                      )
                      .map((item) =>
                        item.event.kind === "followup"
                          ? `${item.chainId}:${item.event.replyEventId ?? "legacy"}`
                          : "",
                      ),
                  ),
                ).map((key) => {
                  const failed = group.items.filter(
                    (item) =>
                      item.event.kind === "followup" &&
                      item.event.failed &&
                      `${item.chainId}:${item.event.replyEventId ?? "legacy"}` ===
                        key,
                  );
                  return (
                    <li
                      key={`failed-followups:${key}`}
                      className="call-chain-followup-summary"
                    >
                      <details>
                        <summary>
                          {uiText("{count} 个后置请求未完成", {
                            count: failed.length,
                          })}
                        </summary>
                        <ol>
                          {failed.map((item) => (
                            <TimelineEvent
                              key={`${item.chainId}:${item.event.id}`}
                              client={client}
                              worldId={worldId}
                              chainId={item.chainId}
                              event={item.event}
                              skin={skin}
                              avatars={avatars}
                              restartDisabled={restartDisabled}
                              freshContextDisabled={freshContextDisabled}
                              showTechnicalInfo={showTechnicalInfo}
                              onRestartFrom={onRestartFrom}
                              onEditPlayer={onEditPlayer}
                              readActorChoices={readActorChoices}
                            />
                          ))}
                        </ol>
                      </details>
                    </li>
                  );
                })}
                {showTechnicalInfo ? (
                  <PlayTurnCallDetails
                    items={group.items}
                    worldId={worldId}
                    liveChain={liveChain}
                    request={(request) => requestRuntime(client, request)}
                  />
                ) : null}
              </Fragment>
            );
          }
          const item = group.item;
          if (item.kind === "context_boundary")
            return (
              <li
                key={group.key}
                data-timeline-item={group.key}
                className="story-context-boundary"
                role="separator"
                aria-label={uiText("全新上下文从这里开始")}
              >
                {showTechnicalInfo ? (
                  <>
                    <span>{uiText("全新上下文从这里开始")}</span>
                    <small>{item.playPreset.name}</small>
                    <details className="call-chain-summary">
                      <summary>{uiText("本上下文已提交的世界变化")}</summary>
                      {item.changedDocuments.length === 0 ? (
                        <span>{uiText("没有文档变化")}</span>
                      ) : (
                        <ul>
                          {item.changedDocuments.map((change) => (
                            <li key={`${change.kind}:${change.path}`}>
                              {change.kind === "create"
                                ? uiText("新建")
                                : uiText("更新")}{" "}
                              {change.ref} · {change.path}
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>
                  </>
                ) : null}
              </li>
            );
          if (item.kind === "genesis")
            return (
              <li
                key={group.key}
                data-timeline-item={group.key}
                className={`${item.role}-message`}
              >
                <article>
                  <header>
                    <strong>
                      {item.role === "player" ? uiText("你") : uiText("主持")}
                    </strong>
                    {item.role === "narrator" ? (
                      <TimelineMessageMenu label={uiText("主持消息操作")}>
                        <StorySourceCopy text={item.exactText} />
                        <StoryIllustrateMenuItem messageId={item.messageId} />
                      </TimelineMessageMenu>
                    ) : null}
                  </header>
                  {item.role === "narrator" ? (
                    <StoryWithImages
                      text={item.exactText}
                      skin={skin}
                      messageId={item.messageId}
                    />
                  ) : (
                    <p>{item.exactText}</p>
                  )}
                </article>
              </li>
            );
          return null;
        })}
      </ol>
    </StoryImageProvider>
  );
}

type PlayTimelineEventItem = Extract<V1PlayTimelineItem, { kind: "event" }>;
type PlayTimelineStandaloneItem = Exclude<
  V1PlayTimelineItem,
  { kind: "event" }
>;
type PlayTimelineGroup =
  | {
      kind: "standalone";
      key: string;
      item: PlayTimelineStandaloneItem;
    }
  | {
      kind: "turn";
      key: string;
      items: PlayTimelineEventItem[];
    };

function groupPlayTimelineItems(
  items: readonly V1PlayTimelineItem[],
): PlayTimelineGroup[] {
  const groups: PlayTimelineGroup[] = [];
  let turn: PlayTimelineEventItem[] = [];
  const flushTurn = (): void => {
    const first = turn[0];
    if (first === undefined) return;
    groups.push({
      kind: "turn",
      key: `turn:${first.chainId}:${first.event.id}`,
      items: turn,
    });
    turn = [];
  };

  for (const item of items) {
    if (item.kind !== "event") {
      flushTurn();
      groups.push({
        kind: "standalone",
        key:
          item.kind === "context_boundary"
            ? `context:${item.chainId}`
            : `genesis:${item.messageId}`,
        item,
      });
      continue;
    }
    const beginsTurn =
      item.event.kind === "player" ||
      (item.event.kind === "assistant" && turnHasCompletedNarrative(turn));
    if (beginsTurn) flushTurn();
    turn.push(item);
  }
  flushTurn();
  return groups;
}

function turnHasCompletedNarrative(
  items: readonly PlayTimelineEventItem[],
): boolean {
  return items.some(
    ({ event }) =>
      event.kind === "assistant" &&
      event.status === "completed" &&
      assistantResponseKind(event) === "narrative",
  );
}

function timelineEventBelongsInStory(
  event: V1PlayTimelineEventSummary,
): boolean {
  if (
    event.kind === "player" ||
    event.kind === "failure" ||
    event.kind === "cancellation"
  )
    return true;
  if (event.kind === "followup") return event.failed;
  if (event.kind === "tool_result")
    return (
      event.resolution !== undefined &&
      event.resolution.visibility !== "hidden" &&
      event.hiddenResolution !== true
    );
  if (event.kind !== "assistant") return false;
  return (
    event.status === "streaming" ||
    assistantResponseKind(event) === "narrative" ||
    hasInterruptedStoryText(event)
  );
}

function RegenerationActions({
  restartDisabled,
  freshContextDisabled,
  onReplay,
  onRegenerateNarrative,
}: {
  restartDisabled: boolean;
  freshContextDisabled: boolean;
  onReplay: (() => void) | undefined;
  onRegenerateNarrative: (() => void) | undefined;
}): React.JSX.Element {
  const optionsId = useId();
  const options = [
    {
      key: "rewrite",
      label: uiText("只重写这段正文"),
      description: uiText("保留本轮已生效的结果和状态变化。"),
      disabled: restartDisabled || freshContextDisabled,
      run: onRegenerateNarrative,
    },
    {
      key: "redo",
      label: uiText("从这里重推"),
      description: uiText("撤回这次推演及之后的剧情和世界变化。"),
      disabled: restartDisabled || freshContextDisabled,
      run: onReplay,
    },
  ];

  return (
    <span
      className={styles.regenerationActions}
      role="group"
      aria-labelledby={optionsId}
    >
      <strong id={optionsId}>{uiText("重新生成")}</strong>
      {options.map(({ key, label, description, disabled, run }) =>
        run === undefined ? null : (
          <button
            key={key}
            type="button"
            aria-disabled={disabled}
            aria-labelledby={`${optionsId}-${key}-label`}
            aria-describedby={`${optionsId}-${key}-description`}
            data-close-message-menu
            onClick={() => {
              if (!disabled) run();
            }}
          >
            <strong id={`${optionsId}-${key}-label`}>{label}</strong>
            <span
              className={styles.regenerationDescription}
              id={`${optionsId}-${key}-description`}
            >
              {description}
            </span>
          </button>
        ),
      )}
    </span>
  );
}

function TimelineEvent({
  failureRecovery,
  client,
  worldId,
  chainId,
  event,
  skin,
  avatars,
  requiresFreshContext = false,
  toolProtocolChanged = false,
  restartDisabled,
  freshContextDisabled,
  showTechnicalInfo,
  actionsTriggerRef,
  onRestartFrom,
  onEditPlayer,
  readActorChoices,
  onReplay,
  onRegenerateNarrative,
}: {
  client: WorldPageClient;
  worldId: string;
  chainId: string;
  event: V1PlayTimelineEventSummary;
  skin: StorySkin;
  avatars: StoryAvatars;
  requiresFreshContext?: boolean | undefined;
  toolProtocolChanged?: boolean;
  failureRecovery?: PlayFailureRecovery | undefined;
  restartDisabled: boolean;
  freshContextDisabled: boolean;
  showTechnicalInfo: boolean;
  actionsTriggerRef?: RefObject<HTMLButtonElement | null> | undefined;
  onRestartFrom: (head: string) => void;
  readActorChoices?: ReadActorChoices | undefined;
  onEditPlayer: (
    chainId: string,
    eventId: number,
    editedText: string,
    continuation: PlayerRevisionContinuation,
    turnNote: string,
    action?: V1PlayerActionInput,
  ) => void;
  onReplay?:
    | ((event: ReplayableNarrative, opener: HTMLButtonElement | null) => void)
    | undefined;
  onRegenerateNarrative?: (() => void) | undefined;
}): React.JSX.Element | null {
  const localActionsTriggerRef = useRef<HTMLButtonElement>(null);
  const availableActionsTriggerRef =
    actionsTriggerRef ?? localActionsTriggerRef;
  const [detail, setDetail] = useState<V1PlayCallChainEvent | null>(null);
  const [detailPending, setDetailPending] = useState(false);
  const [editedText, setEditedText] = useState<string | null>(null);
  const [editedTurnNote, setEditedTurnNote] = useState("");
  const [editedAction, setEditedAction] =
    useState<V1PlayerActionInput>(defaultPlayerAction);
  const [revisionContinuation, setRevisionContinuation] =
    useState<PlayerRevisionContinuation>("auto");
  const eventId = event.id;
  const timelineItem = `event:${chainId}:${eventId}`;
  const {
    target: detailTarget,
    syncFailed: detailFailed,
    syncError: detailError,
  } = useReadTarget(
    useCallback(
      () =>
        requestRuntime<V1PlayCallChainEvent>(client, {
          type: "play.timeline.detail",
          worldId,
          chainId,
          eventId,
        }),
      [client, worldId, chainId, eventId],
    ),
    useCallback((value: V1PlayCallChainEvent) => setDetail(value), []),
  );
  const loadDetail = async (): Promise<void> => {
    if (detail !== null || detailPending) return;
    setDetailPending(true);
    await detailTarget.read();
    setDetailPending(false);
  };

  if (event.kind === "player")
    return (
      <li
        className="call-chain-player"
        data-timeline-item={timelineItem}
        data-player-arrangement={playerStoryArrangement(
          event.action,
          event.textFormat,
        )}
      >
        <article>
          <header className={styles.playerHeading}>
            <strong>{playerStoryLabel(event.action)}</strong>
            {showTechnicalInfo ? (
              <span>
                {event.context === "fresh"
                  ? uiText("全新上下文")
                  : uiText("追加上下文")}
              </span>
            ) : null}
            {event.committedHead === undefined ? null : (
              <TimelineMessageMenu label={uiText("玩家消息操作")}>
                {event.committedHead === "genesis" ? null : (
                  <button
                    type="button"
                    disabled={restartDisabled}
                    data-close-message-menu
                    onClick={() => {
                      setEditedText(event.text);
                      setEditedTurnNote("");
                      setEditedAction(
                        event.action === undefined
                          ? defaultPlayerAction
                          : playerActionInput(event.action),
                      );
                      setRevisionContinuation(
                        toolProtocolChanged ? "fresh_context" : "auto",
                      );
                    }}
                  >
                    {uiText("修改")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={restartDisabled}
                  data-close-message-menu
                  onClick={() => onRestartFrom(event.committedHead!)}
                >
                  {uiText("创建分叉")}
                </button>
              </TimelineMessageMenu>
            )}
          </header>
          {editedText === null ? (
            <PlayerStoryInput
              text={event.text}
              action={event.action}
              textFormat={event.textFormat}
              skin={skin}
              avatars={avatars}
            />
          ) : (
            <div className="history-player-edit">
              <PlayerActionSelector
                value={editedAction}
                onChange={setEditedAction}
                readChoices={readActorChoices}
                disabled={restartDisabled}
              />
              <label>
                <span>{uiText("修改后的行动")}</span>
                <textarea
                  aria-label={uiText("修改后的行动")}
                  rows={3}
                  value={editedText}
                  disabled={restartDisabled}
                  onChange={(change) => setEditedText(change.target.value)}
                />
              </label>
              {!freshContextDisabled ? (
                <details className="history-player-edit-options">
                  <summary>{uiText("本轮临时要求")}</summary>
                  <label>
                    <span>{uiText("本轮临时要求内容")}</span>
                    <input
                      type="text"
                      value={editedTurnNote}
                      maxLength={1000}
                      disabled={restartDisabled}
                      onChange={(change) =>
                        setEditedTurnNote(
                          change.currentTarget.value.replace(/[\r\n]/gu, ""),
                        )
                      }
                    />
                  </label>
                  <p className="field-note">
                    {uiText("仅使用此次明确填写的临时要求，留空则不附加。")}
                  </p>
                </details>
              ) : null}
              <p>
                {uiText(
                  "保存修改会永久删除这条原消息及之后的故事、模型对话和产物，并撤销从这条消息起的世界改动。此前的历史会保留。",
                )}
              </p>
              {requiresFreshContext ? (
                <p>
                  {uiText(
                    freshContextDisabled
                      ? "这次修改需要开启新对话。请先配置模型，再保存修改。"
                      : toolProtocolChanged
                        ? "游玩工具已升级。可以保留原文或改写，保存后将用全新上下文继续。"
                        : "此上下文来自备份；修改后须以本机选择开启全新上下文。",
                  )}
                </p>
              ) : null}
              <details className="history-player-edit-options">
                <summary>{uiText("修改后如何继续")}</summary>
                <fieldset className="history-player-edit-continuation">
                  <legend className="visually-hidden">
                    {uiText("修改后如何继续")}
                  </legend>
                  <label>
                    <input
                      type="radio"
                      name={`revision-continuation-${chainId}-${event.id}`}
                      value="auto"
                      checked={revisionContinuation === "auto"}
                      disabled={restartDisabled}
                      onChange={() => setRevisionContinuation("auto")}
                    />
                    <span>
                      <strong>{uiText("自动选择")}</strong>
                      <small>
                        {uiText("优先接着原对话；无法续传时开启新对话。")}
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`revision-continuation-${chainId}-${event.id}`}
                      value="continue_context"
                      checked={revisionContinuation === "continue_context"}
                      disabled={restartDisabled || requiresFreshContext}
                      onChange={() =>
                        setRevisionContinuation("continue_context")
                      }
                    />
                    <span>
                      <strong>{uiText("接着原对话继续")}</strong>
                      <small>
                        {uiText("保留修改点以前的模型对话和原生续传。")}
                      </small>
                    </span>
                  </label>
                  <label>
                    <input
                      type="radio"
                      name={`revision-continuation-${chainId}-${event.id}`}
                      value="fresh_context"
                      checked={revisionContinuation === "fresh_context"}
                      disabled={restartDisabled || freshContextDisabled}
                      onChange={() => setRevisionContinuation("fresh_context")}
                    />
                    <span>
                      <strong>{uiText("用新对话继续")}</strong>
                      <small>
                        {uiText("修改稿会成为新对话的第一条玩家消息。")}
                      </small>
                    </span>
                  </label>
                </fieldset>
              </details>
              <div className="button-row">
                <button
                  type="button"
                  disabled={
                    restartDisabled ||
                    (editedText.trim().length === 0 &&
                      editedAction.intent !== "observe") ||
                    (freshContextDisabled &&
                      (requiresFreshContext ||
                        revisionContinuation === "fresh_context"))
                  }
                  onClick={() =>
                    onEditPlayer(
                      chainId,
                      event.id,
                      editedText,
                      revisionContinuation,
                      freshContextDisabled ? "" : editedTurnNote,
                      event.action === undefined &&
                        isDefaultPlayerAction(editedAction)
                        ? undefined
                        : playerActionInput(editedAction),
                    )
                  }
                >
                  {freshContextDisabled && !requiresFreshContext
                    ? uiText("保存修改")
                    : revisionContinuation === "fresh_context"
                      ? uiText("保存修改并用新对话继续")
                      : uiText("保存修改并继续")}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={restartDisabled}
                  onClick={() => setEditedText(null)}
                >
                  {uiText("取消")}
                </button>
              </div>
            </div>
          )}
        </article>
      </li>
    );

  if (event.kind === "assistant") {
    const responseKind = assistantResponseKind(event);
    const responseClass =
      responseKind === "tool_step" ? "tool-step" : responseKind;
    const committedHead = event.committedHead;
    const hasHeading = showTechnicalInfo || event.status === "interrupted";
    const marginActions = !hasHeading && committedHead !== undefined;
    const actions =
      committedHead === undefined ? null : (
        <TimelineMessageMenu
          label={uiText("主持消息操作")}
          className={marginActions ? styles.narratorMarginActions : undefined}
          triggerRef={availableActionsTriggerRef}
        >
          {responseKind === "narrative" && event.text.length > 0 ? (
            <>
              <StorySourceCopy text={event.text} />
              <StoryIllustrateMenuItem
                messageId={storyNarrativeMessageId(committedHead)}
              />
            </>
          ) : null}
          <button
            type="button"
            disabled={restartDisabled}
            data-close-message-menu
            onClick={() => onRestartFrom(committedHead)}
          >
            {uiText("创建分叉")}
          </button>
          {onRegenerateNarrative !== undefined || onReplay !== undefined ? (
            <RegenerationActions
              restartDisabled={restartDisabled}
              freshContextDisabled={freshContextDisabled}
              onReplay={
                onReplay !== undefined && isReplayableNarrative(event)
                  ? () => onReplay(event, availableActionsTriggerRef.current)
                  : undefined
              }
              onRegenerateNarrative={onRegenerateNarrative}
            />
          ) : null}
        </TimelineMessageMenu>
      );
    return (
      <li
        className={`call-chain-assistant is-${event.status} is-${responseClass}`}
        data-timeline-item={timelineItem}
      >
        <article
          className={
            marginActions ? styles.narratorWithMarginActions : undefined
          }
        >
          {hasHeading ? (
            <header>
              {showTechnicalInfo ? (
                <>
                  <strong>
                    {event.status === "streaming"
                      ? uiText("模型响应中")
                      : responseKind === "tool_step"
                        ? uiText("模型工具步骤")
                        : responseKind === "empty" &&
                            event.status !== "interrupted"
                          ? uiText("空模型响应")
                          : uiText("AI 响应")}
                  </strong>
                  <span>{callChainAssistantStatusLabel(event)}</span>
                </>
              ) : (
                <strong>{uiText("中断片段")}</strong>
              )}
              {actions}
            </header>
          ) : (
            actions
          )}
          {responseKind === "tool_step" && event.text.length > 0 ? (
            <details className="call-chain-tool-step-text">
              <summary>{uiText("查看工具步骤文本（未进入故事）")}</summary>
              <p>{event.text}</p>
            </details>
          ) : event.text.length > 0 ? (
            <StoryWithImages
              messageId={
                responseKind === "narrative" && event.status === "completed"
                  ? storyNarrativeMessageId(committedHead)
                  : undefined
              }
              text={event.text}
              textFormat={event.textFormat}
              skin={skin}
              avatars={avatars}
              streaming={event.status === "streaming"}
              incomplete={event.status === "interrupted"}
            />
          ) : (
            <p>
              {event.status === "streaming"
                ? uiText("正在接收模型输出…")
                : responseKind === "tool_step"
                  ? uiText("（本次响应只调用了工具）")
                  : uiText("（本次响应没有文本）")}
            </p>
          )}
          {event.committedHead !== undefined ? (
            <ArtifactExtensionMount
              mount="story"
              reply={{ chainId, eventId: event.id }}
            />
          ) : null}
          {event.status === "interrupted" ? (
            <small>{uiText("回复在这里中断。")}</small>
          ) : responseKind === "pending" ? (
            <small>{uiText("待定输出；响应完成前不会进入故事")}</small>
          ) : null}
          {showTechnicalInfo &&
          event.checkpoint === true &&
          event.status === "completed" &&
          responseKind === "narrative" ? (
            <small className="play-checkpoint-marker">{uiText("检查点")}</small>
          ) : null}
        </article>
      </li>
    );
  }

  if (event.kind === "tool_call") return null;
  if (event.kind === "tool_result")
    return event.resolution === undefined ? null : (
      <li className="call-chain-resolution" data-timeline-item={timelineItem}>
        <ResolutionCard receipt={event.resolution} />
      </li>
    );

  if (event.kind === "followup") {
    const full = detail?.kind === "followup" ? detail : null;
    return (
      <li
        className={`call-chain-followup ${event.failed ? "is-error" : "is-ok"}`}
      >
        <details
          onToggle={(change) => change.currentTarget.open && void loadDetail()}
        >
          <summary>
            <strong>
              {uiText("后置请求 · {name}", { name: event.displayName })}
            </strong>
            <span>
              {event.failed
                ? uiText("未完成")
                : uiText("{count} 项产物", { count: event.toolCallCount })}
            </span>
          </summary>
          {detailPending ? <p>{uiText("正在加载…")}</p> : null}
          <SyncNotice
            failed={detailFailed}
            reason={detailError}
            onRead={() => detailTarget.recover()}
          />
          {full?.failure === undefined ? null : <p>{full.failure}</p>}
          <ModelRetryStatus
            retries={full?.retries ?? event.retries}
            active={event.status === "streaming"}
          />
        </details>
      </li>
    );
  }

  if (event.kind === "cancellation")
    return (
      <li
        className="call-chain-cancellation"
        data-timeline-item={timelineItem}
        role="status"
      >
        <strong>{uiText("生成已取消")}</strong>
        <p>
          {uiText(
            "本轮生成已停止；已提交的玩家原文保留，未完成的模型输出不会进入故事。",
          )}
        </p>
      </li>
    );

  return (
    <li
      className="call-chain-failure"
      data-timeline-item={timelineItem}
      role="alert"
    >
      <PlayFailureNotice
        failureKind={event.failureKind}
        canRetry={failureRecovery?.canRetry ?? false}
        message={event.message}
        recovery={failureRecovery}
      />
    </li>
  );
}

export function Transcript({
  messages,
  skin = defaultStorySkin,
  client,
  worldId,
  restartDisabled = false,
  onRestartFrom,
}: {
  messages: readonly (WorldMessage & {
    pending: boolean;
    action?: V1PlayerActionIdentity | undefined;
    textFormat?: V1NarrativeTextFormat | undefined;
  })[];
  skin?: StorySkin;
  client?: WorldPageClient;
  worldId?: string;
  restartDisabled?: boolean;
  onRestartFrom?: (head: string) => void;
}): React.JSX.Element {
  const avatars = useStoryAvatars(
    client,
    worldId,
    skin === "bubbles" &&
      messages.some((message) => message.textFormat === dialogueTextFormat),
  );
  return (
    <StoryImageProvider
      client={client}
      worldId={worldId}
      revision={
        messages.at(-1)?.messageId ?? messages.at(-1)?.head ?? "genesis"
      }
    >
      <ol className={`narrative-list ${styles.transcript}`}>
        {messages.map((message, index) => (
          <li
            key={message.messageId ?? `${index}-${message.role}`}
            className={`${message.role}-message ${message.pending ? "pending-message" : ""}`}
            data-player-arrangement={
              message.role === "player"
                ? playerStoryArrangement(message.action, message.textFormat)
                : undefined
            }
          >
            <article>
              <header
                className={
                  message.role === "player" ? styles.playerHeading : undefined
                }
              >
                <strong>
                  {message.role === "player"
                    ? playerStoryLabel(message.action, uiText("你"))
                    : uiText("主持")}
                </strong>
                {message.pending ? <span>{uiText("未结算")}</span> : null}
                {(message.role === "narrator" && !message.pending) ||
                (message.head !== undefined && onRestartFrom !== undefined) ? (
                  <TimelineMessageMenu
                    label={
                      message.role === "player"
                        ? uiText("玩家消息操作")
                        : uiText("主持消息操作")
                    }
                  >
                    {message.role === "narrator" && !message.pending ? (
                      <>
                        <StorySourceCopy text={message.exactText} />
                        <StoryIllustrateMenuItem
                          messageId={message.messageId}
                        />
                      </>
                    ) : null}
                    {message.head === undefined ||
                    onRestartFrom === undefined ? null : (
                      <button
                        type="button"
                        disabled={restartDisabled}
                        data-close-message-menu
                        onClick={() => onRestartFrom(message.head!)}
                      >
                        {uiText("创建分叉")}
                      </button>
                    )}
                  </TimelineMessageMenu>
                ) : null}
              </header>
              {message.role === "narrator" ? (
                <StoryWithImages
                  messageId={message.pending ? undefined : message.messageId}
                  text={message.exactText}
                  textFormat={message.textFormat}
                  skin={skin}
                  avatars={avatars}
                  incomplete={message.pending}
                />
              ) : (
                <PlayerStoryInput
                  text={message.exactText}
                  action={message.action}
                  textFormat={message.textFormat}
                  skin={skin}
                  avatars={avatars}
                />
              )}
            </article>
          </li>
        ))}
      </ol>
    </StoryImageProvider>
  );
}

function callChainAssistantStatusLabel(
  event: Extract<V1PlayTimelineEventSummary, { kind: "assistant" }>,
): string {
  if (event.acceptedPartial) return uiText("玩家已采用正文");
  if (event.status === "streaming") return uiText("接收中");
  if (event.status === "interrupted") return uiText("中断片段");
  return uiText("已完成");
}
