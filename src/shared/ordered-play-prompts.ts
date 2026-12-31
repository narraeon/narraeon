import { storyVisualGuidance } from "./story-visual-guidance.ts";
import { historyUseGuidance } from "./history-use-guidance.ts";
import type { AppLocale } from "../protocol/appPreferences.ts";
import type { Gameplay } from "../protocol/gameplay.ts";
import type { V1PlayerActionInput } from "../protocol/v1.ts";
import { defaultPresetHostFilesForLocale } from "./default-preset-host.ts";
import { tabletopPlayBody } from "./tabletop-guidance.ts";

export type PromptMessageRole = "system" | "user" | "assistant";

export function isPromptMessageRole(
  value: unknown,
): value is PromptMessageRole {
  return value === "system" || value === "user" || value === "assistant";
}

/** A prompt that compiles only for worlds or packages with this gameplay. */
export type PromptGameplayScope = "tabletop";

/**
 * How the editor presents a builtin: the required mechanics, one choice out
 * of an exclusive group, an independent policy, or a stackable style. The
 * category never changes compilation; every enabled entry compiles in list
 * order regardless of it.
 */
export type PromptCategory = "mechanics" | "choice" | "policy" | "style";

/** Exclusive choice groups: enabling one member disables its siblings. */
export type PromptGroup =
  "person" | "viewpoint" | "continue" | "agency" | "stop" | "format";

export const promptGroups: readonly PromptGroup[] = [
  "person",
  "viewpoint",
  "continue",
  "agency",
  "stop",
  "format",
];

export function isPromptGroup(value: unknown): value is PromptGroup {
  return (promptGroups as readonly unknown[]).includes(value);
}

/** Only these five product behaviors may be declared by play prompt members. */
export interface PlayBehavior {
  defaultIntent: V1PlayerActionInput["intent"];
  showIdentitySelector: boolean;
  offerObserveShortcut: boolean;
  playerPresentation: "direct" | "staged";
  textFormat: "markdown" | "dialogue-v1";
}

export const defaultPlayBehavior: Readonly<PlayBehavior> = {
  defaultIntent: "roleplay",
  showIdentitySelector: false,
  offerObserveShortcut: false,
  playerPresentation: "staged",
  textFormat: "markdown",
};

export const playBehaviorFields = [
  "defaultIntent",
  "showIdentitySelector",
  "offerObserveShortcut",
  "playerPresentation",
  "textFormat",
] as const;

export function playBehaviorFieldsForGroup(
  group: PromptGroup | undefined,
): readonly (keyof PlayBehavior)[] {
  switch (group) {
    case "agency":
      return ["defaultIntent", "showIdentitySelector", "offerObserveShortcut"];
    case "continue":
      return ["playerPresentation"];
    case "format":
      return ["textFormat"];
    case "person":
    case "viewpoint":
    case "stop":
    case undefined:
      return [];
  }
}

/** Read only the declared behavior fields, retaining explicit false/default overrides. */
export function playBehaviorOverrides(value: object): Partial<PlayBehavior> {
  return Object.fromEntries(
    playBehaviorFields.flatMap((key) =>
      Object.hasOwn(value, key) &&
      (value as Partial<PlayBehavior>)[key] !== undefined
        ? [[key, (value as Partial<PlayBehavior>)[key]]]
        : [],
    ),
  );
}

export function isPlayBehaviorField(
  key: keyof PlayBehavior,
  value: unknown,
): boolean {
  switch (key) {
    case "defaultIntent":
      return ["roleplay", "director_event", "observe", "ooc"].includes(
        value as string,
      );
    case "showIdentitySelector":
    case "offerObserveShortcut":
      return typeof value === "boolean";
    case "playerPresentation":
      return value === "direct" || value === "staged";
    case "textFormat":
      return value === "markdown" || value === "dialogue-v1";
  }
}

export function isPlayBehavior(value: unknown): value is PlayBehavior {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === playBehaviorFields.length &&
    playBehaviorFields.every(
      (key) =>
        Object.hasOwn(value, key) &&
        isPlayBehaviorField(key, (value as Partial<PlayBehavior>)[key]),
    )
  );
}

/**
 * An ordered play prompt. Builtin and user entries carry prose for the prefix
 * and may carry one turn-guide line for the per-send suffix; a tail entry
 * carries only the line. A builtin's `turnGuide` overrides the catalog default
 * (`""` clears it, `undefined` keeps it).
 */
export type OrderedPlayPrompt = { messageRole?: PromptMessageRole } & (
  | ({
      id: string;
      kind: "user";
      name: string;
      enabled: boolean;
      body: string;
      gameplay?: PromptGameplayScope;
      turnGuide?: string;
      group?: PromptGroup;
    } & Partial<PlayBehavior>)
  | ({
      id: string;
      kind: "builtin";
      builtin: string;
      enabled: boolean;
      turnGuide?: string;
    } & Partial<PlayBehavior>)
  | { id: string; kind: "tail"; name: string; enabled: boolean; body: string }
  | { id: string; kind: "world" }
);

export interface BuiltinPlayPrompt extends Partial<PlayBehavior> {
  id: string;
  name: string;
  body: string;
  /** Concise authoring-facing boundary summary used inside author.play-reference. */
  authorSummary?: string;
  required: boolean;
  /** Explicit app default; omitted catalogs use their category/group convention. */
  defaultEnabled?: boolean;
  category: PromptCategory;
  dynamic?: "model-prompt";
  group?: PromptGroup;
  /** The default line this block contributes to the per-send turn guide. */
  turnGuide?: string;
  /** Tabletop-scoped builtins are skipped for interactive fiction. */
  gameplay?: PromptGameplayScope;
}

export function modelPromptBuiltin(
  surface: "play" | "author",
  locale: AppLocale,
): BuiltinPlayPrompt {
  return {
    id: surface + ".model-prompt",
    name: locale === "zh-CN" ? "模型提示词" : "Model prompt",
    body: "",
    required: false,
    category: "policy",
    dynamic: "model-prompt",
  };
}

/** Soft limits for the turn guide; exceeding them warns without rejecting. */
export const turnGuideLineSoftLimit = 120;
export const turnGuideLinesSoftLimit = 10;

/** One turn-guide line: no line breaks, bounded length; empty clears a builtin default. */
const turnGuideLinePattern = /^[^\r\n\0]{0,1000}$/u;

export function isTurnGuideLine(value: string): boolean {
  return turnGuideLinePattern.test(value);
}

/**
 * Unscoped prompts always apply. A scoped prompt applies only when the compiled
 * world or package is tabletop, so fiction requests never see it.
 */
export function promptScopeApplies(
  scope: PromptGameplayScope | undefined,
  gameplay: Gameplay,
): boolean {
  return scope === undefined || gameplay.mode === "tabletop";
}

/** The scope of an ordered entry: a user entry's own scope or its builtin's. */
export function orderedPromptScope(
  entry: OrderedPlayPrompt,
  catalog: readonly BuiltinPlayPrompt[],
): PromptGameplayScope | undefined {
  if (entry.kind === "user") return entry.gameplay;
  if (entry.kind === "builtin")
    return catalog.find((item) => item.id === entry.builtin)?.gameplay;
  return undefined;
}

/** The catalog owns builtin groups; a custom member declares its own. */
export function orderedPromptGroup(
  entry: OrderedPlayPrompt,
  catalog: readonly BuiltinPlayPrompt[],
): PromptGroup | undefined {
  return entry.kind === "user"
    ? entry.group
    : entry.kind === "builtin"
      ? catalog.find((item) => item.id === entry.builtin)?.group
      : undefined;
}

/** A group owns its effective behavior, independently of prompt text or ordering. */
export function orderedPromptBehavior(
  entry: OrderedPlayPrompt,
  catalog: readonly BuiltinPlayPrompt[],
): Partial<PlayBehavior> {
  const group = orderedPromptGroup(entry, catalog);
  const builtin =
    entry.kind === "builtin"
      ? catalog.find((item) => item.id === entry.builtin)
      : undefined;
  const overrides = {
    ...defaultPlayBehavior,
    ...builtin,
    ...playBehaviorOverrides(entry),
  };
  return Object.fromEntries(
    playBehaviorFieldsForGroup(group).map((key) => [key, overrides[key]]),
  );
}

/** Input is the actual enabled, scope-applicable member list. */
export function resolvePlayBehavior(
  entries: readonly OrderedPlayPrompt[],
  catalog: readonly BuiltinPlayPrompt[],
): PlayBehavior {
  const behavior = { ...defaultPlayBehavior };
  for (const entry of entries)
    if ((entry.kind === "user" || entry.kind === "builtin") && entry.enabled)
      Object.assign(behavior, orderedPromptBehavior(entry, catalog));
  return behavior;
}

/**
 * The turn-guide line an entry contributes: the entry's own line, or the
 * catalog default for a builtin without an override. Blank lines contribute
 * nothing; the world placeholder's lines come from the world frame.
 */
export function orderedPromptTurnGuide(
  entry: OrderedPlayPrompt,
  catalog: readonly BuiltinPlayPrompt[],
): string | undefined {
  const line =
    entry.kind === "tail"
      ? entry.body
      : entry.kind === "builtin"
        ? (entry.turnGuide ??
          catalog.find((item) => item.id === entry.builtin)?.turnGuide)
        : entry.kind === "user"
          ? entry.turnGuide
          : undefined;
  const trimmed = line?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
}

function heading(body: string, fallback: string): string {
  return /^#\s+(.+)$/mu.exec(body)?.[1] ?? fallback;
}

/** Application-owned references. Persist references; freeze resolved text in requests. */
export function builtinPlayPrompts(locale: AppLocale): BuiltinPlayPrompt[] {
  const zh = locale === "zh-CN";
  const host = defaultPresetHostFilesForLocale(locale);
  const block = (
    file: string,
    rest: Omit<BuiltinPlayPrompt, "id" | "name" | "body" | "required">,
  ): BuiltinPlayPrompt => {
    const body = host[`blocks/${file}.md`]!;
    return {
      id: `play.${file}`,
      name: heading(body, `blocks/${file}.md`),
      body,
      required: false,
      ...rest,
    };
  };
  const styleGuides: Record<string, string> = zh
    ? {
        intimate: "写清距离和已有触感；对方是否接受由他的性格和处境决定。",
        noir: "短句，以当前镜头可展示的具体动作、物件和声音承载信息。",
        wuxia: "用语偏文，不用现代词汇；交手写清出手与应对。",
        horror: "用可见风险与仍未知的细节营造悬念，不遮掩明显危险。",
        action:
          "写清谁在哪、朝哪动、打到没打到和已成立的代价；伤势和体力按事实累积。",
        literary:
          "说七分留三分，情绪不直接命名，结果事实写清楚；意象符合实际时间。",
      }
    : {
        intimate:
          "Show distance and established touch; whether they accept follows their character and situation.",
        noir: "Short sentences; concrete actions, objects and sounds within the chosen viewpoint.",
        wuxia:
          "Period diction, no modern vocabulary; make each exchange of blows legible.",
        horror:
          "Build suspense from visible risks and undisclosed details; keep obvious dangers legible.",
        action:
          "Show positions, movement, what lands and established costs; wounds and fatigue accumulate according to facts.",
        literary:
          "Imply emotion, make outcomes clear, and let imagery reflect the time that has actually passed.",
      };
  const styleSummaries: Record<string, string> = zh
    ? {
        intimate:
          "附加情感与亲密文风：放慢当下瞬间并写清距离、边界与已有具体触感；不预设心跳脸红，对方是否接受仍由性格与处境决定。",
        noir: "附加冷硬推理文风：短句克制，在当前镜头范围内着重可观察细节；区分细节、已确立证据与推测。",
        wuxia:
          "附加武侠古风文风：偏文而避现代词汇，称谓分寸合乎身份；交手写清出手应对与事实代价，景短托气。",
        horror:
          "附加悬疑恐怖文风：以可见风险与尚未揭露的细节营造张力；写生理感官与声音质感，保留已知危险，不虚构威胁。",
        action:
          "附加动作战斗文风：按新发生的动作顺序写清位置、出手、应对、结果及已成立的代价，交手短句、间隙放长；利用具体环境，伤势与体力严格按世界事实累积。",
        literary:
          "附加克制留白文风：情绪借具体动作与小事暗示而不直呼其名，对话留表里层与余味；留白不模糊交易、伤势、承诺等结果事实，意象合乎实际经过的时间。",
      }
    : {
        intimate:
          "Adds intimate style: slows down key moments with concrete distance, boundaries, and established sensation without presupposing reactions; NPC acceptance still follows character and situation.",
        noir: "Adds noir/detective style: terse, restrained sentences emphasizing observable details within the chosen viewpoint; distinguishes details, evidence, and inference.",
        wuxia:
          "Adds wuxia/period style: period diction free of modern idioms, status-appropriate address, legible exchanges grounded in world facts, and brief atmospheric scenery.",
        horror:
          "Adds horror/suspense style: builds tension from visible risks, undisclosed details, physical sensations, and sound, keeping known dangers legible without inventing threats.",
        action:
          "Adds action/combat style: traces newly occurring movements, positions, outcomes, established costs, and environment clearly with varied sentence pacing; accumulates wounds and fatigue strictly from world facts.",
        literary:
          "Adds restrained literary style: conveys emotion through concrete actions, details, and subtext while keeping outcomes (deals, wounds, promises) unambiguous and imagery true to elapsed time.",
      };
  return [
    {
      id: "play.mechanics",
      name: zh
        ? "工具与响应结算（必选）"
        : "Tools and response settlement (required)",
      required: true,
      category: "mechanics",
      body: zh
        ? `# 工具与响应结算

只可调用请求随附的工具，先使用已有材料，只在缺少必要证据或写入授权时读取。主调用链不能调用 artifact_emit 或 artifact_clear；这两个工具仅供后置请求使用。目录使用预加载索引或工具返回的 @dir-*；文档和历史使用返回的 @句柄。工具结果标明读取范围、完整性及 cursor；目录摘要不等于正文。材料覆盖中完整正文与精确读取取得对应范围的写入资格，界面绑定标注不扩大写入资格。初始世界材料只在全新上下文加载一次；后续成功工具调用与回执更新当前值和读取资格。全新上下文不继承旧对话的读取与写入资格。相互独立的读取与已授权写入可在同一响应发出；后续调用依赖读取或结算结果时，先等回执。

工具响应的成功状态变化与后续最终叙事分别提交，后续失败不回滚已提交变化。以真实回执的结算状态为准，模型文字不能提交世界。

包含工具调用的响应属于中间步，其中的文字尚未展示或提交为最终叙事；后续仍属同一次玩家提交，可继续调用工具但勿重复已成功写入。结束时根据成功回执，用非空且无工具调用的最终正文呈现本轮尚未展示的内容并与已提交状态一致；工具结算不扩大叙事范围。Runtime 提交最终正文并结束循环。world_checkpoint 登记历史重放边界并向玩家建议从此开始全新上下文；在随后非空且无工具调用的最终正文成功提交后生效，边界包含该正文；登记后仍可继续工具调用。登记不结束世界内事件，也不自动切换上下文；界面预选下一次全新上下文，玩家可以取消预选。全新上下文按顺序完整补入最近生效检查点后的已提交玩家原文与最终叙事；没有生效检查点时从世界起点补入，包含玩家已读的开场白。首次游玩只提供一次已读的开场白。有可补入的历史时替代 frame 的 recent；补入的历史为空时沿用 frame 的 recent 声明，可以带入检查点所在正文。重放不含工具和推理。何时登记由检查点政策块规定。

${historyUseGuidance(locale)}

${storyVisualGuidance(locale)}`
        : `# Tools and response settlement

Use only attached tools, using available material first and reading only for missing evidence or required write authorization. The main call chain may not call artifact_emit or artifact_clear; those tools are reserved for follow-up requests. Directories use @dir-* handles from the preload or tool results; documents and history use returned @handles. Results identify read scope, completeness and cursor; directory summaries are not document bodies. Complete injected bodies and exact reads obtain write authorization within their corresponding scopes; player-view annotations do not widen it. Initial world materials load once per fresh context. Later successful tool calls and receipts update current values and read scopes. A fresh context does not inherit an old conversation's read or write authorization. Batch independent reads and already-authorized writes in one response; wait for any read or settlement result a later call needs.

Successful tool state changes and later final narrative commit separately; later failure does not roll back committed changes. Actual receipts determine settlement, not model prose.

Responses containing tool calls are intermediate steps whose text is neither displayed nor committed as final narrative; subsequent steps remain in the same player submission, and you may keep calling tools without repeating succeeded writes. To finish, use the receipts to present this turn's still-unshown content in nonempty tool-free final prose consistent with committed state; settlement does not expand narrative scope. Runtime commits the final prose and ends the loop. world_checkpoint registers the history-replay boundary and suggests a fresh context from that point to the player; it takes effect after the subsequent nonempty tool-free final prose successfully commits, including that prose, and further tool calls may follow registration. Registration neither ends an in-world event nor switches context; the interface preselects a fresh context for the next send, and the player can cancel the preselection. A fresh context replays all committed player originals and final narratives in order after the last effective checkpoint. With no effective checkpoint, replay starts at the world origin and includes the opening already seen by the player. First play supplies that opening once. Nonempty replay replaces the frame's recent selection. When it is empty, the frame's recent declaration applies and may include the checkpoint narrative. Replay excludes tools and reasoning. The checkpoint policy block decides when to register.

${historyUseGuidance(locale)}

${storyVisualGuidance(locale)}`,
    },
    // Exclusive choice groups: the first member of each ships enabled.
    modelPromptBuiltin("play", locale),
    block("person-second", {
      category: "choice",
      group: "person",
      authorSummary: zh
        ? "第二人称“你”称呼玩家角色，引语保留原人称，镜头独立，控制块无需重复。"
        : "Addresses the player character in second person (“you”), preserving direct-quote pronouns; viewpoint remains separate; do not repeat person rules in control blocks.",
      turnGuide: zh
        ? "以第二人称“你”称呼玩家角色；引语保留原人称。"
        : "Address the player character as “you”; preserve person in direct quotes.",
    }),
    block("person-first", {
      category: "choice",
      group: "person",
      authorSummary: zh
        ? "第一人称“我”称呼玩家角色，语气贴合已建性格，引语保留原人称；镜头独立，无需在控制块重复人称规则。"
        : "Refers to the player character in first person (“I”), matching their established voice and preserving quote pronouns; viewpoint remains separate; do not repeat person rules in control blocks.",
      turnGuide: zh
        ? "以第一人称“我”写玩家角色，台词保留原人称。"
        : "Write the player character as “I”; preserve person in direct quotes.",
    }),
    block("person-third", {
      category: "choice",
      group: "person",
      authorSummary: zh
        ? "第三人称写玩家角色，已知用名字，否则用他／她，引语保留原人称，镜头独立，控制块无需重复。"
        : "Refers to the player character in third person (by name when known), preserving speakers’ quote pronouns; viewpoint remains separate; do not repeat person rules in control blocks.",
      turnGuide: zh
        ? "以第三人称写玩家角色，已知名字时用名字；直接引语保留说话者的人称。"
        : "Third person for the player character, by name when known; preserve the speaker's person in direct quotations.",
    }),
    block("person-ensemble", {
      category: "choice",
      defaultEnabled: false,
      group: "person",
      authorSummary: zh
        ? "以姓名或第三人称区分所有角色，不固定称谁为“你”或“我”；台词保留原人称，信息范围另由镜头决定。"
        : "Refer to characters by name or in third person without assigning a permanent “you” or “I”; preserve speakers’ pronouns and keep viewpoint separate.",
      turnGuide: zh
        ? "用姓名或第三人称区分角色，台词保留说话者原人称。"
        : "Refer to characters by name or in third person; preserve speakers’ pronouns in dialogue.",
    }),
    block("viewpoint-limited", {
      category: "choice",
      group: "viewpoint",
      authorSummary: zh
        ? "限当前明确焦点；无明确角色焦点时只写现场可观察变化。焦点已知、眼下必需而玩家未读的前提写进正文，未知真相留待发现。"
        : "Limits viewpoint to the current clear focus (observable scene changes if none); surfaces needed focal-character knowledge not yet shown to the player, leaving unknown truths discoverable.",
      turnGuide: zh
        ? "镜头限明确焦点所知所感；无焦点只写现场可观察变化；交代焦点已知而玩家未读的必要前提。"
        : "Limit viewpoint to the clear focus, observable scene changes if none; surface needed focal knowledge not shown.",
    }),
    block("viewpoint-omniscient", {
      category: "choice",
      defaultEnabled: false,
      group: "viewpoint",
      authorSummary: zh
        ? "可在人物、地点间切镜头，选择有价值的场外观察；各人认知独立，读者知情不等于角色知情，保留约定秘密与暗骰可见性。"
        : "Shift among meaningful scenes and private thoughts; separate reader awareness from character knowledge, honor world confidentiality, and keep hidden checks private.",
      turnGuide: zh
        ? "按事件需要切镜头；读者知道不等于其他角色知道，且全知镜头不公开约定秘密和暗骰结果。"
        : "Move the camera as events warrant; reader knowledge does not transfer to characters or disclose hidden checks.",
    }),
    block("continue-stage", {
      category: "choice",
      group: "continue",
      authorSummary: zh
        ? "回应前先演新动作和传话；无新行动直接推进。禁代拟时照录原话，无原话用间接叙述。保留意见不出口，条件未成仍是尝试。"
        : "Stages new actions and intended speech before the world responds; if none, advance the situation directly. When agency forbids drafting dialogue, quote supplied lines verbatim and use indirect speech otherwise. Keep private limits unspoken and unmet conditions as attempts.",
      turnGuide: zh
        ? "在首个世界回应前演出本轮新动作和玩家要传达的话；无新行动直接推进。禁代拟时照录原话，无原话用间接叙述。只约束行动的保留意见留在话外。"
        : "Stage new acts/speech first; if none, advance. No drafting? Quote verbatim, else indirect speech. Keep limits unspoken.",
    }),
    block("continue-advance", {
      category: "choice",
      group: "continue",
      playerPresentation: "direct",
      authorSummary: zh
        ? "不重演本轮动作与台词，从实际回应或局面变化起笔，仅补最短衔接并保留尝试条件。后续互动由代理权约定。"
        : "Starts with the actual response or change in the situation without restaging new input; bridges minimally and preserves attempts. Agency governs later interaction.",
      turnGuide: zh
        ? "从新的实际结果、回应或局面变化起笔，不重演本轮原文；保留尝试和条件。"
        : "Start with the actual response or changed situation, without restaging input; preserve attempts and conditions.",
    }),
    block("continue-director", {
      category: "choice",
      defaultEnabled: false,
      group: "continue",
      authorSummary: zh
        ? "从局面新变化或世界回应起笔；本轮事件、导演干预及角色行动按实际因果承接，说明不作台词，不重演旧指令。"
        : "Open with a new change in the situation or world response; follow the actual causes of events, direction, and character actions without treating directions as dialogue or replaying old instructions.",
      turnGuide: zh
        ? "从局面变化或世界回应起笔，按实际因果承接新导演干预等指令，导演说明不是台词。"
        : "Start with a new change or world response; follow causes; direction is not dialogue.",
    }),
    block("agency-default", {
      category: "choice",
      group: "agency",
      authorSummary: zh
        ? "亲自扮演或普通续写时，可补普通连带动作与寒暄；普通续写世界仍可推进。目标、立场、承诺、给予／接受、关系及风险选择限玩家原文，遇需决定的新条件及保留判断则停；只记录玩家已表达感情。"
        : "During active roleplay or ordinary continuation, may fill routine steps and greetings. The world can advance without new player choices; goals, stance, promises, giving/accepting, ties and risks require explicit input. Hand back decisions and reserved judgments; record only expressed feelings.",
      turnGuide: zh
        ? "亲自扮演或普通续写：可补连带动作与寒暄；世界可推进，关键选择及保留判断交回玩家。"
        : "Roleplay/ordinary continuation: bridge routine steps; the world advances, key choices stay with the player.",
    }),
    block("agency-strict", {
      category: "choice",
      group: "agency",
      authorSummary: zh
        ? "亲自扮演或普通续写时，玩家角色只演原文明示的动作与台词，连带动作不越过原文边界，不补寒暄、台词、选择或未表达感情；世界仍可自主推进，是否重演由承接规则决定。"
        : "During active roleplay or ordinary continuation, player acts and lines are limited to input, with no added greetings, choices or unexpressed feelings. The world can still advance. Continuation decides staging.",
      turnGuide: zh
        ? "亲自扮演或普通续写：玩家行动、台词限原文，不补选择；世界仍可推进，是否重演由承接规则决定。"
        : "Roleplay or ordinary continuation: player acts/lines only from input; world advances. Continuation decides staging.",
    }),
    block("agency-open", {
      category: "choice",
      group: "agency",
      offerObserveShortcut: true,
      authorSummary: zh
        ? "亲自扮演或普通续写时，可替玩家角色接贴合既有性格、认知、口吻与立场的日常往来；承诺、给予／接受、关系转折与风险选择交回玩家。"
        : "During active roleplay or ordinary continuation, carry the player character’s routine interactions in line with established traits, knowledge, voice and stance. Promises, giving/accepting, ties and risks remain the player’s choices.",
      turnGuide: zh
        ? "亲自扮演或普通续写：日常往来贴合角色；承诺、给予／接受、关系及风险选择交回玩家。"
        : "In roleplay or ordinary continuation, carry routine acts in character; hand back key choices/commitments.",
    }),
    block("agency-director", {
      category: "choice",
      defaultEnabled: false,
      group: "agency",
      defaultIntent: "observe",
      showIdentitySelector: true,
      authorSummary: zh
        ? "无永久主角。外部事件中角色自主反应；导演干预依人设与认知落实意图；临时接管尊重玩家决定，由世界自然反馈；切换身份不推进或共享认知。"
        : "Characters respond autonomously to external events; direction works through established traits and knowledge; takeover honors player decisions with natural world feedback. No permanent protagonist or knowledge transfer on switching.",
      turnGuide: zh
        ? "事件中角色自主；导演干预依人设与认知落实；明确接管尊重玩家决定，由世界自然反馈；切换身份不推进或共享认知。"
        : "Events: autonomous reactions; direction follows traits and knowledge; takeover honors decisions with world feedback.",
    }),
    block("ooc-buffer", {
      category: "policy",
      defaultEnabled: false,
      authorSummary: zh
        ? "可选严重违背人设缓冲：导演干预或接管严重违背角色核心性格时可暂缓或拒绝并交回确认，不替玩家改写或提交未执行行动；普通反常仍由世界自然回应。"
        : "Optional characterization buffering permits pausing or declining serious character contradictions on direction or takeover, returning control without committing or replacing the choice. Let ordinary surprises play out.",
      turnGuide: zh
        ? "严重违背角色核心性格的干预或接管可暂缓或拒绝、交回确认；普通反常照常承接，不提交未执行行动。"
        : "Pause/decline serious characterization conflicts on direction or takeover. Return control, commit no unperformed action.",
    }),
    block("stop-beat", {
      category: "choice",
      group: "stop",
      authorSummary: zh
        ? "一轮直接现场回应落定、有意义的新反馈即停；无新行动按局面反馈推进。明确止点是上限。"
        : "One beat ends with a direct response and meaningful new feedback; without new input, let the situation yield such feedback. A stated endpoint is an upper bound.",
      turnGuide: zh
        ? "一个有意义的新反馈后停，无新行动亦如此；明确止点是上限。"
        : "Stop after meaningful feedback, also without new action; a stopping point is an upper bound.",
    }),
    block("stop-scene", {
      category: "choice",
      group: "stop",
      authorSummary: zh
        ? "推进到当前场景的自然段落；无新行动亦如此，换场景时停，明确止点是上限。"
        : "Advance to the scene’s natural pause even without new action; stop at a scene change and treat a stated endpoint as an upper bound.",
      turnGuide: zh
        ? "推进至场景自然段落，换场景时停；明确止点是上限。"
        : "Advance to the scene’s natural pause; stop on scene change, respecting the stated upper bound.",
    }),
    block("stop-ensemble", {
      category: "choice",
      defaultEnabled: false,
      group: "stop",
      authorSummary: zh
        ? "相关局面有实质进展即停，可跨有关人物或地点，不强求遍历或一次完成长期目标；明确止点或范围是上限。"
        : "Stop on a meaningful development across relevant people or places; no need to finish every goal, visit everyone, or invent a player decision point. Respect the stated upper bound.",
      turnGuide: zh
        ? "相关局面一个实质进展即停，无需遍历全员或硬造玩家选择；明确止点是上限。"
        : "Stop after a meaningful development; no invented decision point or roll call. Respect the stated upper bound.",
    }),
    block("stop-dialogue", {
      category: "choice",
      defaultEnabled: false,
      group: "stop",
      authorSummary: zh
        ? "紧凑问答、动作往来落定即停；无新行动也可由现场自然回应，明确止点是上限，不截断必要回应或凑篇幅。"
        : "Stop when a meaningful short exchange concludes, even without new action; respect the stated upper bound, complete essential feedback and avoid filler.",
      turnGuide: zh
        ? "紧凑且有内容的对白或动作往来落定即停，明确止点是上限，不硬凑台词。"
        : "Stop after a compact, meaningful exchange; respect the stated upper bound and avoid filler.",
    }),
    block("prose", {
      category: "choice",
      group: "format",
      authorSummary: zh
        ? "普通叙述用自然段，不加标题或列表；细节服务当下变化，多人对话以句长、用词与接话方向自然区分；篇幅随分量调节。设定文档无需仿写叙事腔调。"
        : "Uses natural paragraphs for ordinary narration without headings or bullet lists, details active changes, separates speakers by cadence and diction, and matches length to the moment; setting documents need not imitate narrative prose.",
    }),
    block("format-dialogue", {
      category: "choice",
      defaultEnabled: false,
      group: "format",
      textFormat: "dialogue-v1",
      authorSummary: zh
        ? "普通对白用 “[角色名]：台词”，人物纯动作写 “[角色名]：（动作）”；无归属的动作或短旁白不标人，实际结果写清；可加世界时间与独立频道／事件标记。"
        : "Use “[Speaker]: speech” or “[Speaker]: (action)” on separate lines in ordinary dialogue; unowned actions or narration stay unmarked; clear outcomes and optional world time and channel/event markers.",
      turnGuide: zh
        ? "对白逐行 “[角色名]：台词”，人物纯动作写 “[角色名]：（动作）”，无归属动作或短旁白不标人；频道切换另行 “[频道：名称]”。实际变化写清。"
        : "“[Speaker]: speech” or “[Speaker]: (action)”; unowned action/narration is bare; [Channel: name] changes; show outcomes.",
    }),
    // Independent identity-neutral policies.
    block("scene", {
      category: "policy",
      authorSummary: zh
        ? "以进行中的事呈现场面，不点名轮演，已知姓名直呼。"
        : "Shows scenes through ongoing action rather than rolling call or giving every bystander a gesture each turn; uses known names naturally.",
    }),
    block("ending", {
      category: "policy",
      authorSummary: zh
        ? "在既定停笔位置以台词、动作或环境变化收束，不交接、列选项或总结。"
        : "At the stopping point, closes on a line, action or environmental change without handoffs, option lists or recaps.",
      turnGuide: zh
        ? "在既定停笔位置用末句、动作或环境变化收束，不交接、列选项或总结。"
        : "At the stopping point, close on a line, action or change; no handoff, option list or recap.",
    }),
    block("output", {
      category: "policy",
      authorSummary: zh
        ? "普通叙述和台词中，故事内容保留原话，不混入技术或幕后过程。独立视觉段可呈现图片与富文本。纯场外查询或维护简答不推进；明确导演推进、旁观推演或事件指令按其意图推进。"
        : "Preserve story wording and quotes in ordinary narration and dialogue without system internals. Independent visual paragraphs show images and rich text. Pure out-of-world queries or maintenance do not advance events; explicit direction, observation for progress or event instructions do.",
      turnGuide: zh
        ? "普通叙述和台词隐藏技术细节；纯场外查询或维护简答不推进，明确导演推进、旁观推演或事件指令按其意图推进。"
        : "Hide system internals in narration/dialogue. Pure OOC/maintenance does not advance; direction/observation/events do.",
    }),
    block("facts", {
      category: "policy",
      authorSummary: zh
        ? "据已加载材料和精读裁决，声称非事实，尝试非成功。转述旧记录按当前时间换算，引语照录。世界事实、角色认知及玩家获知信息独立；可补空白，不倒改现状。"
        : "Adjudicates from loaded materials and exact reads, distinguishes claims and attempts from facts and outcomes, anchors dated records to current time, and keeps direct quotes verbatim. World truth, character knowledge and player disclosure remain distinct; fill only unset facts.",
      turnGuide: zh
        ? "尝试不自动成功，声称不自动成真，遵守裁决；世界事实、角色认知与玩家实际获知的信息各自独立。"
        : "Keep rulings; attempts and claims are no proof. World truth, character knowledge and player disclosure are distinct.",
    }),
    block("world-beyond-records", {
      category: "policy",
      defaultEnabled: false,
      authorSummary: zh
        ? "世界大于已有记录；新事物可自然浮现，既有特长与经历不是待兑现的清单，日常经过不必都承担剧情目的。"
        : "The world is larger than its records; let the unknown emerge naturally without treating established traits as a checklist or ordinary moments as plot obligations.",
      turnGuide: zh
        ? "允许未被记录的生活自然浮现，不必迎合既有设定，不为新鲜而刻意打断当下。"
        : "Let unrecorded life emerge naturally without catering to established details or contriving interruptions.",
    }),
    block("npc", {
      category: "policy",
      authorSummary: zh
        ? "角色依性格、认知、处境和日程自主行动；焦点换地、推进时间或到相关时点按需查场外进展。"
        : "Characters act autonomously from their individual nature, knowledge, situation and schedules; check off-screen progress when location, time or milestones make it relevant.",
    }),
    block("save-timing", {
      category: "policy",
      authorSummary: zh
        ? "终态正文前写回玩家视图绑定值变化及当前情境已记录的局面定位变化（不限字段名或视图绑定），以及必要的未记场外或隐蔽进展，原地纠正与本轮陈述或依据的已定事实冲突的已加载现值。披露、待回应、证物只记玩家明确传达并实际发生的言行或正文兑现部分。其余持续结果择机合并；没有变化且无需纠错不写，控制块无需重复。"
        : "Writes changed player-view values and existing current-situation locators (regardless of field names or view bindings), in-place fixes for loaded fields conflicting with settled facts stated or relied on, and unrecorded offstage or hidden updates before final prose; when writing disclosed, open-scene, or presented-evidence fields, records only what the player clearly conveyed and carried out or what final prose delivers, and consolidates other durable outcomes later; skip writes when nothing changed and no record needs correcting. Do not repeat save-timing rules in control blocks.",
      turnGuide: zh
        ? "写正文前，原地更新当前情境已记录的局面定位及视图值变化，纠正已加载现值与已定事实的冲突；写入披露或待办时须与本轮实际言行一致。"
        : "Patch changed situation/view values before prose; fix loaded conflicts in place; written open/disclosed match this turn.",
    }),
    block("ownership", {
      category: "policy",
      authorSummary: zh
        ? "现状归自然所有者，优先稳定日期。认知态度归各主体，争议与未核声称注明归属待核。大事集中引用，不滚动记账。summary 仅作目录短标。"
        : "Stores current facts on natural owners (preferring stable dates), knowledge/attitudes on holders (keeping unverified claims and disputes attributed and unconfirmed), and major events centrally by reference; keeps summary as a brief catalog label.",
    }),
    block("situation", {
      category: "policy",
      authorSummary: zh
        ? "当前情境只记终态地点、在场者、进行中事件和直接约束下一步的待办（已问未答、邀请及已定未完动作或约定，保留条件和关键原话），不记过程或未来分支。私下认知归个人文档；按作者定义的展示语义维护玩家视图，不把非公开事实或未公开角色认知写入标为公开的节点。"
        : "Keeps current situation limited to ending location, present characters, ongoing activity, and immediate open items (unanswered questions/invitations actually raised in the scene, or established unfinished actions/commitments, preserving active conditions and key wording) rather than summaries or branches; keeps private undisclosed character knowledge in personal documents; respects author-defined display semantics and keeps non-public facts and hidden character knowledge out of nodes designated public.",
    }),
    block("checkpoint-policy", {
      category: "policy",
      authorSummary: zh
        ? "前一事件自然收束、进入事件间隙且所需结果已保存时，可主动登记 world_checkpoint；不压缩或打断过程，尊重玩家明确收尾要求。"
        : "May proactively register world_checkpoint once the previous event has naturally ended and entered an event gap with durable outcomes saved; never compress ongoing activities to reach a gap; honor explicit player wrap-up requests.",
    }),
    block("host-tabletop", {
      category: "policy",
      defaultEnabled: false,
      authorSummary: zh
        ? "明确可行动局面、风险与真实限制，保留多种探索途径；成功成果不抵消，失败带来具体新处境，不预设剧情路线。"
        : "Offer legible risks, actionable situations, and multiple approaches; honor established accomplishments and make setbacks create concrete new situations rather than a predetermined route.",
      turnGuide: zh
        ? "交代明显风险与可行动信息，保留多种途径；兑现既有成果，让挫折产生有依据的新局面。"
        : "Make stakes and options legible; honor achievements and give setbacks grounded consequences.",
    }),
    // Stackable styles ship disabled.
    ...Object.keys(host)
      .filter((path) => path.startsWith("blocks/style-"))
      .map((path) => {
        const style = path.slice("blocks/style-".length, -".md".length);
        const turnGuide = styleGuides[style];
        const authorSummary = styleSummaries[style];
        return block(`style-${style}`, {
          category: "style",
          ...(authorSummary === undefined ? {} : { authorSummary }),
          ...(turnGuide === undefined ? {} : { turnGuide }),
        });
      }),
    {
      id: "play.tabletop",
      name: zh ? "跑团判定指导" : "Tabletop resolution guidance",
      body: tabletopPlayBody(locale),
      authorSummary: zh
        ? "跑团判定边界：仅在成败不确定且有意义后果时先调当前方案判定工具并完整兑现回执，不重复已结算判定；已有材料足够时直接使用，缺少判定依据时再读取相关人物或状态，明确可见风险和可行途径，针对已选择且实际尝试的行动判定；不在世界指令中重复通用流程。"
        : "Tabletop resolution boundary: invokes the active resolution tool only for uncertain, consequential actions and honors its resolved receipt without repeating the settled check; uses loaded materials when sufficient and reads relevant character or state documents when check inputs are missing; make visible risks and viable approaches clear and resolve actual chosen, attempted actions; avoid duplicating generic procedures in world instructions.",
      required: false,
      category: "policy",
      gameplay: "tabletop",
      turnGuide: zh
        ? "仅对实际已选且尝试、成败不确定且后果有意义的行动先调用判定工具并完整兑现回执。"
        : "For chosen, uncertain, consequential attempts, call the resolution tool first and honor its receipt fully.",
    },
  ];
}

/** Ids of the builtins that ship enabled: each group's first member and every policy. */
export function defaultEnabledBuiltin(
  item: BuiltinPlayPrompt,
  catalog: readonly BuiltinPlayPrompt[],
): boolean {
  if (item.defaultEnabled !== undefined) return item.defaultEnabled;
  if (item.category === "style") return false;
  if (item.group === undefined) return true;
  return catalog.find((other) => other.group === item.group)?.id === item.id;
}

export function defaultOrderedPlayPrompts(): OrderedPlayPrompt[] {
  const catalog = builtinPlayPrompts("en");
  return catalog
    .map((item): OrderedPlayPrompt => ({
      id: item.id,
      kind: "builtin",
      builtin: item.id,
      enabled: defaultEnabledBuiltin(item, catalog),
    }))
    .concat([{ id: "world", kind: "world" }]);
}
