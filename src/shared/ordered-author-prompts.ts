import type { AppLocale } from "../protocol/appPreferences.ts";
import {
  defaultSettingImprovementPromptForLocale,
  revisionSettingImprovementPromptForLocale,
} from "./default-setting-improvement-prompt.ts";
import { tabletopAuthorBody } from "./tabletop-guidance.ts";
import {
  defaultEnabledBuiltin,
  modelPromptBuiltin,
  type BuiltinPlayPrompt,
  type OrderedPlayPrompt,
} from "./ordered-play-prompts.ts";

/** Authoring uses the same permissions as play, with target-specific dynamic references. */
export function builtinAuthorPrompts(
  locale: AppLocale,
  target: "setting" | "world-revision" = "setting",
): BuiltinPlayPrompt[] {
  const zh = locale === "zh-CN";
  return [
    {
      id: "author.mechanics",
      name: zh
        ? "创作工具与结算（必选）"
        : "Authoring tools and settlement (required)",
      required: true,
      category: "mechanics",
      body: authoringMechanics(locale, target),
    },
    modelPromptBuiltin("author", locale),
    {
      id: "author.guidance",
      name: zh ? "创作建议" : "Authoring guidance",
      required: false,
      category: "policy",
      body:
        target === "world-revision"
          ? revisionSettingImprovementPromptForLocale(locale)
          : defaultSettingImprovementPromptForLocale(locale),
    },
    {
      id: "author.tabletop",
      name: zh ? "跑团判定创作建议" : "Tabletop resolution authoring guidance",
      required: false,
      category: "policy",
      body: tabletopAuthorBody(locale, target),
      gameplay: "tabletop",
    },
    {
      id: "author.target",
      name: zh
        ? "创作目标与读取授权（动态必选）"
        : "Target and read authorization (required, dynamic)",
      required: true,
      category: "mechanics",
      body: zh
        ? "实际请求在此显示内容包或修订世界身份及当前树边界。世界修订保留独占 epoch；跨 epoch 继续时在用户消息前显式通知并清空读取授权。文件正文只通过工具按需读取，不预注入整棵树。"
        : "The actual request shows the content package or revision world identity and current-tree boundary here. World revision retains its exclusive epoch; continuing across epochs announces the transition before the user message and clears read authorization. Files are read on demand through tools, never injected as a whole tree.",
    },
    {
      id: "author.play-reference",
      name: zh ? "未来游玩参考（动态）" : "Future play reference (dynamic)",
      required: false,
      category: "policy",
      body: zh
        ? "在此按编排顺序列出当前编排方案已启用的游玩语义参考（内置块以边界摘要呈现，自定义／克隆块保留原文），明确标为未来游玩参考，不是本轮叙事要求。内容包及世界正文仍通过创作工具读取。"
        : "Lists the current orchestration's enabled play semantics in arranged order (built-in blocks as boundary summaries, custom/cloned blocks verbatim) as future-play reference, not narrative instructions for this conversation. Actual package and world content remains behind authoring tools.",
    },
  ];
}

export function authoringMechanics(
  locale: AppLocale,
  target: "setting" | "world-revision",
): string {
  const zh = locale === "zh-CN";
  const common = zh
    ? `只使用请求随附的工具及其参数契约。审查写给未来主持的指令时，按创作目标所列游玩能力核实，勿以本轮工具推断。含工具调用的响应是中间步；收到全部工具结果后继续，非空且无工具调用的响应结束本次发送。完整工具响应按调用顺序结算，失败调用不撤销成功同级调用。修改既有文件前必须完整读取；cursor 只属于产生它的树 revision；本事务自身成功修改后的完整读取授权由 Runtime 承接。外部树变化或跨 epoch 后旧授权失效，需要重新读取。bootstrap 中 Runtime 预载的完整文档视为已在该 revision 完整读取，可直接修改；目录不算读取。工具返回逻辑路径，不能访问宿主文件。文档引用使用返回的 @ref；YAML 整文档引用为单键 {$ref: "@ref"}，locator 使用 map key 或从零开始的数组下标。Markdown 局部改动使用小节操作，按已读正文中的完整标题路径定位。成功回执决定当前值，模型文字不构成提交。`
    : `Use only the attached tools and their parameter contracts. Verify instructions for the future host against the play capabilities in the authoring target, independently of this conversation’s tools. Responses with tool calls are intermediate steps; continue after all results. A nonempty tool-free response ends this send. Complete tool responses settle calls in order; a failed call does not undo successful siblings. Completely read existing files before writing. Cursors belong to their producing tree revision. Runtime carries complete-read authorization through this transaction’s own successful changes. External tree changes or an epoch transition invalidate old authorization and require new reads. Runtime-preloaded complete documents in the bootstrap count as completely read at that revision; the directory does not. Tools expose logical paths, never host files. Use returned @refs for documents; YAML whole-document references are single-key {$ref: "@ref"} maps, and YAML locators use map keys or zero-based array indexes. For a local Markdown change, use a section operation with the full heading path from the body you read. Actual receipts determine current values; model prose cannot commit changes.`;
  const boundary =
    target === "setting"
      ? zh
        ? "内容包工具的成功变化在完整响应结算时原子发布到当前树，无需应用。setting_create 建立新文档身份；删除仅在无绑定与引用阻挡时接受。"
        : "Successful content-package changes publish atomically to the current tree when the complete response settles, with no Apply step. setting_create establishes new document identities; deletion is accepted only without binding or reference blockers."
      : zh
        ? "世界修订工具只修改持久独占 epoch 的 state/* 与 control/* 工作树。opening.md 不可读取或修改；既有状态文档可以删除或移动，删除须无绑定与引用阻挡。只有玩家应用或放弃才结束 epoch；应用提交世界，放弃不改变世界。跨 epoch 全部旧读取授权失效。世界修订可用 history_list、history_search、history_read 只读导航已提交历史，历史不能被改写。"
        : "World-revision tools modify only state/* and control/* in the durably locked exclusive epoch. opening.md cannot be read or changed; existing state documents can be deleted or moved, and deletion requires no binding or reference blockers. Only player Apply or Discard ends the epoch; Apply commits the world, Discard leaves it unchanged. Every old read authorization expires across epochs. World revision may read committed history with history_list, history_search and history_read; history cannot be rewritten.";
  const views = zh
    ? 'control/player-views.yaml 的 format 为 narraeon.player-views/v1；views 中每项有 id、title 和 items，items 中每项有 id、label、select。精确选择一个 YAML 字段使用 select: {document: "@ref", locator: {yaml: [字段名]}}；Markdown 小节使用 locator: {markdown: [标题]}。document 必须来自实际返回的引用，locator 必须对应已读正文；省略 locator 会展示整份文档，选择容器会递归展示子树。'
    : 'control/player-views.yaml uses format: narraeon.player-views/v1. Each views entry has id, title and items; each item has id, label and select. Select one YAML field with select: {document: "@ref", locator: {yaml: [field]}}; select a Markdown section with locator: {markdown: [heading]}. Use a returned document reference and a locator from the actual read body. Omitting locator displays the whole document; selecting a container recursively displays its subtree.';
  const unicode = zh
    ? "工具会拒绝写入含字面 \\uXXXX 的文本。若参数被重复转义，请直接发送 Unicode 字符。"
    : "Writes containing literal \\uXXXX escapes are rejected. If tool arguments were double-escaped, resend the actual Unicode characters.";
  const frame = zh
    ? 'control/frame.yaml 的 instructions 每项可在 markdown 之外提供单行 turnGuide，也可只含 turnGuide。它们在世界占位处加入游玩本轮提示，建议只写一到两条本世界特有、容易遗漏的约束。frame.maintenance.documents 以 @短引用声明正文的建议 UTF-8 字节数，context 中的 slot 可用唯一稳定的 id 与 advisoryBytes 声明材料的建议字节数。超限只提示，不截断或拒绝写入。frame.maintenance.clock 以 {document: "@ref", locator: {yaml: [时间]}} 或精确的 Markdown locator 指定时钟来源，只在写入时记录实际读取到的值。'
    : 'Each control/frame.yaml instructions entry may include a single-line turnGuide alongside markdown or on its own. These lines join the play turn guide at the world placeholder. Use one or two world-specific constraints that are easy to forget. frame.maintenance.documents maps @short-refs to advisory UTF-8 byte limits for document bodies. A context slot may set a unique stable id and advisoryBytes for its material. Exceeding a limit produces an advisory without truncation or write rejection. frame.maintenance.clock names an exact source such as {document: "@ref", locator: {yaml: [time]}} or a Markdown locator. It records the actual value at writes without inferring time.';
  const followups = zh
    ? "control/followups.yaml 使用 format: narraeon.package-followups/v1，followups 是有序数组。每项包含稳定 id、displayName、enabled、mount、prompt（role: author_instruction，markdown 路径相对 control/）、artifacts 和 maxArtifactBytes。停用仍保留定义及资源。后置请求在主叙事提交后生成界面产物，不写世界；脚本授权由用户在本地授予。"
    : "control/followups.yaml uses format: narraeon.package-followups/v1 with an ordered followups array. Each entry has a stable id, displayName, enabled, mount, prompt (role: author_instruction, markdown path relative to control/), artifacts and maxArtifactBytes. Disabling an entry preserves its definition and resources. Follow-ups generate UI artifacts after the main narrative commits and do not write to the world. Script approval is local to the user.";
  return [
    `# ${zh ? "创作工具与结算" : "Authoring tools and settlement"}`,
    common,
    ...(target === "world-revision"
      ? [
          zh
            ? "已完整读取且仍获授权的独立修改可在同一响应发出。跳过已确认不变的值；需要新读取或前一步结果时，先等对应回执再决定。"
            : "You can send independent edits to fully read, still-authorized files in one response. Skip confirmed unchanged values. Wait for required reads or prerequisite results before deciding.",
          zh
            ? '涉及眼前现场时，先核对再修订。若用户要求保留刚发生的事，而修订会引用或改写当前情境中的眼前行动、待回应或现场安排，先用 history_read（{"latest":4}）核对最近已提交原文，已有足够原文则复用。以当前树为底，只局部修改用户要求的事实及本次涉及、原文证实已过时的待回应或眼前行动。保留仍有效的条件、未决事项、可选行动、角色原先所知及未兑现的承诺。向既有 YAML 列表补录独立进展时，用 world_revision_patch 的 append，locator 指向列表本身。只替换已失效或与核实事实冲突的旧条目。按原文区分玩家和其他角色做过什么，原文没有交代的行动、执行者或进展不要补写。不涉及现场的独立改动无需查历史。'
            : 'Check the recent scene before revising it. If the user asks to preserve what just happened and the revision would refer to or change immediate actions, pending responses, or arrangements in the current situation, first check the latest committed originals with history_read ({"latest":4}). Reuse sufficient evidence already obtained. Use the current worktree as the basis for local edits to the requested facts and any in-scope pending response or immediate action the originals show is stale. Preserve still-valid constraints, unresolved matters, available choices, prior character knowledge, and unfulfilled commitments. For separate progress in an existing YAML list, use append with world_revision_patch and point the locator at the list itself. Replace only entries that have become stale or conflict with verified facts. Keep each action attributed to the person who did it. Leave actions, actors, and progress unspecified where the originals do. Independent edits outside the scene need no history lookup.',
        ]
      : []),
    boundary,
    ...(target === "setting" ? [settingTitleMechanics(locale)] : []),
    unicode,
    views,
    frame,
    followups,
  ].join("\n\n");
}

export function settingTitleMechanics(locale: AppLocale): string {
  return locale === "zh-CN"
    ? `为新故事创作内容包时，用 setting_suggest_title 提交一个候选书名，尽量与本次写文件的调用同批发出。若作者明确指定书名，沿用该书名；修改已有故事时，只有作者要求起名才提交建议。只传纯书名，不加书名号、引号或解释。候选由作者确认或修改，工具不会改包名或文件。

内容包准备好时，告诉作者下一步点击「创建世界」。只有作者点击「创建世界」才会新建世界；在设定完善中不要声称世界已经创建或游玩已经开始。`
    : `When authoring a content package for a new story, use setting_suggest_title to offer one title. Send it alongside that response's file writes when possible. Keep the title the author explicitly requested. For edits to an existing story, suggest a title only when asked. Send plain title text with no wrapping quotation marks, formatting, or explanation. The author can confirm or revise the suggestion. The tool leaves the package name and files untouched.

When the content package is ready, tell the author to click “Create world” next. A new world is created only when the author clicks “Create world”. Never claim during setting improvement that a world has already been created or play has already started.`;
}

export function defaultOrderedAuthorPrompts(): OrderedPlayPrompt[] {
  const catalog = builtinAuthorPrompts("en");
  return catalog.map((item) => ({
    id: item.id,
    kind: "builtin",
    builtin: item.id,
    enabled: defaultEnabledBuiltin(item, catalog),
  }));
}
