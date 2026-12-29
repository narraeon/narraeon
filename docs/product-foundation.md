# Narraeon 产品基础

Narraeon 是一个本地优先的开放式角色扮演工作区，核心定位不是「把存档 JSON 发给模型」，而是 **提示词编排器 + Runtime 权威连续性层**。作者与 AI 用人类可读的 YAML／Markdown 文件表达世界语义，Runtime 在模型上下文之外保存当前世界、精确叙事与按轮前像账本；任何模型会话都可以丢弃或重建。

本文件是 V1 产品的顶层架构宪法，只定义产品原则、核心不变量、边界划分与导航索引。协议编码、存储布局、并发细节与前端同步契约收敛于 [`docs/specs/`](specs/) 下的六篇专题规格；作者写作实践与实模评测位于维护中的指南；实施进度、缺陷、研究与验收状态由 GitHub Issues 跟踪，不在本文件维护第二份状态。

---

## 1. 产品定位与核心原则

1. **重要性分级连续性**：尽量不让玩家出戏，越重要的事情越不能前后冲突；不追求宿舍里每件普通衣物的位置都可查询。
2. **模型读语义，Runtime 管机械**：模型看到保留逻辑职责和编排顺序的 Markdown；Runtime 只校验文件、身份、引用、patch、端点、协议边界和原子提交。
3. **只有内容包有设定**：创建世界后，复制来的虚构文件就是世界当前状态，不再保留世界设定副本、初始记录和 current record 三层含义。
4. **状态与叙事互补**：会约束后续选择的持续结果写入当前文档；没有结构化但已经发生的细节由已提交叙事精确保留并按需追溯。
5. **提示词是产品表面**：编排方案中的游玩／作者提示、世界提示框架、材料位置、role、Provider 参数和真实 request 必须可以查看和编辑，不能藏在临时 DTO 拼装中。
6. **Runtime 不伪装成语义 AI**：它不判断谁有敌意、什么最重要、哪段历史相关、好感度是否越界或叙事是否泄露悬念。
7. **单人游玩由玩家决定故事走向**：不追求竞技公平性，不限制玩家主动回退并重新判定。保留暗骰的未知性与普通重试不重复结算的正确性，但不增加反作弊机制。

---

## 2. 工作区表面与核心边界

### 2.1 四个内容任务入口与模型连接

普通工作区保留四个内容任务入口：

1. **内容编辑**：编辑内容包当前树中的 YAML／Markdown 设定与控制资产，并进行设定完善对话。
2. **玩法**（原编排方案，路由 `#/orchestrations`）：管理跨世界复用的游玩编排、作者编排、后置请求与跨世界通用状态样式。
3. **新建世界**：从可用内容包机械复制创建独立世界（可选应用级主角模板并经显式世界修订定制主角）。创建、保存、重开和阅读开场白都可以在未配置模型时完成。
4. **提示词预览**：调用真实生产编译器，只读检查逻辑 role、Markdown、工具、材料、Provider 参数与缓存边界。

- **工作区默认值与对象偏好**。工作区管理编排库、连接库和凭据。页头显示并切换工作区默认连接。内容包按本地指定、便携推荐、旧包默认的顺序解析玩法；新建包独立保存其推荐玩法与判定工具，切换判定工具保持原玩法及局部成员差量；新世界创建时确定独立编排绑定，不跟随包推荐；没有工作区默认方案。连接仍可各自跟随或指定；对象只保存当前绑定的成员内启停差量，换绑清空，方案删成员同步清理差量。在途工具循环与自动退避重试沿用当次派发捕获的连接。失败后用户主动重试按该入口正常发送的优先级重新解析有效连接（对象指定优先于工作区默认），使用其当前模型与编码参数；沿用失败步骤的输入、对话与已结算工具结果，不重复提交。原生续传不兼容时先说明原因，允许切回兼容连接或主动开启全新上下文。64 步暂停继续与局部正文续写仍沿用保存的连接与配置。
- **世界列表与世界页**面向已有世界，提供游玩、当前文档、世界修订、高级控制编辑、已提交叙事、重命名、修改、分叉、导出与备份，不把运行中世界重新叫作「设定」。
- **内容包标题 vs 世界名称**：二者均为本地外壳中可改、可重名的显示标签，不是身份、世界内事实或当前情境文档的 `$document.title`；重命名不改动文件树、端点或 Authority。

### 2.2 故事／详细双视图与 V1 非目标

- 世界页默认**故事模式**（保留正文、玩家视图、玩法产物、待定输出与待处理错误，隐藏调用详情与机制说明），经本机持久化开关即时切入**详细模式**；首屏以「故事可读」为边界，仅拉取当前端点、玩家视图与最近 40 项时间线摘要。
- **V1 非目标**：不提供多用户协同、内置 Web 认证或跨进程共享同一数据目录（[ADR-0004](adr/0004-v1-is-local-first-and-single-user.md)、[ADR-0044](adr/0044-runtime-is-single-process-and-recovers-by-retry.md)）；不支持直接把另一份内容包合并进运行中世界；不提供自定义世界 schema、字段权限系统或 Runtime 自动摘要／截断历史。

Runtime 是当前端点、配置、会话、可用操作与已提交历史的唯一业务权威。前端按工作区统一接收读取／观察投影，独立保存用户输入及通信状态；连接异常不等于世界变化。路由、草稿保护、SSE 观察与前端同步细则见 [`docs/specs/web-workspace-and-observation.md`](specs/web-workspace-and-observation.md)。

---

## 3. 内容包、世界四固定表面与文档模型

### 3.1 内容包与世界四固定表面

内容包是一棵可复制、可便携 ZIP 交换的当前文件树（最少含 `opening.md`、`world/`、`control/`），以本地身份、独立标题、局部偏好和当前树持久化，无业务 manifest 或包级历史版本。创建世界是一次机械复制与原子发布。Runtime 同时复制包的跟随／指定选择和各方案的局部提示词开关。随后世界独立保存偏好，创建和读取开场白均不需要连接。

内容包与世界拥有独立的统一图片资产库，稳定图片引用和可编辑描述与不可变图块分离，待生成占位本身也是有效素材；玩家确认填图后所有引用共享同一图片。媒体不推进世界轮账本。世界创建、分叉和备份携带完整媒体闭包。玩家在阅读设置中选图，调整整张图片的浓度和主导航、世界标题、正文、行动输入区共用的阅读底色浓度，本机按世界记住这些选择。媒体存储、引用、模型轻量目录和便携交换见[内容包规格](specs/authoring-and-world-revision.md#统一图片资产)。

```text
content-package/world/*    -> world/state/*
content-package/control/*  -> world/control/*
content-package/opening.md -> world/history 的 genesis 首条主持原文
content-package 的本地标题 -> 新世界的初始本地名称
```

发布后新世界与源内容包彻底脱离，固定由四个表面构成：

- **`state/`**：全部虚构当前文档（唯一世界当前树）；游玩 AI 仅经受管工具提出候选变化。
- **`control/`**：本世界的提示框架、创作块、玩家视图及可选后置／玩法文件，**不保存虚构实际值**；游玩 AI 不可改，`control/gameplay.json` 创建后永久固定。
- **`history/`**：从 `opening.md`（genesis 主持原文）起按顺序追加的玩家原文与最终主持原文，Runtime 不伪造「开始游戏」玩家消息。
- **`runtime/`**：轮账本、端点头、索引、恢复状态与本地缓存，永不进入普通模型正文。

### 3.2 `opening.md`、`bindings.currentSituation` 与文档模型

- **`opening.md`**：根级唯一非空 UTF-8 Markdown（无 `$document` 头）。故事逻辑起点的首次游玩 bootstrap 直接携带完整原文一次并标明玩家已读；当前时间线没有生效检查点时，后续全新上下文从已保存的开场白开始按顺序补入已提交叙事。`recent` 与附加材料始终排除开场白。持续有效的线索与待回应事项由作者写入适当的世界文档。
- **`bindings.currentSituation`**：每个世界必须精确绑定一份开放的**当前情境**文档承接短期局面，职责不由路径、ref 或标题猜测。受限 YAML 当前情境可选用精确顶层 `背景` 或 `background` 字段供 Runtime 随叙事不可变采集。两键并存时以 `背景` 为准（[ADR-0041](adr/0041-history-captures-optional-situation-background.md)）。
- **受限 YAML／MD 与 `$document` 五项头**：开放对象默认受限 YAML，长篇规则与块默认 Markdown，一文一自然所有者；模型始终阅读确定性 Markdown 渲染结果。可引用文档仅保留五项 `$document` 技术头：世界内不可变 `id`（模型侧隐藏）、唯一公开短引用 `ref`（模型侧写 `@ref`）、`title`、`summary`、`aliases`。
- **`$ref` 与逻辑节点**：单键 `{ $ref: ... }` 是唯一机械文档引用且只指整份文档，裸字符串永远只是文字。局部读写使用「文档 + YAML 路径／Markdown 标题路径」的逻辑节点；`frame.yaml`／`player-views.yaml` 持久选择器不得依赖数组下标，单次 patch 可用 0 起下标精确改删。
- **无世界数据 Schema**：Runtime 严格校验解析安全、深度、容量、技术头、引用完整性与 patch 路径，绝不校验好感度范围、修为顺序、关系对称或角色认知正确性（[ADR-0006](adr/0006-character-knowledge-is-not-world-truth.md)）。

---

## 4. 提示词分层与编译机制契约

提示词按各层的**实际作用域与写入能力**分三层（[ADR-0029](adr/0029-author-prompt-layers-split-by-capability.md)）：

1. **编排方案（外层跨世界框架）**：承载游玩编排（`playPrompts`）、作者编排（`authorPrompts`）、后置请求编排与跨世界通用状态样式；设定完善与游玩 AI 均不可改。采用显式成员格式（`orchestration.yaml` 中的 `narraeon.orchestration/v2`）：系统正文归应用目录，方案定义完整有序成员与默认开关；世界只绑定方案并保存成员内启停差量；不绑定判定工具。
2. **世界提示框架（内层本世界框架）**：位于 `control/frame.yaml` 与 `control/blocks/*.md`，承载本世界特有规则、保存位置约定、确定性材料 slot（恰含一个 `current_situation` 与一个 `additional_materials`）及可选 `maintenance` 建议体积与时钟声明；严禁内嵌状态实际值或语义查询。
3. **Runtime 必选机械说明**：应用内置、固定 `System` 且不可停用，仅解释当前请求真实工具与句柄、读取覆盖与写入资格、patch／元数据／退役语义、回执含义、工具中间步与终态提交规则、检查点边界与历史工具使用约定；绝不在机械层暗加作者语义。

### 4.1 编排原语（与默认提示词文案解绑）

本宪法、专题规格与词表只约束机械原语，**不锁死内置提示词正文、选项组枚举或写作案例**：

- **块类型与选项组互斥**：支持必选块、互斥**选项组**（启用一项自动关闭同组其余项，允许全停用）、独立政策块、可叠加文风块与用户块；分类只影响编辑器，编译严格按列表顺序输出。
- **动态占位**：支持「完整世界提示占位」与连接级「模型提示词占位」（游玩／作者独立，空正文不发消息）。
- **本轮提示（`turn_guide`）**：游玩主链每次派发按序拼装启用条目的尾部行（内置默认／覆盖、用户块、独立尾部条目、世界 `instructions[].turnGuide`）并末尾接玩家单行「本轮临时要求」（`player:turn`），带固定 Runtime 抬头发送；仅属本次派发与冻结请求，不入 transcript、Authority 或叙事历史。用于原样重推的玩家临时要求随推演起点另存。
- **逻辑 Role 与 Prompt Preview**：编译产出稳定逻辑 role（`runtime_system`、`author_instruction`、`world_context`、`player_input`、`assistant`、`tool`），正文用 Markdown，条目可自选 `System`／`User`／`Assistant` 发送角色与相邻合并开关。Prompt Preview 必须复用真实编译器与协议编码器，展示脱敏真实请求与 DTO 泄漏扫描，不调模型、不改世界。

本地库 `file-native-orchestrations.json`、便携导出 `.orchestration.json`、v1.0.0 升级切点、旧四块退役映射与维护 schema 见 [`docs/specs/prompt-orchestration-and-presets.md`](specs/prompt-orchestration-and-presets.md)。

---

## 5. 游玩调用链、按需读取与跑团／扩展边界

### 5.1 单一调用链、机械读取与检查点

- **单调用链与两动作**（[ADR-0030](adr/0030-production-play-is-one-model-directed-call-chain.md)）：生产游玩只有一套模型／工具循环，「全新上下文」与「追加上下文」（含空输入重试／续写）均为单次动作。无整链事务——玩家原文、有实际变化的工具步骤、终态无工具非空叙事各自推进轮账本，后续失败不回滚已成立前序步骤；含工具调用响应的 text 只作工具中间步留轨迹与续传，绝不晋升故事。
- **三种机械读取面**：`state_list`（含空 catalog 目录 `@dir-*` 句柄）、`context_search`（当前状态字面搜索）、`context_read`（精确全文／节点读取），以及当前时间线专用的 `history_list`／`history_search`／`history_read`（签名游标，[ADR-0040](adr/0040-history-navigation-shares-an-ordered-snapshot.md)）。
- **工具协议变化不清世界**（[ADR-0051](adr/0051-incompatible-play-tools-require-a-fresh-context.md)）：游玩、设定完善与世界修订均只在实际工具契约不兼容时封存旧模型对话；普通版本更新不强制切换。旧冻结请求仍供查阅，已提交世界、故事与检查点保留。从当前端点发一条新行动，Runtime 编译当前版本的工具与材料，不重发旧行动或工具。
- **写前精读授权与写工具**：游玩写入授权仅存内存，续发保留既有精读与写后授权而不重绑初始 bootstrap。重启或回退时，从 bootstrap 按保留对话重放精读、已生效编辑对精读范围的变化与已提交的创建，并在当前快照上重新解析；提交时逐文件校验前像哈希（[ADR-0044](adr/0044-runtime-is-single-process-and-recovers-by-retry.md)）。顶层文档写工具为 `world_patch`（总计 1–32 `edits`；逐项校验形态、按文档组检查引用与预检授权后逐条结算；游玩 YAML 用 `set`、`append`、`remove` 和顶层 `path`）、`world_create` 与可恢复退役 `world_retire`（不物理删文档；另有 `world_checkpoint`）。
- **检查点**（[ADR-0039](adr/0039-narrative-checkpoints-bound-complete-history-replay.md)）：`world_checkpoint {}` 仅在随后非空无工具正文提交后生效，作为新上下文完整补入边界后已提交原文与浏览器本地预选新上下文的依据，不自动切换或认证事件结束。

### 5.2 不透明续传、预算与容错边界

- **双轨分离**（[ADR-0035](adr/0035-provider-continuation-is-opaque-and-bound.md)）：完整响应拆分为**模型调用投影**与不透明 **Provider 续传载荷**（原样追加下一次同协议请求，不从投影重建、不存整份 HTTP response、不向玩家投影签名／加密推理）。
- **预算与缓存诚实**：直传 `maxOutputTokens`，不做 token 估算、上下文准入或自动摘要；缓存键与断点不泄内部 ID；7 项 usage 逐项保留 provenance，未报告不计零。
- **有界容错**：主动生成上限 64 步（达限暂停可继续）；结构错误最多自纠 1 次；临时 429 最多自动重试 5 次，未建连超时最多 3 次，单步累计等待 ≤30s；其余中断保留冻结请求与部分正文供显式重发或续写。游玩时，玩家也可直接采用已收到的普通正文，接着发送下一步行动。细节见 [`docs/specs/model-providers-and-resilience.md`](specs/model-providers-and-resilience.md)。

### 5.3 跑团判定、玩家视图与玩法扩展

- **机械判定工具**（[ADR-0043](adr/0043-tabletop-gameplay-is-world-identity-and-runtime-derives-resolution.md)、[ADR-0055](adr/0055-playstyles-and-resolution-tools-are-independent.md)）：`control/gameplay.json` 在世界创建后固定判定工具选择（无/`d20`/`d100`/`bag`），Runtime 派生判定工具与只读规则块；随机种子仅单次结算内存现生、不持久化（未结算遇崩溃重试重掷，已结算保留；[ADR-0044](adr/0044-runtime-is-single-process-and-recovers-by-retry.md)）；结构化判定回执随 `tool_result` 保存；普通重试和只重写正文保留已结算回执，主动重推可撤回旧结果并重新判定，暗骰可见性不变。
- **玩家视图与玩法扩展**（[ADR-0028](adr/0028-artifacts-project-through-a-trusted-frontend-host.md)、[ADR-0046](adr/0046-artifacts-live-in-the-world-directory-as-stateful-records.md)）：`control/player-views.yaml` 用精确选择器只读展示原值，不展开 `$ref`、非权限系统。主叙事后串行派发后置请求（互不可见、不推进 Authority）；产物作为带状态记录存于世界目录 `artifacts/`（无事件日志），分叉经 `forkArtifactClosure` 随目录发布；`extension-controls.json` 管世界级开关与代际失效；来源脚本授权按内容指纹本地绑定、默认关闭、互不传染、撤权即生效。

游玩细则见 [`docs/specs/play-history-and-world-lifecycle.md`](specs/play-history-and-world-lifecycle.md)；扩展与产物见 [`docs/specs/extensions-and-player-views.md`](specs/extensions-and-player-views.md)。

---

## 6. 权威提交、世界外操作与创作会话

### 6.1 按轮前像账本与崩溃恢复

Runtime 是唯一提交者（[ADR-0001](adr/0001-runtime-is-the-sole-committer.md)）。`state/`、`control/`、`history/` 即当前端点；每次推进先写 `runtime/turns/` 轮前像记录，再逐文件原子替换当前文件，最后推进 `runtime/head.json`（[ADR-0045](adr/0045-world-history-is-current-files-plus-a-turn-ledger.md)）。轮号自 `1` 递增不重用，`commit:N` 为别名，`genesis` 为第 0 轮。打开世界时，轮号大于 `head` 的未完成记录由前像回滚并删除，这是唯一恢复路径（原子 `rename` 无断电 `fsync`）。单进程按世界进程内串行；新建、分叉、归档导入经 `publication.json` 持久去重（含旧指纹兼容），游玩重复发送由持久玩家事件跨重启识别。

### 6.2 历史操作与世界外修改机制定位

| 机制 | 官方定位 | 核心语义与并发边界 |
| --- | --- | --- |
| **时间线修订（从这里重推／修改玩家消息）** | 核心历史操作（[ADR-0044](adr/0044-runtime-is-single-process-and-recovers-by-retry.md)） | 当前世界追加 `rewind` 轮回到推演起点或玩家消息前，删目标及后续变化、轨迹与产物，执行一次原样重推或替代行动（续原或新开上下文）；不保留被替换分支 |
| **创建分叉** | 唯一新建独立世界的历史操作 | 复制目标端点所需文件至 staging、用前像恢复所选轮、裁剪产物并重分配身份后原子 `rename` 发布；与来源完全独立 |
| **世界修订（`world.revision.*`）** | **世界外修改主路径与演进目标**（[ADR-0038](adr/0038-world-revision-uses-one-locked-worktree.md)） | 首次编辑／发消息建跨重启持久独占 epoch，手动+AI 共享 `state/*`+`control/*` 工作树，支持单文件回滚与只读历史导航；`apply` 以同一轮 `revision_apply` 提交，`discard` 不改世界 |
| **控制编辑（`world.control-draft.*`）** | **保留的高级人工修改入口**（「世界控制 · 高级编辑」） | 手动整批编辑并预览 `control/*` 后应用为 `control_apply` 轮（不可改 `gameplay.json`）；保存与应用核对控制基准，单页面与世界修订互斥活跃编辑；候选留盘但无跨重启互斥锁 |
| **世界归档（`.narraeon-world.zip`）** | 便携完整备份与迁移（[ADR-0042](adr/0042-world-archives-reuse-fork-closures-through-a-quarantine.md)） | 空闲且无活动修订时分叉打包导出；经隔离区校验以分叉发布，清脚本授权并禁旧 Provider 续传 |

旧 `correction.*` 命令已退役，V1 Runtime 对其返回 `invalid_request`。已存在的 `correction` 轮及冻结记录继续按历史格式读取。

### 6.3 设定完善单对话边界

设定完善仅面向内容包当前树，不维护第二棵持久草稿树（[ADR-0037](adr/0037-setting-improvement-is-one-model-directed-conversation.md)）。AI 按需读取、每份完整工具响应在包租约内按序执行并一次原子发布全部成功变化，附带自动机械检查与确定性「游玩读取覆盖」报告；文档工具统一接收批量 `documents`，创建／删除整批原子结算、其他操作按项结算；支持单文件前像回滚与历史用户消息修改。详见 [`docs/specs/authoring-and-world-revision.md`](specs/authoring-and-world-revision.md)。

---

## 7. 模块职责边界与持久格式升级原则

| 模块 | 核心职责 |
| --- | --- |
| `ContentWorkspace` | 内容包身份、独立标题、当前树、安全便携导入／导出与原子替换 |
| `WorldDocumentStore` | 文档身份、受限 codec、精确读取、候选 patch／create／retire 与引用索引 |
| `PromptCompiler` | 编排方案与世界框架编译、机械说明、slot 绑定、Markdown 渲染、缓存报告与预览 |
| `SettingImprovementSession` / `Store` | 设定完善对话、逐响应当前树结算、单文件回滚、写后检查与恢复 |
| `ModelToolConversation` | 作者型 Provider／工具交换、流式观察、取消与请求幂等 |
| `WorldRevisionWorkspace` / `Session` / `Store` | 独占 epoch、共享工作树、统一改动历史、逐文件回滚与跨 epoch 对话 |
| `PlayCallChain` / `PlayTraceRetention` / `Timeline` & `Advance` Store | 游玩两动作、模型／工具循环、中断标记、轨迹保留与有界分页时间线（[ADR-0048](adr/0048-play-contexts-keep-one-request-and-reference-prompt-snapshots.md)） |
| `WorldTurnLedger` / `Authority` / `WorldStore` / `OperationCoordinator` | 轮账本、未完成轮恢复、世界外壳、回退、分叉、控制应用与进程内按世界串行 |
| `FileNativeArtifactStore` | 世界目录内状态化产物记录、清除恢复、分叉闭包与活动投影 |
| `ModelHost` & Adapters / `Runtime` | 协议编码、流式与续传 / 协调全部深模块的唯一业务权威 |

**持久格式升级原则（[ADR-0034](adr/0034-released-storage-formats-require-atomic-migrations.md)）**：v1.0.0 是迁移 1.0 以前本地格式的最后一个版本。之后的 Runtime 接受该版本新建或已完成迁移的数据，保留其合法历史记录。遇到未迁移的旧布局时保留原文件，提示先在 v1.0.0 打开或从原版本导出受支持的便携备份后导入。后续已发布格式变更继续要求幂等、原子迁移。

---

## 8. 专题规格与 ADR 导航索引

### 8.1 专题规格（权威工程与协议契约）

| 专题规格 | 对应代码模块 | 核心契约范围 |
| --- | --- | --- |
| [模型 Provider 协议、容错与可观测性](specs/model-providers-and-resilience.md) | `runtime/model/`、`runtime/play/` | 四协议编码、不透明续传、三正交推理意图、参数／后缀修复、`allowed_tools`、缓存与 7 项 usage、64 步暂停、429 退避、续写矩阵、Prompt Preview 与「AI 读取」 |
| [提示词编排、编排方案与世界控制框架](specs/prompt-orchestration-and-presets.md) | `runtime/prompt/`、`runtime/config/` | `narraeon.orchestration/v2` 显式成员与种子所有权、旧四块退役映射、旧库升级边界、`playPrompts`/`authorPrompts`、选项组与本轮提示、`frame.yaml` 与 `maintenance` schema、SillyTavern 导入 |
| [游玩调用链、历史导航与世界生命周期](specs/play-history-and-world-lifecycle.md) | `runtime/play/`、`history/`、`world/`、`archive/` | 调用链时序、内存精读授权与重启重放、`world_patch`（分组编辑，总计 1–32 `edits`）、`history_*` 与历史背景、检查点、跑团内存种子与重掷、四类去重、三种世界外修改对照、世界归档与故事导出 |
| [玩法扩展、后置请求、玩家视图与产物持久化](specs/extensions-and-player-views.md) | `runtime/artifact/`、`runtime/extension/` | 后置编排与 `followups.yaml`、`extension-controls.json`、来源脚本授权、世界目录产物与 `forkArtifactClosure` 分叉发布、资源闭包与正则／JSON 校验、玩家视图与预览 |
| [内容包创作、主角模板、设定完善与世界修订](specs/authoring-and-world-revision.md) | `runtime/content/`、`setting/`、`world-revision/`、`authoring/`、`config/` | 内容包身份／ZIP／脚手架／示例、应用级主角模板（`protagonist-templates-v1.json`）定制契约、设定完善当前树事务与 `setting_patch`（分组编辑）、游玩读取覆盖、世界修订独占 epoch 与跨 epoch 会话 |
| [Web 工作区、路由、对话观察与前端状态同步](specs/web-workspace-and-observation.md) | `src/web/`、`src/server/` | Hash 路由与草稿保护、双视图与首屏 40 项边界、`runtime/activity.json`、统一 SSE 观察与 90s 提示、「本段调用详情」与 85% 窗口提示、快捷键与命令／读取同步 |

### 8.2 维护中的作者指南与领域词表

- [领域词表](../GLOSSARY.md) —— 统一领域术语与 _Avoid_ 辨析
- [内容包设定创作教程](content-package-setting-authoring.md) —— 面向作者的内容包设计、文档划分与设定完善实践
- [世界状态维护与上下文衔接指南](world-state-maintenance.md) —— 面向作者的状态维护写作实践、典型案例与合成场景实模验证
- [SillyTavern 宏阅读参考](sillytavern-macro-notes.md) —— SillyTavern 常见宏类别与静态阅读边界

### 8.3 核心 ADR

- 权威与基础：[ADR-0001](adr/0001-runtime-is-the-sole-committer.md)、[ADR-0006](adr/0006-character-knowledge-is-not-world-truth.md)、[ADR-0024](adr/0024-world-state-is-a-file-native-current-tree.md)、[ADR-0025](adr/0025-prompts-compile-into-append-only-model-sessions.md)
- 提示词与游玩：[ADR-0029](adr/0029-author-prompt-layers-split-by-capability.md)、[ADR-0030](adr/0030-production-play-is-one-model-directed-call-chain.md)、[ADR-0035](adr/0035-provider-continuation-is-opaque-and-bound.md)、[ADR-0039](adr/0039-narrative-checkpoints-bound-complete-history-replay.md)、[ADR-0040](adr/0040-history-navigation-shares-an-ordered-snapshot.md)、[ADR-0041](adr/0041-history-captures-optional-situation-background.md)、[ADR-0043](adr/0043-tabletop-gameplay-is-world-identity-and-runtime-derives-resolution.md)、[ADR-0048](adr/0048-play-contexts-keep-one-request-and-reference-prompt-snapshots.md)、[ADR-0050](adr/0050-builtin-prompts-state-principles-not-case-patches.md)
- 历史、存储与并发：[ADR-0032](adr/0032-player-edits-append-current-world-timeline-revisions.md)、[ADR-0034](adr/0034-released-storage-formats-require-atomic-migrations.md)、[ADR-0042](adr/0042-world-archives-reuse-fork-closures-through-a-quarantine.md)、[ADR-0044](adr/0044-runtime-is-single-process-and-recovers-by-retry.md)、[ADR-0045](adr/0045-world-history-is-current-files-plus-a-turn-ledger.md)
- 创作、扩展与前端：[ADR-0028](adr/0028-artifacts-project-through-a-trusted-frontend-host.md)、[ADR-0037](adr/0037-setting-improvement-is-one-model-directed-conversation.md)、[ADR-0038](adr/0038-world-revision-uses-one-locked-worktree.md)、[ADR-0046](adr/0046-artifacts-live-in-the-world-directory-as-stateful-records.md)、[ADR-0049](adr/0049-frontend-command-results-and-projections.md)
