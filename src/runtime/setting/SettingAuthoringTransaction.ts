import {
  argumentTypeName,
  checkDocumentBatch,
  checkPatchGroup,
  invalidToolArgumentsProblem,
  patchEditCountProblem,
  patchGroupTitle,
} from "../model/ToolArgumentDiagnostics.ts";
import {
  mediaProposalRefs,
  mediaProposalToolDefinition,
  mediaProposalGuidance,
  mediaProposalToolName,
  type MediaProposalResult,
} from "../image/MediaProposalTools.ts";
import { remapMarkdownImageReferences } from "../../shared/markdown-image-references.ts";
import { initialMediaIndexBlock, mediaIndex } from "../prompt/MediaIndex.ts";
import {
  mediaDirectoryScope,
  type MediaReference,
} from "../../shared/world-documents/MediaReference.ts";
import { packageOrchestrationPath } from "../../shared/package-orchestration.ts";
import { PlayerViewRenderer } from "../../shared/PlayerViewRenderer.ts";
import { createHash } from "node:crypto";
import { localDisplayNameLimit } from "../DerivedDisplayName.ts";
import { isPackageFollowupControlPath } from "../content/PackageFollowups.ts";
import { renderWorldMaintenanceReport } from "../prompt/WorldMaintenanceReport.ts";
import { listWorldDocuments as listQueryableWorldDocuments } from "../prompt/WorldMaintenanceReport.ts";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import { defaultAppLocale } from "../../protocol/appPreferences.ts";
import { settingTitleMechanics } from "../../shared/ordered-author-prompts.ts";
import {
  assertSameGameplay,
  fictionGameplay,
  gameplayLabel,
  gameplayPath,
  readGameplay,
  type Gameplay,
} from "../../protocol/gameplay.ts";
import { isMap, isScalar, isSeq, parseDocument, stringify } from "yaml";
import type { ContentTreeFile } from "../content/ContentTreeFile.ts";
import { inspectContentPackageCurrentTree } from "../content/FileNativeContentTree.ts";
import type { ModelHostToolCall } from "../model/ModelHost.ts";
import {
  coerceToolArguments,
  renderCoercionNote,
} from "../model/ToolArgumentCoercion.ts";
import {
  renderToolAliasNote,
  resolveToolName,
} from "../prompt/ToolNameAlias.ts";
import { worldMaterialCoverage } from "../prompt/WorldMaterialCoverage.ts";
import type {
  PromptCompilation,
  PromptPreview,
} from "../prompt/FileNativePromptCompiler.ts";
import type { AuthoringPreloadRecord } from "../authoring/AuthoringRequestSnapshot.ts";
import {
  formatWorldDocumentLocator,
  validMarkdownLocator,
  WorldDocumentStore,
  type WorldDocumentCatalogResult,
  type WorldDocumentDescriptor,
  type WorldDocumentDiagnostic,
  type WorldDocumentLocator,
  type WorldDocumentMetadataRevisionEdit,
  type WorldDocumentQueryFailure,
  type WorldDocumentRevisionChange,
  type WorldDocumentRevisionCommand,
  type WorldDocumentRevisionEdit,
  type WorldDocumentRevisionYamlValue,
  type WorldDocumentSelector,
  type WorldDocumentWriteRevisionCommand,
} from "../world/WorldDocumentStore.ts";
import { worldDocumentReferenceFailureMessage } from "../world/WorldStateRevision.ts";

const suggestTitleToolName = "setting_suggest_title";

export const settingImprovementToolNames = [
  "setting_list",
  "setting_search",
  "setting_read",
  "setting_create",
  "setting_write_file",
  "setting_patch",
  "setting_move",
  "setting_delete",
  suggestTitleToolName,
  mediaProposalToolName,
] as const;

export type SettingImprovementToolName =
  (typeof settingImprovementToolNames)[number];

/** Operation shared by every authoring surface; its tool name is surface-specific. */
export type SettingAuthoringOperation =
  | "list"
  | "search"
  | "read"
  | "create"
  | "write_file"
  | "patch"
  | "move"
  | "delete";

const authoringOperations = [
  "list",
  "search",
  "read",
  "create",
  "write_file",
  "patch",
  "move",
  "delete",
] as const satisfies readonly SettingAuthoringOperation[];

/** Phrases a surface uses when Runtime writes a message or a review. */
interface SettingAuthoringPhrases {
  /** The editable tree, e.g. "the content package's current tree". */
  readonly tree: string;
  /** The same tree without its article, used in play-coverage details. */
  readonly bareTree: string;
  /** The tree's owner as a noun phrase, e.g. "the content package". */
  readonly noun: string;
  /** Hyphenated owner name for internal path diagnostics. */
  readonly slug: string;
  readonly directoryHeading: string;
}

/**
 * Everything model-visible that differs between the content-package setting
 * improvement and a world revision. Each surface renders its own words
 * directly; nothing is rewritten after rendering.
 */
export interface SettingAuthoringSurface {
  /** Store layout that owns this surface's logical document namespace. */
  readonly layout: "content_package" | "world_revision";
  /** Logical namespace of world documents: `world` or `state`. */
  readonly root: "world" | "state";
  /** Model-facing tool name prefix, e.g. `setting` or `world_revision`. */
  readonly toolPrefix: "setting" | "world_revision";
  /** Whether opening.md is a special file of this tree. */
  readonly opening: boolean;
  readonly phrases: Record<AppLocale, SettingAuthoringPhrases>;
  readonly descriptions: Record<
    AppLocale,
    (tabletop: boolean) => Record<SettingAuthoringOperation, string>
  >;
  /** Returns the model-facing rejection for a path outside this surface, if any. */
  readonly unavailablePath: (path: string, locale: AppLocale) => string | null;
}

export interface SettingAuthoringDiff {
  path: string;
  kind: "create" | "modify" | "delete";
  before: string | null;
  after: string | null;
}

export interface SettingAuthoringDiagnostic {
  code: string;
  path: string;
  message: string;
}

export type SettingAuthoringPlayAccess =
  | "full_injected"
  | "node_injected"
  | "catalog_summary"
  | "referenced_from_injected"
  | "on_demand"
  | "opening_genesis"
  | "play_control"
  | "unused_control"
  | "player_view"
  | "moved"
  | "removed";

export interface SettingAuthoringPlayCoverage {
  totals: {
    fullInjected: number;
    nodeInjected: number;
    catalogSummary: number;
    referencedFromInjected: number;
    onDemand: number;
  };
  changed: {
    path: string;
    access: SettingAuthoringPlayAccess;
    detail: string;
    /** The new logical path of a document moved away from `path`. */
    movedTo?: string;
  }[];
}

export interface SettingAuthoringReview {
  status: "usable" | "needs_repair";
  diff: SettingAuthoringDiff[];
  diagnostics: SettingAuthoringDiagnostic[];
  preview: PromptPreview | null;
  playCoverage: SettingAuthoringPlayCoverage | null;
}

export interface SettingAuthoringAuthorization {
  /** Stable fingerprint of the content package current tree. */
  revision: string;
  readWorldDocumentIds: string[];
  readableDamagedWorldPaths: string[];
  readOpaquePaths: string[];
}

export interface SettingAuthoringToolResult {
  toolCallId: string;
  markdown: string;
  isError: boolean;
  changes: SettingAuthoringDiff[];
}

const frameExample = `format: narraeon.world-frame/v1
bindings:
  currentSituation: "@current-situation"
instructions:
  - markdown: blocks/world.md
context:
  - slot: { kind: catalog, directory: characters, maxEntries: 24 }
  - slot: { kind: document, document: "@cultivation" }
  - slot: { kind: node, document: "@alex", locator: { yaml: [relationships] } }
  - slot:
      kind: reference_targets
      from: { document: "@current-situation", locator: { yaml: [characters] } }
      maxEntries: 8
  - slot: { kind: current_situation }
  - slot: { kind: history, recent: 2 }
  - slot: { kind: additional_materials }
`;

const emptyPlayerViewsExample = `format: narraeon.player-views/v1
views: []
`;

const playerViewsExample = `format: narraeon.player-views/v1
views:
  - id: player-status
    title: Current status
    items:
      - id: alex-clothes
        label: Alex's clothing
        select:
          document: "@alex"
          locator:
            yaml: [clothing]
      - id: gold-core-rule
        label: Gold Core
        select:
          document: "@cultivation"
          locator:
            markdown: [Gold Core]
`;

/** Control-file examples from the author contract, validated by tests. */
export const settingAuthorContractExamples = {
  frame: frameExample,
  emptyPlayerViews: emptyPlayerViewsExample,
  playerViews: playerViewsExample,
} as const;

/** Model-facing read-only resolution setting; no-tools packages need no such file. */
function gameplayFileZh(tabletop: boolean): string {
  return tabletop
    ? "、control/blocks/*.md（control/gameplay.json 是只读的判定工具设置，由作者在界面中切换）"
    : " 和 control/blocks/*.md";
}

function gameplayFileEn(tabletop: boolean): string {
  return tabletop
    ? ", and control/blocks/*.md (control/gameplay.json is a read-only resolution setting selected by the author)"
    : ", and control/blocks/*.md";
}

export function settingImprovementRuntimeContract(
  locale: AppLocale,
  gameplay: Gameplay,
): string {
  const tabletop = gameplay.mode === "tabletop";
  return locale === "zh-CN"
    ? `# Runtime 设定完善对话契约

- 每条用户消息都追加到所选设定完善对话。默认沿该对话的 Provider 上下文继续；用户显式选择“全新上下文”时，Runtime 才从内容包当前树编译一段新对话。根据用户当前要求决定直接回复、提出问题、读取当前树或修改当前树。
- 当前请求随附文件读写、图片登记和书名建议工具。不调用工具的完整响应会作为普通助手消息显示，并结束本次用户调用。含有工具调用的响应是内部工具步骤；收到全部工具结果后继续处理，最终用一个不调用工具的完整响应答复用户。
- 图片登记独立于文件写入。${mediaProposalGuidance("zh-CN")}
- 工具写入直接修改内容包当前树。每个完整 Provider 工具响应先登记本批图片（不改变世界文档），其他调用按顺序执行，成功改动在该响应结算时原子发布，发布后立即成为内容包权威，无需另一步确认。
- 每个文档写工具调用独立结算，读取本批已登记图片和此前按顺序接受的文档操作结果。失败只在对应工具结果中返回精确原因，不回滚同一响应内其他成功调用，也不阻止后续调用。读、创建、修改、移动、删除都传 documents 数组（单份也用长度为 1 的数组）；create 和 delete 整组原子结算，其他工具按项顺序结算。patch 按文档组 target 和组内 edits 包含的编辑顺序执行，整次最多 32 条编辑。部分成功时只重发失败项。Runtime 在写调用结算后自动运行内容树检查和真实 Prompt Preview，并把检查结果附在最后一个成功写调用的结果中。
- 修改既有文件前必须完整读取它。setting_search 的 cursor，以及 setting_read 的读取授权，只属于产生它们的当前树 revision；任何其他对话或手动编辑改变当前树后，必须重新读取再写。setting_read 总是完整返回精确文件，不截断、不分页。工具只暴露逻辑路径，不暴露宿主路径。
- world/ 下只写 .yaml 或 .md 世界文档；专用文件只允许 opening.md、control/frame.yaml、control/player-views.yaml${gameplayFileZh(tabletop)}，以及 control/followups.yaml 和后置请求或玩家视图呈现引用的 prompts/*.md、renderers/*.html、scripts/*.js、regex/*.yaml、assets/* 文本资源。人物、地点、规则与当前情境放在 world/，本世界特有的主持要求放在 control/。
- opening.md 是玩家看见的第一页，不得替玩家决定行动、台词或内心。会继续约束首次行动的事实也必须写入自然承载它的世界文档。
- 新建 world 文档使用 setting_create：ref 由你提供，并同时提供路径、标题、摘要、别名与不含技术头的正文。ref 必须是唯一的 2～32 位小写 ASCII 短句柄；Runtime 自行完成技术存储。同一 create 批内的新文档可相互引用、自引用或引用位置排在后面的文档。既有文档选择值会在读取时自动投影为对应的 @ref；跨文档引用和 control 中的文档选择只使用 @ref。
- YAML 中指向整份文档的机械引用只写成单键 map，例如 { $ref: "@alex" }；普通字符串中的 @alex 仍只是文字。frame 与 player-view selector 的 document 值也写成 "@alex"，局部位置另用 locator 表达。
- YAML locator 可混合 map key 与从 0 开始的数组下标。用 remove 删除一个既有节点；用 append 追加数组项；不要为了删一个键或改一条数组项而整份重写文档。
- 删除不再需要的 world 文档用 setting_delete。同批删除的文档之间的引用不阻挡删除；仅在没有 currentSituation、frame 或 player-view 选择、也没有批外存活文档以 $ref 指向它们时才接受整批。
- 文档工具准备持久化的字符串中若仍包含字面的 \\uXXXX，说明工具参数被重复转义；该调用会被拒绝。请重新发送真实 Unicode 字符，不要要求 Runtime 猜测解码。

## 内容包在游玩中的生命周期

- 编辑对象是用于创建世界的内容包当前树；成功工具写入会直接替换这份当前树。每个已经创建的世界持有创建时复制的状态、控制与历史，并从此独立演化。
- 创建世界时，world/* 逐份成为可持续修改的 state/*，control/* 成为世界控制，opening.md 逐字成为第一条已提交主持叙事。
- opening.md 的正文只在创建时作为 genesis 提交。全新游玩上下文由世界控制与当前世界状态编译，并追加本次玩家输入；会继续约束首次行动的事实同时写入自然承载它的 world 文档。

${settingTitleMechanics(locale)}

## 游玩怎样读取并使用设定

- control/frame.yaml 的 instructions 把世界专属提示块作为作者指令；每项可带 turnGuide（单行），或只含 turnGuide：这些行成为每次游玩发送追加在玩家输入之后的本轮提示中的世界尾部行，只放本世界特有且最容易丢的约束，一到两行，不复制跨世界规则。context 只按声明顺序执行确定性材料选择。
- 可在 frame.maintenance.documents 中用 @短引用声明正文建议 UTF-8 字节数；slot 可声明唯一稳定 id 和 advisoryBytes。超限只提示，不截断或拒绝写入。frame.maintenance.clock 可明确绑定 {document: "@ref", locator: {yaml: [时间]}}；只记录该次写入时的标量或 Markdown 文本，不推断时钟。
- current_situation、document 和 reference_targets 选择的普通文档全文会直接注入；node 只注入精确节点。current_situation、document 或 node 的 slot 可显式设 expandReferences: true，同时提供已选 YAML 正文中结构化 $ref 的一层普通文档全文；默认关闭，不继续展开。图片（含待生成图片）单独由图片索引提供，不在此处展开。catalog 只注入该目录直接子文档的 title、summary 与 @短引用，不注入正文；history 与 additional_materials 也只按精确声明注入。
- frame 声明的 catalog 目录即使当前没有文档，也会作为空状态目录由 state_list 返回，并可作为 world_create 目标；目录声明不是另一份持久状态。
- 其余世界文档由游玩 AI 按需发现：用 state_list 浏览 Runtime 返回的目录句柄，用 context_search 做原文字面搜索，再用 context_read 精确读取。可发现路径由目录、字面搜索和精确读取组成；字面 0 命中不证明事实不存在。
- control/followups.yaml 可用 narraeon.package-followups/v1 声明 followups 有序数组；每项包含稳定 id、displayName、enabled、mount、prompt（role: author_instruction、markdown 相对 control/）、artifacts 和 maxArtifactBytes。启停保留定义与资源；它们在主叙事提交后独立生成界面产物，不写世界。脚本授权是用户本地设置，文件不能自授信任。
- control/player-views.yaml 用精确 selector 投影当前原值。它只负责展示；权限、秘密、人物认知与条件显示由世界语义另行表达。

## 游玩怎样更新设定

- 游玩 AI 的世界写入范围是 state/*：在正文已经注入或完整读取后用 world_patch 细粒度增改或删除节点，也可用 world_create 创建新文档；对象退出常驻 catalog 时用 world_retire 退役而不销毁，之后仍可读取并恢复。opening.md 的创作发生在内容包阶段；control/* 的调整属于世界外控制编辑。
- Runtime 负责提交持续状态与叙事。需要跨下一次行动保持的结果写回自然所有者；只约束眼前、没有单一所有者的局面写入当前情境；无需作为当前状态持续保存的细节留在已提交叙事。
- 机械检查通过不代表内容在游玩中容易发现。新增或重组重要信息时，必须同时决定自然所有者、初始注入或发现路径、未来更新位置和玩家显示方式。`
    : `# Runtime setting-improvement conversation contract

- Every user message is appended to the selected setting-improvement conversation. Continue its Provider context by default; only an explicit Fresh context choice compiles a new conversation from the content package's current tree. Decide whether to reply, ask, read the current tree, or change it from the user's current request.
- The current request includes document tools, an image registration tool, and a title suggestion tool. A complete response with no tool calls is shown as an ordinary assistant message and settles this user invocation. A response containing tool calls is an internal tool step; continue after all results and eventually answer with a complete tool-free response.
- Image registration is independent of document writes. ${mediaProposalGuidance("en")}
- Tool writes directly modify the content package's current tree. Image resources are registered first in a complete Provider tool response; other calls execute in order; its successful changes publish atomically when that response settles, immediately become authoritative, and require no second confirmation.
- Every document write call settles independently and sees the images registered in this response and earlier accepted document calls in response order. A failure returns its precise cause only in that call's result, does not roll back successful siblings, and does not stop later calls. Read, create, write, patch, move and delete use documents arrays (even for one entry). Create and delete settle atomically as a batch; other tools settle entries in order. Group patch edits by target, with at most 32 edits in total. Resend only failed items after partial success. Runtime automatically runs content-tree checks and a real Prompt Preview after writes and appends that review to the last successful write result.
- Read an existing file completely before changing it. Cursors from setting_search, and read authorization from setting_read, belong only to the current-tree revision that produced them. setting_read always returns the complete exact file without truncation or pagination. Re-read after another conversation or a manual edit changes the current tree. Tools expose logical paths, never host paths.
- World documents are .yaml or .md files under world/. Special writes are limited to opening.md, control/frame.yaml, control/player-views.yaml${gameplayFileEn(tabletop)}, plus control/followups.yaml and referenced prompts/*.md, renderers/*.html, scripts/*.js, regex/*.yaml and assets/* text resources for follow-ups or player-view presentations. Put characters, places, rules, and the current situation under world/, and world-specific hosting guidance under control/.
- opening.md is the first page shown to the player. Never decide the player's action, dialogue, or inner thoughts. Facts that constrain the first action must also live in the world document that naturally owns them.
- Create a world document with setting_create. You provide its unique 2-to-32-character lowercase ASCII ref, path, title, summary, aliases, and body without a technical header; Runtime completes the technical storage. Documents created in the same batch can reference one another in any order, including themselves. Existing document selectors are automatically projected to their @refs when read. Cross-document references and control selectors use only @refs.
- A mechanical YAML reference to one whole document is a one-key map such as { $ref: "@alex" }; @alex inside an ordinary string is still only text. The document value in frame and player-view selectors is likewise "@alex", with any local position expressed separately by a locator.
- A YAML locator may mix map keys and zero-based array indexes. Use remove for one existing node and append for a new array item; never rewrite a whole document merely to delete one key or change one array item.
- Delete obsolete world documents with setting_delete. References within the deletion batch do not block it. Runtime accepts the whole batch only when no currentSituation, frame, player view or surviving document points to its members; every blocking location is returned precisely.
- If any string to be persisted by a document tool still contains a literal \\uXXXX sequence, its tool arguments were double-escaped and that call is rejected. Resend real Unicode characters; Runtime will not guess-decode them.

## Content-package lifecycle during play

- The editing target is the current tree of a content-package template used to create worlds. Successful tool writes replace that current tree directly. Each world already created from it retains the state, control, and history copied at creation and evolves independently from then on.
- When a world is created, world/* becomes independently mutable state/*, control/* becomes world control, and opening.md is committed verbatim as the first host narrative.
- The opening.md body is committed only as genesis during world creation. A fresh play context is compiled from world control and current world state, then appends the current player input. Every fact that still constrains the first action also lives in the world document that naturally owns it.

${settingTitleMechanics(locale)}

## How play reads and uses the setting

- control/frame.yaml instructions insert world-specific prompt blocks as author instructions. Each entry may carry a single-line turnGuide, or consist of turnGuide alone: these lines become the world's tail lines in the turn guide appended after the player input on every play send. Keep them to one or two world-specific, easily lost constraints; never copy cross-world rules. Its context entries perform deterministic material selections in their declared order.
- Optional frame.maintenance.documents maps @short-refs to advisory body UTF-8 byte counts; slots can declare a unique stable id and advisoryBytes. Excess size only produces advice. Optional frame.maintenance.clock binds {document: "@ref", locator: {yaml: [time]}} to record scalar or Markdown world time at actual writes, without inferring a clock.
- current_situation, document, and reference_targets selections inject whole ordinary document bodies; node injects only one exact node. On a current_situation, document, or node slot, expandReferences: true also includes the full ordinary document bodies directly referenced by structured $ref values in the selected YAML content, without following further references; the default is off. Images, including planned images, are supplied separately by the image index and are not expanded here. A catalog injects only title, summary, and @short-ref for direct child documents, never their bodies. History and additional materials are likewise exact selections.
- A catalog directory declared by the frame remains available through state_list as an empty state directory and as a world_create destination even when it currently contains no documents. The declaration is not a second piece of persistent state.
- Play AI discovers the remaining world documents on demand: state_list browses Runtime-provided directory handles, context_search searches literal source text, and context_read reads an exact handle. Discovery consists of directory browsing, literal search, and exact reads; zero literal matches do not prove that a fact is absent.
- control/player-views.yaml projects current values through exact selectors. Its responsibility is presentation; permissions, secrecy, character knowledge, and conditional visibility are expressed separately through world semantics.

## How play updates the setting

- Play AI writes only within state/*: after a document body is injected or completely read, world_patch adds, changes, or removes exact nodes and world_create creates a new document. Use world_retire when an entity leaves the active catalog without destroying it; the document remains readable and restorable. opening.md is authored at the content-package stage; control/* changes belong to world-external control editing.
- Runtime commits durable state and narrative. Write results that must survive the next action to their natural owner; put short-lived cross-object situations with no single owner in the current situation; leave details that do not need to remain current in committed narrative.
- Passing mechanical checks does not make content discoverable during play. Whenever important information is created or reorganized, decide its natural owner, initial injection or discovery path, future update location, and player-visible projection together.`;
}

export function settingImprovementToolDefinitions(
  locale: AppLocale,
  gameplay: Gameplay,
): PromptCompilation["tools"] {
  return authoringToolDefinitions(
    contentPackageAuthoringSurface,
    locale,
    gameplay,
  );
}

/** Read the structured title from a call, including supported proxy aliases. */
export function suggestedTitleFromSettingCall(call: {
  name: string;
  arguments: unknown;
}): string | undefined {
  const resolved = resolveToolName(call.name, settingImprovementToolNames);
  const args = call.arguments;
  if (
    resolved.kind === "rejected" ||
    resolved.name !== suggestTitleToolName ||
    !isRecord(args) ||
    !hasOnly(args, ["title"]) ||
    typeof args.title !== "string" ||
    /[\r\n\u2028\u2029]|\\u[0-9a-f]{4}/iu.test(args.title)
  )
    return undefined;
  const title = args.title.trim();
  return title.length > 0 && [...title].length <= localDisplayNameLimit
    ? title
    : undefined;
}

/** Tool definitions a surface exposes; names, paths and descriptions come from the surface. */
export function authoringToolDefinitions(
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  gameplay: Gameplay,
): PromptCompilation["tools"] {
  const tabletop = gameplay.mode === "tabletop";
  const descriptions = surface.descriptions[locale](tabletop);
  const name = (operation: SettingAuthoringOperation) =>
    authoringToolName(surface, operation);
  const schema = (properties: Record<string, object>, required: string[]) => ({
    type: "object",
    additionalProperties: false,
    properties,
    required,
  });
  const text = { type: "string", minLength: 1 };
  const path = { type: "string", minLength: 1 };
  const documents = (items: object, description?: string) =>
    schema(
      {
        documents: {
          type: "array",
          minItems: 1,
          maxItems: 32,
          items,
          ...(description === undefined ? {} : { description }),
        },
      },
      ["documents"],
    );
  const cursor = { type: "string", minLength: 1 };
  const limit = { type: "integer", minimum: 1, maximum: 100 };
  return [
    {
      name: name("list"),
      description: descriptions.list,
      inputSchema: schema(
        {
          directory: {
            type: "string",
            pattern: `^(?:media|${surface.root}(?:/[^\\\\]+)?)$`,
          },
        },
        [],
      ),
    },
    {
      name: name("search"),
      description: descriptions.search,
      inputSchema: schema(
        {
          query: { type: "string", minLength: 1, maxLength: 256 },
          within: path,
          caseSensitive: { type: "boolean" },
          limit,
          cursor,
        },
        ["query"],
      ),
    },
    {
      name: name("read"),
      description: descriptions.read,
      inputSchema: documents(path),
    },
    {
      name: name("create"),
      description: descriptions.create,
      inputSchema: documents(
        schema(
          {
            path: {
              type: "string",
              pattern: `^${surface.root}/.+\\.(?:ya?ml|md)$`,
            },
            ref: { type: "string", pattern: "^[a-z][a-z0-9-]{1,31}$" },
            title: { type: "string", minLength: 1, maxLength: 120 },
            summary: { type: "string", minLength: 1, maxLength: 240 },
            aliases: {
              type: "array",
              maxItems: 16,
              items: { type: "string", minLength: 1, maxLength: 64 },
            },
            body: { type: "string", minLength: 1 },
          },
          ["path", "ref", "title", "summary", "aliases", "body"],
        ),
      ),
    },
    {
      name: name("write_file"),
      description: descriptions.write_file,
      inputSchema: documents(
        schema(
          {
            path,
            contents: text,
            ref: { type: "string", pattern: "^[a-z][a-z0-9-]{1,31}$" },
            title: { type: "string", minLength: 1, maxLength: 120 },
            summary: { type: "string", minLength: 1, maxLength: 240 },
            aliases: {
              type: "array",
              maxItems: 16,
              items: { type: "string", minLength: 1, maxLength: 64 },
            },
          },
          ["path", "contents"],
        ),
      ),
    },
    {
      name: name("patch"),
      description: descriptions.patch,
      inputSchema: documents(
        schema(
          {
            target: {
              ...text,
              description: localized(
                locale,
                "Fully read document @ref or logical path. Pass each node path separately in the edit's locator.",
                "已完整读取的文档 @ref 或逻辑路径。节点位置分别传在 edits 项的 locator。",
              ),
            },
            edits: {
              type: "array",
              minItems: 1,
              maxItems: 32,
              description: localized(
                locale,
                "Ordered edits to this document. At most 32 edits across all documents.",
                "按顺序编辑该文档。整次调用所有文档合计最多 32 条编辑。",
              ),
              items: schema(
                {
                  op: {
                    description: localized(
                      locale,
                      "One operation for this edit.",
                      "本条编辑的操作。",
                    ),
                    type: "string",
                    enum: patchOps,
                  },
                  locator: {
                    description: localized(
                      locale,
                      "Pass a path array directly. YAML uses keys and zero-based indexes. Markdown uses exact heading titles from top to bottom without # or the document title. For add_section select the parent, using [] only for a new top-level section. Omit for set_metadata.",
                      "直接传路径数组。YAML 用键和从零开始的下标。Markdown 从上到下传准确标题，不含 # 和文档标题。add_section 指向父节，仅新增顶层节时用 []。set_metadata 省略此项。",
                    ),
                    type: "array",
                    items: { type: ["string", "integer"] },
                  },
                  value: {
                    description: localized(
                      locale,
                      "Keep the native JSON type for add or replace. For append pass one element, including its original type.",
                      "add、replace 保留值的原始 JSON 类型。append 只传一个原类型元素。",
                    ),
                  },
                  markdown: {
                    ...text,
                    description: localized(
                      locale,
                      "Complete section with its heading and subsections for add_section or replace_section.",
                      "add_section 或 replace_section 的完整小节，含标题和子节。",
                    ),
                  },
                  title: {
                    description: localized(
                      locale,
                      "New heading text for rename_section or document title for set_metadata.",
                      "rename_section 的新标题文字或 set_metadata 的文档标题。",
                    ),
                    type: "string",
                    minLength: 1,
                    maxLength: 120,
                  },
                  summary: {
                    description: localized(
                      locale,
                      "New document summary for set_metadata.",
                      "set_metadata 的新文档摘要。",
                    ),
                    type: "string",
                    minLength: 1,
                    maxLength: 240,
                  },
                  aliases: {
                    description: localized(
                      locale,
                      "Complete replacement alias list for set_metadata. Use [] to clear.",
                      "set_metadata 的完整新别名列表，用 [] 清空。",
                    ),
                    type: "array",
                    maxItems: 16,
                    items: { type: "string", minLength: 1, maxLength: 64 },
                  },
                },
                ["op"],
              ),
            },
          },
          ["target", "edits"],
        ),
        localized(
          locale,
          'One group per target. Example complete arguments: {"documents":[{"target":"@scene","edits":[{"op":"replace","locator":["location"],"value":"Cafeteria"}]}]}.',
          '每组包含 target 和 edits。完整参数示例：{"documents":[{"target":"@scene","edits":[{"op":"replace","locator":["地点"],"value":"食堂"}]}]}。',
        ),
      ),
    },
    {
      name: name("move"),
      description: descriptions.move,
      inputSchema: documents(schema({ from: text, to: path }, ["from", "to"])),
    },
    {
      name: name("delete"),
      description: descriptions.delete,
      inputSchema: documents(text),
    },
    mediaProposalToolDefinition(locale),
    ...(surface.layout === "content_package"
      ? [
          {
            name: suggestTitleToolName,
            description: localized(
              locale,
              "Offer one plain story title for the author to review. Does not rename the content package or change its files.",
              "提交一个纯文本候选书名供作者确认，不改动内容包标题或文件。",
            ),
            inputSchema: schema(
              { title: { ...text, maxLength: localDisplayNameLimit } },
              ["title"],
            ),
          },
        ]
      : []),
  ];
}

const patchDescription: Record<AppLocale, string> = {
  en: 'Patch completely read world documents by @ref or logical path. Send documents with target and ordered edits (1–32 edits total); retry only failed items. For YAML, locator is a non-empty array of map keys or zero-based array indexes. Use add or replace to write a value, append to add an item to an existing array, and remove to delete a node. For Markdown, locator lists exact heading titles from the top-level section down to the target, excluding the document’s # title and heading markers, e.g. ["Harbor", "Watch"]. For replace_section, send the complete section in markdown, starting with its heading at the same level. A missing section can be added under its existing parent. For add_section, locator names the parent (use [] for a new top-level section) and markdown starts with the new heading one level below it. Use rename_section with title for the new heading, and remove_section to delete the selected section. A section includes its subheadings. Use set_metadata with only the title, summary, or aliases that change.',
  "zh-CN":
    '按 @ref 或逻辑路径局部修改已完整读取的世界文档。documents 每项包含 target 与按顺序执行的 edits，合计最多 32 条编辑；只重发失败项。YAML 的 locator 是由 map key 或从 0 开始的数组下标组成的非空数组。add 或 replace 写入值，append 向既有数组追加元素，remove 删除节点。Markdown 的 locator 按层级列出从顶层小节到目标小节的准确标题文字，不含文档一级标题与 # 标记，例如 ["港口", "值守"]。replace_section 的 markdown 以同名同级标题开头，包含完整小节；目标缺失时可在已有父节下新增。add_section 的 locator 指向父节（新增顶层小节用 []），markdown 以比父节低一级的新标题开头。rename_section 用 title 改标题，remove_section 删除目标节。小节包括它的子节。set_metadata 只提供要改的 title、summary 或 aliases。',
};

const toolDescriptionsEn = (
  tabletop: boolean,
): Record<SettingAuthoringOperation, string> => ({
  list: "List the world root or a world/ subdirectory from the content package's current tree. Use media to list read-only image resources. The root also lists opening and control files. Each call returns the whole directory.",
  search:
    "Search literal source text in world documents in the content package's current tree. within may be world, a world/ directory or path, media, or @ref.",
  read: "Read world documents by world/ path or @ref, or read opening/control files and supported resources by exact path. Send a documents array of selectors; every successful item is complete and unpaginated. Existing document selectors are projected to @refs.",
  create:
    "Create a batch of world/ .yaml or .md documents atomically. For each entry supply a unique lowercase ASCII ref, path, title, summary, aliases, and body without a technical header. New documents in the same batch can reference one another in any order, including self-references. Runtime completes the storage envelopes. Created documents are already fully read.",
  write_file: `Replace a completely read world/ .yaml or .md document body while preserving its identity and metadata, or create/replace opening.md, control/frame.yaml, control/player-views.yaml, or control/blocks/*.md${tabletop ? " (control/gameplay.json is read-only; its resolution tools are selected by the author)" : ""}, plus control/followups.yaml and referenced prompts/*.md, renderers/*.html, scripts/*.js, regex/*.yaml and assets/* text resources for follow-ups or player-view presentations. path may also be an @ref. On a valid document, title, summary, and aliases may be given in the same write to update metadata (any subset; omitted fields are kept), but ref never changes. To repair a damaged world document, provide ref, title, summary, and aliases together; Runtime preserves any recoverable storage identity. Create new world documents with setting_create.`,
  patch: patchDescription.en,
  move: "Move completely read world documents to new world/ .yaml or .md logical paths in order, preserving identities and contents. Each entry has from and to; no existing destination is overwritten.",
  delete:
    "Permanently delete a batch of completely read world documents from the content-package current tree. Internal references among the deletion batch do not block deletion. Any remaining currentSituation, frame, player-view selector or surviving document $ref rejects the entire batch with exact blockers.",
});

const toolDescriptionsZhCN = (
  tabletop: boolean,
): Record<SettingAuthoringOperation, string> => ({
  list: "列出内容包当前树的 world 根目录或 world/ 子目录；media 列出只读图片素材；根目录同时列出 opening 和 control 专用文件，每次整份返回。",
  search:
    "在内容包当前树的 world 文档中按原文字面搜索；within 可为 world、world/ 目录或路径、media 或 @ref。",
  read: "按 world/ 路径或 @ref 读取世界文档，或按精确路径读取 opening/control 及受支持的资源；documents 传选择值数组，每个成功项完整返回，不截断或分页。既有文档选择值自动投影为 @ref。",
  create:
    "原子创建一批 world/ 下的 .yaml 或 .md 文档；每项提供唯一的小写 ASCII ref、路径、标题、摘要、别名和不含技术头的正文。同批文档可不论顺序互相引用或自引用。Runtime 自行完成存储封装；创建成功的文档视为已经完整读取。",
  write_file: `整份替换已完整读取的 world/ .yaml 或 .md 正文并保留身份和元信息，或创建／替换 opening.md、control/frame.yaml、control/player-views.yaml、control/blocks/*.md${tabletop ? "（control/gameplay.json 只读，判定工具由作者在界面选择）" : ""}，以及 control/followups.yaml 和后置请求或玩家视图呈现引用的 prompts/*.md、renderers/*.html、scripts/*.js、regex/*.yaml、assets/* 文本资源。path 也可以是 @ref。有效文档可在同一次写入中提供 title、summary、aliases 的任意子集更新元信息，未提供的保持不变，但 ref 不能改。修复损坏世界文档时同时提供 ref、title、summary、aliases，Runtime 会保留仍可恢复的存储身份。新建世界文档使用 setting_create。`,
  patch: patchDescription["zh-CN"],
  move: "按顺序把已完整读取的世界文档移动到新的 world/ .yaml 或 .md 逻辑路径，保留身份与内容；每项提供 from 和 to，不覆盖已有路径。",
  delete:
    "从内容包当前树永久删除一批已完整读取的 world 文档。同批内部引用不阻挡；若 currentSituation、frame、player-view selector 或批外存活文档的 $ref 仍引用其中成员，Runtime 拒绝整批并返回精确阻挡位置。",
});

const worldRevisionDescriptionsEn = (
  tabletop: boolean,
): Record<SettingAuthoringOperation, string> => ({
  list: "List the state root or a state/ subdirectory from the world revision worktree. Use media to list read-only image resources. The root also lists control files. Each call returns the whole directory.",
  search:
    "Search literal source text in world documents in the world revision worktree. within may be state, a state/ directory or path, media, or @ref.",
  read: "Read world documents by state/ path or @ref, or read control files and supported resources by exact path. Send a documents array of selectors; every successful item is complete and unpaginated. Existing document selectors are projected to @refs. opening.md is unavailable.",
  create:
    "Create a batch of state/ .yaml or .md documents atomically. For each entry supply a unique lowercase ASCII ref, path, title, summary, aliases, and body without a technical header. New documents in the same batch can reference one another in any order, including self-references. Runtime completes the storage envelopes. Created documents are already fully read.",
  write_file: `For limited edits to an existing world document, use world_revision_patch. For independent locations use a patch group with ordered edits. Use this tool when the entire body of a completely read state/ .yaml or .md document needs replacement, preserving its identity and metadata, or to create/replace control/frame.yaml, control/player-views.yaml, or control/blocks/*.md, plus control/followups.yaml and referenced prompts/*.md, renderers/*.html, scripts/*.js, regex/*.yaml and assets/* text resources for follow-ups or player-view presentations.${tabletop ? " Replacing the existing control/gameplay.json is allowed only if both the gameplay mode and resolution scheme stay unchanged." : ""} path may also be an @ref. On a valid document, title, summary, and aliases may be given in the same write to update metadata (any subset; omitted fields are kept), but ref never changes. To repair a damaged world document, provide ref, title, summary, and aliases together; Runtime preserves any recoverable storage identity. Create new world documents with world_revision_create.`,
  patch: patchDescription.en,
  move: "Move completely read world documents to new state/ .yaml or .md logical paths in order, preserving identities and contents. Each entry has from and to; no existing destination is overwritten.",
  delete:
    "Permanently delete a batch of completely read state/ documents in the world revision worktree. Internal references among the deletion batch do not block deletion. Remaining currentSituation, frame, maintenance.clock, player-view selector or surviving document $ref references reject the entire batch with exact blockers.",
});

const worldRevisionDescriptionsZhCN = (
  tabletop: boolean,
): Record<SettingAuthoringOperation, string> => ({
  list: "列出世界修订工作树的 state 根目录或 state/ 子目录；media 列出只读图片素材；根目录同时列出 control 文件，每次整份返回。",
  search:
    "在世界修订工作树的 state 文档中按原文字面搜索；within 可为 state、state/ 目录或路径、media 或 @ref。",
  read: "按 state/ 路径或 @ref 读取世界文档，或按精确路径读取 control 文件及受支持资源；documents 传选择值数组，每个成功项完整返回，不截断或分页。既有文档选择值自动投影为 @ref。不提供 opening.md。",
  create:
    "原子创建一批 state/ 下的 .yaml 或 .md 文档；每项提供唯一的小写 ASCII ref、路径、标题、摘要、别名和不含技术头的正文。同批文档可不论顺序互相引用或自引用。Runtime 自行完成存储封装；创建成功的文档视为已经完整读取。",
  write_file: `既有世界文档的局部改动使用 world_revision_patch。同一文档的多个独立位置用 patch 的同一组 edits。已完整读取的 state/ .yaml 或 .md 确需整文重写时用本工具替换正文并保留身份和元信息。本工具也可创建／替换 control/frame.yaml、control/player-views.yaml、control/blocks/*.md，以及 control/followups.yaml 和后置请求或玩家视图呈现引用的 prompts/*.md、renderers/*.html、scripts/*.js、regex/*.yaml、assets/* 文本资源。${tabletop ? "替换既有 control/gameplay.json 时，玩法模式和判定方案必须保持不变。" : ""}path 也可以是 @ref。有效文档可在同一次写入中提供 title、summary、aliases 的任意子集更新元信息，未提供的保持不变，但 ref 不能改。修复损坏世界文档时同时提供 ref、title、summary、aliases，Runtime 会保留仍可恢复的存储身份。新建世界文档使用 world_revision_create。`,
  patch: patchDescription["zh-CN"],
  move: "按顺序把已完整读取的世界文档移动到新的 state/ .yaml 或 .md 逻辑路径，保留身份与内容；每项提供 from 和 to，不覆盖已有路径。",
  delete:
    "从世界修订工作树的 state/ 目录下永久删除一批已完整读取的世界文档。同批内部引用不阻挡；若 currentSituation、frame、maintenance.clock、player-view selector 或批外存活文档的 $ref 仍引用其中成员，Runtime 拒绝整批并返回精确阻挡位置。",
});

function worldRevisionUnavailablePath(
  path: string,
  locale: AppLocale,
): string | null {
  if (path === "opening.md")
    return localized(
      locale,
      "opening.md is immutable after a world has been created. Edit state/* or control/* instead.",
      "世界创建后 opening.md 已成为不可变创世叙事。请改写 state/* 或 control/*。",
    );
  if (path === "world" || path.startsWith("world/"))
    return localized(
      locale,
      "World revision exposes only state/* and control/* logical paths; use those instead.",
      "世界修订只公开 state/* 与 control/* 逻辑路径；请改用这两类路径。",
    );
  return null;
}

/** The content package's setting improvement: templates it edits, `world/` paths, and `opening.md`. */
export const contentPackageAuthoringSurface: SettingAuthoringSurface = {
  layout: "content_package",
  root: "world",
  toolPrefix: "setting",
  opening: true,
  phrases: {
    en: {
      tree: "the content package's current tree",
      bareTree: "the content package current tree",
      noun: "the content package",
      slug: "content-package",
      directoryHeading: "Setting directory",
    },
    "zh-CN": {
      tree: "内容包当前树",
      bareTree: "内容包当前树",
      noun: "内容包",
      slug: "content-package",
      directoryHeading: "设定目录",
    },
  },
  descriptions: {
    en: toolDescriptionsEn,
    "zh-CN": toolDescriptionsZhCN,
  },
  unavailablePath: () => null,
};

/** A world revision: the state/control worktree of a world already in play. */
export const worldRevisionAuthoringSurface: SettingAuthoringSurface = {
  layout: "world_revision",
  root: "state",
  toolPrefix: "world_revision",
  opening: false,
  phrases: {
    en: {
      tree: "the world revision worktree",
      bareTree: "the world revision worktree",
      noun: "the world revision worktree",
      slug: "world-revision",
      directoryHeading: "World revision directory",
    },
    "zh-CN": {
      tree: "世界修订工作树",
      bareTree: "世界修订工作树",
      noun: "世界修订工作树",
      slug: "world-revision",
      directoryHeading: "世界修订目录",
    },
  },
  descriptions: {
    en: worldRevisionDescriptionsEn,
    "zh-CN": worldRevisionDescriptionsZhCN,
  },
  unavailablePath: worldRevisionUnavailablePath,
};

function authoringToolName(
  surface: SettingAuthoringSurface,
  operation: SettingAuthoringOperation,
): string {
  return `${surface.toolPrefix}_${operation}`;
}

function authoringOperation(
  surface: SettingAuthoringSurface,
  name: string,
): SettingAuthoringOperation | null {
  return (
    authoringOperations.find(
      (operation) => authoringToolName(surface, operation) === name,
    ) ?? null
  );
}

interface ReadAuthorizations {
  snapshotId: string;
  worldDocumentIds: Set<string>;
  damagedWorldPaths: Set<string>;
  opaquePaths: Set<string>;
}

interface QueryResult {
  ok: boolean;
  markdown: string;
}

export class SettingAuthoringTransaction {
  readonly #baseFiles: ContentTreeFile[];
  readonly #locale: AppLocale;
  readonly #surface: SettingAuthoringSurface;
  readonly #preview: (snapshot: WorldDocumentStore) => PromptPreview;
  readonly #validateFiles: (files: readonly ContentTreeFile[]) => void;
  readonly #additionalToolNames: readonly string[];
  #snapshot: WorldDocumentStore;
  #reads: ReadAuthorizations;
  #review: SettingAuthoringReview | undefined;
  #currentReview() {
    return (this.#review ??= this.#inspect());
  }

  constructor(input: {
    baseFiles: readonly ContentTreeFile[];
    mediaAssets?: readonly MediaReference[] | undefined;
    locale?: AppLocale;
    surface?: SettingAuthoringSurface;
    preview: (snapshot: WorldDocumentStore) => PromptPreview;
    validateFiles?: (files: readonly ContentTreeFile[]) => void;
    /** Tools the same interface also provides; named in unknown-tool rejections only. */
    additionalToolNames?: readonly string[];
    authorization?: SettingAuthoringAuthorization | null;
    revision?: string;
  }) {
    this.#baseFiles = cloneFiles(input.baseFiles);
    this.#locale = input.locale ?? defaultAppLocale;
    this.#surface = input.surface ?? contentPackageAuthoringSurface;
    this.#preview = input.preview;
    this.#validateFiles = input.validateFiles ?? (() => undefined);
    this.#additionalToolNames = input.additionalToolNames ?? [];
    this.#snapshot = WorldDocumentStore.open({
      layout: this.#surface.layout,
      files: cloneFiles(input.baseFiles),
      mediaAssets: input.mediaAssets,
    });
    const authorization =
      input.authorization?.revision === (input.revision ?? this.#snapshot.id)
        ? input.authorization
        : null;
    this.#reads = {
      snapshotId: this.#snapshot.id,
      worldDocumentIds: new Set(authorization?.readWorldDocumentIds ?? []),
      damagedWorldPaths: new Set(
        authorization?.readableDamagedWorldPaths ?? [],
      ),
      opaquePaths: new Set(authorization?.readOpaquePaths ?? []),
    };
    this.#review = this.#inspect();
  }

  files(): ContentTreeFile[] {
    return cloneFiles(this.#snapshot.files);
  }

  review(): SettingAuthoringReview {
    return structuredClone(this.#currentReview());
  }

  authorization(revision: string): SettingAuthoringAuthorization {
    return {
      revision,
      readWorldDocumentIds: [...this.#reads.worldDocumentIds].sort(),
      readableDamagedWorldPaths: [...this.#reads.damagedWorldPaths].sort(),
      readOpaquePaths: [...this.#reads.opaquePaths].sort(),
    };
  }

  execute(
    calls: readonly ModelHostToolCall[],
    proposals: ReadonlyMap<string, MediaProposalResult> = new Map(),
  ): SettingAuthoringToolResult[] {
    const normalized = calls.map((call) =>
      normalizeCall(
        call,
        this.#surface,
        this.#locale,
        this.#additionalToolNames,
      ),
    );
    const results: SettingAuthoringToolResult[] = [];
    const responseBase = this.files();
    const proposalRefs = mediaProposalRefs(proposals);
    let lastSuccessfulWrite = -1;

    for (const call of normalized) {
      if (call.rejection !== undefined) {
        results.push({
          toolCallId: call.id,
          markdown: `${localized(this.#locale, "# Runtime tool rejected", "# Runtime 工具拒绝")}\n\n${call.rejection}`,
          isError: true,
          changes: [],
        });
        continue;
      }
      if (call.name === mediaProposalToolName) {
        const result = proposals.get(call.id);
        results.push({
          toolCallId: call.id,
          markdown:
            result?.markdown ??
            localized(
              this.#locale,
              "Image registration was not available in this response.",
              "本次请求不能登记图片。",
            ),
          isError: result?.ok !== true,
          changes: [],
        });
        continue;
      }
      if (call.name === suggestTitleToolName) {
        const title = suggestedTitleFromSettingCall(call);
        const result =
          title === undefined
            ? failure(
                localized(
                  this.#locale,
                  `Send only a plain, single-line title of 1 to ${localDisplayNameLimit} characters. Use real Unicode characters.`,
                  `请只提交 1～${localDisplayNameLimit} 字符的单行纯文本书名，使用真实的 Unicode 字符。`,
                ),
                this.#locale,
              )
            : success(
                localized(
                  this.#locale,
                  "Title suggestion recorded for the author to review.",
                  "已记录候选书名，供作者确认。",
                ),
              );
        results.push(toToolResult(call.id, result, []));
        continue;
      }
      const before = this.files();
      const unavailable =
        call.operation === "list" || call.operation === "search"
          ? unavailableArgument(this.#surface, call.arguments, this.#locale)
          : null;
      if (unavailable !== null) {
        results.push({
          toolCallId: call.id,
          markdown: `# Runtime tool rejected\n\n${unavailable}`,
          isError: true,
          changes: [],
        });
        continue;
      }
      if (call.operation === "list" || call.operation === "search") {
        results.push(toToolResult(call.id, this.#executeRead(call), []));
        continue;
      }
      const result = this.#executeDocumentBatch(call, proposalRefs);
      results.push(
        toToolResult(
          call.id,
          result,
          result.ok ? fileDiff(before, this.#snapshot.files) : [],
        ),
      );
      if (result.ok && call.operation !== "read") {
        lastSuccessfulWrite = results.length - 1;
        if (results.at(-1)!.changes.length) this.#review = undefined;
      }
    }

    if (lastSuccessfulWrite >= 0) {
      const settled = results[lastSuccessfulWrite]!;
      // The stored review stays cumulative for the whole user request; the
      // model only needs what this tool response changed.
      settled.markdown = `${settled.markdown}\n\n${renderAutomaticReview(
        this.#currentReview(),
        fileDiff(responseBase, this.#snapshot.files),
        this.#snapshot,
        this.#surface,
        this.#locale,
      )}`;
    }
    normalized.forEach((call, index) => {
      const notes = [
        ...(call.coerced.length === 0
          ? []
          : [renderCoercionNote(call.coerced, this.#locale)]),
        ...(call.alias === undefined
          ? []
          : [renderToolAliasNote(call.alias, call.name, this.#locale)]),
      ];
      if (notes.length === 0) return;
      const result = results[index]!;
      result.markdown = `${result.markdown}\n\n${notes.join("\n\n")}`;
    });
    return results;
  }

  #executeRead(call: NormalizedCall): QueryResult {
    if (call.operation === "list") {
      const review = this.#currentReview();
      return listDocuments(
        this.#snapshot,
        call.arguments,
        this.#surface,
        this.#locale,
        directoryScope(
          this.#snapshot,
          this.#reads,
          review.preview,
          this.#surface,
          this.#locale,
          review.diagnostics.map((d) => d.message).join(" · "),
        ),
      );
    }
    if (call.operation === "search")
      return searchDocuments(
        this.#snapshot,
        call.arguments,
        this.#surface,
        this.#locale,
      );
    if (call.operation === "read")
      return readDocument(
        this.#snapshot,
        call.arguments,
        this.#reads,
        this.#surface,
        this.#locale,
      );
    return failure(`Unsupported read tool: ${call.name}`, this.#locale);
  }

  #executeDocumentBatch(
    call: NormalizedCall,
    proposalRefs: ReadonlyMap<string, string | null>,
  ): QueryResult {
    const checked = checkDocumentBatch(call.arguments, call.name, this.#locale);
    if ("problem" in checked) return failure(checked.problem, this.#locale);
    const entries = checked.value;
    if (call.operation === "patch") {
      const problem = patchEditCountProblem(entries, call.name, this.#locale);
      if (problem !== null) return failure(problem, this.#locale);
    }

    const snapshot = this.#snapshot;
    if (call.operation === "create" || call.operation === "delete") {
      try {
        const reads = cloneReads(this.#reads);
        if (call.operation === "delete") {
          const deleted = deleteWorldDocuments(
            snapshot,
            entries,
            reads,
            this.#surface,
            this.#locale,
          );
          this.#validateFiles(deleted.snapshot.files);
          this.#snapshot = deleted.snapshot;
          this.#reads = reads;
          return success(deleted.markdown);
        }
        const commands = entries.map((entry, index) => {
          try {
            if (!isRecord(entry))
              throw new SettingAuthoringError("Expected a document object.");
            this.#assertAvailable(entry);
            return createWorldDocumentCommand(
              entry,
              this.#surface,
              this.#locale,
              index,
            );
          } catch (error) {
            throw new SettingAuthoringError(this.#itemError(index, error));
          }
        });
        const revised = snapshot.revise({ commands }, proposalRefs);
        if (!revised.ok)
          return failure(
            revised.diagnostics
              .map(
                (diagnostic) =>
                  `${diagnostic.commandIndex === null ? "" : `${localized(this.#locale, "Document", "文档")} ${diagnostic.commandIndex + 1}: `}${renderRevisionFailure([diagnostic], this.#surface, this.#locale)}`,
              )
              .join("\n"),
            this.#locale,
          );
        this.#acceptRevision(revised, reads);
        return success(
          renderWorldWriteSuccess(revised.changes, this.#locale, true),
        );
      } catch (error) {
        return this.#failure(error);
      }
    }

    const results = entries.map((entry, index) => {
      try {
        if (call.operation === "read") {
          const args = { path: requiredString(entry, "document") };
          this.#assertAvailable(args);
          return this.#executeRead({ ...call, arguments: args });
        }
        if (call.operation === "patch")
          return this.#executePatchGroup(entry, index, proposalRefs);
        if (!isRecord(entry))
          throw new SettingAuthoringError("Expected a document object.");
        this.#assertAvailable(entry);
        return this.#executeWrite({ ...call, arguments: entry }, proposalRefs);
      } catch (error) {
        return this.#failure(error);
      }
    });
    const ok = results.some(({ ok }) => ok);
    const markdown = results
      .map((result, index) => {
        const entry: unknown = entries[index];
        const target =
          typeof entry === "string"
            ? entry
            : isRecord(entry)
              ? call.operation === "patch"
                ? entry.target
                : (entry.target ?? entry.path ?? entry.from)
              : undefined;
        const displayTarget =
          typeof target === "string" &&
          this.#surface.unavailablePath(target, this.#locale) === null
            ? ` · ${target}`
            : call.operation === "patch" && typeof target !== "string"
              ? ` · ${patchGroupTitle(entry, this.#locale)}`
              : "";
        return `## ${localized(this.#locale, "Document", "文档")} ${index + 1}${displayTarget} — ${localized(this.#locale, result.ok ? "accepted" : "failed", result.ok ? "已接受" : "失败")}

${result.markdown}`;
      })
      .join("\n\n");
    return {
      ok,
      markdown:
        call.operation === "patch" && ok && results.some((item) => !item.ok)
          ? markdown +
            "\n\n" +
            localized(
              this.#locale,
              "Some document groups were accepted. Resend only failed groups or edits, not accepted writes.",
              "部分文档组已接受。只补发失败的文档组或编辑，不要重复已接受的写入。",
            )
          : markdown,
    };
  }

  #assertAvailable(args: Record<string, unknown>): void {
    const unavailable = unavailableArgument(this.#surface, args, this.#locale);
    if (unavailable !== null) throw new SettingAuthoringError(unavailable);
  }

  #failure(error: unknown): QueryResult {
    return failure(
      error instanceof Error
        ? error.message
        : `The ${this.#surface.phrases.en.slug} operation failed`,
      this.#locale,
    );
  }

  #itemError(index: number, error: unknown): string {
    return `${localized(this.#locale, "Document", "文档")} ${index + 1}: ${error instanceof Error ? error.message : "Invalid arguments"}`;
  }

  #acceptRevision(
    revised: Extract<ReturnType<WorldDocumentStore["revise"]>, { ok: true }>,
    reads: ReadAuthorizations,
  ): void {
    assertWorldWritesAuthorized(
      this.#snapshot.id,
      reads,
      revised.changes,
      this.#locale,
    );
    this.#validateFiles(revised.snapshot.files);
    rebaseReads(reads, revised.snapshot);
    for (const change of revised.changes)
      reads.worldDocumentIds.add(change.documentId);
    this.#snapshot = revised.snapshot;
    this.#reads = reads;
  }

  #executePatchGroup(
    input: unknown,
    index: number,
    proposalRefs: ReadonlyMap<string, string | null>,
  ): QueryResult {
    const checked = checkPatchGroup(input, index, this.#locale, false);
    if ("problem" in checked) return failure(checked.problem, this.#locale);
    const args = checked.value;
    this.#assertAvailable(args);
    const snapshot = this.#snapshot;
    const reads = cloneReads(this.#reads);
    const document = revisionTarget(
      requiredString(args.target, "target"),
      this.#surface,
    );
    const edits: WorldDocumentRevisionEdit[] = [];
    const indices: number[] = [];
    const notes = new Map<number, string>();
    for (const [index, raw] of args.edits.entries()) {
      try {
        if (!isRecord(raw))
          throw new SettingAuthoringError(
            localized(
              this.#locale,
              `Expected an edit object, got ${argumentTypeName(raw, this.#locale)}.`,
              `编辑必须是 JSON 对象，收到 ${argumentTypeName(raw, this.#locale)}。`,
            ),
          );
        edits.push(authoringPatchEdit(raw, this.#surface, this.#locale));
        indices.push(index);
      } catch (error) {
        notes.set(
          index,
          localized(this.#locale, "failed", "失败") +
            ": " +
            (error instanceof Error ? error.message : "Invalid edit"),
        );
      }
    }
    if (edits.length === 0)
      return failure(this.#editNotes(notes), this.#locale);
    const lookup = snapshot.query({ kind: "read_document", document });
    if (lookup.kind === "error")
      return failure(
        renderRevisionFailure(lookup.diagnostics, this.#surface, this.#locale),
        this.#locale,
      );
    if (lookup.kind !== "read_document")
      throw new Error("Unexpected world-document patch lookup result");
    assertSnapshotReadAuthorization(snapshot.id, reads);
    assertDocumentRead(reads, lookup.document, this.#locale);
    const revised = snapshot.revise(
      {
        commands: [{ kind: "patch", document, edits }],
      },
      proposalRefs,
    );
    const editDiagnostics = new Set<string>();
    for (const outcome of revised.editOutcomes) {
      const description =
        outcome.diagnostic === undefined
          ? undefined
          : renderRevisionFailure(
              [outcome.diagnostic],
              this.#surface,
              this.#locale,
            );
      if (description !== undefined) editDiagnostics.add(description);
      const note =
        !revised.ok || outcome.status === "failed"
          ? localized(this.#locale, "failed", "失败")
          : outcome.status === "no_op" || outcome.unchanged === true
            ? localized(this.#locale, "unchanged", "无变化")
            : localized(this.#locale, "applied", "已应用");
      notes.set(
        indices[outcome.editIndex]!,
        note + (description === undefined ? "" : ": " + description),
      );
    }
    if (!revised.ok)
      return failure(
        [
          this.#editNotes(notes),
          ...revised.diagnostics
            .map((diagnostic) =>
              renderRevisionFailure([diagnostic], this.#surface, this.#locale),
            )
            .filter((description) => !editDiagnostics.has(description)),
        ]
          .filter(Boolean)
          .join("\n"),
        this.#locale,
      );
    this.#acceptRevision(revised, reads);
    return success(
      [
        renderWorldWriteSuccess(revised.changes, this.#locale),
        this.#editNotes(notes),
      ].join("\n\n"),
    );
  }

  #editNotes(notes: Map<number, string>): string {
    return [...notes]
      .sort(([left], [right]) => left - right)
      .map(
        ([index, note]) =>
          `- ${localized(this.#locale, "Edit", "编辑")} ${index + 1}: ${note}`,
      )
      .join("\n");
  }

  #executeWrite(
    call: NormalizedCall,
    proposalRefs: ReadonlyMap<string, string | null>,
  ): QueryResult {
    const snapshot = this.#snapshot;
    const reads = cloneReads(this.#reads);
    try {
      if (isWorldWriteCall(call, this.#surface)) {
        const revised = snapshot.revise(
          {
            commands: worldRevisionCommands(
              snapshot,
              call,
              this.#surface,
              this.#locale,
            ),
          },
          proposalRefs,
        );
        if (!revised.ok)
          throw new SettingAuthoringError(
            renderRevisionFailure(
              revised.diagnostics,
              this.#surface,
              this.#locale,
            ),
          );
        this.#acceptRevision(revised, reads);
        return success(renderWorldWriteSuccess(revised.changes, this.#locale));
      }
      if (call.operation !== "write_file")
        throw new SettingAuthoringError(`Unsupported write tool: ${call.name}`);
      const changed = writeOpaque(
        snapshot,
        call,
        reads,
        this.#surface,
        this.#locale,
        proposalRefs,
      );
      this.#validateFiles(changed.snapshot.files);
      this.#snapshot = changed.snapshot;
      this.#reads = reads;
      return success(changed.markdown);
    } catch (error) {
      return this.#failure(error);
    }
  }

  #inspect(): SettingAuthoringReview {
    const inspection = inspectContentPackageCurrentTree(this.#snapshot.files, {
      requireOpening: this.#surface.opening,
      worldDocumentSnapshot: this.#snapshot,
    });
    const diff = fileDiff(this.#baseFiles, this.#snapshot.files);
    if (inspection.status !== "usable")
      return {
        status: "needs_repair",
        diff,
        diagnostics: inspection.issues.map(({ code, path, message }) => ({
          code,
          path,
          message: publicSettingDiagnosticMessage(
            code,
            message,
            this.#surface,
            this.#locale,
          ),
        })),
        preview: null,
        playCoverage: null,
      };
    try {
      const preview = structuredClone(this.#preview(this.#snapshot));
      return {
        status: "usable",
        diff,
        diagnostics: [],
        preview,
        playCoverage: buildSettingAuthoringPlayCoverage(
          this.#snapshot,
          preview,
          diff,
          this.#surface,
        ),
      };
    } catch (error: unknown) {
      return {
        status: "needs_repair",
        diff,
        diagnostics: [
          {
            code: "prompt_preview_failed",
            path: "control/frame.yaml",
            message:
              error instanceof Error
                ? error.message
                : "Prompt Preview failed for the current content tree",
          },
        ],
        preview: null,
        playCoverage: null,
      };
    }
  }
}

function renderAutomaticReview(
  review: SettingAuthoringReview,
  responseDiff: readonly SettingAuthoringDiff[],
  snapshot: WorldDocumentStore,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  if (review.status === "usable" && review.preview !== null) {
    const changed = responseDiff.length;
    const cumulative = review.diff.length;
    const changedPaths = new Set(responseDiff.map(({ path }) => path));
    const changedShortRefs = new Set(
      listQueryableWorldDocuments(snapshot)
        .filter(({ logicalPath }) => changedPaths.has(logicalPath))
        .map(({ shortRef }) => shortRef),
    );
    return `${localized(
      locale,
      `# Current-tree review passed\n\nContent-tree validation and the real Prompt Preview both passed. This tool response changed ${changed} file(s) in ${surface.phrases.en.noun}${cumulative === changed ? "" : `; ${cumulative} file(s) changed so far in this user request`}. Use this review and the coverage below to decide whether the current user request is satisfied or further edits are needed.`,
      `# 当前树自动检查通过\n\n内容树校验和真实 Prompt Preview 均已通过；本次工具响应修改${surface.phrases["zh-CN"].noun}中的 ${changed} 个文件${cumulative === changed ? "" : `，本次用户请求累计改动 ${cumulative} 个文件`}。请根据本次检查与下方覆盖报告判断当前用户要求是否已经满足，或是否还需修改。`,
    )}\n\n${renderPlayCoverage(
      buildSettingAuthoringPlayCoverage(
        snapshot,
        review.preview,
        responseDiff,
        surface,
      ),
      surface,
      locale,
    )}\n\n${renderWorldMaintenanceReport(
      review.preview.compilation.maintenance,
      changedShortRefs,
      locale,
    )}`;
  }
  return [
    localized(
      locale,
      "# Current-tree review needs repair",
      "# 当前树自动检查需要修复",
    ),
    "",
    ...review.diagnostics.map(
      ({ code, path, message }) => `- ${code} · ${path} · ${message}`,
    ),
    "",
    localized(
      locale,
      "Repair these diagnostics with the ordinary read/write tools. Runtime will run the review again after the next successful write call.",
      "请用普通读写工具修复这些诊断；下一个写调用成功后 Runtime 会再次自动检查。",
    ),
  ].join("\n");
}

// The same preview feeds the cumulative review, per-response diff and directory.
const coverageByPreview = new WeakMap<
  PromptPreview,
  {
    snapshot: WorldDocumentStore;
    coverage: ReturnType<typeof computeDocumentCoverage>;
  }
>();
function documentCoverage(
  snapshot: WorldDocumentStore,
  preview: PromptPreview,
) {
  const cached = coverageByPreview.get(preview);
  if (cached?.snapshot === snapshot) return cached.coverage;
  const coverage = computeDocumentCoverage(snapshot, preview);
  coverageByPreview.set(preview, { snapshot, coverage });
  return coverage;
}
function computeDocumentCoverage(
  snapshot: WorldDocumentStore,
  preview: PromptPreview,
) {
  const documents = listQueryableWorldDocuments(snapshot);
  const byShortRef = new Map(
    documents.map((document) => [document.shortRef, document]),
  );
  const { fullInjected, nodeInjected, catalogSummary, injectedSelections } =
    worldMaterialCoverage(preview.compilation.coverage);

  const referencedFromInjected = new Set<string>();
  for (const selection of injectedSelections) {
    const descriptor = byShortRef.get(selection.shortRef);
    if (descriptor === undefined) continue;
    const locator =
      selection.locator ??
      (descriptor.codec === "yaml" ? ({ yaml: [] } as const) : null);
    if (locator === null) continue;
    const selected = snapshot.query({
      kind: "select_node",
      document: { shortRef: selection.shortRef },
      locator,
    });
    if (selected.kind !== "select_node") continue;
    for (const reference of selected.references)
      referencedFromInjected.add(reference.target.shortRef);
  }

  const enabledWorldInstructionPaths = new Set(
    preview.compilation.logicalMessages
      .flatMap(({ blocks }) => blocks)
      .flatMap(({ source }) =>
        source.startsWith("world:control/blocks/")
          ? [source.slice("world:".length)]
          : [],
      ),
  );

  const accessByPath = new Map<string, SettingAuthoringPlayAccess>();
  const totals: SettingAuthoringPlayCoverage["totals"] = {
    fullInjected: 0,
    nodeInjected: 0,
    catalogSummary: 0,
    referencedFromInjected: 0,
    onDemand: 0,
  };
  for (const document of documents) {
    const access = fullInjected.has(document.shortRef)
      ? "full_injected"
      : nodeInjected.has(document.shortRef)
        ? "node_injected"
        : catalogSummary.has(document.shortRef)
          ? "catalog_summary"
          : referencedFromInjected.has(document.shortRef)
            ? "referenced_from_injected"
            : "on_demand";
    accessByPath.set(document.logicalPath, access);
    incrementPlayCoverageTotal(totals, access);
  }

  return {
    totals,
    accessByPath,
    enabledWorldInstructionPaths,
    injectedSelections,
  };
}

function buildSettingAuthoringPlayCoverage(
  snapshot: WorldDocumentStore,
  preview: PromptPreview,
  diff: readonly SettingAuthoringDiff[],
  surface: SettingAuthoringSurface,
): SettingAuthoringPlayCoverage {
  const { totals, accessByPath, enabledWorldInstructionPaths } =
    documentCoverage(snapshot, preview);
  return {
    totals,
    changed: diff.map(({ path, before, after }) => {
      const movedTo =
        after === null
          ? movedDocumentPath(before, path, snapshot, surface)
          : null;
      const access =
        movedTo !== null
          ? "moved"
          : changedPathPlayAccess(
              path,
              after,
              accessByPath,
              enabledWorldInstructionPaths,
            );
      return {
        path,
        access,
        detail: playAccessDetail(access, surface),
        ...(movedTo === null ? {} : { movedTo }),
      };
    }),
  };
}

/**
 * A deleted-looking world document whose identity survives at another path
 * was moved, not removed: the old path is reported with its new location.
 */
function movedDocumentPath(
  before: string | null,
  path: string,
  snapshot: WorldDocumentStore,
  surface: SettingAuthoringSurface,
): string | null {
  if (before === null) return null;
  const previous = WorldDocumentStore.open({
    layout: surface.layout,
    files: [{ path, contents: before }],
    mediaAssets: snapshot.mediaAssets,
  });
  if (previous.status !== "usable") return null;
  const identity = previous.query({
    kind: "read_document",
    document: { logicalPath: path },
  });
  if (identity.kind !== "read_document" || !identity.ok) return null;
  const current = snapshot.query({
    kind: "read_document",
    document: { documentId: identity.scope.document.documentId },
  });
  if (current.kind !== "read_document" || !current.ok) return null;
  return current.scope.document.logicalPath === path
    ? null
    : current.scope.document.logicalPath;
}

function changedPathPlayAccess(
  path: string,
  after: string | null,
  accessByPath: ReadonlyMap<string, SettingAuthoringPlayAccess>,
  enabledWorldInstructionPaths: ReadonlySet<string>,
): SettingAuthoringPlayAccess {
  if (after === null) return "removed";
  if (path === "opening.md") return "opening_genesis";
  if (path === "control/player-views.yaml") return "player_view";
  if (path.startsWith("control/blocks/"))
    return enabledWorldInstructionPaths.has(path)
      ? "play_control"
      : "unused_control";
  if (path.startsWith("control/")) return "play_control";
  return accessByPath.get(path) ?? "on_demand";
}

function incrementPlayCoverageTotal(
  totals: SettingAuthoringPlayCoverage["totals"],
  access: SettingAuthoringPlayAccess,
): void {
  if (access === "full_injected") totals.fullInjected += 1;
  else if (access === "node_injected") totals.nodeInjected += 1;
  else if (access === "catalog_summary") totals.catalogSummary += 1;
  else if (access === "referenced_from_injected")
    totals.referencedFromInjected += 1;
  else if (access === "on_demand") totals.onDemand += 1;
}

function playAccessDetail(
  access: SettingAuthoringPlayAccess,
  surface: SettingAuthoringSurface,
): string {
  const details: Record<SettingAuthoringPlayAccess, string> = {
    full_injected: "complete body is injected into every fresh play context",
    node_injected: "only a selected node is injected into fresh play context",
    catalog_summary: "catalog injects title, summary, and short reference only",
    referenced_from_injected:
      "an injected YAML selection exposes a direct short reference",
    on_demand:
      "available only through directory, literal search, and exact read",
    opening_genesis:
      "committed as genesis narrative and excluded from later fresh context",
    play_control: "compiled as immutable play-author control",
    unused_control:
      "not enabled by control/frame.yaml and unavailable to ordinary play AI",
    player_view: "projected through exact player-view selectors",
    moved: "its document identity continues at the new path",
    removed: `removed from ${surface.phrases.en.bareTree}`,
  };
  return details[access];
}

function renderPlayCoverage(
  coverage: SettingAuthoringPlayCoverage,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  const labels = accessLabels(surface, locale);
  const maximumReportedChanges = 64;
  const reportedChanges = coverage.changed.slice(0, maximumReportedChanges);
  const changed = reportedChanges.map(({ path, access, movedTo }) => {
    if (access === "moved" && movedTo !== undefined)
      return localized(
        locale,
        `- ${path} — moved to ${movedTo}`,
        `- ${path} — 已移动到 ${movedTo}`,
      );
    return `- ${path} — ${labels[access]}`;
  });
  const onDemand = coverage.changed.filter(
    ({ access }) => access === "on_demand",
  );
  const unusedControl = coverage.changed.filter(
    ({ access }) => access === "unused_control",
  );
  return [
    localized(locale, "# Play-consumption coverage", "# 游玩读取覆盖"),
    "",
    localized(
      locale,
      `World documents: ${coverage.totals.fullInjected} full text injected; ${coverage.totals.nodeInjected} node-only; ${coverage.totals.catalogSummary} catalog-summary-only; ${coverage.totals.referencedFromInjected} directly referenced; ${coverage.totals.onDemand} on-demand-only.`,
      `世界文档：${coverage.totals.fullInjected} 份全文注入；${coverage.totals.nodeInjected} 份仅节点注入；${coverage.totals.catalogSummary} 份仅目录摘要；${coverage.totals.referencedFromInjected} 份由已注入内容直接引用；${coverage.totals.onDemand} 份仅按需发现。`,
    ),
    "",
    ...(changed.length > 0
      ? changed
      : [localized(locale, "- No changed files", "- 没有改动文件")]),
    ...(coverage.changed.length > reportedChanges.length
      ? [
          localized(
            locale,
            `- ${coverage.changed.length - reportedChanges.length} additional changed file(s) omitted from this compact report`,
            `- 此精简报告另省略 ${coverage.changed.length - reportedChanges.length} 个改动文件`,
          ),
        ]
      : []),
    ...(onDemand.length > 0
      ? [
          "",
          localized(
            locale,
            "Changed world documents marked on-demand only are not present in a fresh play prompt. If play should discover them reliably, consider adding a catalog, injected reference, or world instruction.",
            "标为仅按需发现的改动世界文档不会出现在全新游玩提示中；如果游玩应可靠发现它们，请考虑增加目录、由已注入内容建立引用，或加入世界指令。",
          ),
        ]
      : []),
    ...(unusedControl.length > 0
      ? [
          "",
          localized(
            locale,
            "Changed control blocks not enabled by control/frame.yaml never reach ordinary play AI. Add each intended block to frame.instructions or remove the unused file.",
            "未被 control/frame.yaml 启用的改动控制块不会进入普通游玩 AI；请把确实需要的块加入 frame.instructions，或删除无用文件。",
          ),
        ]
      : []),
  ].join("\n");
}

interface NormalizedCall {
  id: string;
  name: string;
  /** The file operation, when the call names one. */
  operation: SettingAuthoringOperation | null;
  arguments: Record<string, unknown>;
  /** Argument paths the model sent as JSON strings and Runtime parsed. */
  coerced: string[];
  /** The name the model sent when Runtime restored it to `name` by alias. */
  alias?: string;
  /** Set when the name matches no tool of this surface; the call is refused. */
  rejection?: string;
}

class SettingAuthoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingAuthoringError";
  }
}

function normalizeCall(
  call: ModelHostToolCall,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  additionalToolNames: readonly string[],
): NormalizedCall {
  const cloned = isRecord(call.arguments)
    ? structuredClone(call.arguments)
    : {};
  const definitions = authoringToolDefinitions(
    surface,
    locale,
    fictionGameplay,
  );
  const provided = definitions.map(({ name }) => name);
  const resolved = resolveToolName(call.name, provided);
  if (resolved.kind === "rejected")
    return {
      id: call.id,
      name: call.name,
      operation: null,
      arguments: cloned,
      coerced: [],
      rejection: unknownToolMessage(
        call.name,
        [...provided, ...additionalToolNames],
        locale,
      ),
    };
  const name = resolved.name;
  const invalidJson = invalidToolArgumentsProblem(call.arguments, locale);
  if (invalidJson !== null || !isRecord(call.arguments))
    return {
      id: call.id,
      name,
      operation: authoringOperation(surface, name),
      arguments: cloned,
      coerced: [],
      rejection:
        invalidJson ??
        localized(
          locale,
          `Tool arguments must be a JSON object; received ${argumentTypeName(call.arguments, locale)}.`,
          `工具参数必须是 JSON 对象，收到 ${argumentTypeName(call.arguments, locale)}。`,
        ),
    };
  const schema = definitions.find(
    (definition) => definition.name === name,
  )?.inputSchema;
  const repaired =
    schema === undefined || name === suggestTitleToolName
      ? { arguments: cloned, coerced: [] }
      : coerceToolArguments(schema, cloned);
  return {
    id: call.id,
    name,
    operation: authoringOperation(surface, name),
    arguments: repaired.arguments as Record<string, unknown>,
    coerced: repaired.coerced,
    ...(resolved.kind === "alias" ? { alias: resolved.declared } : {}),
  };
}

function unknownToolMessage(
  name: string,
  provided: readonly string[],
  locale: AppLocale,
): string {
  return locale === "zh-CN"
    ? `${name} 不是本界面提供的工具。可用工具：${provided.join(", ")}。`
    : `${name} is not a tool on this surface. Available tools: ${provided.join(", ")}.`;
}

/**
 * Rejects a call that names a path outside the surface before any store work.
 * The check covers every path-like argument, so a read and a write fail alike.
 */
function unavailableArgument(
  surface: SettingAuthoringSurface,
  args: Record<string, unknown>,
  locale: AppLocale,
): string | null {
  for (const field of ["path", "directory", "within", "from", "to", "target"])
    if (typeof args[field] === "string") {
      const message = surface.unavailablePath(args[field], locale);
      if (message !== null) return message;
    }
  return null;
}

function isWorldWriteCall(
  call: NormalizedCall,
  surface: SettingAuthoringSurface,
): boolean {
  if (call.operation === "move") return true;
  return (
    call.operation === "write_file" &&
    typeof call.arguments.path === "string" &&
    (call.arguments.path.startsWith(`${surface.root}/`) ||
      call.arguments.path.startsWith("@"))
  );
}

/**
 * A world write may need two revision commands: the body write, then a
 * metadata patch for any title, summary or aliases given on a valid document.
 * Both target the same logical path, so they apply in one revision.
 */
function worldRevisionCommands(
  snapshot: WorldDocumentStore,
  call: NormalizedCall,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): WorldDocumentRevisionCommand[] {
  if (call.operation === "move") {
    if (!hasOnly(call.arguments, ["from", "to"]))
      throw new SettingAuthoringError("Move requires only from and to.");
    return [
      {
        kind: "move",
        document: revisionTarget(
          requiredString(call.arguments.from, "from"),
          surface,
        ),
        toLogicalPath: safeWorldDocumentPath(
          requiredString(call.arguments.to, "to"),
          surface,
          locale,
        ),
      },
    ];
  }
  const logicalPath = writeFileLogicalPath(
    snapshot,
    requiredString(call.arguments.path, "path"),
    surface,
    locale,
  );
  const request = worldWriteRequest(
    snapshot,
    logicalPath,
    call.arguments,
    surface,
    locale,
  );
  const write: WorldDocumentWriteRevisionCommand = {
    kind: "write",
    logicalPath,
    contents: request.contents,
  };
  if (request.metadata === null) return [write];
  return [
    write,
    {
      kind: "patch",
      document: { logicalPath },
      edits: [{ op: "set_metadata", ...request.metadata }],
    },
  ];
}

/** Resolves `@ref` write targets to their logical path; paths are checked as before. */
function writeFileLogicalPath(
  snapshot: WorldDocumentStore,
  path: string,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  if (!path.startsWith("@"))
    return safeWorldDocumentPath(path, surface, locale);
  const selector = documentSelector(path, surface);
  if (selector === null)
    throw new SettingAuthoringError(
      localized(
        locale,
        `${authoringToolName(surface, "write_file")}.path must be an @ref or ${surface.root}/ document path`,
        `${authoringToolName(surface, "write_file")}.path 必须是 @ref 或 ${surface.root}/ 文档路径`,
      ),
    );
  const resolved = snapshot.query({
    kind: "read_document",
    document: selector,
  });
  if (resolved.kind === "error")
    throw new SettingAuthoringError(
      localized(locale, `Unknown document ${path}`, `未知文档 ${path}`),
    );
  if (resolved.kind !== "read_document")
    throw new Error("Unexpected world-document write lookup result");
  if (resolved.document.mediaAsset)
    throw new SettingAuthoringError(
      localized(locale, "Image resources are read-only", "图片素材是只读的"),
    );
  return resolved.document.logicalPath;
}

function createWorldDocumentCommand(
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  index: number,
): WorldDocumentRevisionCommand {
  if (!hasOnly(args, ["path", "ref", "title", "summary", "aliases", "body"]))
    throw new SettingAuthoringError(
      `${authoringToolName(surface, "create")} accepts only path, ref, title, summary, aliases, and body`,
    );
  const logicalPath = safeWorldDocumentPath(
    requiredString(args.path, "path"),
    surface,
    locale,
  );
  const ref = requiredSettingRef(args.ref, locale);
  const title = requiredString(args.title, "title");
  const summary = requiredString(args.summary, "summary");
  const aliases = requiredAliases(args.aliases);
  const body = requiredString(args.body, "body");
  assertNoLiteralUnicodeEscapes({ ref, title, summary, aliases, body }, locale);
  return {
    kind: "create",
    temporaryName: `setting-document-${index + 1}`,
    logicalPath,
    codec: logicalPath.endsWith(".md") ? "markdown" : "yaml",
    refHint: ref,
    title,
    summary,
    aliases,
    body,
  };
}

function assertPatchEditKeys(
  args: Record<string, unknown>,
  allowed: readonly string[],
  locale: AppLocale,
): void {
  const extra = Object.keys(args).filter((key) => !allowed.includes(key));
  if (extra.length > 0)
    throw new SettingAuthoringError(
      localized(
        locale,
        `Unexpected edit fields: ${extra.join(", ")}. Allowed: ${allowed.join(", ")}.`,
        `编辑含未声明字段：${extra.join("、")}。允许的字段：${allowed.join("、")}。`,
      ),
    );
}

function authoringPatchEdit(
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): WorldDocumentRevisionEdit {
  if (isRecord(args.locator) && "yaml" in args.locator)
    throw new SettingAuthoringError(
      localized(
        locale,
        "Pass locator as an array directly, without a yaml wrapper.",
        "locator 直接传数组，不用 yaml 包装。",
      ),
    );
  const op = requiredPatchOp(args, surface, locale);
  if (isMarkdownSectionPatchOp(op))
    return markdownSectionPatchEdit(op, args, locale);
  if (op === "set_metadata") {
    assertPatchEditKeys(args, ["op", "title", "summary", "aliases"], locale);
    return { op, ...metadataFields(args, surface, locale) };
  }
  assertPatchEditKeys(
    args,
    op === "remove" ? ["op", "locator"] : ["op", "locator", "value"],
    locale,
  );
  const locator = requiredYamlLocatorPath(args.locator, "locator", locale);
  if (op === "remove") {
    assertNoLiteralUnicodeEscapes(locator, locale);
    return { op: "remove", locator: { yaml: locator } };
  }
  if (!Object.hasOwn(args, "value"))
    throw new SettingAuthoringError(
      localized(
        locale,
        "Missing required field value.",
        "缺少必填字段 value。",
      ),
    );
  const value = structuredClone(args.value) as WorldDocumentRevisionYamlValue;
  assertNoLiteralUnicodeEscapes({ locator, value }, locale);
  return { op, locator: { yaml: locator }, value };
}

function markdownSectionPatchEdit(
  op: MarkdownSectionPatchOp,
  args: Record<string, unknown>,
  locale: AppLocale,
): WorldDocumentRevisionEdit {
  const locator = { markdown: args.locator };
  if (!validMarkdownLocator(locator, op === "add_section"))
    throw new SettingAuthoringError(
      localized(
        locale,
        `${op} requires a locator array of exact heading titles. Use [] only with add_section to add a top-level section`,
        `${op} 的 locator 必须是准确标题文字的数组；仅在 add_section 新增顶层小节时使用 []`,
      ),
    );
  const allowed = ["op", "locator"];
  if (op === "rename_section") allowed.push("title");
  else if (op !== "remove_section") allowed.push("markdown");
  assertPatchEditKeys(args, allowed, locale);
  const edit =
    op === "remove_section"
      ? { op, locator }
      : op === "rename_section"
        ? { op, locator, title: requiredString(args.title, "title") }
        : { op, locator, markdown: requiredString(args.markdown, "markdown") };
  assertNoLiteralUnicodeEscapes(edit, locale);
  return edit;
}

/** The world-document path pattern for a surface, e.g. `world/…yaml` or `state/…md`. */
function documentPathPattern(surface: SettingAuthoringSurface): RegExp {
  return new RegExp(`^${surface.root}/.+\\.(?:ya?ml|md)$`, "u");
}

function safeWorldDocumentPath(
  path: string,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  const logicalPath = safePath(path, surface);
  if (!documentPathPattern(surface).test(logicalPath))
    throw new SettingAuthoringError(
      localized(
        locale,
        `World files must be .yaml or .md documents below ${surface.root}/`,
        `world 文件必须是 ${surface.root}/ 下的 .yaml 或 .md 文档`,
      ),
    );
  return logicalPath;
}

/** The metadata a valid-document write sets alongside its body; omitted fields keep their stored value. */
type WorldMetadataFields = Omit<WorldDocumentMetadataRevisionEdit, "op">;

interface WorldWriteRequest {
  contents: string;
  /** Null when the write sets no metadata, or when it repairs a damaged document. */
  metadata: WorldMetadataFields | null;
}

/**
 * Title, summary and aliases are public index metadata that AI may update on a
 * valid document. Only the ones given are read, and at least one must be given.
 */
function metadataFields(
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): WorldMetadataFields {
  const fields: { title?: string; summary?: string; aliases?: string[] } = {};
  if (args.title !== undefined)
    fields.title = requiredString(args.title, "title");
  if (args.summary !== undefined)
    fields.summary = requiredString(args.summary, "summary");
  if (args.aliases !== undefined)
    fields.aliases = requiredAliases(args.aliases);
  if (Object.keys(fields).length === 0)
    throw new SettingAuthoringError(
      localized(
        locale,
        `${authoringToolName(surface, "patch")} set_metadata needs at least one of title, summary, or aliases`,
        `${authoringToolName(surface, "patch")} set_metadata 至少需要 title、summary 或 aliases 之一`,
      ),
    );
  assertNoLiteralUnicodeEscapes(fields, locale);
  return fields;
}

function worldWriteRequest(
  snapshot: WorldDocumentStore,
  logicalPath: string,
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): WorldWriteRequest {
  if (
    !hasOnly(args, ["path", "contents", "ref", "title", "summary", "aliases"])
  )
    throw new SettingAuthoringError(
      `${authoringToolName(surface, "write_file")} accepts only its declared arguments`,
    );
  const body = requiredString(args.contents, "contents");
  const existingFile = snapshot.files.some(({ path }) => path === logicalPath);
  const existingDocument = listQueryableWorldDocuments(snapshot).some(
    ({ logicalPath: existingPath }) => existingPath === logicalPath,
  );
  const metadataGiven = ["title", "summary", "aliases"].some(
    (key) => args[key] !== undefined,
  );
  if (existingDocument) {
    if (args.ref !== undefined)
      throw new SettingAuthoringError(
        localized(
          locale,
          `ref is the stable identity of a valid document and cannot change; omit ref, and use title, summary, or aliases to update its metadata`,
          `有效文档的 ref 是稳定身份，写入不能改变；请省略 ref，需要更新时只用 title、summary 或 aliases`,
        ),
      );
    return {
      contents: body,
      metadata: metadataGiven ? metadataFields(args, surface, locale) : null,
    };
  }
  if (!existingFile) {
    if (!metadataGiven && containsTechnicalDocumentHeader(logicalPath, body))
      return { contents: body, metadata: null };
    throw new SettingAuthoringError(
      localized(
        locale,
        `Create a new world document with ${authoringToolName(surface, "create")}`,
        `新建世界文档请使用 ${authoringToolName(surface, "create")}`,
      ),
    );
  }
  return {
    contents: worldRepairContents(
      snapshot,
      logicalPath,
      args,
      body,
      surface,
      locale,
    ),
    metadata: null,
  };
}

/** Damaged documents keep their body only with a complete ref, title, summary and aliases set. */
function worldRepairContents(
  snapshot: WorldDocumentStore,
  logicalPath: string,
  args: Record<string, unknown>,
  body: string,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  const metadataKeys = ["ref", "title", "summary", "aliases"] as const;
  const provided = metadataKeys.filter((key) => args[key] !== undefined);
  if (provided.length === 0) {
    if (!containsTechnicalDocumentHeader(logicalPath, body))
      throw new SettingAuthoringError(
        localized(
          locale,
          "Repair a damaged document by providing ref, title, summary, and aliases with its body",
          "修复损坏文档时，请在正文之外同时提供 ref、title、summary 和 aliases",
        ),
      );
    return body;
  }
  if (provided.length !== metadataKeys.length)
    throw new SettingAuthoringError(
      localized(
        locale,
        "Repair metadata must provide ref, title, summary, and aliases together",
        "修复元信息时必须同时提供 ref、title、summary 和 aliases",
      ),
    );
  const ref = requiredSettingRef(args.ref, locale);
  const title = requiredString(args.title, "title");
  const summary = requiredString(args.summary, "summary");
  const aliases = requiredAliases(args.aliases);
  assertNoLiteralUnicodeEscapes({ body, ref, title, summary, aliases }, locale);
  const storedId = recoverStoredDocumentId(snapshot, logicalPath);
  const header = {
    $document: {
      ...(storedId === null ? {} : { id: storedId }),
      ref,
      title,
      summary,
      aliases,
    },
  };
  if (logicalPath.endsWith(".md"))
    return `---\n${stringify(header, { indent: 2, lineWidth: 0 }).trimEnd()}\n---\n${body.trimEnd()}\n`;
  return `${stringify(header, { indent: 2, lineWidth: 0 }).trimEnd()}\n${body.trimStart()}`;
}

function containsTechnicalDocumentHeader(
  logicalPath: string,
  source: string,
): boolean {
  const document = parseStorageHeaderSource(logicalPath, source);
  if (!isMap(document?.contents)) return false;
  if (logicalPath.endsWith(".md")) return document.contents.has("$document");
  const key = document.contents.items[0]?.key;
  return isScalar(key) && key.value === "$document";
}

function parseStorageHeaderSource(logicalPath: string, source: string) {
  if (logicalPath.endsWith(".md")) {
    const opening = /^---\r?\n/u.exec(source);
    if (opening === null) return null;
    const remainder = source.slice(opening[0].length);
    const end = remainder.search(/^---\r?$/mu);
    if (end < 0) return null;
    source = remainder.slice(0, end);
  }
  return parseDocument(source, { uniqueKeys: true });
}

function recoverStoredDocumentId(
  snapshot: WorldDocumentStore,
  logicalPath: string,
): string | null {
  const source = snapshot.files.find(
    ({ path }) => path === logicalPath,
  )?.contents;
  if (source === undefined) return null;
  const document = parseStorageHeaderSource(logicalPath, source);
  if (document === null || document.errors.length > 0) return null;
  const id = document.getIn(["$document", "id"]);
  return typeof id === "string" &&
    /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u.test(id)
    ? id
    : null;
}

function revisionTarget(
  value: string,
  surface: SettingAuthoringSurface,
): WorldDocumentSelector {
  const selector = documentSelector(value, surface);
  if (selector === null)
    throw new SettingAuthoringError(
      `Invalid world-document selector: ${value}`,
    );
  return selector;
}

export interface SettingDocumentDeletionBlocker {
  path: string;
  locator: string;
}

function deleteWorldDocuments(
  snapshot: WorldDocumentStore,
  entries: readonly unknown[],
  reads: ReadAuthorizations,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): { snapshot: WorldDocumentStore; markdown: string } {
  const targets = new Map<string, WorldDocumentDescriptor>();
  const receipts: string[] = [];
  for (const [index, entry] of entries.entries()) {
    const supplied = requiredString(entry, "document");
    const unavailable = surface.unavailablePath(supplied, locale);
    if (unavailable !== null) throw new SettingAuthoringError(unavailable);
    const selector = documentSelector(supplied, surface);
    if (selector === null)
      throw new SettingAuthoringError(
        localized(
          locale,
          `Document ${index + 1}: must be an @ref or ${surface.root}/ document path`,
          `文档 ${index + 1}：必须是 @ref 或 ${surface.root}/ 文档路径`,
        ),
      );
    const resolved = snapshot.query({
      kind: "read_document",
      document: selector,
    });
    if (resolved.kind === "error")
      throw new SettingAuthoringError(
        `${localized(locale, "Document", "文档")} ${index + 1} · ${supplied}: ${renderRevisionFailure(resolved.diagnostics, surface, locale)}`,
      );
    if (resolved.kind !== "read_document")
      throw new Error("Unexpected world-document delete lookup result");
    const target = resolved.document;
    if (target.mediaAsset)
      throw new SettingAuthoringError(
        localized(locale, "Image resources are read-only", "图片素材是只读的"),
      );
    if (
      reads.snapshotId !== snapshot.id ||
      !reads.worldDocumentIds.has(target.documentId)
    )
      throw new SettingAuthoringError(
        localized(
          locale,
          `Read @${target.shortRef} completely before deleting it`,
          `删除 @${target.shortRef} 前必须完整读取该文档`,
        ),
      );
    receipts.push(
      `${localized(locale, "Document", "文档")} ${index + 1}: ` +
        (targets.has(target.documentId)
          ? localized(
              locale,
              `Already included @${target.shortRef}`,
              `已包含 @${target.shortRef}`,
            )
          : localized(
              locale,
              `Deleted @${target.shortRef} · ${target.logicalPath}`,
              `已删除 @${target.shortRef} · ${target.logicalPath}`,
            )),
    );
    targets.set(target.documentId, target);
  }
  const paths = new Set(
    [...targets.values()].map(({ logicalPath }) => logicalPath),
  );
  const blocked = [...targets.values()].flatMap((target) => {
    const blockers = settingDocumentDeletionBlockers(snapshot, target).filter(
      ({ path }) => !paths.has(path),
    );
    if (blockers.length === 0) return [];
    const locations = blockers
      .map(({ path, locator }) => `- ${path} · ${locator}`)
      .join("\n");
    return [
      localized(
        locale,
        `Cannot delete @${target.shortRef}; remove or redirect every reference first:\n${locations}`,
        `无法删除 @${target.shortRef}；请先删除或改向全部引用：\n${locations}`,
      ),
    ];
  });
  if (blocked.length) throw new SettingAuthoringError(blocked.join("\n\n"));
  const revised = snapshot.withFiles(
    sortFiles(snapshot.files.filter(({ path }) => !paths.has(path))),
  );
  rebaseReads(reads, revised);
  for (const target of targets.values()) {
    reads.worldDocumentIds.delete(target.documentId);
    reads.damagedWorldPaths.delete(target.logicalPath);
  }
  return {
    snapshot: revised,
    markdown: [
      localized(
        locale,
        "# Current-tree deletion accepted",
        "# 当前树删除已接受",
      ),
      "",
      ...receipts,
    ].join("\n"),
  };
}

export function settingDocumentDeletionBlockers(
  snapshot: WorldDocumentStore,
  target: WorldDocumentDescriptor,
): SettingDocumentDeletionBlocker[] {
  const blockers: SettingDocumentDeletionBlocker[] = [];
  for (const document of listQueryableWorldDocuments(snapshot)) {
    if (document.documentId === target.documentId || document.codec !== "yaml")
      continue;
    const selected = snapshot.query({
      kind: "select_node",
      document: { documentId: document.documentId },
      locator: { yaml: [] },
    });
    if (selected.kind !== "select_node") continue;
    for (const reference of selected.references)
      if (reference.target.documentId === target.documentId)
        blockers.push({
          path: document.logicalPath,
          locator: deletionLocator(reference.locator),
        });
  }
  blockers.push(
    ...controlDocumentDeletionBlockers(snapshot, target, "control/frame.yaml"),
    ...controlDocumentDeletionBlockers(
      snapshot,
      target,
      "control/player-views.yaml",
    ),
  );
  return [
    ...new Map(
      blockers.map((item) => [`${item.path}\0${item.locator}`, item]),
    ).values(),
  ].sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.locator.localeCompare(right.locator),
  );
}

function controlDocumentDeletionBlockers(
  snapshot: WorldDocumentStore,
  target: WorldDocumentDescriptor,
  path: "control/frame.yaml" | "control/player-views.yaml",
): SettingDocumentDeletionBlocker[] {
  const stored = snapshot.files.find((file) => file.path === path);
  if (stored === undefined || stored.encoding !== undefined) return [];
  const source = projectOpaqueDocumentIds(snapshot, path, stored.contents);
  const document = parseDocument(source, {
    schema: "core",
    uniqueKeys: true,
    strict: true,
  });
  if (document.errors.length > 0 || document.warnings.length > 0) return [];
  const expected = `@${target.shortRef}`;
  const blockers: SettingDocumentDeletionBlocker[] = [];
  const recordIfTarget = (
    selectorPath: readonly (string | number)[],
    label: string,
  ): void => {
    const node = document.getIn(selectorPath, true);
    if (isScalar(node) && node.value === expected)
      blockers.push({ path, locator: label });
  };
  if (path === "control/frame.yaml") {
    recordIfTarget(
      ["bindings", "currentSituation"],
      "bindings.currentSituation",
    );
    recordIfTarget(
      ["maintenance", "clock", "document"],
      "maintenance.clock.document",
    );
    const context = document.getIn(["context"], true);
    if (isSeq(context))
      for (const index of context.items.keys()) {
        recordIfTarget(
          ["context", index, "slot", "document"],
          `context[${index}].slot.document`,
        );
        recordIfTarget(
          ["context", index, "slot", "from", "document"],
          `context[${index}].slot.from.document`,
        );
      }
  } else {
    const views = document.getIn(["views"], true);
    if (isSeq(views))
      for (const viewIndex of views.items.keys()) {
        const items = document.getIn(["views", viewIndex, "items"], true);
        if (!isSeq(items)) continue;
        for (const itemIndex of items.items.keys())
          recordIfTarget(
            ["views", viewIndex, "items", itemIndex, "select", "document"],
            `views[${viewIndex}].items[${itemIndex}].select.document`,
          );
      }
  }
  return blockers;
}

function deletionLocator(locator: WorldDocumentLocator): string {
  return "yaml" in locator
    ? `yaml:${JSON.stringify(locator.yaml)}`
    : `markdown:${JSON.stringify(locator.markdown)}`;
}

function writeOpaque(
  snapshot: WorldDocumentStore,
  call: NormalizedCall,
  reads: ReadAuthorizations,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  proposalRefs: ReadonlyMap<string, string | null>,
): { snapshot: WorldDocumentStore; markdown: string } {
  const path = safePath(requiredString(call.arguments.path, "path"), surface);
  if (path === gameplayPath && surface.opening)
    throw new SettingAuthoringError(
      localized(
        locale,
        "control/gameplay.json is read-only during authoring. The author can change resolution tools from the idle content-package settings.",
        "设定完善期间 control/gameplay.json 只读；作者可在内容包闲置时通过设置切换判定工具。",
      ),
    );
  if (!writableOpaquePath(path, surface))
    throw new SettingAuthoringError(
      surface.opening
        ? localized(
            locale,
            "Special-file writes accept only opening.md, control/frame.yaml, control/player-views.yaml, or control/blocks/*.md",
            "专用文件只允许写入 opening.md、control/frame.yaml、control/player-views.yaml 或 control/blocks/*.md",
          )
        : localized(
            locale,
            "Special-file writes accept only control/frame.yaml, control/player-views.yaml, control/blocks/*.md, or control/gameplay.json",
            "专用文件只允许写入 control/frame.yaml、control/player-views.yaml、control/blocks/*.md 或 control/gameplay.json",
          ),
    );
  if (!hasOnly(call.arguments, ["path", "contents"]))
    throw new SettingAuthoringError(
      "Special-file writes accept only path and contents",
    );
  const authoredContents = requiredString(call.arguments.contents, "contents");
  assertNoLiteralUnicodeEscapes(authoredContents, locale);
  let contents = projectOpaqueDocumentIds(snapshot, path, authoredContents);
  if (path === "opening.md" && surface.opening) {
    const resolved = remapMarkdownImageReferences(contents, proposalRefs);
    if ("unresolvedRef" in resolved)
      throw new SettingAuthoringError(
        localized(
          locale,
          `Image proposal @${resolved.unresolvedRef} failed or was declared more than once in this response; use a unique actual ref from the receipts.`,
          `图片提议 @${resolved.unresolvedRef} 未成功或在本次响应中重复申明；请使用回执中的唯一实际引用。`,
        ),
      );
    contents = resolved.markdown;
  }
  if (path === gameplayPath)
    assertGameplayWriteKeepsIdentity(snapshot.files, contents, locale);
  const next = cloneFiles(snapshot.files);
  const existing = next.find((file) => file.path === path);
  if (existing !== undefined && !reads.opaquePaths.has(path))
    throw new SettingAuthoringError(
      localized(
        locale,
        `Read ${path} completely before replacing it`,
        `替换 ${path} 前必须完整读取它`,
      ),
    );
  if (existing === undefined) next.push({ path, contents });
  else {
    existing.contents = contents;
    delete existing.encoding;
  }
  const revised = snapshot.withFiles(sortFiles(next));
  rebaseReads(reads, revised);
  reads.opaquePaths.add(path);
  const gameplay =
    path === gameplayPath ? readGameplay([{ path, contents }]) : null;
  return {
    snapshot: revised,
    markdown: [
      localized(
        locale,
        `# Current-tree write accepted\n\n${existing === undefined ? "Created" : "Updated"} ${path} in ${surface.phrases.en.tree}.`,
        `# 当前树写入已接受\n\n已在${surface.phrases["zh-CN"].tree}中${existing === undefined ? "创建" : "更新"} ${path}。`,
      ),
      ...(gameplay === null
        ? []
        : [
            localized(
              locale,
              `Current resolution tools: ${gameplayLabel(gameplay, locale)}.`,
              `当前判定工具：${gameplayLabel(gameplay, locale)}。`,
            ),
          ]),
    ].join("\n\n"),
  };
}

/** A world always keeps its original resolution tools, even in revision. */
function assertGameplayWriteKeepsIdentity(
  files: readonly ContentTreeFile[],
  contents: string,
  locale: AppLocale,
): void {
  try {
    assertSameGameplay(files, [{ path: gameplayPath, contents }]);
  } catch (cause) {
    throw new SettingAuthoringError(
      localized(
        locale,
        `World resolution tools are fixed: ${cause instanceof Error ? cause.message : String(cause)}`,
        `世界判定工具固定：${cause instanceof Error ? cause.message : String(cause)}`,
      ),
    );
  }
}

function writableOpaquePath(
  path: string,
  surface: SettingAuthoringSurface,
): boolean {
  return (
    isPackageFollowupControlPath(path) ||
    (surface.opening && path === "opening.md") ||
    path === "control/frame.yaml" ||
    path === "control/player-views.yaml" ||
    path === gameplayPath ||
    /^control\/blocks\/[a-z0-9][a-z0-9/_-]*\.md$/u.test(path)
  );
}

function assertWorldWritesAuthorized(
  snapshotId: string,
  reads: ReadAuthorizations,
  changes: readonly WorldDocumentRevisionChange[],
  locale: AppLocale,
): void {
  assertSnapshotReadAuthorization(snapshotId, reads);
  for (const change of changes)
    if (
      change.before !== null &&
      !reads.damagedWorldPaths.has(change.before.logicalPath)
    )
      assertDocumentRead(reads, change, locale);
}

function assertSnapshotReadAuthorization(
  snapshotId: string,
  reads: ReadAuthorizations,
): void {
  if (reads.snapshotId !== snapshotId)
    throw new Error(
      "Read authorization belongs to another current-tree revision",
    );
}

function assertDocumentRead(
  reads: ReadAuthorizations,
  {
    documentId,
    shortRef,
    mediaAsset,
  }: Pick<WorldDocumentDescriptor, "documentId" | "shortRef" | "mediaAsset">,
  locale: AppLocale,
): void {
  if (mediaAsset)
    throw new SettingAuthoringError(
      localized(locale, "Image resources are read-only", "图片素材是只读的"),
    );
  if (!reads.worldDocumentIds.has(documentId))
    throw new SettingAuthoringError(
      localized(
        locale,
        `Read @${shortRef} completely before changing it`,
        `修改 @${shortRef} 前必须完整读取该文档`,
      ),
    );
}

function renderWorldWriteSuccess(
  changes: readonly WorldDocumentRevisionChange[],
  locale: AppLocale,
  creationBatch = false,
): string {
  return [
    localized(
      locale,
      "# Current-tree revision accepted",
      "# 当前树 revision 已接受",
    ),
    "",
    ...(changes.length === 0
      ? [localized(locale, "- No file changed", "- 没有文件发生变化")]
      : changes.map((change) => {
          if (change.before === null)
            return `- ${creationBatch && change.commandIndex !== null ? `${localized(locale, "Document", "文档")} ${change.commandIndex + 1}: ` : ""}${localized(locale, "Created", "创建")} @${change.shortRef} · ${change.after.logicalPath}`;
          if (change.before.logicalPath === change.after.logicalPath)
            return `- ${localized(locale, "Updated", "更新")} @${change.shortRef} · ${change.after.logicalPath}`;
          return `- ${localized(locale, "Moved", "移动")} @${change.shortRef} · ${change.before.logicalPath} → ${change.after.logicalPath}`;
        })),
  ].join("\n");
}

function renderRevisionFailure(
  diagnostics: readonly {
    code: string;
    logicalPath?: string;
    locator?: WorldDocumentLocator;
    message: string;
    targetShortRef?: string;
    appendTargetType?: WorldDocumentDiagnostic["appendTargetType"];
  }[],
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): string {
  return diagnostics
    .map(
      ({
        code,
        logicalPath,
        locator,
        message,
        targetShortRef,
        appendTargetType,
      }) =>
        [
          code,
          ...(logicalPath === undefined ? [] : [logicalPath]),
          ...(locator !== undefined
            ? [formatWorldDocumentLocator(locator)]
            : []),
          code === "locator_ambiguous" &&
          locator !== undefined &&
          "markdown" in locator
            ? localized(
                locale,
                "Markdown heading paths must be unique. Check the parent headings and remove or rename any duplicate",
                "Markdown 标题路径必须唯一。请核对父节路径，并删除或重命名重复标题",
              )
            : code === "locator_invalid" && appendTargetType !== undefined
              ? localized(
                  locale,
                  `${message}. Actual target type: ${appendTargetType}. Use replace instead of append if you intend to replace that value.`,
                  `append 需要已有序列，当前目标类型：${{ string: "字符串", number: "数字", boolean: "布尔值", map: "映射", missing: "缺失", null: "null", other: "其他" }[appendTargetType]}。若确实要改写该值，请使用 replace，而非 append。`,
                )
              : publicSettingDiagnosticMessage(
                  code,
                  message,
                  surface,
                  locale,
                  targetShortRef,
                ),
        ].join(" · "),
    )
    .join("\n");
}

function listDocuments(
  snapshot: WorldDocumentStore,
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  scope: DirectoryScope,
): QueryResult {
  const tool = authoringToolName(surface, "list");
  const root = surface.root;
  // Frozen sessions may still send obsolete limit/cursor; directories are
  // always listed in full, so those keys are accepted and ignored.
  if (!hasOnly(args, ["directory", "limit", "cursor"]))
    return failure(`${tool} accepts only directory`, locale);
  const directory = args.directory ?? root;
  if (
    typeof directory !== "string" ||
    (directory !== "media" &&
      directory !== root &&
      !directory.startsWith(`${root}/`))
  )
    return failure(`Invalid ${tool} directory`, locale);
  const relative =
    directory === "media"
      ? mediaDirectoryScope
      : directory === root
        ? ""
        : directory.slice(root.length + 1);
  const entries: string[] = [];
  let cursor: string | null = null;
  do {
    const result = snapshot.query({
      kind: "catalog",
      directory: relative,
      includeMedia: true,
      limit: 100,
      ...(cursor === null ? {} : { cursor }),
    });
    if (result.kind === "error")
      return renderQueryFailure(result, surface, locale);
    if (result.kind !== "catalog") throw new Error("Unexpected catalog result");
    entries.push(
      ...result.entries.map((entry) => catalogEntryLine(entry, scope)),
    );
    cursor = result.page.nextCursor;
  } while (cursor !== null);
  return success(
    renderDirectory(snapshot, surface, locale, scope, entries, relative === ""),
  );
}

function catalogEntryLine(
  entry: WorldDocumentCatalogResult["entries"][number],
  scope: DirectoryScope,
): string {
  if (entry.kind === "directory")
    return entry.logicalPath === "media"
      ? "- [dir] media"
      : `- [dir] ${entry.logicalPath}/`;
  if (entry.document === undefined)
    return `- [damaged] ${entry.logicalPath} · ${entry.diagnostics.map(({ code }) => code).join(", ")}`;
  if (entry.document.mediaAsset)
    return `- @${entry.document.shortRef} · ${entry.document.title} · ${entry.document.mediaState} · ${entry.document.summary}${entry.document.retired ? " · retired" : ""}`;
  return `- @${entry.document.shortRef} · ${entry.document.title} · ${entry.logicalPath} · ${scope.describe(entry.document)}`;
}

function searchDocuments(
  snapshot: WorldDocumentStore,
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): QueryResult {
  const tool = authoringToolName(surface, "search");
  const query = args.query;
  const limit = args.limit ?? 20;
  if (
    !hasOnly(args, ["query", "within", "caseSensitive", "limit", "cursor"]) ||
    typeof query !== "string" ||
    query.length < 1 ||
    query.length > 256 ||
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (args.caseSensitive !== undefined &&
      typeof args.caseSensitive !== "boolean") ||
    !validCursor(args.cursor)
  )
    return failure(`Invalid ${tool} arguments`, locale);
  const within = searchScope(args.within, surface);
  if (within === invalidScope)
    return failure(`Invalid ${tool} within scope`, locale);
  const matches: LiteralSearchMatch[] = [];
  let storeCursor: string | null = null;
  let snapshotId: string;
  do {
    const result = snapshot.query({
      kind: "literal_search",
      query,
      caseSensitive: args.caseSensitive === true,
      ...(within === undefined ? {} : { within }),
      limit: 100,
      ...(storeCursor === null ? {} : { cursor: storeCursor }),
    });
    if (result.kind === "error")
      return renderQueryFailure(result, surface, locale);
    if (result.kind !== "literal_search")
      throw new Error("Unexpected literal search result");
    matches.push(...result.matches);
    snapshotId = result.snapshotId;
    storeCursor = result.page.nextCursor;
  } while (storeCursor !== null);
  // Pages count whole document lines so one line never spans two pages.
  const groups = groupMatchesByLine(matches);
  const scope = createHash("sha256")
    .update(
      JSON.stringify({
        query,
        caseSensitive: args.caseSensitive === true,
        within: within ?? null,
        limit,
        snapshotId,
      }),
    )
    .digest("base64url")
    .slice(0, 22);
  const offset =
    args.cursor === undefined ? 0 : decodeLineCursor(args.cursor, scope);
  if (offset === null || offset > groups.length)
    return failure(`Invalid ${tool} cursor`, locale);
  const page = groups.slice(offset, offset + limit);
  const end = offset + page.length;
  const complete = end >= groups.length;
  const lines = page.map(
    ({ shortRef, line, columns, excerpt, image, retired }) =>
      `- @${shortRef}${image ? localized(locale, retired ? " (retired read-only image)" : " (read-only image)", retired ? "（已退役图片，只读）" : "（图片素材，只读）") : ""} · ${line}:${columns.join(",")}\n  ${JSON.stringify(excerpt)}`,
  );
  return success(
    `# ${localized(locale, "Literal setting search", "设定字面搜索")}\n\n${lines.join("\n") || localized(locale, "Zero literal matches do not prove the fact is absent.", "0 个字面命中不证明设定中不存在该事实。")}\n\n${pageFooter(
      {
        start: offset,
        end,
        total: groups.length,
        complete,
        nextCursor: complete ? null : encodeLineCursor(scope, end),
      },
      locale,
    )}`,
  );
}

interface LiteralSearchMatch {
  document: { shortRef: string; mediaAsset?: true; retired?: boolean };
  range: { start: { line: number; column: number } };
  referenceProjection: { excerpt: string };
}

function encodeLineCursor(scope: string, offset: number): string {
  return Buffer.from(JSON.stringify({ scope, offset })).toString("base64url");
}

/** Returns the grouped-line offset, or null when the cursor is not for this scope. */
function decodeLineCursor(cursor: unknown, scope: string): number | null {
  if (typeof cursor !== "string") return null;
  try {
    const decoded: unknown = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    );
    if (!isRecord(decoded) || decoded.scope !== scope) return null;
    return typeof decoded.offset === "number" &&
      Number.isInteger(decoded.offset) &&
      decoded.offset >= 0
      ? decoded.offset
      : null;
  } catch {
    return null;
  }
}

/** Hits on one line share a single entry; document order is preserved. */
function groupMatchesByLine(matches: readonly LiteralSearchMatch[]): {
  shortRef: string;
  line: number;
  columns: number[];
  excerpt: string;
  image?: true;
  retired?: boolean;
}[] {
  const groups: {
    shortRef: string;
    line: number;
    columns: number[];
    excerpt: string;
    image?: true;
    retired?: boolean;
  }[] = [];
  for (const {
    document: { shortRef, mediaAsset, retired },
    range: { start },
    referenceProjection: { excerpt },
  } of matches) {
    const group = groups.at(-1);
    if (group?.shortRef === shortRef && group.line === start.line)
      group.columns.push(start.column);
    else
      groups.push({
        shortRef,
        line: start.line,
        columns: [start.column],
        excerpt,
        ...(mediaAsset ? { image: true, retired: retired ?? false } : {}),
      });
  }
  return groups;
}

const invalidScope = Symbol("invalid-scope");

function searchScope(
  value: unknown,
  surface: SettingAuthoringSurface,
):
  | undefined
  | { directory: string }
  | { document: WorldDocumentSelector }
  | typeof invalidScope {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length === 0) return invalidScope;
  if (value === surface.root) return { directory: "" };
  if (value === "media") return { directory: mediaDirectoryScope };
  if (value.startsWith("@"))
    return value.length > 1
      ? { document: { shortRef: value.slice(1) } }
      : invalidScope;
  if (value.startsWith(`${surface.root}/`)) {
    const path = safePath(value, surface);
    return /\.(?:ya?ml|md)$/u.test(path)
      ? { document: { logicalPath: path } }
      : { directory: path.slice(surface.root.length + 1) };
  }
  return invalidScope;
}

function readDocument(
  snapshot: WorldDocumentStore,
  args: Record<string, unknown>,
  reads: ReadAuthorizations,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): QueryResult {
  const path = args.path;
  if (
    !hasOnly(args, ["path", "maxBytes", "cursor"]) ||
    typeof path !== "string" ||
    path.length === 0
  )
    return failure(
      `Invalid ${authoringToolName(surface, "read")} arguments`,
      locale,
    );
  const opaque = snapshot.files.find(
    (file) => file.path === path && !file.path.startsWith(`${surface.root}/`),
  );
  if (opaque !== undefined) {
    if (opaque.encoding !== undefined)
      return failure("Special files require one complete text read", locale);
    reads.opaquePaths.add(path);
    const projected = projectOpaqueDocumentIds(snapshot, path, opaque.contents);
    return success(
      `# ${localized(locale, "Special-file source", "专用文件原文")} ${path}\n\n${projected}`,
    );
  }
  const selector = documentSelector(path, surface);
  if (selector === null)
    return failure(
      selector === null && typeof path === "string" && !path.includes("/")
        ? `Use @ref or a ${surface.root}/ logical path`
        : `Invalid ${authoringToolName(surface, "read")} path`,
      locale,
    );
  const result = snapshot.query({
    kind: "read_document",
    document: selector,
    referenceProjection: "short_ref",
  });
  if (result.kind === "error") {
    if (repairableDamagedWorldRead(snapshot, path, surface, result))
      reads.damagedWorldPaths.add(path);
    return renderQueryFailure(result, surface, locale);
  }
  if (result.kind !== "read_document")
    throw new Error("Unexpected read result");
  if (result.document.mediaAsset)
    return success(`# @${result.document.shortRef} · ${localized(locale, "Image resource (read-only)", "图片素材（只读）")}

${result.body.trimEnd()}

${result.document.retired ? localized(locale, "Retired; for historical references only.", "已退役；仅供历史引用。") : ""}`);
  reads.worldDocumentIds.add(result.document.documentId);
  return success(
    `# ${localized(locale, "Exact read", "精确读取")} @${result.document.shortRef}\n\ntitle: ${result.document.title}\nsummary: ${result.document.summary}\ncodec: ${result.document.codec}\nlogicalPath: ${result.document.logicalPath}\n[body]\n${result.body.trimEnd()}\n[/body]`,
  );
}

function repairableDamagedWorldRead(
  snapshot: WorldDocumentStore,
  path: string,
  surface: SettingAuthoringSurface,
  result: WorldDocumentQueryFailure,
): boolean {
  if (
    !path.startsWith(`${surface.root}/`) ||
    !snapshot.files.some(({ path: candidate }) => candidate === path)
  )
    return false;
  // A failed exact read authorizes replacement only when the source itself is
  // malformed. Bad selectors, missing documents, and ambiguity must never
  // turn into a read-before-write bypass.
  return result.diagnostics.some(
    ({ code }) =>
      code !== "cursor_invalid" &&
      code !== "query_invalid" &&
      code !== "document_not_found" &&
      code !== "document_ambiguous",
  );
}

function documentSelector(
  value: string,
  surface: SettingAuthoringSurface,
): WorldDocumentSelector | null {
  if (value.startsWith("@"))
    return value.length > 1 ? { shortRef: value.slice(1) } : null;
  if (value.startsWith(`${surface.root}/`)) {
    const path = safePath(value, surface);
    return /\.(?:ya?ml|md)$/u.test(path) ? { logicalPath: path } : null;
  }
  return null;
}

function projectOpaqueDocumentIds(
  snapshot: WorldDocumentStore,
  path: string,
  source: string,
): string {
  if (path !== "control/frame.yaml" && path !== "control/player-views.yaml")
    return source;
  const byId = new Map(
    listQueryableWorldDocuments(snapshot).map((document) => [
      document.documentId,
      document.shortRef,
    ]),
  );
  if (byId.size === 0) return source;
  const document = parseDocument(source, { uniqueKeys: true });
  if (document.errors.length > 0) return source;
  let changed = false;
  const projectAt = (selectorPath: readonly (string | number)[]): void => {
    const node = document.getIn(selectorPath, true);
    if (!isScalar(node) || typeof node.value !== "string") return;
    const shortRef = byId.get(node.value);
    if (shortRef === undefined) return;
    node.value = `@${shortRef}`;
    changed = true;
  };
  if (path === "control/frame.yaml") {
    projectAt(["bindings", "currentSituation"]);
    const context = document.getIn(["context"], true);
    if (isSeq(context))
      for (const index of context.items.keys()) {
        projectAt(["context", index, "slot", "document"]);
        projectAt(["context", index, "slot", "from", "document"]);
      }
  } else {
    const views = document.getIn(["views"], true);
    if (isSeq(views))
      for (const viewIndex of views.items.keys()) {
        const items = document.getIn(["views", viewIndex, "items"], true);
        if (!isSeq(items)) continue;
        for (const itemIndex of items.items.keys())
          projectAt([
            "views",
            viewIndex,
            "items",
            itemIndex,
            "select",
            "document",
          ]);
      }
  }
  return changed ? document.toString({ indent: 2, lineWidth: 0 }) : source;
}

function renderQueryFailure(
  result: WorldDocumentQueryFailure,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): QueryResult {
  return failure(
    result.diagnostics
      .map(
        ({ code, logicalPath, message }) =>
          `${code}${logicalPath === undefined ? "" : ` · ${logicalPath}`} · ${publicSettingDiagnosticMessage(code, message, surface, locale)}`,
      )
      .join("\n"),
    locale,
  );
}

function publicSettingDiagnosticMessage(
  code: string,
  message: string,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  targetShortRef?: string,
): string {
  const referenceMessage = worldDocumentReferenceFailureMessage(
    {
      code,
      message,
      ...(targetShortRef === undefined ? {} : { targetShortRef }),
    },
    locale,
  );
  if (referenceMessage !== undefined) return referenceMessage;
  const writeFile = authoringToolName(surface, "write_file");
  if (
    code === "document_header_invalid" ||
    code === "document_identity_invalid" ||
    code === "invalid_document_header"
  )
    return localized(
      locale,
      `Document storage metadata is missing or damaged. Repair this document with ${writeFile} using its ref, title, summary, aliases, and body`,
      `文档存储元信息缺失或损坏；请用 ${writeFile} 提供 ref、title、summary、aliases 和正文进行修复`,
    );
  if (code === "document_identity_duplicate" || code === "duplicate_id")
    return localized(
      locale,
      "Runtime-owned storage identity is duplicated; repair the affected document without supplying an identity",
      "Runtime 维护的存储身份发生重复；请修复受影响文档，不要提供内部身份",
    );
  if (code === "document_short_ref_invalid")
    return localized(
      locale,
      `Document ref must be a 2-to-32-character lowercase ASCII short handle; repair it with ${writeFile} and public metadata`,
      `文档 ref 必须是 2～32 位小写 ASCII 短句柄；请用 ${writeFile} 和公开元信息修复`,
    );
  if (
    code === "document_short_ref_duplicate" &&
    /@[a-z][a-z0-9-]+/u.test(message)
  )
    return message;
  if (code === "document_short_ref_duplicate" || code === "duplicate_ref")
    return localized(
      locale,
      "Document refs must be unique; choose a different ref for the affected document",
      "文档 ref 必须唯一；请为受影响文档选择另一个 ref",
    );
  return message
    .replaceAll("$document.id", "Runtime-owned storage identity")
    .replaceAll("$document.ref", "ref")
    .replaceAll("$document technical header", "document storage metadata")
    .replaceAll("$document", "document storage metadata")
    .replace(/document identity/giu, "Runtime-owned storage identity");
}

function pageFooter(
  page: {
    start: number;
    end: number;
    total: number;
    complete: boolean;
    nextCursor: string | null;
  },
  locale: AppLocale,
): string {
  return `${localized(locale, "Page", "本页")} ${page.start}..${page.end} / ${page.total}\nComplete: ${page.complete ? "yes" : "no"}${page.nextCursor === null ? "" : `\nNext cursor: ${page.nextCursor}`}`;
}

function success(markdown: string): QueryResult {
  return { ok: true, markdown };
}

function failure(message: string, locale: AppLocale): QueryResult {
  return {
    ok: false,
    markdown: `${localized(locale, "# Runtime tool rejected", "# Runtime 工具拒绝")}\n\n${message}`,
  };
}

function toToolResult(
  id: string,
  result: QueryResult,
  changes: SettingAuthoringDiff[],
): SettingAuthoringToolResult {
  return {
    toolCallId: id,
    markdown: result.markdown,
    isError: !result.ok,
    changes,
  };
}

function cloneReads(source: ReadAuthorizations): ReadAuthorizations {
  return {
    snapshotId: source.snapshotId,
    worldDocumentIds: new Set(source.worldDocumentIds),
    damagedWorldPaths: new Set(source.damagedWorldPaths),
    opaquePaths: new Set(source.opaquePaths),
  };
}

function rebaseReads(
  reads: ReadAuthorizations,
  snapshot: WorldDocumentStore,
): void {
  reads.snapshotId = snapshot.id;
}

function fileDiff(
  baseFiles: readonly ContentTreeFile[],
  draftFiles: readonly ContentTreeFile[],
): SettingAuthoringDiff[] {
  const before = new Map(baseFiles.map((file) => [file.path, file]));
  const after = new Map(draftFiles.map((file) => [file.path, file]));
  return [...new Set([...before.keys(), ...after.keys()])]
    .sort()
    .flatMap((path): SettingAuthoringDiff[] => {
      const left = before.get(path) ?? null;
      const right = after.get(path) ?? null;
      if (
        left?.contents === right?.contents &&
        left?.encoding === right?.encoding
      )
        return [];
      return [
        {
          path,
          kind: left === null ? "create" : right === null ? "delete" : "modify",
          before: left?.contents ?? null,
          after: right?.contents ?? null,
        },
      ];
    });
}

function safePath(path: string, surface: SettingAuthoringSurface): string {
  if (
    path.startsWith("/") ||
    path.includes("\\") ||
    path
      .split("/")
      .some((part) => part === "." || part === ".." || part.length === 0)
  )
    throw new SettingAuthoringError(
      `Unsafe ${surface.phrases.en.slug} path: ${path}`,
    );
  return path;
}

const markdownSectionPatchOps = [
  "replace_section",
  "add_section",
  "rename_section",
  "remove_section",
] as const;
type MarkdownSectionPatchOp = (typeof markdownSectionPatchOps)[number];

function isMarkdownSectionPatchOp(op: PatchOp): op is MarkdownSectionPatchOp {
  return (markdownSectionPatchOps as readonly PatchOp[]).includes(op);
}

const patchOps = [
  "add",
  "replace",
  "append",
  "remove",
  "set_metadata",
  ...markdownSectionPatchOps,
] as const;
type PatchOp = (typeof patchOps)[number];

function isPatchOp(value: unknown): value is PatchOp {
  return (patchOps as readonly unknown[]).includes(value);
}

function requiredPatchOp(
  args: Record<string, unknown>,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
): PatchOp {
  if (!Object.hasOwn(args, "op"))
    throw new SettingAuthoringError(
      localized(locale, "Missing required field op.", "缺少必填字段 op。"),
    );
  const op = args.op;
  if (isPatchOp(op)) return op;
  throw new SettingAuthoringError(
    localized(
      locale,
      `${authoringToolName(surface, "patch")} received op ${JSON.stringify(op)}; valid ops: ${patchOps.join(", ")}`,
      `${authoringToolName(surface, "patch")} 收到无效 op ${JSON.stringify(op)}；可用操作：${patchOps.join("、")}`,
    ),
  );
}

function requiredString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0)
    throw new SettingAuthoringError(`${name} must be a non-empty string`);
  return value;
}

function requiredSettingRef(value: unknown, locale: AppLocale): string {
  if (
    typeof value !== "string" ||
    value.length < 2 ||
    value.length > 32 ||
    !/^[a-z][a-z0-9-]*$/u.test(value)
  )
    throw new SettingAuthoringError(
      localized(
        locale,
        "ref must be 2 to 32 lowercase ASCII letters, digits, or hyphens, beginning with a letter",
        "ref 必须是 2～32 位小写 ASCII 字母、数字或连字符，并以字母开头",
      ),
    );
  return value;
}

function requiredAliases(value: unknown): string[] {
  if (typeof value === "string")
    throw new SettingAuthoringError(
      "aliases must be a JSON array of at most 16 strings, not a string",
    );
  if (
    !Array.isArray(value) ||
    value.length > 16 ||
    !value.every(
      (item) =>
        typeof item === "string" &&
        [...item].length >= 1 &&
        [...item].length <= 64,
    )
  )
    throw new SettingAuthoringError(
      "aliases must be an array of at most 16 strings, each 1 to 64 characters",
    );
  return value.filter(
    (item: unknown): item is string => typeof item === "string",
  );
}

function assertNoLiteralUnicodeEscapes(
  value: unknown,
  locale: AppLocale,
): void {
  const seen = new Set<object>();
  const walk = (candidate: unknown): void => {
    if (typeof candidate === "string") {
      if (/\\u[0-9a-f]{4}/iu.test(candidate))
        throw new SettingAuthoringError(
          localized(
            locale,
            "Persisted text contains a literal Unicode escape such as \\u4f60. Resend real Unicode characters instead of a double-escaped string",
            "待写入文本包含 \\u4f60 这类字面 Unicode 转义；请重新发送真实 Unicode 字符，不要发送重复转义字符串",
          ),
        );
      return;
    }
    if (typeof candidate !== "object" || candidate === null) return;
    if (seen.has(candidate)) return;
    seen.add(candidate);
    if (Array.isArray(candidate)) {
      for (const item of candidate) walk(item);
      return;
    }
    for (const [key, item] of Object.entries(candidate)) {
      walk(key);
      walk(item);
    }
  };
  walk(value);
}

function requiredYamlLocatorPath(
  value: unknown,
  name: string,
  locale: AppLocale,
): (string | number)[] {
  if (typeof value === "string")
    throw new SettingAuthoringError(
      localized(
        locale,
        `${name} must be a JSON array of map keys or zero-based array indexes, not a string`,
        `${name} 必须是由映射键或从零开始的数组下标组成的 JSON 数组，而不是字符串`,
      ),
    );
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every(
      (item) =>
        (typeof item === "string" && item.length > 0) ||
        (typeof item === "number" && Number.isInteger(item) && item >= 0),
    )
  )
    throw new SettingAuthoringError(
      localized(
        locale,
        `${name} must be a non-empty array of map keys or zero-based array indexes; received ${argumentTypeName(value, locale)}`,
        `${name} 必须是由映射键或从零开始的数组下标组成的非空数组，收到 ${argumentTypeName(value, locale)}`,
      ),
    );
  return value.filter(
    (item: unknown): item is string | number =>
      typeof item === "string" || typeof item === "number",
  );
}

function hasOnly(
  value: Record<string, unknown>,
  allowed: readonly string[],
): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function validCursor(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneFiles(files: readonly ContentTreeFile[]): ContentTreeFile[] {
  return files.map((file) => structuredClone(file));
}

function sortFiles(files: ContentTreeFile[]): ContentTreeFile[] {
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

function localized(
  locale: AppLocale,
  english: string,
  chinese: string,
): string {
  return locale === "zh-CN" ? chinese : english;
}

/** A bootstrap section derived from the current tree; the sources name each part. */
export interface AuthoringPreloadBlock {
  source: string;
  markdown: string;
}

export interface AuthoringPreloadInput {
  snapshot: WorldDocumentStore;
  surface: SettingAuthoringSurface;
  locale: AppLocale;
  /** Fingerprint of the tree the preload was taken from. */
  revision: string;
  /** Source prefix, e.g. `world-revision:preload`. */
  sourcePrefix: string;
  /** Documents the play preview injects whole or by node, with the slot that selected them. */
  preview: PromptPreview | null;
  /** Why the injected set is unknown, when the play preview could not be built. */
  injectedUnavailable?: string;
}

export interface AuthoringPreload {
  blocks: AuthoringPreloadBlock[];
  record: AuthoringPreloadRecord;
}

/**
 * Builds the complete-read preload for one bootstrap. Every document body goes
 * through the same read path the model's read tool uses, so the text matches it
 * byte for byte and the read authority is exactly what that path would grant.
 */
export function buildAuthoringPreload(
  input: AuthoringPreloadInput,
): AuthoringPreload {
  const { snapshot, surface, locale, sourcePrefix } = input;
  const reads: ReadAuthorizations = {
    snapshotId: snapshot.id,
    worldDocumentIds: new Set(),
    damagedWorldPaths: new Set(),
    opaquePaths: new Set(),
  };
  const blocks: AuthoringPreloadBlock[] = [];
  const images = mediaIndex(snapshot.mediaAssets);
  if (images.length > 0)
    blocks.push(
      initialMediaIndexBlock(
        images,
        locale,
        authoringToolName(surface, "read"),
      ),
    );
  const injected =
    input.preview?.compilation.coverage.flatMap(
      ({ slot, status, readAuthorization }) =>
        status === "resolved" && readAuthorization !== undefined
          ? [{ shortRef: readAuthorization.shortRef, slot }]
          : [],
    ) ?? [];
  const controlPaths = snapshot.files
    .map(({ path }) => path)
    .filter(isPreloadControlPath)
    .sort(
      (left, right) =>
        controlRank(left) - controlRank(right) || left.localeCompare(right),
    );
  for (const path of controlPaths) {
    const result = readDocument(snapshot, { path }, reads, surface, locale);
    if (result.ok)
      blocks.push({
        source: `${sourcePrefix}/${path}`,
        markdown: result.markdown,
      });
  }
  const seen = new Set<string>();
  for (const { shortRef, slot } of injected) {
    if (seen.has(shortRef)) continue;
    seen.add(shortRef);
    const document = snapshot.query({
      kind: "read_document",
      document: { shortRef },
      referenceProjection: "short_ref",
    });
    if (document.kind !== "read_document") continue;
    const result = readDocument(
      snapshot,
      { path: `@${shortRef}` },
      reads,
      surface,
      locale,
    );
    if (!result.ok) continue;
    blocks.push({
      source: `${sourcePrefix}/${document.document.logicalPath}`,
      markdown: `${localized(locale, `Injected by slot ${slot}`, `由槽位 ${slot} 注入`)}\n\n${result.markdown}`,
    });
  }
  blocks.unshift({
    source: `${sourcePrefix}/directory`,
    markdown: renderDirectory(
      snapshot,
      surface,
      locale,
      directoryScope(
        snapshot,
        reads,
        input.preview,
        surface,
        locale,
        input.injectedUnavailable,
      ),
    ),
  });
  if (input.injectedUnavailable !== undefined)
    blocks.push({
      source: `${sourcePrefix}/injected-unavailable`,
      markdown: localized(
        locale,
        `# Injected documents unavailable\n\nThe play preview could not be built (${input.injectedUnavailable}), so documents injected by the world frame are not preloaded. Read them before writing.`,
        `# 注入文档不可用\n\n游玩预览无法生成（${input.injectedUnavailable}），因此未预载世界框架注入的文档。写入前请先读取它们。`,
      ),
    });
  blocks.push({
    source: `${sourcePrefix}/runtime`,
    markdown: localized(
      locale,
      `# Runtime preload note\n\nThe documents above are a snapshot of the worktree at revision ${input.revision}, taken when this request was sent.`,
      `# Runtime 预载说明\n\n以上内容是本次请求发出时工作树 revision ${input.revision} 的快照。`,
    ),
  });
  return {
    blocks,
    record: {
      revision: input.revision,
      worldDocumentIds: [...reads.worldDocumentIds].sort(),
      opaquePaths: [...reads.opaquePaths].sort(),
    },
  };
}

/** Merges a preload's read authority into the authorization of the same revision. */
export function authoringPreloadAuthorization(
  current: SettingAuthoringAuthorization | null,
  preload: AuthoringPreloadRecord,
): SettingAuthoringAuthorization {
  const same = current?.revision === preload.revision;
  return {
    revision: preload.revision,
    readWorldDocumentIds: sortedUnion(
      same ? current.readWorldDocumentIds : [],
      preload.worldDocumentIds,
    ),
    readableDamagedWorldPaths: same
      ? [...current.readableDamagedWorldPaths]
      : [],
    readOpaquePaths: sortedUnion(
      same ? current.readOpaquePaths : [],
      preload.opaquePaths,
    ),
  };
}

function sortedUnion(
  left: readonly string[],
  right: readonly string[],
): string[] {
  return [...new Set([...left, ...right])].sort();
}

const preloadControlFiles = [
  "control/frame.yaml",
  "control/player-views.yaml",
  "control/gameplay.json",
  "control/followups.yaml",
];

function isPreloadControlPath(path: string): boolean {
  return (
    preloadControlFiles.includes(path) ||
    /^control\/blocks\/[^/]+\.md$/u.test(path)
  );
}

function controlRank(path: string): number {
  const index = preloadControlFiles.indexOf(path);
  return index === -1 ? preloadControlFiles.length : index;
}

function renderDirectory(
  snapshot: WorldDocumentStore,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  scope: DirectoryScope,
  entries: string[] = preloadCatalogLines(snapshot, surface.root, "", scope),
  includeSpecial = true,
): string {
  if (includeSpecial)
    entries.unshift(
      ...snapshot.files
        .filter(
          ({ path }) =>
            path !== packageOrchestrationPath &&
            !path.startsWith(`${surface.root}/`),
        )
        .map(({ path, encoding }) =>
          encoding === undefined
            ? `- [special] ${path} · ${scope.special(path)}`
            : `- [binary] ${path}`,
        ),
    );
  return `# ${localized(locale, surface.phrases.en.directoryHeading, surface.phrases["zh-CN"].directoryHeading)}\n\n${scope.note}\n${entries.join("\n") || localized(locale, "(empty)", "（空）")}\n\nComplete: yes`;
}

/**
 * Depth-first walk of one directory: documents are listed in place, and each
 * subdirectory is expanded. A subdirectory yields a `[dir]` line only when it
 * holds nothing, since every non-empty listing produces at least one line.
 */
function preloadCatalogLines(
  snapshot: WorldDocumentStore,
  root: string,
  directory: string,
  scope: DirectoryScope,
): string[] {
  const lines: string[] = [];
  let cursor: string | null = null;
  do {
    const result = snapshot.query({
      kind: "catalog",
      directory,
      limit: 100,
      ...(cursor === null ? {} : { cursor }),
    });
    if (result.kind === "error")
      throw new Error("The authoring directory could not be listed");
    if (result.kind !== "catalog") throw new Error("Unexpected catalog result");
    for (const entry of result.entries) {
      if (entry.kind === "document") {
        lines.push(catalogEntryLine(entry, scope));
        continue;
      }
      if (entry.logicalPath === "media") continue;
      const child = entry.logicalPath.slice(`${root}/`.length);
      const childLines = preloadCatalogLines(snapshot, root, child, scope);
      lines.push(
        ...(childLines.length === 0
          ? [catalogEntryLine(entry, scope)]
          : childLines),
      );
    }
    cursor = result.page.nextCursor;
  } while (cursor !== null);
  return lines;
}

function accessLabels(surface: SettingAuthoringSurface, locale: AppLocale) {
  const labels: Record<SettingAuthoringPlayAccess, string> =
    locale === "zh-CN"
      ? {
          full_injected: "全文注入",
          node_injected: "仅节点注入",
          catalog_summary: "仅目录摘要",
          referenced_from_injected: "由已注入内容直接引用",
          on_demand: "仅按需发现",
          opening_genesis: "仅作为创世叙事提交",
          play_control: "游玩控制",
          unused_control: "未被 control/frame.yaml 启用",
          player_view: "玩家视图精确投影",
          moved: "文档身份已延续到新路径",
          removed: `已从${surface.phrases["zh-CN"].tree}删除`,
        }
      : {
          full_injected: "full text injected",
          node_injected: "selected node only",
          catalog_summary: "catalog summary only",
          referenced_from_injected: "directly referenced from injected content",
          on_demand: "on-demand only",
          opening_genesis: "genesis narrative only",
          play_control: "play-author control",
          unused_control: "not enabled by control/frame.yaml",
          player_view: "exact player-view projection",
          moved: "identity continues at the new path",
          removed: `removed from ${surface.phrases.en.bareTree}`,
        };
  return labels;
}

type DirectoryScope = ReturnType<typeof directoryScope>;

function directoryScope(
  snapshot: WorldDocumentStore,
  reads: ReadAuthorizations,
  preview: PromptPreview | null,
  surface: SettingAuthoringSurface,
  locale: AppLocale,
  reason?: string,
) {
  const zh = locale === "zh-CN";
  const coverage = preview && documentCoverage(snapshot, preview);
  const labels = accessLabels(surface, locale);
  const players = new Map<string, string[]>();
  const nodes = new Map<string, string[]>();
  const control = snapshot.files.find(
    (f) => f.path === "control/player-views.yaml",
  )?.contents;
  if (coverage) {
    for (const { shortRef, locator } of coverage.injectedSelections) {
      if (locator)
        nodes.set(shortRef, [
          ...(nodes.get(shortRef) ?? []),
          JSON.stringify("yaml" in locator ? locator.yaml : locator.markdown),
        ]);
    }
    if (control)
      for (const {
        shortRef,
        viewId,
        itemId,
        locator,
      } of new PlayerViewRenderer().inspect({ snapshot, control }).bindings) {
        const path =
          locator === null
            ? zh
              ? "全文"
              : "whole document"
            : JSON.stringify(
                "yaml" in locator ? locator.yaml : locator.markdown,
              );
        players.set(shortRef, [
          ...(players.get(shortRef) ?? []),
          `${viewId}/${itemId} ${path}`,
        ]);
      }
  }
  function authorLabel(read: boolean) {
    return zh
      ? read
        ? "创作：已读全文"
        : "创作：未完整读取"
      : read
        ? "author: fully read"
        : "author: unread";
  }
  return {
    special: (path: string) => authorLabel(reads.opaquePaths.has(path)),
    note: [
      zh ? "目录不授予写权。" : "Listing grants no write access.",
      ...(!coverage && reason
        ? [(zh ? "游玩预览不可用：" : "Play preview unavailable: ") + reason]
        : []),
    ].join(" "),
    describe(document: WorldDocumentDescriptor) {
      const read = reads.worldDocumentIds.has(document.documentId);
      const author = authorLabel(read);
      const access = coverage?.accessByPath.get(document.logicalPath);
      if (!access) return author;
      const paths =
        access === "node_injected"
          ? " " + nodes.get(document.shortRef)?.join(", ")
          : "";
      const player =
        players.get(document.shortRef)?.join(", ") ?? (zh ? "无绑定" : "none");
      return [
        author,
        (zh ? "游玩：" : "play: ") + labels[access] + paths,
        (zh ? "玩家视图：" : "player: ") + player,
      ].join(" · ");
    },
  };
}
