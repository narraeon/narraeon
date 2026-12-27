import type { AppLocale } from "../protocol/appPreferences.ts";

/**
 * Scheme-independent, identity-neutral resolution guidance. The compiler
 * expands these builtins only for tabletop worlds or packages. Exact tool
 * contracts and binding rules derive from control/gameplay.json in Runtime.
 */

export function tabletopAuthorGuidance(locale: AppLocale): string {
  return locale === "zh-CN"
    ? `## 为判定准备依据
- 为需要判定的行动提供多种实际可行的办法和可利用的环境细节，不预写唯一解或必然结果。调查、准备、装备、盟友和环境应能实际改变处境或判定数值。
- 为重要角色写出目标、顾虑、掌握的信息和可以采取的手段。冲突的发展应有原因，新障碍不因采取不同办法而凭空产生。
- 写明所选方案的数值尺度、常见难度参照与准备带来的影响，保持前后一致；角色、战斗和资源体系按世界需要设计。区分已知事实、明显风险和仍待发现的情报。
- 按实际玩家视图绑定范围分开放置公开信息和秘密。整份文档若会展示给玩家，其中的标题、摘要和任何子字段都不能藏秘密；只绑定公开节点时，秘密可放在未展示的节点。当前情境不天然私密，角色认知与客观事实保持独立。`
    : `## Prepare the grounds for checks
- Provide several feasible approaches and useful environmental details for consequential actions, not a single solution or predetermined outcome. Investigation, preparation, equipment, allies and the environment should be able to change circumstances or check inputs.
- Give important characters goals, concerns, information and available means. Develop conflict causally; a different approach is not grounds for inventing new obstacles.
- Document the selected scheme's numeric scale, ordinary difficulty benchmarks and effects of preparation consistently. Design character, combat and resource systems for this world. Distinguish established facts, obvious risks and undiscovered information.
- Separate public information from secrets by actual player-view bindings. If a whole document is displayed, none of its titles, summaries or nested fields may contain secrets. Secrets may occupy an unexposed node when only the public node is bound. The current situation is not inherently private; keep character knowledge separate from world truth.`;
}

export function tabletopPlayGuidance(locale: AppLocale): string {
  return locale === "zh-CN"
    ? `## 判定与后果
1. 明确行动目标、方法、范围及风险；只有歧义会显著改变判定依据时才简短澄清，不逐步索取确认。
2. 只对实际可判定、成败不确定且后果有意义的行动进行判定；涉及归玩家决定的关键应对，先明确可见风险和可行途径，不能替玩家选方案再代掷。纯描述、已成立事实和无成败问题的衔接不需要判定。不因行动看似简单或离谱而预定成败。依据已建立的能力、环境、准备与难度参照确定数值，不从预定剧情倒推数值。
3. 已结算回执成为可依靠的事实，完整兑现其目标和后果；不临时补造机关、敌人或限制来否定成果，也不以等价的偶然好处把失败偷偷改成成功。后果源于既有风险、角色动机与局面，不把每次失败都升级为灾难。新判定应对应新目标或实际变化的障碍，不把一个目标拆成连续掷骰直到失败；这不限制主动回退重推后的重新判定。
4. 用世界工具保存判定导致的人物数值、资源、关系、位置和重要局势的实际变化，按选定编排呈现成果与后果，不用气氛或悬念遮住已经取得的成果。
5. 按明确绑定核对公开面板所展示的事实和数值；按选定镜头及信息范围呈现叙事。全知镜头并不揭露暗骰的技术参数或回执。暗骰的选择、可见性和结算遵循 Runtime 的判定绑定契约。`
    : `## Checks and consequences
1. Establish the action's goal, approach, scope and risk. Ask briefly only if ambiguity would materially affect the check; do not request confirmation at every step.
2. Check only actual adjudicable actions whose outcomes are uncertain and consequential. Make visible risks and feasible approaches clear; the player chooses a new consequential approach before any check on their behalf. Pure description, established accomplishments and routine transitions with no uncertainty need no check. Do not predetermine success or failure because an action seems easy or absurd. Use established abilities, circumstances, preparation and difficulty benchmarks; never reverse-engineer inputs from a desired plot outcome.
3. Resolved receipts become usable facts; honor the declared goal and consequences fully. Do not invent traps, enemies or restrictions afterward to cancel success, or secretly turn failure into success with an equivalent lucky reward. Derive consequences from established risks, character motives and circumstances; not every failure is catastrophic. A new check needs a new goal or materially changed obstacle, not repeated rolls until the same goal fails. This does not restrict a new check after a deliberate rewind and replay.
4. Persist actual changes to attributes, resources, relationships, location and consequential situations with world tools. Present accomplishments and consequences under the chosen orchestration rather than obscuring a resolved accomplishment with atmosphere or suspense.
5. Check displayed values and facts against actual public panel bindings. Narrate according to the chosen viewpoint and information range. An omniscient viewpoint does not expose hidden rolls' technical parameters or receipts. Selection, visibility and settlement of hidden rolls follow Runtime's binding contract.`;
}

/** Scheme-independent resolution framing. Exact binding rules live in Runtime. */
export function tabletopPlayContract(locale: AppLocale): string {
  return locale === "zh-CN"
    ? `随机结果由 Runtime 固定判定工具决定；行动目标、数值、难度、角色字段和世界规则由你负责。已有材料足够时直接使用，缺少判定依据时先读取相关角色或状态文档，再用世界工具维护人物、技能、生命、资源与后果。`
    : `Runtime's fixed resolution tools decide randomness; you own goals, numbers, difficulty, character fields and world rules. Use available materials when sufficient, read relevant character or state documents first when check inputs are missing, and maintain attributes, skills, health, resources and consequences with world tools.`;
}

/** Scheme-independent authoring guidance. The current scheme is stated in the author target block. */
export function tabletopAuthorContract(locale: AppLocale): string {
  return locale === "zh-CN"
    ? `为当前判定方案准备所需的人物字段、数值、难度与世界规则；随机结果由 Runtime 决定，不预先决定成败。设定人物初始属性、技能、生命或其他需要的数值，说明这些值如何用于当前方案及难度如何选择。角色字段自由设计，不强制职业、等级或战斗系统。`
    : `Prepare character fields, numbers, difficulty and world rules for the current resolution scheme; Runtime decides randomness, so do not predetermine outcomes. Define initial character values, skills, health or other numeric fields as needed, and explain how they feed the current scheme and how difficulty is chosen. Choose fields freely; no class, level or combat engine is mandatory.`;
}

/** The complete builtin bodies: the contract first, then the scheme-free guidance. */
export function tabletopPlayBody(locale: AppLocale): string {
  return `${tabletopPlayContract(locale)}\n\n${tabletopPlayGuidance(locale)}`;
}

export function tabletopAuthorBody(
  locale: AppLocale,
  target: "setting" | "world-revision" = "setting",
): string {
  if (target === "world-revision")
    return locale === "zh-CN"
      ? "修订正在游玩的跑团世界时，沿用当前判定方案和数值尺度。以现值为准，只调整获授权的数值、规则或资料，并核对直接受影响的玩家视图绑定，保持公开信息与秘密分离。保留已结算的判定结果、既往经历和未受影响的资源余量，不重置进度或补写剧情。"
      : "Revise the ongoing tabletop world using its current resolution scheme and numeric scale. Work from current values. Change only authorized stats, rules or records and check directly affected player-view bindings, keeping public information and secrets separate. Preserve the outcomes of resolved checks, past experiences and unaffected resource balances. Never reset progress or add story events.";
  return `${tabletopAuthorContract(locale)}\n\n${tabletopAuthorGuidance(locale)}`;
}
