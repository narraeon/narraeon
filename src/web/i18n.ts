import {
  defaultAppLocale,
  isAppLocale,
  type AppLocale,
} from "../protocol/appPreferences.ts";

let activeLocale: AppLocale = defaultAppLocale;

const englishMessages: Record<string, string> = {
  富文本: "Rich text",
  配置生图连接: "Configure image connection",
  原生图连接不可用: "Original image connection unavailable",
  为此段配图: "Illustrate this passage",
  本段配图: "Passage illustration",
  "图片已生成，等待保存。": "Image generated; waiting for local save.",
  "拟词参考这段正文和已记录的历史背景；也可补充当时的场景细节。":
    "Drafting uses this passage and its recorded historical background. You can add details known at the time.",
  "为以下已提交的场面配图：": "Illustrate this committed scene:",
  恢复原生图任务: "Resume the original image task",
  重试本地保存: "Retry local save",
  "重新生成（可能再次计费）": "Generate again (may charge again)",
  "确认生图（可能计费）": "Confirm generation (may charge)",
  配图建议: "Illustration suggestion",
  建议画幅: "Suggested aspect ratio",
  玩家视图呈现: "Player view presentation",
  跟随通用显示: "Use shared presentation",
  普通卡片: "Ordinary card",
  "自定义 HTML（不运行脚本）": "Custom HTML (no scripts)",
  "自定义界面（需要脚本授权）": "Custom interface (script permission required)",
  "先在控制文件中添加 renderers/ 下的 HTML 文件，即可使用自定义呈现。":
    "Add an HTML file under renderers/ in the control files to customize the presentation.",
  显示分组: "Display groups",
  分组名称: "Group name",
  预览自定义呈现: "Preview custom presentation",
  "预览失败，请重试。": "Preview failed. Please try again.",
  "缺少玩家视图资源：{path}": "Missing player-view resource: {path}",
  脚本资源: "Script resources",
  正则资源: "Regex resource",
  网格: "Grid",
  渲染器: "Renderer",
  "频道：{name}": "Channel: {name}",
  扮演角色: "Play a character",
  "导演 / 事件": "Director / event",
  旁观推演: "Observe",
  场外: "Out of character",
  "扮演：{name}": "Playing: {name}",
  行动身份: "Action identity",
  "选择角色（可选）": "Choose character (optional)",
  频道: "Channel",
  频道名称: "Channel name",
  "频道名称（可选）": "Channel name (optional)",
  选择角色: "Choose character",
  搜索角色或填写临时名字: "Search or enter a temporary name",
  不指定角色: "No specific character",
  "使用临时角色：{name}": "Use temporary character: {name}",
  "正在读取角色候选…": "Loading character choices…",
  "无法读取角色候选，仍可填写临时名字。":
    "Could not load character choices. You can still enter a temporary name.",
  推演一拍: "Advance one beat",
  按止点推演: "Observe to this point",
  "本轮交给主持推演，按停笔规则结束。":
    "Let the host take over this turn, ending according to the usual stopping rules.",
  "本轮交给主持推演，这些文字用作止点，不是角色行动。":
    "Let the host take over this turn. Use the text as a stopping point, not a character action.",
  "按通常的角色控制规则继续。":
    "Continue under the usual character-control rules.",
  "选择扮演角色、导演、旁观或场外":
    "Choose roleplay, director, observe or out of character",
  "可填写止点，也可直接推演": "Optional stopping point, or advance one beat",
  "想投放什么事件或推动什么行动？":
    "What event or direction would you like to introduce?",
  "想向主持询问什么？": "What would you like to ask the host?",
  "点击旁观推演，观察世界如何发展。":
    "Advance one beat to see how the world develops.",
  无效的草稿行动身份: "Invalid draft action identity",
  对话呈现: "Dialogue display",
  原文: "Original text",
  轻剧场: "Stage",
  聊天气泡: "Chat bubbles",
  事件: "Event",
  导演事件: "Director event",
  其他玩法: "Other playstyle",
  "选择此方案的世界或内容包将在下次正常发送使用已应用修改。":
    "Worlds and content packages using this playstyle will use its applied changes on their next normal send.",
  "请应用已保存的草稿以使其在选择此方案的对象中生效。":
    "Apply the saved draft to use it in objects that select this playstyle.",
  "请修复草稿后再应用；已应用方案不变。":
    "Repair the draft before applying it. The applied playstyle is unchanged.",

  "内置玩法随应用更新。复制后可独立编辑，不影响内置模板。":
    "Built-in playstyle follows app updates. Copy it to customize independently.",
  设为工作区默认: "Set as workspace default",
  应用玩法修改: "Apply playstyle changes",
  内容包推荐玩法: "Content package recommendation",
  "随内容包分享；仅影响设定完善和新建世界，不改变已有世界。":
    "Shared with the package, used for setting improvement and new worlds. Existing worlds are unaffected.",
  推荐内置模板: "Recommended built-in template",
  使用默认玩法: "Use default playstyle",
  未知模板: "Unknown template",
  跟随内容包推荐: "Follow package recommendation",
  内容包推荐: "Package recommendation",
  默认玩法: "Default playstyle",
  "未知模板 {name}": "Unknown template {name}",
  "指定的玩法已删除。请选择其他方案，或使用默认方案。":
    "The selected playstyle was deleted. Choose another playstyle or use the default.",

  常用玩法设置: "Common play settings",
  选项组: "Option group",
  不分组: "Ungrouped",
  交互与呈现: "Interaction and presentation",
  已覆写: "Overridden",
  默认行动身份: "Default action identity",
  常驻行动身份栏: "Always show action identity",
  空输入优先推演: "Observe by default on empty input",
  玩家输入呈现: "Player input presentation",
  先演出玩家行动: "Stage player action",
  直接呈现玩家原文: "Show player text directly",
  正文解析格式: "Narrative text format",
  普通正文: "Plain narrative",
  对话剧: "Dialogue drama",
  恢复默认交互与呈现: "Restore default interaction and presentation",
  "角色扮演 · 亲自扮演": "Roleplay · Direct play",
  "角色扮演 · 托管推演": "Roleplay · Co-play",
  "导演沙盒 · 散文": "Director sandbox · Prose",
  "角色扮演 · 对话剧": "Roleplay · Dialogue",
  "导演沙盒 · 对话剧": "Director sandbox · Dialogue",
  叙事人称: "Narrative person",
  镜头范围: "Viewpoint range",
  呈现形式: "Presentation form",
  角色控制: "Character control",
  承接玩家输入: "Input continuation",
  停笔时机: "Stopping point",
  "对话剧先演玩家行动时，AI 可能重复呈现玩家台词；可改为直接推进。":
    "Staging the player's action in dialogue drama may repeat their lines. Consider advancing directly.",
  "切换为 {name}": "Switch to {name}",
  "其他提示词（{count}项，其中{enabled}项已启用）":
    "Other prompts ({count}, {enabled} enabled)",
  "折叠仅影响显示，不改变实际生效的提示词。":
    "Collapsing only changes the display, not the effective prompts.",
  游玩组合: "Play combination",
  不指定: "Not specified",
  "切换组合保留高级自定义内容与顺序。":
    "Switching combinations preserves advanced custom content and order.",
  "保留自定义设置，实际效果以完整编排为准。":
    "Custom settings are preserved; the full orchestration determines behavior.",
  更多玩法选项: "More play options",
  "文风（已选 {count} 项）": "Styles ({count} selected)",
  "自定义/混合": "Custom/mixed",
  "关闭 {name}": "Disable {name}",
  提示词编辑视图: "Prompt editor view",
  普通配置: "Standard configuration",
  高级编排: "Advanced arrangement",
  生图连接: "Image connections",
  返回文本模型连接: "Back to text model connections",
  "正在读取生图连接…": "Loading image connections…",
  当前生图连接: "Current image connection",
  选择已保存连接: "Choose a saved connection",
  新建生图连接: "New image connection",
  编辑生图连接: "Edit image connection",
  返回当前连接: "Back to current connection",
  删除生图连接: "Delete image connection",
  "删除生图连接「{name}」？": "Delete image connection “{name}”?",
  保存生图连接: "Save image connection",
  "生图连接已保存。": "Image connection saved.",
  "保存生图设置失败。": "Could not update image settings.",
  包里的背景: "Backgrounds in this package",
  "这个内容包还没有背景图。": "This package has no backgrounds yet.",
  本机图片: "Local image",
  "无法预览这张本机图片。": "This image cannot be previewed on this device.",
  从本机上传图片: "Upload an image from this device",
  "无法读取这张图片，请重新选择。":
    "Could not read this image. Choose the file again.",
  "请选择 PNG、JPEG、WebP 或 GIF 图片。":
    "Choose a PNG, JPEG, WebP, or GIF image.",
  "图片超过 32 MiB 上限。": "The image exceeds the 32 MiB limit.",
  生成背景图: "Generate a background",
  "生图连接：{name}": "Image connection: {name}",
  "请在模型设置中选择生图连接，或从本机上传图片。":
    "Select an image connection in Model settings, or upload an image from this device.",
  用文字模型拟写描述: "Draft a description with the text model",
  "文字模型会使用已保存的开场白和设定。":
    "The text model uses the saved opening and setting.",
  "正在拟写图片描述…": "Drafting the image description…",
  "拟写图片描述失败。": "Could not draft the image description.",
  "可直接写图片描述，也可以先为内容包配置文字模型。":
    "Write a description yourself, or configure a text model for this package.",
  "还没读到上次的生图记录。": "The previous image request has no record yet.",
  查询原任务: "Check the original request",
  背景名称: "Background name",
  "名称最多 96 个 UTF-8 字节，约 32 个汉字。":
    "Use up to 96 UTF-8 bytes for the name (96 basic Latin letters or about 32 Chinese characters).",
  加入内容包: "Add to package",
  "背景已加入内容包。": "Background added to the package.",
  "移除背景 {title}": "Remove background {title}",
  "从内容包移除「{title}」？": "Remove “{title}” from this package?",
  "背景已移除。": "Background removed.",
  "更新内容包背景失败。": "Could not update the package backgrounds.",
  "请填写单行背景名称，最多 96 个 UTF-8 字节。":
    "Enter a one-line background name of up to 96 UTF-8 bytes.",
  "请选择 32 MiB 以内的完整 PNG、JPEG、WebP 或 GIF 图片。":
    "Choose a complete PNG, JPEG, WebP, or GIF image up to 32 MiB.",
  "生成的图片尚不可用，请查询原任务。":
    "The generated image is not ready. Check the original request.",
  "加入这张图会超过内容包的大小或文件数量上限。请移除旧图或选择较小的图片。":
    "This image would exceed the package size or file-count limit. Remove unused images or choose a smaller file.",
  "找不到这张背景图，请重新打开背景列表。":
    "Could not find this background. Reopen the list to refresh it.",
  试生成图片: "Try image generation",
  图片描述: "Image description",
  "例如，雾中的灯塔亮起了灯。": "For example, a lighthouse glows in the fog.",
  "每次生成一张图片，服务商可能计费。":
    "Each request generates one image. Your provider may charge for it.",
  继续取图: "Resume this image",
  重新生成一张: "Generate a new image",
  生成一张图: "Generate one image",
  "正在生成图片…": "Generating image…",
  "图片已保存在本机。": "Image saved locally.",
  "可以继续查询原任务或下载原图。":
    "You can resume the existing job or download.",
  "服务商可能已接收请求。重新生成可能再次计费。":
    "The provider may have accepted the request. Generating again may incur another charge.",
  "本次生图失败。": "Image generation failed.",
  "生图请求失败。": "Image request failed.",
  生图服务: "Image service",
  连接名称: "Connection name",
  服务地址: "Service URL",
  "在百炼控制台确认服务地址与 API Key 属于同一地域和工作空间。":
    "In Model Studio, check that the service URL and API key belong to the same region and workspace.",
  "Checkpoint（可选）": "Checkpoint (optional)",
  "生图工具模型（可选）": "Image tool model (optional)",
  "用户名:密码（可选）": "Username:password (optional)",
  "API Key（可选）": "API key (optional)",
  "已保存，留空沿用": "Leave blank to use the saved credential",
  清除已保存的凭据: "Clear saved credential",
  "工作流 JSON（API 格式）": "Workflow JSON (API format)",
  "提示词节点 ID": "Prompt node ID",
  提示词输入字段: "Prompt input field",
  "图片输出节点 ID": "Image output node ID",
  "请粘贴 ComfyUI 导出的 API 格式工作流 JSON。":
    "Paste the API-format workflow JSON exported from ComfyUI.",
  撤销表单修改: "Discard form changes",
  "Seedream · 火山方舟": "Seedream · Volcengine Ark",
  "ChatGPT 套餐使用达到上限": "ChatGPT plan usage limit reached",
  "请在 ChatGPT 设置中查看套餐或此应用的用量。":
    "Review the usage limit for your plan or this app in ChatGPT settings.",
  "ChatGPT 套餐授权不可用": "ChatGPT plan authorization unavailable",
  "请在模型连接中检查 ChatGPT 账号，并刷新授权或重新登录。":
    "Check your ChatGPT account in Model Connections, then refresh authorization or sign in again.",
  "使用 ChatGPT 继续": "Continue with ChatGPT",
  "ChatGPT 套餐": "ChatGPT plan",
  选择一种连接方式: "Choose how to connect",
  "登录现有账号，使用套餐或额度，无需手动填 API Key。":
    "Sign in to your account to use your plan or credits—no API key needed.",
  "仅在本机或受信任地址打开时可用。":
    "Available only when opened from a local or trusted address.",
  "云端 API Key": "Cloud API key",
  "使用 OpenAI、Anthropic、DeepSeek、OpenRouter 等服务商端点。":
    "Connect with OpenAI, Anthropic, DeepSeek, OpenRouter, or a custom endpoint.",
  本机模型: "Local model",
  "连接本机 Ollama、LM Studio 等服务，回环地址无需 API Key。":
    "Connect to Ollama, LM Studio, or another local loopback service without an API key.",
  "正在使用 ChatGPT 套餐": "Using ChatGPT plan",
  "需要启用 ChatGPT 套餐": "ChatGPT plan needs authorization",
  "ChatGPT 需授权": "Authorize ChatGPT",
  "管理 ChatGPT 用量": "Manage ChatGPT usage",
  "已退出 ChatGPT": "Signed out of ChatGPT",
  "已登录 ChatGPT，尚未授权使用套餐":
    "Signed in to ChatGPT. Plan usage is awaiting authorization.",
  "已授权使用 ChatGPT 套餐": "ChatGPT plan usage is authorized",
  "ChatGPT 授权已失效，请重新登录":
    "ChatGPT authorization has expired. Sign in again.",
  "符合条件的请求将使用你的 ChatGPT 套餐或额度。":
    "Eligible requests will use your ChatGPT plan or credits.",
  "ChatGPT 账号": "ChatGPT account",
  "选择 ChatGPT 账号": "Choose a ChatGPT account",
  "正在读取 ChatGPT 账号…": "Loading ChatGPT accounts…",
  "登录将在运行 Narraeon 的电脑上打开浏览器。":
    "Sign-in opens a browser on the computer running Narraeon.",
  无桌面服务器设置说明: "Headless server setup",
  "尚未选择 ChatGPT 账号": "No ChatGPT account selected",
  "授权使用 ChatGPT 套餐": "Enable ChatGPT plan usage",
  "登录另一个 ChatGPT 账号": "Sign in to another ChatGPT account",
  "刷新 ChatGPT 授权": "Refresh ChatGPT authorization",
  "断开 ChatGPT 账号": "Disconnect ChatGPT account",
  "已刷新 ChatGPT 授权。": "ChatGPT authorization refreshed.",
  "已断开此工作区的 ChatGPT 账号。":
    "The ChatGPT account was disconnected from this workspace.",
  "已从本机移除 ChatGPT 凭据。请在 ChatGPT 设置中确认授权已撤销。":
    "ChatGPT credentials were removed locally. In ChatGPT settings, confirm that access was revoked.",
  "请在运行 Narraeon 的电脑上打开的浏览器中完成 ChatGPT 登录。":
    "Finish signing in to ChatGPT in the browser on the computer running Narraeon.",
  "正在运行 Narraeon 的电脑上打开浏览器…":
    "Opening the browser on the computer running Narraeon…",
  "正在刷新 ChatGPT 授权…": "Refreshing ChatGPT authorization…",
  "正在断开 ChatGPT 账号…": "Disconnecting the ChatGPT account…",
  "登录时会打开手机的系统浏览器。完成后请返回 Narraeon。":
    "Sign in using your phone’s system browser, then return to Narraeon.",
  "请在手机系统浏览器中完成登录，然后返回 Narraeon。":
    "Finish signing in in your phone’s browser, then return to Narraeon.",
  "正在打开手机系统浏览器…": "Opening your phone’s system browser…",
  "无法打开系统浏览器。请确认手机上已安装浏览器，然后重试。":
    "Could not open the system browser. Check that a browser is installed on your phone, then try again.",
  取消登录: "Cancel sign-in",
  "正在取消登录…": "Canceling sign-in…",
  "ChatGPT 登录已取消。": "ChatGPT sign-in was canceled.",
  "ChatGPT 模型": "ChatGPT model",
  "此账号没有可用的 ChatGPT 模型。":
    "No ChatGPT models are available for this account.",
  "重新加载 ChatGPT 模型": "Reload ChatGPT models",
  "断开这个 ChatGPT 账号？使用它的模型连接需要重新登录。":
    "Disconnect this ChatGPT account? Model connections using it will require sign-in again.",
  断开: "Disconnect",
  "你已授权使用 ChatGPT 套餐": "You’ve enabled ChatGPT plan usage",
  "启用这份连接后，符合条件的请求将使用你的 ChatGPT 套餐或额度。":
    "When you enable this connection, eligible requests will use your ChatGPT plan or credits.",
  知道了: "Got it",
  "ChatGPT 账号操作失败。": "The ChatGPT account action failed.",
  "请用浏览器通过此 Narraeon 实例的本机或受信任地址打开工作区，以使用 ChatGPT 套餐。":
    "To use a ChatGPT plan, open the workspace in a browser at a local or trusted address for this Narraeon instance.",
  "试发会发送一条短消息，使用你的 ChatGPT 套餐或额度。输出上限由 ChatGPT 决定。":
    "The test sends one short message using your ChatGPT plan or credits. ChatGPT sets the output limit.",
  "ChatGPT 套餐或此应用的使用已达到上限。":
    "Your ChatGPT plan or this app has reached its usage limit.",
  "ChatGPT 拒绝了此次授权。请刷新授权或重新登录。":
    "ChatGPT rejected this authorization. Refresh authorization or sign in again.",
  "ChatGPT 达到了输出上限，未能确认模型正文。":
    "ChatGPT reached its output limit before a model reply could be confirmed.",
  "已克隆为「{name}」。副本使用同一个 ChatGPT 账号。":
    "Cloned as “{name}”. The copy uses the same ChatGPT account.",
  "删除模型连接“{name}”？如需退出 ChatGPT，请另外断开账号。":
    "Delete model connection “{name}”? Disconnect the account separately to sign out of ChatGPT.",
  "AI 编辑": "AI editing",
  设定完善与世界修订: "Setting improvement and world revision",
  "正在生成预览…": "Generating preview…",
  玩法编辑视图: "Playstyle editing views",
  编排: "Orchestration",
  对话: "Conversation",
  改动: "Changes",
  "无法刷新玩法编辑对话。": "Could not refresh the playstyle conversation.",
  "无法刷新玩法草稿。": "Could not refresh the playstyle draft.",
  "玩法编辑对话操作失败。": "The playstyle conversation action failed.",
  玩法编辑对话内容: "Playstyle conversation messages",
  对话记录: "Conversation history",
  开启新对话: "Start a new conversation",
  删除对话: "Delete conversation",
  "删除此玩法编辑对话？已保存的草稿仍可继续编辑。":
    "Delete this playstyle conversation? The saved draft will still be available for editing.",
  "玩法草稿已在别处更新。你的本地修改仍保留。":
    "The playstyle draft was updated elsewhere. Your local changes are still here.",
  "请先保存或放弃本地修改，再发送给玩法助手。":
    "Save or discard your local changes before sending a message to the playstyle assistant.",
  保存本地修改: "Save local changes",
  "玩法助手正在工作…": "The playstyle assistant is working…",
  核对或重试同一请求: "Check or retry the same request",
  继续本次编辑: "Continue this edit",
  发送给玩法助手: "Send to the playstyle assistant",
  草稿改动: "Draft changes",
  "此对话还没有草稿改动。": "This conversation has no draft changes yet.",
  "{count} 项玩法改动": "{count} playstyle changes",
  已撤销: "Undone",
  "名称、角色、位置、启停和尾部变化":
    "Changes to name, role, position, enabled status and turn guide",
  提示词正文差异: "Prompt text changes",
  "撤销这批玩法草稿改动？":
    "Undo this batch of changes to the playstyle draft?",
  撤销此批改动: "Undo this batch",
  "此批已不是当前草稿的最后一批改动。":
    "This batch can be undone only while it is the latest change to the draft.",
  启停: "Enabled status",
  尾部覆盖: "Turn-guide override",
  判定工具限定: "Resolution tools scope",
  已明确清空: "Explicitly cleared",
  新对话: "New conversation",
  从已保存草稿复制: "Copy saved draft to a new playstyle",
  导出已保存草稿: "Export saved draft",
  "已放弃尚未应用的玩法草稿。": "Discarded the unapplied playstyle draft.",
  "放弃这份尚未应用的玩法草稿？保存的手动与 AI 改动都会丢失。":
    "Discard this unapplied playstyle draft? Saved manual and AI changes will be lost.",
  放弃已保存草稿: "Discard saved draft",
  "玩法草稿已更新。请核对最新草稿后再试。":
    "The playstyle draft changed. Review the current draft before trying again.",
  玩法预览: "Playstyle preview",
  "此条目尚未产生消息。": "This entry does not emit a message.",
  "按当前编排展开可确定的提示词。世界与创作目标只显示占位。":
    "See the prompts determined by this orchestration. World content and authoring targets appear as placeholders.",
  预览版本: "Preview version",
  当前版本: "Current version",
  已保存草稿: "Saved draft",
  未保存候选: "Unsaved candidate",
  预览判定工具: "Preview resolution tools",
  "跑团 · d20": "Tabletop · d20",
  "跑团 · d100": "Tabletop · d100",
  "跑团 · 混乱袋": "Tabletop · Chaos bag",
  创作目标: "Authoring target",
  连接条件: "Connection",
  无连接: "No connection",
  "表单和原文均有修改。保留其中一种修改后，即可预览未保存版本。":
    "Both the form and source changed. Keep one set of edits to preview the unsaved version.",
  预览结果: "Preview result",
  协议顺序检查: "Protocol order check",
  未检查: "Not checked",
  顺序检查通过: "Role order is compatible",
  顺序取决于实际载入的材料: "Role order depends on loaded material",
  "System 必须排在 User 和 Assistant 之前":
    "System must come before User and Assistant",
  发送角色与顺序: "Message roles and order",
  "实际材料会影响消息分组。":
    "Loaded material can change how messages are grouped.",
  条件性: "Conditional",
  已知的本轮提示行: "Known turn-guide lines",
  超出单行建议长度: "Above the recommended line length",
  "已知行已超出建议数量（{lines} 行，每行建议 {chars} 字符）。":
    "Known lines exceed the recommendation of {lines} lines and {chars} characters per line.",
  "建议最多 {lines} 行，每行 {chars} 字符。总数还取决于世界和玩家提供的行。":
    "The recommended limit is {lines} lines at {chars} characters each. World and player lines can increase the total.",
  全部玩法条目: "All playstyle entries",
  与已应用版本比较: "Compare with applied version",
  与该方案的当前版本比较: "Compare with this orchestration’s current version",
  "相邻同角色合并设置已修改。":
    "The setting for merging adjacent messages of the same role changed.",
  "此表面的编排一致。": "The orchestration for this surface is unchanged.",
  修改前: "Before",
  修改后: "After",
  当前判定工具不适用: "Excluded by the current resolution tools",
  "已启用的世界指令在此前缀位置展开，顺序来自世界框架。":
    "Enabled world instructions enter the prefix at this position, in world-frame order.",
  "全新上下文通过初始工具回执载入框架材料。追加沿用已载入的材料。":
    "A fresh context loads frame materials in the initial tool result. An append reuses the loaded material.",
  "世界框架的尾部行在对应位置加入每次游玩的本轮提示。":
    "The world frame adds its lines to the turn guide at this position on every play request.",
  "玩家本轮临时要求如有填写，会成为本轮提示的最后一行。":
    "When supplied, the player’s request for this turn becomes the final turn-guide line.",
  "设定完善使用内容包身份与当前树。世界修订使用世界身份与独占期。创作工具与结算、创作建议、未来游玩参考随目标切换。":
    "Setting improvement uses the content-package identity and current tree. World revision uses the world identity and exclusive epoch. Authoring tools and settlement, authoring guidance, and future play reference vary by target.",
  "有预载材料时，Runtime 会在作者提示块后用一次独立的模拟读取传入工作树快照。":
    "When material is available, Runtime supplies the worktree snapshot through a separate simulated read after the authoring prompts.",
  "实时连接已停止。请重新加载以重新连接；模型生成不会重新发送。":
    "The live connection has stopped. Reload to reconnect; this will not resend model generation.",
  "正在重新加载…": "Reloading…",
  "本次重新加载仍未成功，请检查原因后重试。":
    "Reload did not succeed. Check the reason and try again.",
  "读取页面数据失败，请重新加载。如果仍然失败，请检查服务日志。":
    "Could not read page data. Reload, and check the service logs if it keeps failing.",
  暂时无法同步: "Temporarily unable to sync",
  "正在同步模型配置…": "Synchronizing model configuration…",
  重新加载: "Reload",
  页面出错了: "Something went wrong",
  导出诊断日志: "Export diagnostic logs",
  "页面显示时发生错误，已保存的故事和世界不受影响。请重新加载页面；如果反复出现，请把下面的技术详情发给开发者。":
    "The page hit an error while displaying. Your saved stories and worlds are not affected. Reload the page; if this keeps happening, send the technical details below to the developers.",
  重新加载页面: "Reload page",
  "对话同步失败：{message}\u3000请重新打开此页面。":
    "Conversation sync failed: {message} Reopen this page.",
  "Narraeon 服务请求失败（HTTP {status}）。":
    "The Narraeon request failed (HTTP {status}).",
  "Narraeon 服务版本与页面不匹配，请刷新页面。":
    "The Narraeon service version does not match this page. Refresh the page.",
  "无法连接到 Narraeon 服务。请确认服务正在运行、网络连接正常。":
    "Cannot reach the Narraeon service. Make sure it is running and your network connection works.",
  "Narraeon 服务暂时不可用（HTTP {status}），可能正在重启，请稍后重试。":
    "The Narraeon service is temporarily unavailable (HTTP {status}) and may be restarting. Try again shortly.",
  "Narraeon 服务响应无法读取（HTTP {status}），请稍后重试。":
    "The Narraeon service response could not be read (HTTP {status}). Try again shortly.",
  "操作：{type}": "Operation: {type}",
  "请求编号：{id}": "Request ID: {id}",
  响应正文传输中断: "Response body transfer interrupted",
  响应正文为空: "Response body is empty",
  "响应正文是 HTML": "Response body is HTML",
  "响应正文不是有效 JSON": "Response body is not valid JSON",
  响应缺少有效协议字段: "Response has invalid protocol fields",
  "Narraeon 服务返回了无法识别的响应（HTTP {status}）。请稍后重试；如果使用了反向代理，请检查代理配置。":
    "The Narraeon service returned an unreadable response (HTTP {status}). Try again shortly; if you use a reverse proxy, check its configuration.",
  "模型正在生成，请等它完成或先取消，再进行这项操作。":
    "The model is still generating. Wait for it to finish or cancel it, then try again.",
  "世界端点已经变化。请刷新页面，核对当前记录。":
    "The world endpoint changed. Refresh the page and check the current record.",
  "世界正在修订，游玩和其他修改已锁定。请先应用或放弃修订。":
    "The world is being revised, so play and other changes are locked. Apply or discard the revision first.",
  "这个世界来自备份，请先开启全新上下文再继续。":
    "This world came from a backup. Start a fresh context before continuing.",
  "当前上下文无法继续，请使用全新上下文。":
    "The current context cannot continue. Use a fresh context.",
  "找不到要操作的对话记录，请刷新页面后重试。":
    "The conversation record for this action was not found. Refresh the page and try again.",
  "世界不存在，可能已被删除。":
    "This world does not exist; it may have been deleted.",
  "世界正在处理另一项操作，请稍后重试。":
    "The world is busy with another operation. Try again shortly.",
  "上一次修改已保存，但还没有完整写入当前世界。请刷新页面；如果仍然失败，请在世界管理中修复世界。":
    "The last change was saved but has not been fully written to the current world. Refresh the page; if it still fails, repair the world from world management.",
  "正在导出世界备份，请等它完成后再操作。":
    "A world backup is being exported. Wait for it to finish, then try again.",
  "世界名称须为 1–160 个字符，且不能换行。":
    "World names must be 1–160 characters with no line breaks.",
  "玩家输入不能为空。": "Player input cannot be empty.",
  "修订内容已在别处更新，请刷新后再保存。":
    "The revision was updated elsewhere. Refresh before saving.",
  "请等待或取消正在进行的 AI 回复，再修改这次修订。":
    "Wait for or cancel the running AI reply before changing this revision.",
  "下一次发送将开启全新上下文，尚无实报占用。":
    "The next message starts a fresh context; no usage has been reported yet.",
  旧模型配置曾阻止发送: "Previous model settings blocked sending",
  "旧版本因模型配置变化阻止了这次发送。切回原协议后，可按上下文当前状态继续。":
    "An older version blocked this send after the model settings changed. Switch back to the original protocol and continue according to the context's current status.",
  "当前模型协议与此上下文不同。切回原协议即可继续；使用新协议请开启全新上下文。":
    "The selected model protocol differs from this context. Switch back to the original protocol to continue, or start a fresh context with the new protocol.",
  复制: "Copy",
  复制原文: "Copy original",
  已复制原文: "Original copied",
  "复制失败，重试": "Copy failed, retry",
  主角模板: "Protagonist template",
  确认你的主角: "Confirm your protagonist",
  "你可以用这个模板定制主角，或保留内容包里的原主角直接阅读开场。":
    "Use this template to customize your protagonist, or keep the original character and read the opening.",
  "使用 AI 定制主角需要配置模型连接。":
    "Connect a model to customize your protagonist with AI.",
  "正在定制主角…": "Customizing your protagonist…",
  定制回复: "Customization reply",
  待应用的改动: "Changes to review",
  "请在高级世界修订中先修复这些改动。":
    "Use advanced world revision to fix these changes before applying.",
  补充信息: "Additional details",
  发送补充信息: "Send details",
  重试发送: "Retry sending",
  确认并定制: "Confirm and customize",
  重试定制: "Retry customization",
  继续定制: "Continue customization",
  继续未完成的定制: "Continue unfinished customization",
  "跳过，阅读开场": "Skip and read opening",
  "放弃定制，阅读开场": "Discard customization and read opening",
  高级世界修订: "Advanced world revision",
  返回主角确认: "Return to protagonist confirmation",
  "正在检查主角定制状态…": "Checking customization status…",
  不使用: "None",
  管理主角模板: "Manage protagonist templates",
  主角模板列表: "Protagonist template list",
  新建主角模板: "New protagonist template",
  模板名称: "Template name",
  模板正文: "Template body",
  "名称为 1–80 个字符；正文为自由 Markdown，最多 16 KiB。":
    "Use a name of 1–80 characters and a free Markdown body of up to 16 KiB.",
  主角模板保存失败: "Could not save protagonist template",
  主角模板读取失败: "Could not load protagonist templates",
  重新读取主角模板: "Reload protagonist templates",
  "放弃未保存的主角模板修改？": "Discard unsaved protagonist template changes?",
  "删除主角模板“{name}”？": "Delete protagonist template “{name}”?",
  应用并开始游玩: "Apply and start playing",
  "请按下面的主角模板修改本世界的主角。\n\n- 找到本世界中代表玩家的主角文档，按模板改写姓名、外貌、背景、性格等相关内容。\n- 模板与本世界设定冲突的部分，保留模板的意图，按本世界的规则调整。\n- 只修改主角相关的内容，不修改其他人物、地点、规则或世界控制。\n- 如果本世界中找不到明确的主角文档，先在回复中说明并询问我，不要擅自新建。\n\n主角模板：\n\n{body}":
    "Please modify this world’s protagonist using the template below.\n\n- Find the protagonist document representing the player in this world, and update the name, appearance, background, personality, and other relevant content according to the template.\n- Where the template conflicts with this world’s setting, preserve its intent while adapting it to the world’s rules.\n- Modify only protagonist-related content. Do not modify other characters, locations, rules, or world control.\n- If there is no clear protagonist document, explain this in your reply and ask me first. Do not create one on your own.\n\nProtagonist template:\n\n{body}",
  世界备份: "World backup",
  "将世界保存为 ZIP，之后可在「我的世界」导入并继续游玩。":
    "Save your world as a ZIP file. Import it from My worlds to keep playing.",
  导出世界备份: "Export world backup",
  导出备份: "Export backup",
  "正在导出世界备份…": "Exporting world backup…",
  "正在导出…": "Exporting…",
  "世界备份已开始下载。": "Your world backup download has started.",
  "世界备份已保存。": "Your world backup was saved.",
  "已取消保存世界备份。": "Saving the world backup was cancelled.",
  "备份已失效或不存在，请重新导出。":
    "This backup is no longer available or does not exist. Export the world again.",
  "下载失败，请重试。": "The download failed. Try again.",
  "备份包含完整故事、世界文档和模型调用记录，不包含 API Key 和模型配置。":
    "Backups include the complete story, world documents, and model call records. API keys and model configuration are excluded.",
  "世界备份超过容量限制。": "The world backup exceeds the size limits.",
  "正在上传世界备份：{progress}%": "Uploading world backup: {progress}%",
  "正在校验并导入世界备份…": "Validating and importing world backup…",
  "世界备份已导入，新世界已加入列表。":
    "World backup imported. The new world is now in your list.",
  "世界备份 ZIP 文件": "World backup ZIP file",
  "游玩工具已升级。可以保留原文或改写，保存后将用全新上下文继续。":
    "The play tools have changed. Keep the original text or edit it, then save to continue in a fresh context.",
  "此上下文来自备份；修改后须以本机选择开启全新上下文。":
    "This context came from a backup. After editing, start a fresh context with your local choices.",
  导入世界备份: "Import world backup",
  "世界备份上传失败，请重试。": "World backup upload failed. Please try again.",
  "这不是有效的世界备份，请选择世界备份 ZIP。":
    "This is not a valid world backup. Select a world backup ZIP.",
  "此世界备份格式不受支持，请升级应用后重试。":
    "This world backup format is unsupported. Update the app and try again.",
  "世界备份包含不安全或冲突的文件路径。":
    "The world backup contains unsafe or conflicting file paths.",
  "世界备份完整性校验失败，未创建世界。":
    "World backup integrity verification failed. No world was created.",
  "请先等待生成结束，并应用或放弃世界修订，再导出备份。":
    "Wait for generation to finish and apply or discard any world revision before exporting a backup.",
  "请先修复世界，再导出备份。": "Repair the world before exporting a backup.",
  "世界从备份导入；下一次行动会从新上下文开始":
    "World imported from backup; your next action will start a fresh context",

  保存说明: "About saving",
  重命名文件: "Rename file",
  "生成预览后，在这里查看实际发送的消息、材料与工具。":
    "Generate a preview to inspect the messages, materials, and tools sent to the model.",
  关闭提示: "Dismiss notification",
  "找不到该页面。": "Page not found.",
  "找不到该世界。": "World not found.",
  "找不到该内容包。": "Content package not found.",
  "找不到该玩法。": "Playstyle not found.",
  "正在编辑这份内容包，请在回复完成后创建世界。":
    "Editing this content package. Wait for the reply to finish before creating a world.",
  放弃控制修改: "Discard control changes",
  选择编辑文件: "Choose a file to edit",
  文件编辑方式: "File editing mode",
  编辑文档元数据: "Edit document metadata",
  "从当前草稿删除 {path}？": "Delete {path} from the current draft?",
  当前文件: "Current file",
  工作区导航: "Workspace navigation",
  展开工作区导航: "Show workspace navigation",
  "此页有未保存的修改。要放弃修改并离开吗？":
    "This page has unsaved changes. Discard them and leave?",
  放弃并离开: "Discard and leave",
  "浏览器无法恢复旧历史地址，当前页面的修改仍在。":
    "The browser could not restore the old address. Your changes are still here.",
  "当前操作仍在进行，请等它结束后再切换页面。":
    "Wait for the current operation to finish before changing pages.",
  我的世界: "My worlds",
  内容库: "Content library",
  模型设置: "Model settings",
  "当前连接：{name}": "Current connection: {name}",
  创作工具: "Creation tools",
  切换页面: "Switch page",
  内容包读取失败: "Could not load content package",
  "选择一份内容包，从它的开场开始。":
    "Choose a content package and begin with its opening.",
  "先新建或导入一份内容包。": "Create or import a content package first.",
  创建世界的内容包: "Content package for the new world",
  "内容包需要修复后才能创建世界。":
    "Repair this content package before creating a world.",
  快速切换模型连接: "Quick switch model connection",
  配置模型连接: "Configure model connection",
  "正在创建世界…": "Creating world\u2026",
  "新世界独立保存，之后的游玩不会修改源内容包。":
    "The new world is saved independently. Playing will not change the source package.",
  开场白预览: "Opening preview",
  "这份内容包还没有开场白。": "This content package has no opening yet.",
  "正在读取开场白…": "Loading opening\u2026",
  "选择一个世界继续故事，或从内容包开始创作。":
    "Continue a story in an existing world, or start creating from a content package.",
  "世界操作：{title}": "World actions: {title}",
  刚刚: "Just now",
  活动时间未记录: "Activity time not recorded",
  "请先用 v1.0.0 升级": "Open in v1.0.0 to upgrade",
  "1 回合": "1 turn",
  "{count} 回合": "{count} turns",
  "先新建或导入一份内容包，再完善开场与世界设定。":
    "Create or import a content package, then develop its opening and world setting.",
  "导入内容包 ZIP": "Import content package ZIP",
  "世界控制 · 高级编辑": "World control \u00b7 Advanced editor",
  当前配置与编译边界: "Current configuration and compilation boundaries",
  高级协议选项: "Advanced protocol options",
  提示词缓存时长: "Prompt cache duration",
  "5 分钟（默认）": "5 minutes (default)",
  "1 小时": "1 hour",
  "命中缓存会续期。1 小时缓存的写入费用更高。":
    "A cache hit refreshes its lifetime. Writing to the 1-hour cache costs more.",
  "GPT-6.2 本轮提示": "GPT-6.2 turn guidance",
  "玩家本轮临时要求放在 input 末尾（默认）":
    "Append player guidance to input (default)",
  "玩家本轮临时要求放入 instructions":
    "Include player guidance in instructions",
  "玩法和世界的固定本轮提示始终放入 instructions。GPT-6.2 在 input 之后读取该字段。开启后，玩家的临时要求和后置请求各自的任务说明也通过该字段发送。":
    "Fixed turn guidance from the playstyle and world goes in instructions. GPT-6.2 reads that field after input. Enable this option to send temporary player guidance and each follow-up request’s own task there as well.",
  "CLIProxyAPI 转 Claude 的显式缓存标记":
    "Explicit cache markers for Claude via CLIProxyAPI",
  "仅当此路由将 Responses 转为支持 cache_control 的 Anthropic Messages 时开启。Codex 路由请保持关闭。":
    "Enable only when this route converts Responses to Anthropic Messages with cache_control support. Leave this off for Codex.",
  "支持工具子集选择（allowed_tools）":
    "Supports tool subset selection (allowed_tools)",
  创建世界: "Create world",
  编辑这份内容包: "Refine this content package",
  返回游玩: "Return to play",

  玩法管理: "Manage playstyles",
  玩法检查通过: "Playstyle validated",
  "玩法已导出。": "Playstyle exported.",
  "JavaScript 已关闭；文本、HTML 和样式仍可预览。":
    "JavaScript disabled. Text, HTML and styles can still be previewed.",
  "已复制为独立玩法。": "Copied as an independent playstyle.",
  玩法编辑器: "Playstyle editor",
  "已加入修复草稿，保存时将检查玩法格式。":
    "Added to the repair draft. The playstyle format will be checked when saving.",

  "跨世界使用的主持规则；可在“游玩”左侧目录调整启用状态和顺序。":
    "Narrator rules shared across worlds. Change their order and enabled state in the Play directory.",
  "主叙事或后置请求使用的提示词；在“游玩”左侧选择对应条目即可编辑。":
    "Prompts for the main narration or follow-up requests. Select the corresponding item in the Play directory to edit it.",
  "玩法已保存。": "Playstyle saved.",
  "已应用此玩法；游玩修改将在下一次正常发送时生效。":
    "Playstyle applied. Play changes take effect on the next normal send.",
  "导入 SillyTavern 角色卡或世界书":
    "Import SillyTavern character card or world book",
  选择角色卡或世界书: "Choose character card or world book",
  "SillyTavern 内容导入向导": "SillyTavern content import wizard",
  "选择目标用途。SillyTavern 触发规则在 Narraeon 中仅供参考；未绑定的宏需要手动完善。":
    "Choose a destination for each item. SillyTavern trigger rules are for reference only in Narraeon. Unbound macros need manual completion.",
  完整来源字段: "Complete source fields",
  角色卡目标用途: "Character card destinations",
  角色文档: "Character document",
  虚构对话控制参考: "Fictional dialogue control reference",
  世界控制提示: "World control prompt",
  选择一个开场白: "Choose one opening",
  不选择: "Do not select",
  默认开场: "Default opening",
  替代开场: "Alternative opening",
  来源名称: "Source name",
  初始情境候选: "Scenario candidate",
  虚构对话示例: "Fictional dialogue example",
  角色专属提示: "Character-specific prompt",
  "历史后指令（仅资料）": "Post-history instructions (reference only)",
  "作者说明（仅资料）": "Creator notes (reference only)",
  作者: "Creator",
  角色版本: "Character version",
  标签: "Tags",
  关键词: "Keywords",
  次关键词与逻辑: "Secondary keywords and logic",
  常驻: "Constant",
  编辑顺序: "Editing order",
  激活优先级: "Activation priority",
  历史深度与角色: "History depth and role",
  概率与分组: "Probability and group",
  递归与定时: "Recursion and timing",
  角色卡: "Character card",
  世界书: "World book",
  旧版顶层字段: "Legacy top-level fields",
  角色过滤: "Character filter",
  可创建世界: "Ready to create a world",
  "需要完善；仍可导入并编辑": "Needs completion; you can still import and edit",
  原始诊断详情: "Raw diagnostics",
  "来源包含未绑定的宏，已保留资料并需要完善。":
    "The source has unbound macros; material is retained and needs completion.",
  "来源禁用的条目只作为资料保存。":
    "A disabled source entry is retained only as material.",
  "缺少开场白，需要在创建世界前补全。":
    "Add an opening before creating a world.",
  "开场白无效，需要在创建世界前修复。":
    "Fix the invalid opening before creating a world.",
  "世界框架需要补全或修复。": "Complete or repair the world frame.",
  "缺少当前情境，需要在创建世界前补全。":
    "Add a current situation before creating a world.",
  "此来源字段不支持自动迁移。":
    "This source field cannot be migrated automatically.",
  "旧版顶层字段与 data 不一致，采用 data。":
    "Legacy top-level fields conflict with data; data takes precedence.",
  "外部世界书名称仅作来源引用，未自动追踪。":
    "The external world book name is a reference and was not followed.",
  "外部世界书未随卡提供，未自动下载。":
    "The external world book was not included or downloaded.",
  "头像图片未迁移。": "The avatar image was not migrated.",
  "JSON 或 UTF-8 无效。": "Invalid JSON or UTF-8.",
  "PNG 文件无效或损坏。": "The PNG is invalid or damaged.",
  "PNG 图像数据无效或损坏。": "The PNG image data is invalid or damaged.",
  "PNG 校验失败。": "PNG checksum failed.",
  "PNG 尺寸超过安全限制或无效。":
    "PNG dimensions are invalid or exceed the safe limit.",
  "图片不含角色卡元数据。": "The image has no character card metadata.",
  "角色卡元数据编码无效。": "Character card metadata encoding is invalid.",
  "角色卡版本不受支持。": "The character card version is unsupported.",
  "文件不是受支持的角色卡或世界书。":
    "The file is not a supported character card or world book.",
  "源文件超过大小限制。": "The source file exceeds the size limit.",
  "JSON 包含重复或歧义字段。": "JSON contains duplicate or ambiguous fields.",
  "导入选择无效，请重新选择。":
    "The import selection is invalid; choose again.",
  "角色卡缺少名称。": "The character card has no name.",
  "来源规则的字段类型无效。": "A source rule has an invalid field type.",
  未指定或跟随来源全局: "Not specified or follows source globals",
  角色之前: "Before character",
  角色之后: "After character",
  作者注之前: "Before author's note",
  作者注之后: "After author's note",
  示例之前: "Before examples",
  示例之后: "After examples",
  命名出口: "Named outlet",
  次关键词: "Secondary keywords",
  启用次关键词: "Secondary keywords enabled",
  "次关键词逻辑（0 任一，1 非全部，2 全不，3 全部）":
    "Secondary logic (0 any, 1 not all, 2 none, 3 all)",
  "常驻（仍受其他过滤限制）": "Constant (other filters still apply)",
  "插入位置（来源枚举）": "Insertion position (source enum)",
  插入角色: "Insertion role",
  激活概率: "Activation probability",
  启用概率: "Probability enabled",
  分组: "Group",
  分组权重: "Group weight",
  排除递归: "Exclude recursion",
  阻止递归: "Prevent recursion",
  延迟至递归: "Delay until recursion",
  持续轮数: "Sticky turns",
  冷却轮数: "Cooldown turns",
  延迟轮数: "Delay turns",
  生成类型限制: "Generation triggers",
  扫描深度: "Scan depth",
  仅保存来源资料: "Keep source material only",
  世界书条目: "World book entries",
  "编辑顺序、优先级和插入位置是不同的来源规则；实际注入还取决于聊天与全局设置。":
    "Editing order, priority, and insertion position are distinct source rules. Actual injection also depends on chat and global settings.",
  来源启用: "Enabled in source",
  来源禁用: "Disabled in source",
  完整来源规则: "All source rules",
  "来源规则 JSON": "Source rules JSON",
  目标用途: "Destination",
  仅迁移附件: "Migration attachment only",
  纳入世界资料: "Include as world material",
  预览目标文件: "Preview target files",
  目标文件与兼容报告: "Target files and compatibility report",
  创建独立内容包: "Create independent content package",
  "导入 SillyTavern 预设": "Import SillyTavern preset",
  "选择 SillyTavern JSON 文件": "Choose SillyTavern JSON file",
  "无法读取 SillyTavern JSON 文件，请重新选择。":
    "Could not read the SillyTavern JSON file. Choose a file again.",
  "SillyTavern 导入向导": "SillyTavern import wizard",
  "逐项选择要导入的内容；源启用状态与选择独立。动态占位由 Narraeon 自身机制处理，不保证等价。":
    "Select each item to import; selection is independent of its source enabled state. Narraeon handles dynamic placeholders through its own mechanisms, which are not necessarily equivalent.",
  "包含不支持的宏，保留原文并停用。":
    "Contains unsupported macros; the original text is retained disabled.",
  "历史深度插入不能等价迁移，保留原文并停用。":
    "History-depth insertion cannot be migrated equivalently; the original text is retained disabled.",
  "生成触发条件不能等价迁移，保留原文并停用。":
    "Generation triggers cannot be migrated equivalently; the original text is retained disabled.",
  "main/jailbreak 未禁止覆盖时，角色卡的 system_prompt/post_history_instructions 可替换正文；这与发送角色或变量重复赋值无关。保留原文并停用。":
    "When overrides are allowed, a character card's system_prompt or post_history_instructions can replace main or jailbreak. This is unrelated to the sender role or repeated variable assignments. The original is retained disabled.",
  "未找到选中的声明；运行时值未知。":
    "No selected declaration found; the runtime value is unknown.",
  "候选不确定：可能受重复、控制流、动态宏或外部变量影响。":
    "Uncertain candidates: duplicates, control flow, dynamic macros or external variables may affect the value.",
  "静态候选（运行时值可能不同）：":
    "Static candidate (the runtime value may differ):",
  源停用: "Source disabled",
  空值: "Empty value",
  提示词正文: "Prompt text",
  来源字段详情: "Source field details",
  选中提示中的变量声明: "Variable declarations in selected prompts",
  "仅静态阅读：按来源顺序列出，不代表运行顺序或运行时值；外部聊天变量不可知。":
    "Static reading only: source order is not execution order, and external chat variables are unknown.",
  尚无选中的声明: "No selected declarations",
  "扫描不完整或包含无法解析的宏。":
    "The scan is incomplete or contains macros it cannot parse.",
  "声明开头（待解析）": "Declaration opening (not parsed)",
  显示更多声明: "Show more declarations",
  "仅识别酒馆助手脚本和正则规则，不加载外部文件；其他结构未解析。":
    "Only Tavern Helper scripts and regex rules are recognized; external files are not loaded. Other structures are not parsed.",
  显示更多脚本: "Show more scripts",
  动态名称: "Dynamic name",
  声明原文: "Original declaration",
  待解析: "Not parsed",
  候选不确定: "Uncertain candidate",
  静态候选: "Static candidate",
  "脚本（仅查看）": "Scripts (view only)",
  "仅显示已识别的嵌入脚本与正则规则，不加载外部文件。":
    "Only recognized embedded scripts and regex rules are shown; external files are not loaded.",
  正则规则: "Regex rule",
  脚本: "Script",
  未携带源码: "Source not included",
  未携带内容: "Content not included",
  源码: "Source",
  规则: "Rules",
  "包含不支持的字段，保留原文并停用。":
    "Contains unsupported fields; the original text is retained disabled.",
  设置未迁移: "Setting not migrated",
  "连接或凭据（未迁移）": "Connection or credentials (not migrated)",
  "采样与生成（未迁移）": "Sampling and generation (not migrated)",
  "扩展（未迁移）": "Extension (not migrated)",
  "其他设置（未迁移）": "Other setting (not migrated)",
  已忽略: "Ignored",
  已保留并停用: "Retained disabled",
  未导入: "Not imported",
  导入的用户提示: "Imported user prompt",
  "Narraeon 系统提示": "Narraeon system prompt",
  "Narraeon 世界占位": "Narraeon world placeholder",
  控制采样随机性: "Controls sampling randomness",
  控制采样概率范围: "Controls the sampling probability range",
  上下文长度上限: "Maximum context length",
  生成长度上限: "Maximum output length",
  降低重复频率: "Reduces repetition frequency",
  调整重复内容倾向: "Adjusts preference against repeated content",
  主提示: "Main prompt",
  成人内容提示: "Adult-content prompt",
  越狱提示: "Jailbreak prompt",
  定义增强: "Definition enhancement",
  提示顺序: "Prompt order",
  历史深度: "History depth",
  全部生成类型: "All generation types",
  "无法迁移动态或缺失的内建内容。":
    "Dynamic or missing built-in content cannot be migrated.",
  角色描述: "Character description",
  角色性格: "Character personality",
  场景: "Scenario",
  玩家身份描述: "Persona description",
  "世界书（之前）": "World info (before)",
  "世界书（之后）": "World info (after)",
  示例对话: "Example dialogue",
  聊天历史: "Chat history",
  不支持的字段: "Unsupported field",
  提示选择结果: "Prompt selection",
  未选择: "Not selected",
  已导入并启用: "Imported and enabled",
  "模型（未迁移）": "Model (not migrated)",
  "生成设置（未迁移）": "Generation settings (not migrated)",
  系统管理提示: "System-managed prompt",
  扩展提示: "Extension prompt",
  "源 position 字段": "Source position field",
  不支持的字段路径: "Unsupported field paths",
  "JSON 格式无效": "Invalid JSON",
  不支持旧版提示格式: "Legacy prompt format is unsupported",
  "不支持此 SillyTavern 预设格式": "Unsupported SillyTavern preset format",
  需要对象: "Expected an object",
  需要数组: "Expected an array",
  需要字符串: "Expected a string",
  需要布尔值: "Expected a boolean",
  需要数字: "Expected a number",
  需要非空字符串: "Expected a nonempty string",
  提示身份重复: "Duplicate prompt identifier",
  需要字符串或数字: "Expected a string or number",
  需要字符串数组: "Expected an array of strings",
  需要提示正文: "Prompt body is required",
  不支持此角色: "Unsupported role",
  顺序中身份重复: "Duplicate identifier in order",
  顺序中包含未知字段: "The order contains an unknown field",
  顺序组包含未知字段: "The order group contains an unknown field",
  顺序引用了未知提示: "Order references an unknown prompt",
  需要角色组身份: "Character group identifier is required",
  角色组身份重复: "Duplicate character group",
  未知顺序组: "Unknown order group",
  选择无效: "Invalid selection",
  源文件超过大小限制: "Source file exceeds the size limit",
  发送角色: "Message role",
  停用: "Disabled",
  是: "Yes",
  否: "No",
  关闭导入向导: "Close import wizard",
  导入失败: "Import failed",
  源顺序组: "Source order group",
  请选择顺序组: "Choose an order group",
  新玩法名称: "New playstyle name",
  源顺序: "Source order",
  未编排提示: "Unordered prompts",
  "未编排提示选中后会保留为停用项。":
    "Selected unordered prompts are retained disabled.",
  源启用状态: "Source enabled state",
  插入位置: "Insertion position",
  深度: "Depth",
  优先级: "Priority",
  触发条件: "Triggers",
  宏: "Macros",
  禁止覆盖: "Forbid overrides",
  "动态材料占位，无静态正文。": "Dynamic material placeholder; no static body.",
  "源文件未携带此内建定义。":
    "This built-in definition is not included in the source file.",
  "深度提示（仅资料）": "Depth prompt (reference only)",
  已选择: "Selected",
  来源目录: "Source directory",
  返回来源: "Back to source",
  动态占位: "Dynamic placeholder",
  缺失定义: "Missing definition",
  未迁移的设置: "Settings not migrated",
  "模型、端点、采样与扩展设置不会应用；凭据值不会显示或保存。":
    "Model, endpoint, sampling and extension settings are not applied; credential values are neither shown nor saved.",
  转换预览: "Conversion preview",
  目标玩法: "Target playstyle",
  兼容报告: "Compatibility report",
  导入独立副本: "Import independent copy",
  "导入并用 AI 整理": "Import and organize with AI",
  选择源中已启用项: "Select enabled source prompts",
  来源选择: "Source selection",
  清空选择: "Clear selection",
  "SillyTavern 来源": "SillyTavern source",
  "SillyTavern 提取出处": "SillyTavern extraction sources",
  提取后已手动修改: "Manually edited after extraction",
  "提取后已由 AI 修改": "Edited by AI after extraction",
  请核对条件变化: "Review the changed conditions",
  来源快照: "Source snapshot",
  "原文片段（UTF-16 偏移）": "Original excerpts (UTF-16 offsets)",
  改写理由: "Reason for the rewrite",
  未保留的原条件: "Original conditions omitted",
  "此玩法保留了旧版导入报告。选择匹配的源文件以恢复原文和顺序。":
    "This playstyle has an older import report. Choose the matching source file to restore the original text and order.",
  "重新关联 SillyTavern 源文件": "Reconnect SillyTavern source file",
  "这个文件与原先导入的 SillyTavern 预设不匹配。":
    "This file does not match the original SillyTavern import.",
  注入位置: "Injection position",
  注入深度: "Injection depth",
  "玩法 AI 编辑": "AI playstyle editing",
  给玩法助手的消息: "Message to the playstyle assistant",
  返回玩法: "Back to playstyle",
  "已从 SillyTavern 预设导入独立玩法，JavaScript 默认关闭。":
    "Imported an independent playstyle from the SillyTavern preset; JavaScript is disabled by default.",
  导入玩法: "Import playstyle",
  选择要导入的玩法: "Choose an playstyle to import",
  "无法识别此玩法。请选择通过“导出玩法”生成的文件。":
    "This playstyle could not be recognized. Choose a file created with Export playstyle.",
  导入的玩法: "Imported playstyle",
  导出玩法: "Export playstyle",
  "玩法已导入为独立副本，JavaScript 默认关闭；信任其内容后可在玩法操作中启用。":
    "Playstyle imported as an independent copy with JavaScript disabled. Enable it in playstyle actions after reviewing and trusting its contents.",
  "发送给 AI 的内容预览": "Preview content sent to AI",
  "请先保存当前修改；这里预览的是已保存且校验通过的玩法，不包含未保存修改。":
    "Save your changes first. This preview uses the saved, validated playstyle and excludes unsaved changes.",
  当前使用的玩法: "Current playstyle",
  "在同一处编辑设定完善方法、主持规则、后置请求与界面展示。":
    "Edit authoring methods, narrator rules, follow-up requests and displays in one place.",
  "玩法原文与表单均有修改，请先保留一种编辑结果并保存，再预览。":
    "Both the playstyle source and forms have changed. Keep one set of edits and save before previewing.",
  "玩法原文与表单均有修改，请先保留一种编辑结果再保存，以免覆盖当前修改。":
    "Both the playstyle source and forms have changed. Keep one set of edits before saving to avoid overwriting your changes.",
  "这里显示此产物的数据要求。需要修改时，请在当前内容包或世界修订的文件编辑中修改 control/followups.yaml 的对应产物声明。":
    "These are the data requirements for this output. To change them, edit the corresponding output declaration in control/followups.yaml in the current content package or world revision file editor.",
  模板版本标记: "Template version marker",
  新增修复文件: "Add a repair file",

  已关闭: "Disabled",
  系统示例: "System example",
  世界扩展: "World extensions",
  游玩状态: "Play status",
  需要处理: "Action needed",
  "界面显示（不调用模型）": "Interface display (no model requests)",
  "选择仅用于当前世界。后置请求重新开启后，从下一次正常发送生效；界面显示直接读取当前字段。":
    "Choices apply only to this world. Re-enabled requests take effect on the next normal send; interface displays read current fields immediately.",
  随组暂停: "Paused by group",

  "后置声明无法编辑，请在文件编辑中修复后重试。":
    "The followup declaration cannot be edited. Repair it in the file editor and try again.",
  "主剧情完成后按此顺序生成额外内容。关闭保留提示和资源；创建世界后独立保存，后续修改需通过世界修订应用。":
    "Generate extra content in this order after the main story. Disabling keeps prompts and resources. Created worlds keep independent copies; later changes require applying a world revision.",
  "根据已完成的剧情，通过 artifact_emit 输出 output_1。":
    "Use artifact_emit to emit output_1 based on the settled story.",
  故事正文: "Story content",
  侧栏: "Sidebar",
  删除请求: "Delete request",
  新增包后置请求: "Add package followup",
  包请求名称: "Package request name",
  包请求提示词: "Package request prompt",
  包请求显示位置: "Package request display location",
  稳定请求身份: "Stable request identity",
  产物字节上限: "Artifact byte limit",
  内容包脚本权限: "Package script permissions",
  "自定义玩家界面需要脚本授权，当前显示普通视图。":
    "Custom player interface needs script permission; showing the ordinary view.",
  "玩家视图 ID：{view}": "Player view ID: {view}",
  "仅授权此处已保存的资源代码。导入不会授权，资源修改后需要重新授权；关闭立即停止此来源脚本，HTML 和样式仍可显示。":
    "Authorize only the saved resource code here. Imports do not grant permission, and changed resources require authorization again. Revoking permission stops scripts from this source; HTML and styles remain visible.",
  允许运行内容包脚本: "Allow package scripts",
  撤销全部包脚本授权: "Revoke all package script permissions",
  "请先保存修改，再授权资源代码。":
    "Save your changes before authorizing resource code.",

  "JavaScript 仅在 app 模式且已允许脚本时运行。":
    "JavaScript runs only in app mode with scripts enabled.",
  "HTML 模板": "HTML template",
  编辑渲染资源: "Edit rendering resources",
  "在此位置展开当前世界的内容包后置请求。无声明时为空组，不调用模型；正文由内容包管理。":
    "The current world’s package followups expand here. An undeclared group is empty and makes no model calls; the package owns its content.",
  克隆后置请求: "Clone followup",
  "界面产物：场景回顾，Markdown，剧情内容区；保存到提交，替换上一份，显式清除。":
    "Artifact: scene recap, Markdown, story area; saved with the commit, replacing the previous result until explicitly cleared.",
  系统后置提示词: "System followup prompt",
  "系统示例只读；新运行使用应用最新版，克隆后独立保存。":
    "This system example is read-only. New runs use the current application example; clones are saved independently.",
  内容包后置请求: "Content-package followups",
  最近一次请求材料: "Latest request materials",
  "沿用现有对话时会重新编译提示。":
    "Continuing the current conversation recompiles the prompts.",
  "当前发送预览采用全新上下文。": "The current preview uses a fresh context.",
  "每次正常发送重新编译，工具往返使用本轮快照":
    "Each normal send recompiles; tool exchanges use the same run snapshot.",
  下次发送的世界内容预览: "World content preview for the next send",
  "这里可以查看最近一次请求、这段对话各轮读过的内容，以及下一次可能发送的材料。":
    "See the latest request, what the AI has read across turns in this conversation, and what might be sent next.",
  列在最近一次请求的材料中: "Listed in the latest request materials",
  查看下次编译材料: "View next compiled materials",
  "查看下次编译材料：沿用现有对话":
    "View next compiled materials: continue the current conversation",
  "查看下次编译材料：全新上下文": "View next compiled materials: fresh context",
  "这里展示重新编译的提示和沿用的预载世界材料。已有对话会在发送时沿用，包括先前的消息和工具往返。":
    "This preview shows the newly compiled prompts and the existing preloaded world materials. The send carries forward the existing conversation, including earlier messages and tool exchanges.",
  "这里展示重新编译的提示和当前世界材料，也包含适用的已提交故事原文。发送时会开启新的模型对话。":
    "This preview shows the newly compiled prompts and current world materials, including applicable committed story text. Sending with a fresh context starts a new model conversation.",
  "这里展示下次正常发送的编译材料。":
    "This preview shows the compiled materials for the next normal send.",
  "要看某次实际派发的上下文，请在故事页的「阅读设置」开启「显示技术信息」，再在对应正文下展开「本段调用详情」和该步骤的「本次上下文」。":
    "To see the context for a particular dispatch, open Reading settings on the story page and turn on Show technical information. Under the corresponding story passage, open Call details, then Context for this call for that step.",
  "正常游玩发送使用当前方案的已应用修订，失败重试保留已保存的编排。":
    "Normal play sends use the current orchestration’s applied revision. Retries keep the saved orchestration.",
  "应用为当前玩法后，下一次正常发送才会使用它。":
    "Apply this playstyle to use it on the next normal send.",
  "下一次正常发送将使用此玩法的已应用修订。":
    "The next normal send uses this playstyle’s applied revision.",
  "下一次正常发送仍使用已应用的修订。请应用已保存的草稿以使其生效。":
    "The next normal send still uses the applied revision. Apply the saved draft to use it.",
  "下一次正常发送仍使用已应用的修订。请修复草稿后再应用。":
    "The next normal send still uses the applied revision. Repair the draft before applying it.",
  "保留原生对话，重新编译当前提示和材料":
    "Preserve the native conversation and recompile current prompts and materials",
  "AI 在这段对话中读过": "What the AI has read in this conversation",
  "这是读取时的内容，可能与当前值不同":
    "This is what was read at the time. Current values may differ.",
  查看各次请求保存的提示材料: "Inspect saved prompt materials for each request",
  "重试保留已保存的编排和对话，使用当前世界的有效连接。":
    "Retries keep the saved orchestration and conversation and use this world’s current connection.",
  "正常发送和空输入续写使用最新玩法；本轮工具执行期间保持不变。":
    "Normal sends and empty continuations use the latest playstyle; it stays fixed during this tool loop.",
  "玩家视图格式无效，请检查文本处理规则。":
    "Invalid player-view data. Check the text processing rules.",
  "玩家视图、布局、资源与无模型预览":
    "Player views, layout, resources and model-free preview",
  "直接用已保存的玩家视图配置界面，不需要后置请求。模型产物的位置设置独立保留。":
    "Configure displays directly from saved player views. Model-generated outputs have separate placement settings.",
  "当前没有模型产物；玩家视图面板仍可独立使用。":
    "There are no model-generated outputs. Player-view panels work independently.",
  "同一玩家视图由自定义面板接管，其他视图仍显示默认卡片。":
    "Custom panels replace the default card for their player view. Other views keep their default cards.",
  纯界面预览: "Interface preview",
  "使用当前编辑内容与所选世界的已保存玩家视图，不调用模型，也不保存或修改世界。修改后请重新预览。":
    "Preview the current edits with saved player views from the selected world. This makes no model calls and does not save or change the world. Preview again after editing.",
  预览世界: "Preview world",
  选择已有世界: "Select an existing world",
  预览界面: "Preview interface",
  "正在读取玩家视图…": "Loading player views\u2026",
  "请先解决高级文件与结构化编辑冲突，再预览。":
    "Resolve conflicts between file and structured edits before previewing.",
  渲染资源: "Rendering resources",
  "编辑资源 {name}": "Edit resource {name}",
  "资源内容 {name}": "Resource content {name}",

  "对话连接已断开，正在重新连接…": "Conversation disconnected. Reconnecting…",
  "对话同步失败，请重新打开此页面。":
    "Conversation synchronization failed. Reopen this page to reconnect.",
  "正在读取工作区…": "Loading workspace…",
  工作区读取失败: "Failed to load the workspace",
  "内容包当前树已整批保存。": "The content package tree has been saved.",
  "内容包已被其他操作修改，草稿已保留，尚未保存。":
    "The content package changed elsewhere. Your draft is kept and has not been saved.",
  加载最新版本: "Load latest version",
  "已放弃草稿，载入内容包最新版本。":
    "Discarded the draft and loaded the latest content package.",
  "内容包版本缺失，请重新加载后再保存。":
    "The content package version is missing. Reload it before saving.",
  "内容包已重命名。": "The content package has been renamed.",
  "AI 建议的书名": "AI-suggested title",
  "当前书名：{name}": "Current title: {name}",
  书名: "Story title",
  采用建议书名: "Use suggested title",
  保存书名: "Save title",
  "正在保存书名…": "Saving title…",
  保留当前书名: "Keep current title",
  "当前书名已更改。可保留当前书名。":
    "The current title has changed. You can keep the current title.",
  "内容包书名已在别处更改。":
    "The content package title was changed elsewhere.",
  "未能保存书名。请重试。": "Could not save the title. Try again.",
  "内容包已准备好。点击「创建世界」开始游玩。":
    "Your content package is ready. Select “Create world” to start playing.",
  "内容包 ZIP 自身大小超过安全上限。":
    "The content package ZIP exceeds the safety limit.",
  "已将内容包导入为独立副本，现有内容包未被覆盖。":
    "The content package was imported as an independent copy. Existing packages were left untouched.",
  "请先保存手动编辑，再开始 AI 设定完善。":
    "Save manual edits before starting setting improvement.",
  "请先保存并启用一份模型配置。": "Save and enable a model connection first.",
  "世界已重命名为“{name}”。": "World renamed to “{name}”.",
  "删除世界“{title}”？它的全部提交、历史和存档都会从本机移除，且无法撤销。":
    "Delete world “{title}”? All of its commits, history, and saved data will be removed from this device. This cannot be undone.",
  "世界已从本机删除。": "The world has been deleted from this device.",
  操作失败: "Operation failed",
  未命名世界: "Untitled world",
  工作区设置: "Workspace settings",
  模型连接: "Model connection",
  完成原因: "Provider completion reason",
  原生续传载荷: "Provider-native continuation payload",
  不可用: "Unavailable",
  尚未配置: "Not configured",
  内容包: "Content package",
  内容包编辑方式: "Content package editing mode",
  "已放弃未保存修改；内容包当前树未改变。":
    "Unsaved edits were discarded; the current content package tree is unchanged.",
  "Narraeon · 本地优先": "Narraeon · Local first",
  世界工作区: "World workspace",
  "创作内容包，连接 AI 主持，让每个世界独立演化。":
    "Create content packages, connect a model host, and let every world evolve independently.",
  返回工作区: "Back to workspace",
  手动编辑: "Edit manually",
  "AI 完善": "Setting improvement",
  新建世界: "Create world",
  请选择内容包: "Choose a content package",
  从当前内容包创建: "Create from current content package",
  界面语言: "Interface language",
  "界面语言已保存。": "Interface language saved.",
  简体中文: "Simplified Chinese",
  "扩展 iframe 加载失败": "Extension iframe failed to load",
  "下一次真实 Prompt Preview": "Next real Prompt Preview",
  "每个后置请求在主调用链完成后单独派发一次，共用同一段冻结前缀，彼此看不见对方，也不会进入之后的模型上下文。请求提示、产物格式和显示位置都可在当前页面编辑。":
    "Each follow-up is dispatched once after the main call chain. They share the same frozen prefix, cannot see one another, and never enter later model context. Edit each request prompt, artifact format, and display location here.",
  扩展诊断: "Extension diagnostics",
  产物调试器: "Artifact debugger",
  扩展状态: "Extension status",
  核心已提交: "Core committed",
  核心未提交: "Core not committed",
  "已完成请求：": "Completed requests:",
  无: "None",
  玩家视图面板诊断: "Player-view panel diagnostics",
  玩家视图面板: "Player-view panels",
  "已提交玩家视图投影 · head：{head}":
    "Committed player-view projection · head: {head}",
  "玩家视图 ID：{view} · 当前玩法：{preset}":
    "Player view ID: {view} · Active playstyle: {preset}",
  "bridge 事件（": "Bridge events (",
  来源: "Source",
  世界端点: "World endpoint",
  未提交: "Uncommitted",
  "保存／投影": "Retention / projection",
  "renderer 状态": "Renderer status",
  最终内容: "Final content",
  "regex steps（structured_payload 以规范化 JSON 文本为输入）":
    "Regex steps (structured_payload uses normalized JSON text as input)",
  "artifact 内容超过宿主渲染上限":
    "Artifact content exceeds the host rendering limit",
  正则规则数量超过宿主上限: "The number of regex rules exceeds the host limit",
  "markdown_html 规则只作用于 Markdown 转换后的 HTML":
    "markdown_html rules apply only to HTML produced from Markdown",
  正则转换次数超过宿主上限:
    "The number of regex transformations exceeds the host limit",
  正则输出超过宿主字节上限: "Regex output exceeds the host byte limit",
  "Markdown HTML DOM 大小超过宿主上限":
    "The Markdown HTML DOM exceeds the host size limit",
  正则执行失败: "Regex execution failed",
  "正则规则失败，实例显示 raw artifact（可恢复）":
    "A regex rule failed; the instance is showing the raw artifact and can recover",
  "正则规则失败，实例进入错误状态并显示 raw artifact":
    "A regex rule failed; the instance entered an error state and is showing the raw artifact",
  "document renderer 必须包含唯一 narraeon:content marker":
    "A document renderer must contain exactly one narraeon:content marker",
  "旧产物没有可证明的回复归属，仅保留诊断，无法自动迁移为正文附件。":
    "Legacy artifacts have no proven reply attachment. Diagnostics remain available; automatic migration to story attachments is unavailable.",
  生成失败: "Generation failed",
  已更新: "Updated",
  更新中: "Updating",
  生成中: "Generating",
  生成未完成: "Generation incomplete",
  "扩展面板 · {position}": "Extension panels · {position}",
  纯文本显示: "Plain-text display",
  "ArtifactExtensionMount 必须位于 ArtifactExtensionHost 内":
    "ArtifactExtensionMount must be inside ArtifactExtensionHost",
  "文档 renderer 无效": "Invalid document renderer",
  扩展报告了未知诊断: "The extension reported an unknown diagnostic",
  "当前调用链正在提交，暂不能修改草稿":
    "The current call chain is committing; its draft cannot be changed yet",
  "composer.set_draft.text 必须是字符串":
    "composer.set_draft.text must be a string",
  "扩展卡片暂时无法渲染，已切换为纯文本显示。":
    "Extension card unavailable; showing plain text instead.",
  恢复此扩展: "Restore this extension",
  停用此扩展: "Disable this extension",
  本地可信代码: "Trusted local code",
  扩展展帧加载失败: "Extension iframe failed to load",
  产物诊断: "Artifact diagnostics",
  内容包当前树: "Current content-package tree",
  "整批保存会更新内容包。之后用这个包创建的世界会使用这些改动。":
    "Saving updates the content package. Worlds created from this package after saving will use these changes.",
  内容包编辑状态: "Content-package editing status",
  "已保存版本：": "Saved version:",
  可用: "Usable",
  需要修复: "Needs repair",
  有未保存修改: "Unsaved changes",
  草稿与已保存版本一致: "Draft matches the saved version",
  内容包文件统计: "Content-package file counts",
  全部文件: "All files",
  开场白: "Opening text",
  世界内容: "World content",
  控制文件: "Control files",
  内容包文件: "Content-package files",
  当前草稿: "Current draft",
  文件: "Files",
  筛选文件: "Filter files",
  "标题、短引用或路径": "Title, short reference, or path",
  内容包文件树: "Content-package file tree",
  "没有匹配的文件。": "No files match.",
  新建文件: "Create file",
  新文件路径: "New file path",
  "新文件先加入本地草稿；Runtime 会在整批保存时检查路径与内容。":
    "A new file is added to the local draft first. Runtime validates its path and content when the whole draft is saved.",
  加入草稿: "Add to draft",
  文件编辑器: "File editor",
  当前草稿没有文件: "The current draft has no files",
  "从左侧新建第一份文件，或返回工作区导入已有内容包。":
    "Create the first file from the left, or return to the workspace and import an existing content package.",
  删除文件: "Delete file",
  文件路径: "File path",
  应用新路径: "Apply new path",
  二进制资源不在文本编辑器展开:
    "Binary resources are not expanded in the text editor",
  "当前 Base64 内容会原样保留；如需替换资源，请重新导入内容包。":
    "The current Base64 content is preserved exactly. Reimport the content package to replace the resource.",
  文件内容: "File content",
  "Ctrl / ⌘ + S 整批保存": "Ctrl / ⌘ + S saves the whole draft",
  行: "Lines",
  字符: "characters",
  已保存版本诊断: "Saved-version diagnostics",
  已保存版本有: "The saved version has",
  "已保存版本有 {count} 项需要修复":
    "The saved version has {count} issue(s) to repair",
  项需要修复: "issue(s) to repair",
  "诊断对应上一次保存；整批保存后会按新草稿重新检查。":
    "Diagnostics describe the last save. Saving the whole draft checks the new draft again.",
  草稿尚未保存: "Draft not saved",
  当前树已保存: "Current tree saved",
  "保存会把整棵草稿作为一个候选原子替换，不会逐文件提交。":
    "Saving atomically replaces the entire tree with one candidate; files are not committed one at a time.",
  整批保存: "Save all changes",
  放弃未保存修改: "Discard unsaved changes",
  内容包操作: "Content-package actions",
  "请先整批保存或放弃当前草稿，再操作已保存内容包。":
    "Save or discard the current draft before acting on the saved content package.",
  内容包标题: "Content-package title",
  导入的内容包: "Imported content package",
  重命名: "Rename",
  创建独立副本: "Create an independent copy",
  "导出 ZIP": "Export ZIP",
  删除内容包: "Delete content package",
  "请输入文件路径。": "Enter a file path.",
  "路径必须是使用 / 的内容包相对路径。":
    "The path must be relative to the content package and use / separators.",
  "路径不能包含空目录、. 或 ..。":
    "The path cannot contain empty directories, . or ...",
  "当前文件原生 V1 不接受 manifest 或 JSON 内容文件。":
    "File-native V1 does not accept a manifest or JSON content files.",
  "当前草稿中已经存在同一路径。":
    "The current draft already contains that path.",
  二进制资源: "Binary resource",
  玩家首次行动前看到的开场白:
    "Opening text shown before the player's first action",
  会复制为世界状态的设定文档: "Setting document copied into world state",
  会复制为世界控制的作者资产: "Author asset copied into world control",
  内容包文本资源: "Content-package text resource",
  "写下玩家首次行动前立即看到的局面……":
    "Describe the situation visible immediately before the player's first action…",
  新文档: "New document",
  文档元数据: "Document metadata",
  文件源码: "File source",
  文档标题: "Document title",
  文档摘要: "Document summary",
  文档别名: "Document aliases",
  公开短引用: "Public short reference",
  继续写正文: "Continue writing the body",
  添加别名: "Add alias",
  "别名 {number}": "Alias {number}",
  "移除别名 {number}": "Remove alias {number}",
  "无法读取文档元数据。请在下方编辑源码修复。":
    "This document's metadata could not be read. Repair it in the source editor below.",
  "无法用表单修改此处。请在下方编辑源码。":
    "This edit could not be applied in the form. Edit the source below.",
  "已应用的世界文档须保留原短引用。":
    "Applied world documents keep their existing short references.",
  "请输入 2–32 个小写英文字母、数字或连字符，以字母开头。":
    "Enter 2–32 lowercase letters, digits or hyphens, starting with a letter.",
  "此短引用已用于 {path}。": "This short reference is already used in {path}.",
  "标题须为 1–120 个字符，首尾不能有空白。":
    "Enter 1–120 characters, with no leading or trailing whitespace.",
  "标题须为 1–120 个字符。": "Enter a title of 1–120 characters.",
  "摘要须为 1–240 个字符。": "Enter a summary of 1–240 characters.",
  "别名须为 1–64 个字符。": "Enter 1–64 characters per alias.",
  "最多可填写 16 个别名。": "Enter up to 16 aliases.",
  "用一句话概括这份文档。": "Summarize this document in one sentence.",
  "修改 Markdown 文档标题时，文件头的 title 和正文的一级标题须一致。":
    "When editing a Markdown document title, keep the title in the file header and the level-one heading in the body the same.",
  "输入 UTF-8 文本内容……": "Enter UTF-8 text…",
  修正后: "After correction",
  父端点: "Parent endpoint",
  修改前版本: "Previous version",
  世界文件: "World files",
  "当前 state 文档": "Current state documents",
  尚无已提交叙事: "No committed narrative yet",
  "Runtime 诊断": "Runtime diagnostics",
  "创建 operation": "Creation operation",
  历史条目: "History entries",
  没有文件: "No files",
  继续游玩: "Continue playing",
  世界: "Worlds",
  进入世界: "Open world",
  删除: "Delete",
  世界名称: "World name",
  "内容包操作：{title}": "Content-package actions: {title}",
  "重命名内容包：{title}": "Rename content package: {title}",
  "删除内容包：{title}": "Delete content package: {title}",
  调整此刻面板宽度: "Resize the current scene panel",
  "拖拽调整宽度，双击恢复默认": "Drag to resize; double-click to reset",
  保存内容包标题: "Save content-package title",
  "删除内容包“{title}”？它会从本机移除，且无法撤销。已创建的世界不受影响。":
    "Delete content package “{title}”? It will be removed from this device and cannot be restored. Existing worlds are unaffected.",
  保存世界名称: "Save world name",
  保存: "Save",
  取消: "Cancel",
  还没有正在游玩的世界: "No worlds in play yet",
  "先新建内容包，或上传一份 ZIP，再整理开场与世界文档并创建独立世界。":
    "Create a content package or upload a ZIP, then prepare its opening and world documents and create an independent world.",
  工作区状态: "Workspace status",
  尚未选择: "Not selected",
  可用内容包: "Usable content packages",
  份: "total",
  "内容包是世界模板；创建后的世界会独立保存状态、控制与历史。":
    "A content package is a world template. A created world stores its own state, control, and history.",
  创作工作台: "Authoring workbench",
  "四个入口各自完成一件事，运行中的世界从上方直接进入。":
    "Each of the four entries has one job. Open active worlds directly above.",
  四个任务入口: "Four task entries",
  内容编辑: "Content editing",
  "和 AI 边聊边完善内容包，也可随时打开文件编辑与预览。":
    "Discuss and improve a content package with AI, while keeping file editing and preview one click away.",
  "编辑内容包里的开场、世界文档与控制文件。":
    "Edit a content package's opening, world documents, and control files.",
  从空白内容包开始: "Start with a blank content package",
  玩法: "Playstyle",
  "编辑提示块库、叙事规则、后置请求与扩展资源。":
    "Edit prompt blocks, narrative rules, follow-up requests, and extension resources.",
  选择玩法: "Choose an playstyle",
  "从一份可用内容包复制出独立演化的世界。":
    "Copy a usable content package into an independently evolving world.",
  需要可用内容包: "Usable content package required",
  提示词预览: "Prompt Preview",
  "检查真实 role、材料、工具、预算与缓存边界。":
    "Inspect real roles, material, tools, budgets, and cache boundaries.",
  模型已就绪: "Model ready",
  需要模型连接: "Model connection required",
  新建内容包: "Create content package",
  从内置故事新建: "Create from a built-in story",
  挑一个故事开玩: "Choose a story to play",
  "正在准备故事…": "Preparing story…",
  选择一个故事: "Choose a story",
  "选好题材，读开场再创建世界。你也可以新建或导入自己的内容包。":
    "Pick a genre and read the opening before creating a world. You can also create or import your own content package.",
  待修复: "Needs repair",
  打开并修复内容包中的问题: "Open and fix issues in this content package",
  从一个故事开始: "Start with a story",
  "挑一个内置故事先读开场，或从自己的点子与素材开始。":
    "Pick a built-in story to read its opening, or start from your own idea or files.",
  "还没配置模型也能先挑故事、读开场；准备开玩时可连接 ChatGPT 套餐、API Key 或本机模型。":
    "You can pick a story and read its opening before connecting a model. When you’re ready to play, connect a ChatGPT plan, an API key, or a local model.",
  "尚未配置模型连接。你可以继续浏览和编辑，连接 ChatGPT 套餐、API Key 或本机模型后即可开始 AI 游玩。":
    "No model connection configured yet. You can keep browsing and editing; connect a ChatGPT plan, an API key, or a local model to start AI play.",
  "浏览全部 {count} 个内置故事": "Browse all {count} built-in stories",
  开始这个故事: "Start this story",
  "或者，从自己的素材开始": "Or start from your own material",
  新建空白内容包: "Create blank content package",
  "内容包由 opening.md、world 与 control 组成，可以从空白新建，也可以上传一份内容包 ZIP。":
    "A content package contains opening.md, world, and control. Create one from scratch or upload a content-package ZIP.",
  "导入 ZIP": "Import ZIP",
  "选择本应用导出或结构相同的内容包 ZIP。导入会创建独立副本，不会覆盖现有内容包。":
    "Choose a content package ZIP exported by this app or with the same structure. Importing creates an independent copy and leaves existing packages untouched.",
  "内容包 ZIP": "Content-package ZIP",
  "内容包 ZIP 文件": "Content-package ZIP file",
  "选择内容包 ZIP": "Choose content-package ZIP",
  "选择 ZIP 文件": "Choose ZIP file",
  "正在导入…": "Importing…",
  默认模型: "Default model",
  "模型连接已保存并启用；后续请求只使用当前配置。":
    "The model connection was saved and enabled. Later requests use only the current configuration.",
  "已切换当前模型配置（出错时不会自动切换到其他模型）。":
    "Active model updated (no automatic fallback on errors).",
  "模型配置已从本机删除。":
    "The model configuration was deleted from this device.",
  "删除模型连接“{name}”？配置和本机凭据都会被移除，且无法撤销。":
    "Delete model connection “{name}”? Its configuration and local credentials will be removed. This cannot be undone.",
  "已克隆为「{name}」。副本保留本机凭据，但不会切换当前配置。":
    "Cloned as “{name}”. The copy keeps the locally stored credential without switching the active configuration.",
  "已克隆为「{name}」。副本无需 API Key，当前配置保持不变。":
    "Cloned as “{name}” without an API key. The active configuration is unchanged.",
  "保存多份本机配置并明确切换。API Key 不会返回浏览器；切换失败时 Runtime 不会悄悄改用另一份配置。":
    "Save multiple local configurations and switch explicitly. API keys are never returned to the browser, and Runtime does not silently use another configuration when a switch fails.",
  当前配置: "Current configuration",
  尚未启用: "Not enabled",
  先保存一份可用连接: "Save a usable connection first",
  新建配置: "New configuration",
  编辑配置: "Edit configuration",
  新建另一份: "Create another",
  提供商: "Provider",
  配置名称: "Configuration name",
  协议适配器: "Protocol adapter",
  鉴权方式: "Authentication",
  "无需 API Key": "No API key",
  "无需 API Key 仅适用于本机回环地址，例如 http://localhost:11434/v1。":
    "No API key is available only for loopback addresses, such as http://localhost:11434/v1.",
  "保存后会移除这份配置原有的 API Key。":
    "Saving removes the API key stored for this configuration.",
  "请输入 API Key": "Enter an API key",
  "已填入 {name} 的内置端点，手动修改后按自定义端点保存。":
    "Using the built-in endpoint for {name}. Editing the URL saves it as a custom endpoint.",
  新配置必填: "Required for a new configuration",
  更换服务来源时必填: "Required when changing the service origin",
  留空以沿用本机保存的现有凭据:
    "Leave blank to reuse the existing credential saved on this device",
  "地址的协议方案、主机和端口相同时，可留空沿用本机凭据。更换服务来源须填写对应的 API Key。":
    "Leave the API Key blank to reuse the saved credential when the address uses the same scheme, host, and port. Enter the API Key for the new service origin when changing any of these.",
  "模型 ID": "Model ID",
  "模型提示词（可选）": "Model prompt (optional)",
  已填写: "Filled in",
  "正在拉取…": "Fetching…",
  已拉取的模型: "Fetched models",
  选择模型: "Select a model",
  "选择后会填入模型 ID，也可以手动输入。":
    "Selecting a model fills in the model ID. You can also enter it manually.",
  从端点拉取模型: "Fetch models from endpoint",
  "试发会用当前表单向模型发送一条短消息，服务商可能计费。":
    "The test sends one short message using this form. Your provider may charge for it.",
  试发一条消息: "Send a test message",
  "正在试发…": "Sending test message…",
  "试发成功，已收到模型回复。": "Test succeeded. The model returned a reply.",
  "模型只返回了推理，试发没有收到正文。":
    "The model returned reasoning only. The test received no reply text.",
  "试发没有收到模型正文。": "The test received no reply text.",
  "试发达到输出上限，未能确认模型正文。":
    "The test reached its output limit without confirming any reply text.",
  "服务商要求继续请求，试发只发送了一次。":
    "The provider requested a continuation. The test sent a single request.",
  "试发超时，未能确认模型回复。":
    "The test timed out before a model reply could be confirmed.",
  "无法试发。请检查端点、模型、鉴权和请求参数。":
    "Could not send the test. Check the endpoint, model, authentication, and request settings.",
  "当前思考预算超过试发上限，请降低预算或调整思考模式后再试。":
    "The thinking budget exceeds the test limit. Lower it or adjust the thinking mode and try again.",
  "服务商拒绝了鉴权。请检查 API Key 和模型访问权限。":
    "The provider rejected authentication. Check the API key and model access.",
  "服务商找不到请求的端点或模型。请检查 Base URL 和模型 ID。":
    "The provider could not find the endpoint or model. Check the Base URL and model ID.",
  "服务商拒绝了请求。请检查端点、模型 ID 和请求参数。":
    "The provider rejected the request. Check the endpoint, model ID, and request parameters.",
  "服务商要求付费或余额不足（HTTP 402）。":
    "The provider requires payment or the balance is insufficient (HTTP 402).",
  "服务商拒绝了请求（HTTP 429）。请检查速率限制、额度或余额。":
    "The provider rejected the request (HTTP 429). Check rate limits, quota, or balance.",
  "端点要求重定向。请填写最终服务地址再试发。":
    "The endpoint redirected the request. Enter the final service address and try again.",
  "无法确认试发结果。请检查端点和服务状态。":
    "Could not confirm the test result. Check the endpoint and service status.",
  "可在模型 ID 输入框中选择已拉取结果。":
    "Fetched results can be selected in the Model ID field.",
  "真实 context window": "Actual context window",
  "最大输出 tokens": "Maximum output tokens",
  "正在保存…": "Saving…",
  保存模型连接并启用: "Save and enable model connection",
  保存模型连接: "Save model connection",
  保存并设为当前: "Save and set as current",
  "模型连接已保存。": "Model connection saved.",
  放弃修改: "Discard changes",
  重置新配置: "Reset new configuration",
  已保存模型配置: "Saved model configurations",
  已保存配置: "Saved configurations",
  返回配置表单: "Back to configuration form",
  "切换、新建或删除生图连接前，请先保存或放弃当前修改。":
    "Save or discard your changes before switching, creating, or deleting an image connection.",
  "新建、编辑、克隆或删除配置前，请先保存或放弃当前修改。":
    "Save or discard your changes before creating, editing, cloning, or deleting a configuration.",
  返回草稿: "Return to draft",
  "尚未保存模型配置。": "No model configurations saved yet.",
  当前使用: "In use",
  模型: "Model",
  端点: "Endpoint",
  "窗口 / 输出": "Window / output",
  凭据: "Credential",
  已保存在本机: "Saved on this device",
  未配置: "Not configured",
  "正在切换…": "Switching…",
  切换到此配置: "Switch to this configuration",
  "（副本）": " (copy)",
  "（副本 {number}）": " (copy {number})",
  "正在克隆…": "Cloning…",
  克隆配置: "Clone configuration",
  "Runtime 没有返回已克隆的模型配置":
    "Runtime did not return the cloned model configuration",
  无法生成不重复的副本名称: "Could not generate a unique copy name",
  正在编辑: "Editing",
  编辑: "Edit",
  "正在删除…": "Deleting…",
  "先切换到另一份配置，才能删除当前配置。":
    "Switch to another configuration before deleting the current one.",
  模型配置操作失败: "Model-configuration action failed",
};

const playPresetEnglishMessages: Record<string, string> = {
  玩法操作失败: "Playstyle action failed",
  "当前玩法有未保存修改；请先保存或撤销，再切换玩法。":
    "The current playstyle has unsaved changes. Save or discard them before switching playstyles.",
  "已撤销当前未保存修改。": "Current unsaved changes were discarded.",
  "orchestration.yaml/call-chain.yaml 与结构化编辑同时修改；请保留一种编辑方式后再保存，避免静默覆盖。":
    "orchestration.yaml/call-chain.yaml and the structured editor were both changed. Keep one version before saving to avoid a silent overwrite.",
  "玩法业务文件已导出。": "Playstyle files were exported.",
  "玩法已导入为新的本地身份；请显式启用其中的 JavaScript。":
    "The playstyle was imported as a new local identity. Enable its JavaScript explicitly if you trust it.",
  提示词编排: "Prompt orchestration",
  玩法工作台: "Playstyles",
  "在同一处管理设定完善方法、主持规则、调用链、界面产物与可信本地代码。":
    "Manage setting-improvement methods, host rules, call chains, interface artifacts, and trusted local code in one place.",
  新调用链与设定完善当前使用:
    "New call chains and setting-improvement sessions currently use",
  "已经开始的模型会话继续使用冻结 revision":
    "Model sessions already in progress keep their frozen revision",
  玩法工作区: "Playstyle workspace",
  玩法列表: "Playstyle list",
  本地玩法: "Local playstyles",
  当前玩法: "Current playstyle",
  非当前方案: "Not current",
  结构有效: "Structure valid",
  已停用: "Disabled",
  新建与导入玩法: "Create and import playstyles",
  新建或导入: "Create or import",
  "已新建普通玩法。": "A regular playstyle was created.",
  新建空白玩法: "Create blank playstyle",
  导入玩法文件: "Import playstyle file",
  "还没有玩法。": "There are no playstyles yet.",
  玩法文件编辑器: "Playstyle file editor",
  "· 修改只影响之后开始的全新上下文":
    "· Changes affect only new contexts started later",
  未保存修改: "Unsaved changes",
  已保存: "Saved",
  "草稿已保存，待应用": "Saved draft awaiting application",
  "保存会更新草稿。应用后，修改在下一次正常发送时生效。":
    "Saving updates the draft. Applying it makes the changes effective on the next normal send.",
  "请在玩法操作中启用此方案，再应用。":
    "Enable this playstyle in Playstyle actions before applying it.",
  "关闭 AI 编辑": "Close AI editing",
  "JavaScript 已启用": "JavaScript enabled",
  "JavaScript 已停用": "JavaScript disabled",
  玩法名称: "Playstyle name",
  玩法操作: "Playstyle actions",
  玩法身份管理: "Playstyle identity management",
  "这些操作只管理这份本地玩法；内容编辑和保存仍在页面底部完成。":
    "These actions manage only this local playstyle. Edit and save its content at the bottom of the page.",
  "玩法状态已更新。": "Playstyle status updated.",
  启用玩法: "Enable playstyle",
  停用玩法: "Disable playstyle",
  启用: "Enable",
  添加: "Add",
  切换玩法: "Switch playstyle",
  保留的资源: "Retained assets",
  删除未引用资源: "Delete unused resource",
  "未绑定资源仍随玩法保存；可在模板编辑器重新引用。":
    "Unbound assets are still saved with the playstyle. Reference them again from the template editor.",
  "导入内容无法解析；原文完整保留，可导出或打开原文修复。":
    "The imported content could not be parsed. Its source is kept intact; export it or open the source to repair it.",
  修复导入原文: "Repair imported source",
  "JavaScript 已停用；raw/document 仍可预览。":
    "JavaScript is disabled; raw and document content can still be previewed.",
  "JavaScript 已显式启用（本地可信代码）。":
    "JavaScript is explicitly enabled as trusted local code.",
  "停用 JavaScript": "Disable JavaScript",
  "启用 JavaScript（本地可信代码）": "Enable JavaScript (trusted local code)",
  "已复制为独立本地身份。": "Copied as an independent local identity.",
  复制为新玩法: "Copy as new playstyle",
  导出业务文件: "Export files",
  "玩法已删除；删空后会自动重建默认玩法。":
    "The playstyle was deleted. Deleting the last playstyle automatically rebuilds the default.",
  删除玩法: "Delete playstyle",
  "删除玩法“{name}”？它的修订和草稿都会从玩法库移除，且无法撤销。":
    "Delete playstyle “{name}”? Its revisions and drafts will be removed from the playstyle library. This cannot be undone.",
  "导入的 JavaScript 默认停用；启用表示你信任这些本地文件，而不是获得安全沙箱保证。":
    "Imported JavaScript is disabled by default. Enabling it means you trust these local files; it does not provide a security sandbox.",
  玩法摘要: "Playstyle summary",
  后置请求: "Follow-up requests",
  产物输出: "Artifact outputs",
  界面挂载: "Interface mounts",
  普通文件: "Regular files",
  玩法编辑区域: "Playstyle editing area",
  "该玩法文件路径已经存在。": "That play-file path already exists.",
  "已加入普通文件草稿；保存时会通过 codec 校验。":
    "The regular file was added to the draft and will be validated by the codec when saved.",
  结构化编辑暂不可用: "Structured editing is unavailable",
  "当前草稿无法生成结构投影。请到“高级文件”修复清单文件 或 call-chain.yaml，保存后再回来。":
    "The current draft cannot produce a structured projection. Repair the manifest or call-chain.yaml under Advanced files, save, and return here.",
  前往高级文件: "Go to Advanced files",
  预览当前玩法: "Preview current playstyle",
  "产物外观与真实调用链提示词都留在这里检查，不会调用模型或离开当前玩法。":
    "Inspect artifact appearance and real call-chain prompts here without calling a model or leaving the current playstyle.",
  "正在生成真实编译/产物预览…":
    "Generating real compilation and artifact previews…",
  工作台静态错误: "Workbench static error",
  不可继续: "Cannot continue",
  当前玩法的真实提示词预览: "Real prompt preview for the current playstyle",
  真实调用链预览: "Real call-chain preview",
  "请先保存当前修改；真实预览只编译已冻结的有效 revision。":
    "Save the current changes first. A real preview compiles only a frozen valid revision.",
  "当前 revision 需要修复，暂时不能编译真实调用链。":
    "The current revision needs repair and cannot compile a real call chain yet.",
  "当前宿主没有提供提示词预览面板。":
    "The current host does not provide a Prompt Preview panel.",
  "orchestration.yaml/call-chain.yaml 与结构化字段均有未保存修改；请撤销其中一侧后再保存，避免 stale structure 覆盖 raw YAML。":
    "orchestration.yaml/call-chain.yaml and structured fields both have unsaved changes. Discard one side before saving so stale structure cannot overwrite raw YAML.",
  结构校验通过: "Structure validation passed",
  草稿需要修复: "Draft needs repair",
  撤销未保存修改: "Discard unsaved changes",
  保存修改: "Save changes",
  "已将该冻结 revision 设为当前玩法。":
    "That frozen revision is now the current playstyle.",
  应用为当前玩法: "Use as current playstyle",
  "AI 设定完善": "Setting improvement",
  "这份文字决定 AI 怎样理解、规划和创作内容包设定；每次开始完善时会冻结当前玩法 revision。":
    "This text tells the model how to understand, plan, and author content-package settings. Each session freezes the current playstyle revision.",
  "工具为什么不在这里？": "Why are the tools not editable here?",
  "Runtime 继续内置 setting_* 工具定义、参数、说明和当前树直接结算协议。玩法只能编辑创作语义，不能替换这些机械契约。":
    "Runtime owns the setting_* definitions, parameters, descriptions, and direct current-tree settlement protocol. An playstyle can edit authoring semantics but cannot replace these mechanical contracts.",
  沿用系统推荐提示: "Use the system-recommended prompt",
  系统推荐设定完善提示词: "System-recommended setting-improvement prompt",
  写入玩法并编辑: "Write into playstyle and edit",
  设定完善创作提示: "Setting-improvement authoring prompt",
  "# 叙事规则\n\n说明 AI 每次写玩家可见正文时都应遵守的规则。\n":
    "# Narrative rules\n\nDescribe the rules the model must follow whenever it writes player-visible prose.\n",
  "# 新后置请求\n\n说明主调用链完成后，需要额外整理成什么界面内容。\n":
    "# New follow-up request\n\nDescribe the interface content to prepare after the main call chain completes.\n",
  新后置请求: "New follow-up request",
  调用链: "Call chain",
  界面扩展: "Interface extensions",
  "先编辑 AI 主响应要遵守的文字规则，再按需添加主响应结束后的界面产物。提示内容直接显示，不需要填写文件路径。":
    "Edit the prose rules for the model's main response, then add interface artifacts after it as needed. Prompt content appears directly; no file path is required.",
  "选择产物显示在哪里，并用普通表单配置玩家视图和扩展文件；无需手写 JSON。":
    "Choose where artifacts appear and configure player views and extension files with regular forms; no handwritten JSON is needed.",
  "保存有效 revision 后生成真实预览。":
    "Save a valid revision to generate real previews.",
  "频道是什么？": "What is a channel?",
  "频道只是“产物送到哪里”的内部连线：后置请求产出内容，页面按同名频道把它放到你选择的位置。普通编辑只需选显示位置，技术地址会自动保留。":
    "A channel is the internal connection that routes an artifact. A follow-up produces content, and the page places it at the location selected for the matching channel. Regular editing only chooses a display location; the technical address is preserved automatically.",
  产物显示位置: "Artifact display locations",
  "每项都来自“调用链”中的一个真实产物输出。":
    "Every item comes from a real artifact output in the call chain.",
  "当前没有后置产物。先在“调用链”新增后置请求，这里才会出现可放置的内容。":
    "There are no follow-up artifacts. Add a follow-up request under Call chain before choosing where its content appears.",
  显示位置: "Display location",
  未连接到当前产物的旧频道:
    "Legacy channels not connected to current artifacts",
  随玩法加载的界面文件: "Interface files loaded with the playstyle",
  "勾选 renderer、脚本和样式等前端资源。这里只选择已有文件，不需要写数组格式。":
    "Select existing frontend resources such as renderers, scripts, and styles. No array syntax is needed.",
  界面扩展文件: "Interface-extension files",
  "当前还没有 renderer、脚本或样式文件。":
    "There are no renderer, script, or style files yet.",
  叙事提示块: "Narrative prompt blocks",
  新增叙事提示块: "Add narrative prompt block",
  "这些文字和主持规则一起进入稳定 bootstrap，约束调用链中的玩家可见正文。下方直接显示真实内容。":
    "These blocks enter the stable bootstrap with the host rules and constrain player-visible prose in the call chain. Their real content appears below.",
  "尚未声明叙事提示块；通用文风仍由主持块提供。":
    "No narrative prompt blocks are declared; the host blocks still provide the general prose style.",
  新增后置请求: "Add follow-up request",
  "没有后置请求；主调用链完成后不会再派发额外请求。":
    "There are no follow-up requests; no additional request is dispatched after the main call chain.",
  显示名: "Display name",
  这次额外请求要做什么: "What should this additional request do?",
  输出到界面的产物: "Artifacts output to the interface",
  "产物不是世界事实；它只是这次额外请求生成的界面内容。":
    "An artifact is not a world fact; it is interface content generated by this additional request.",
  新增产物: "Add artifact",
  "后置请求至少需要一项产物才能保存为有效玩法。":
    "A follow-up request needs at least one artifact before the playstyle can be saved as valid.",
  高级请求设置: "Advanced request settings",
  稳定标识: "Stable identifier",
  "本次所有产物合计上限（bytes）":
    "Combined limit for all artifacts in this request (bytes)",
  "正在读取产物预览……": "Loading artifact preview…",
  不在页面显示: "Do not display on the page",
  使用哪份内容: "Content to use",
  "这份提示文件不存在；请改选已有内容或到高级文件修复。":
    "This prompt file does not exist. Choose existing content or repair it under Advanced files.",
  " 不在页面显示": " Not displayed on the page",
  删除产物: "Delete artifact",
  产物标识: "Artifact identifier",
  内容格式: "Content format",
  "Markdown 文本": "Markdown text",
  纯文本: "Plain text",
  结构化数据: "Structured data",
  同频道已有内容时: "When the channel already has content",
  替换上一份: "Replace previous item",
  追加一份: "Append an item",
  "按 key 更新": "Update by key",
  仅短暂显示: "Display briefly",
  保存但不显示: "Save without displaying",
  "AI 必须生成这项产物": "The model must generate this artifact",
  高级产物设置: "Advanced artifact settings",
  技术频道地址: "Technical channel address",
  "更新 key": "Update key",
  保存到: "Retain in",
  随权威提交保留: "Keep with the authority commit",
  只保留到本次操作结束: "Keep until this operation ends",
  不持久保存: "Do not persist",
  何时失效: "Expiration",
  下一次操作开始: "When the next operation starts",
  世界端点变化: "When the world endpoint changes",
  本次操作结束: "When this operation ends",
  显式清除: "When explicitly cleared",
  永不自动失效: "Never expire automatically",
  单次最多输出次数: "Maximum outputs per request",
  界面模板: "Interface template",
  使用内置显示: "Use built-in display",
  "模板 revision": "Template revision",
  模板模式: "Template mode",
  静态文档: "Static document",
  "可交互 app": "Interactive app",
  正则处理规则: "Regex processing rules",
  脚本文件: "Scripts",
  "没有脚本文件。": "No script files.",
  样式与资源: "Styles and resources",
  "没有资源文件。": "No resource files.",
  "当前严格数据格式（只读）": "Current strict data format (read-only)",
  "常用设置无需改它；需要重写完整 contract 时再到高级文件编辑 call-chain.yaml。":
    "Common settings do not require editing this data. Use call-chain.yaml under Advanced files only when replacing the full contract.",
  未命名提示内容: "Untitled prompt content",
  玩家状态: "Player status",
  "当前没有可显示内容。": "There is no content to display.",
  "把世界控制里已经定义好的玩家视图，持续显示在游玩页面。它不调用模型，也不改世界。":
    "Keep player views defined in world control visible on the play page. This does not call a model or change the world.",
  新增玩家视图面板: "Add player-view panel",
  "当前没有玩家视图面板。": "There are no player-view panels.",
  玩家视图: "Player view",
  玩家视图编辑: "Player view editor",
  玩家视图编辑方式: "Player view editing mode",
  表单: "Form",
  "这份 YAML 暂时无法用表单编辑。可以直接修改源码，修复后切回表单。":
    "This YAML cannot be edited in the form. Edit the source to repair it, then switch back to the form.",
  初始化玩家视图: "Initialize player views",
  选择玩家视图: "Select player view",
  未命名视图: "Untitled view",
  新增视图: "Add view",
  新玩家视图: "New player view",
  "添加一个视图，选择要给玩家看的内容。":
    "Add a view and choose what players can see.",
  视图名称: "View name",
  视图操作: "View actions",
  移除视图: "Remove view",
  显示项: "Display items",
  新显示项: "New display item",
  新增显示项: "Add display item",
  玩家视图草稿预览: "Player view draft preview",
  草稿预览: "Draft preview",
  "已达到玩家视图的显示上限。":
    "The player view has reached its display limit.",
  显示名称: "Display label",
  显示项操作: "Display item actions",
  移除显示项: "Remove display item",
  来源文档: "Source document",
  选择来源文档: "Select source document",
  "找不到：{source}": "Missing: {source}",
  显示范围: "Show",
  "请为这个显示项选择来源文档。": "Select a source document for this item.",
  "此项超出了玩家视图的显示上限。":
    "This item exceeds the player view display limit.",
  "此项的选择器无效，请检查源码。":
    "This selector is invalid. Check the source.",
  "找不到此项的来源。请选择其他文档或节点。":
    "This item's source could not be found. Choose another document or node.",
  删除面板: "Delete panel",
  面板标题: "Panel title",
  读取哪个玩家视图: "Player view to read",
  "玩家视图 ID：{id} · {mount}": "Player view ID: {id} · {mount}",
  排列方式: "Layout",
  纵向排列: "Vertical",
  网格排列: "Grid",
  没有内容时: "When empty",
  隐藏面板: "Hide panel",
  显示说明: "Show explanation",
  显示空值: "Show empty values",
  空内容说明: "Empty-state explanation",
  高级面板设置: "Advanced panel settings",
  面板稳定标识: "Stable panel identifier",
  技术频道: "Technical channel",
  主题标识: "Theme identifier",
  "只显示这些项目（每行一个，可留空）":
    "Show only these items (one per line; may be empty)",
  项目分组: "Groups",
  "把已选项目按组显示；每个项目 ID 单独一行。":
    "Display selected items in groups; enter one item ID per line.",
  新分组: "New group",
  新增分组: "Add group",
  分组标题: "Group title",
  分组标识: "Group identifier",
  "项目 ID（每行一个）": "Item IDs (one per line)",
  删除分组: "Delete group",
  完整玩法文件: "Complete playstyle files",
  "常用设置应在前面的表单完成。这里保留完整 YAML、Markdown、HTML、脚本和样式，并说明每份文件负责什么。":
    "Use the earlier forms for common settings. This section keeps complete YAML, Markdown, HTML, scripts, and styles and explains each file's responsibility.",
  "三个核心 YAML 文件的用途": "Purpose of the three core YAML files",
  快速跳转文件: "Quick file navigation",
  玩法文件: "Playstyle files",
  玩法文件列表: "Playstyle file list",
  完整文件内容: "Complete file content",
  新增高级文件: "Add advanced file",
  "新文件路径（prompt/regex/renderer/script/asset）":
    "New file path (prompt/regex/renderer/script/asset)",
  新增玩法文件路径: "New play-file path",
  加入文件草稿: "Add file to draft",
  玩法入口: "Playstyle entry point",
  "核心 YAML": "Core YAML",
  "连接设定完善提示、调用链、界面显示位置、玩家视图面板和扩展资源；它回答“这份玩法由哪些部分组成”。":
    "Connects the setting-improvement prompt, call chain, display locations, player-view panels, and extension resources. It defines the parts of this playstyle.",
  调用链与产物: "Call chain and artifacts",
  "声明主响应使用哪些叙事提示、结束后有哪些后置请求，以及每个请求可以生成什么产物。":
    "Declares the narrative prompts used by the main response, its follow-up requests, and the artifacts each request can produce.",
  主持规则顺序: "Host-rule order",
  "决定 Runtime 机械说明、主持规则块和世界指令以什么顺序进入稳定 bootstrap。":
    "Determines the order in which Runtime instructions, host-rule blocks, and world instructions enter the stable bootstrap.",
  主持规则: "Host rules",
  "跨世界成立的主持语义；是否发送给模型以及发送顺序由“提示内容”页控制。":
    "Host semantics shared across worlds. The Prompt content page controls whether and in what order they are sent to the model.",
  设定完善提示: "Setting-improvement prompt",
  "约束 AI 怎样理解、规划和创作内容包；工具定义、参数与说明仍由 Runtime 内置。":
    "Constrains how the model understands, plans, and authors a content package. Runtime still owns tool definitions, parameters, and descriptions.",
  调用链提示: "Call-chain prompt",
  "主响应或某个后置请求实际读取的 Markdown 指令；普通编辑可在“调用链”直接修改。":
    "Markdown instructions read by the main response or a follow-up. Edit them directly under Call chain.",
  "把产物内容或玩家视图变成页面上的 HTML 结构。":
    "Turns artifact content or player views into HTML on the page.",
  界面交互脚本: "Interface interaction scripts",
  "为 renderer 添加本地交互；导入玩法后默认停用，只有显式信任后才执行。":
    "Adds local interaction to a renderer. Imported scripts are disabled until explicitly trusted.",
  界面样式或资源: "Interface styles or resources",
  扩展资源: "Extension resources",
  "供 renderer 或脚本读取的样式、文字或其他普通资源。":
    "Styles, text, or other regular resources read by a renderer or script.",
  产物文本处理规则: "Artifact text-processing rules",
  "在显示前对产物正文执行有界、可预览的正则处理。":
    "Runs bounded, previewable regex processing on artifact content before display.",
  未命名文件: "Untitled file",
  "随玩法保存和导出的普通业务文件。":
    "A regular play file saved and exported with the playstyle.",
  真实产物预览: "Real artifact preview",
  "保存有效 revision 后可预览产物 contract、regex 与冻结 renderer。":
    "Save a valid revision to preview artifact contracts, regex processing, and frozen renderers.",
  "真实产物预览（只读）": "Real artifact preview (read-only)",
  "样例由当前冻结文件生成；此处不调用模型、不写入世界，只复用生产 regex/renderer 编码。":
    "Samples come from the current frozen files. This preview calls no model, writes no world state, and reuses the production regex and renderer code.",
  "当前玩法没有 artifact output contract。":
    "The current playstyle has no artifact output contract.",
  "raw/document fallback 失败": "Raw/document fallback failed",
  "renderer 预览失败": "Renderer preview failed",
  "内置 renderer 预览失败": "Built-in renderer preview failed",
  "这是当前样例实际显示在游戏页面上的效果；不会调用模型或写入世界。":
    "This is how the current sample actually appears on the play page. It does not call a model or write to the world.",
  "JavaScript 已停用；app 样例仅以 raw/document fallback 显示，不执行作者脚本。":
    "JavaScript is disabled. The app sample uses only the raw/document fallback and does not execute author scripts.",
  页面上的效果: "Appearance on the page",
  "无自定义 renderer；使用内置文本/Markdown/HTML renderer。":
    "No custom renderer; using the built-in text, Markdown, or HTML renderer.",
  无法生成预览: "Unable to generate preview",
  "技术细节：频道、处理规则与产物协议":
    "Technical details: channels, processing rules, and artifact protocol",
  "raw payload 与 emit schema": "Raw payload and emit schema",
  "regex pipeline / 最终内容": "Regex pipeline / final content",
  "emit 后：": "After emit:",
  "）；explicit clear 后：": "); after explicit clear:",
  "触发后：": "After trigger:",
  "app 初始消息（只读协议预览）":
    "Initial app messages (read-only protocol preview)",
  "app preview ready；已发送 render.update。":
    "App preview ready; render.update sent.",
  "等待 app preview ready…": "Waiting for app preview ready…",
  "frame.yaml 无法更新。": "frame.yaml could not be updated.",
  主持规则内容: "Host-rule content",
  "直接阅读和编辑每条跨世界主持规则。启用的规则按顺序进入模型；停用只是不发送，内容仍会随玩法保存和导出。":
    "Read and edit each cross-world host rule directly. Enabled rules enter the model in order. Disabled rules are not sent but remain saved and exported with the playstyle.",
  "frame.yaml 在这里做什么？": "What does frame.yaml do here?",
  "它只保存“哪些主持规则已启用、按什么顺序发送”。你在下方勾选或排序时，页面会同步更新它，不必手写路径。":
    "It stores only which host rules are enabled and their send order. The page updates it when you select or reorder rules; no path editing is needed.",
  "frame.yaml 引用了不存在的块：": "frame.yaml references a missing block:",
  "当前玩法还没有主持规则内容。":
    "The current playstyle has no host-rule content.",
  主持规则列表: "Host-rule list",
  未启用: "Disabled",
  已启用: "Enabled",
  发送给模型: "Send to model",
  上移: "Move up",
  下移: "Move down",
  完整规则内容: "Complete rule content",
  "roles.author_instruction 必须是数组":
    "roles.author_instruction must be an array",
};

Object.assign(englishMessages, playPresetEnglishMessages);

const promptPreviewEnglishMessages: Record<string, string> = {
  "我观察当前场景。": "I observe the current scene.",
  "真实编译已完成；没有调用模型，也没有改变内容或世界。":
    "Real compilation completed without calling a model or changing content or world state.",
  全新上下文会发送什么: "What a new context sends",
  "仅预览最终提示词，不调用模型，也不会改动世界进度。":
    "Preview only — no model calls and no changes to your world.",
  "用真实编译器检查全新上下文会发送什么：逻辑 role、Markdown、材料、工具、预算与 Provider 映射。":
    "Use the real compiler to inspect what a new context sends: logical roles, Markdown, material, tools, budgets, and Provider mapping.",
  预览性质: "Preview properties",
  只读检查: "Read-only inspection",
  "0 次模型调用": "Zero model calls",
  不会创建对话或写入权威状态:
    "Does not create conversations or write authority state",
  决定这次检查什么: "Choose what to inspect",
  "内容包首轮 · 全新上下文": "Content-package first turn · new context",
  "还没有内容包。先新建并修好一份内容包，才能编译真实提示词。":
    "There are no content packages. Create and repair one before compiling a real prompt.",
  预览内容包: "Content package to preview",
  " · 需要修复": " · needs repair",
  预览玩家输入: "Preview player input",
  "这段原文只进入本次预览，不会写入历史，也不会成为真实玩家行动。":
    "This text enters only the preview. It is not written to history or treated as a real player action.",
  "这份内容包仍需修复；真实首轮预览要求有效的 opening.md、世界文档和控制框架。":
    "This content package still needs repair. A real first-turn preview requires a valid opening.md, world documents, and control frame.",
  "正在编译真实预览…": "Compiling real preview…",
  生成真实预览: "Generate real preview",
  重新生成真实预览: "Regenerate real preview",
  本次固定绑定: "Bindings fixed for this preview",
  没有当前玩法: "No current playstyle",
  尚未选择玩法: "No playstyle selected",
  工作区当前选择: "Current workspace selection",
  没有当前模型: "No current model",
  请先配置并启用模型: "Configure and enable a model first",
  模型窗口: "Model window",
  开场白边界: "Opening-text boundary",
  不作为模型历史注入: "Not injected as model history",
  "opening.md 只保留为玩家可见的 genesis 叙事":
    "opening.md remains only as player-visible genesis narrative",
  已绑定的玩法: "Bound playstyle",
  使用内置玩法的完整工具集合: "Use the built-in playstyle's complete tool set",
  等待生成预览: "Waiting to generate preview",
  生成后按四个视角检查: "Inspect the result from four perspectives",
  "逻辑消息、材料与工具、Provider 映射、预算与诊断。":
    "Logical messages, material and tools, Provider mapping, and budgets and diagnostics.",
  未知玩法: "Unknown playstyle",
  编译通过: "Compilation passed",
  编译检查结果: "Compilation checks",
  "Runtime 不预估上下文": "Runtime does not estimate context",
  预算可容纳: "Within budget",
  内部字段无泄漏: "No internal-field leakage",
  权威状态未改变: "Authority state unchanged",
  逻辑消息: "Logical messages",
  "稳定 bootstrap": "Stable bootstrap",
  "；另有 1 条玩家追加": "; plus one player append",
  真实工具: "Real tools",
  生产调用链全集: "Complete production call-chain set",
  上下文检查: "Context check",
  所需上下文: "Required context",
  "由 Provider 判断": "Determined by Provider",
  "Runtime 不据此拦截请求": "Runtime does not block requests on this basis",
  窗口配置: "Window configuration",
  窗口占用: "Window usage",
  上下文窗口占用: "Context-window usage",
  预览结果分区: "Preview sections",
  玩法绑定: "Playstyle binding",
  材料与工具: "Material and tools",
  "Provider 映射": "Provider mapping",
  预算与诊断: "Budget and diagnostics",
  首条玩家追加: "First player append",
  "稳定 bootstrap 之后，玩家原文作为普通 user 消息原样追加。":
    "After the stable bootstrap, the player's original text is appended unchanged as a regular user message.",
  "玩法 · 冻结修订": "Playstyle · frozen revision",
  玩法绑定与调用链工具: "Playstyle binding and call-chain tools",
  "· 叙事规则进入稳定 bootstrap， 后置请求在主调用链完成后独立派发。":
    "· Narrative rules enter the stable bootstrap; follow-up requests are dispatched independently after the main call chain.",
  调用链文件: "Call-chain file",
  "冻结工具、叙事规则与后置产物契约":
    "Frozen tools, narrative rules, and follow-up artifact contracts",
  工具全集: "Complete tool set",
  "Provider 工具策略": "Provider tool strategy",
  "definitions：稳定全集": "Definitions: stable complete set",
  稳定前缀: "Stable prefix",
  频道挂载: "Channel mounts",
  "全新上下文发送这份稳定前缀；玩家原文随后作为普通消息追加。Runtime 不再插入裁决、叙事或结算 delta。":
    "A new context sends this stable prefix, then appends the player's original text as a regular message. Runtime no longer inserts adjudication, narrative, or settlement deltas.",
  条逻辑消息: "logical message(s)",
  "调用链可用工具：{tools} · 后置请求：{followups}":
    "Call-chain tools: {tools} · Follow-up requests: {followups}",
  "令牌数 · 模型绑定": "Tokens · Model binding",
  系统块: "System blocks",
  "块数：{count}": "Blocks: {count}",
  "历史维护诊断暂时不可用：{reason}":
    "Historical maintenance diagnostics unavailable: {reason}",
  "这次编译没有逻辑消息。": "This compilation has no logical messages.",
  "逻辑消息与最终 Markdown": "Logical messages and final Markdown",
  "这里先保留产品逻辑 role；Provider 如何映射在下一分区单独展示。":
    "This view preserves product-level logical roles. The next section shows how Provider mapping changes them.",
  逻辑消息顺序: "Logical-message order",
  块: "blocks",
  消息块来源: "Message-block sources",
  "最终 Markdown 正文": "Final Markdown body",
  块之间已按真实编译顺序合并: "Blocks merged in the real compilation order",
  材料覆盖与调用链工具: "Material coverage and call-chain tools",
  "来源由真实 slot 展开；未提供边界和可继续读取入口不会被隐藏。":
    "Sources are expanded from real slots. Missing boundaries and continuation entries remain visible.",
  "Slot 覆盖": "Slot coverage",
  项: "items",
  来源完整: "Source complete",
  来源尚未完整: "Source incomplete",
  无需继续读取: "No further read needed",
  本次真实工具: "Real tools in this request",
  "本次没有按需读取工具。": "This request has no on-demand read tools.",
  个: "total",
  "查看说明与 input schema": "View description and input schema",
  "Provider 映射 ·": "Provider mapping ·",
  "按实际请求展示 instructions 与 input。":
    "The instructions and input fields from the actual request.",
  "各行按玩法顺序编排，仅用于本次发送。实际发送位置见 Provider 映射。":
    "The lines follow playstyle order and apply only to this send. See Provider mapping for their positions in the request.",
  查看编译的完整本轮提示: "Show the compiled turn guide",
  "展示编译器交给当前 Adapter 的真实 system 块和消息顺序。":
    "Shows the real system blocks and message order passed from the compiler to the current adapter.",
  消息角色与顺序: "Message roles and order",
  "条 bootstrap": "bootstrap message(s)",
  " + 1 条玩家追加": " + one player append",
  "紧随 bootstrap 的首条追加": "First append after bootstrap",
  原样发送: "Sent unchanged",
  "查看 Provider 映射原始结构": "View raw Provider mapping",
  消息正文: "Message body",
  工具定义: "Tool definitions",
  本地输出预留: "Local output reserve",
  本地尾部预留: "Local tail reserve",
  安全余量: "Safety margin",
  "Runtime 不估算上下文，也不会据此拒绝 Provider 请求。":
    "Runtime does not estimate context and never rejects a Provider request on that basis.",
  "所有数值来自本次真实编译结果，不由 Web 重新估算。":
    "All values come from this real compilation and are not re-estimated by the web app.",
  上下文预算: "Context budget",
  可容纳: "Fits",
  "Provider 窗口配置": "Provider window configuration",
  "合计 / 模型窗口": "Total / model window",
  "估算器：": "Estimator:",
  稳定前缀与缓存: "Stable prefix and cache",
  "稳定前缀 fingerprint": "Stable-prefix fingerprint",
  缓存断点: "Cache breakpoint",
  首个动态边界: "First dynamic boundary",
  内部字段泄漏扫描通过: "Internal-field leakage scan passed",
  "Runtime 生成正文未发现以下内部字段。":
    "No listed internal fields were found in Runtime-generated prose.",
  查看固定诊断绑定与完整原始结果:
    "View fixed diagnostic bindings and the complete raw result",
  真实提示词编译失败: "Real prompt compilation failed",
};

Object.assign(englishMessages, promptPreviewEnglishMessages);

const settingImprovementEnglishMessages: Record<string, string> = {
  设定完善导航: "Setting-improvement navigation",
  设定完善工具: "Setting-improvement tools",
  设定完善对话: "Setting-improvement conversation",
  历史: "History",
  全部收起: "Collapse all",
  预览: "Preview",
  编辑文件: "Edit files",
  预览文件: "Preview files",
  收起对话历史: "Close conversation history",
  收起文件面板: "Close file panel",
  内容包文件编辑: "Content-package file editing",
  内容包文件预览: "Content-package file preview",
  内容包文件视图: "Content-package file view",
  对话历史: "Conversation history",
  "删除对话：{title}": "Delete conversation: {title}",
  "删除对话“{title}”？只会删除这份对话记录；已经写入内容包当前树的改动不会回滚。此操作无法撤销。":
    "Delete conversation “{title}”? This removes only the conversation record. Changes already written to the current content-package tree will not be rolled back. This cannot be undone.",
  "对话历史已删除；内容包当前树没有回滚。":
    "Conversation history deleted; the current content-package tree was not rolled back.",
  正在预览未保存的文件草稿: "Previewing the unsaved file draft",
  正在预览已保存的当前树: "Previewing the saved current tree",
  "{count} 份文件": "{count} files",
  "当前内容包还没有文件。": "This content package has no files yet.",
  新建第一份文件: "Create the first file",
  编辑这份文件: "Edit this file",
  "二进制资源不在文本预览中展开。":
    "Binary resources are not expanded in the text preview.",
  可以从一句故事点子开始: "You can start with a one-sentence story idea",
  "成功的工具改动直接写入内容包当前树；需要核对或手动修改时，从右侧打开文件。":
    "Successful tool changes write directly to the current content-package tree. Open files on the right to inspect or edit them manually.",
  "查看工具步骤文本（未进入最终回复）":
    "View tool-step text (not included in the final reply)",
  正在接收调用详情: "Receiving call details",
  "请先保存文件编辑，再继续 AI 设定完善。":
    "Save the file edits before continuing setting improvement.",
  工具: "Tools",
  预算: "Budget",
  查看逻辑消息正文: "View logical message bodies",
  查看材料覆盖与预算: "View material coverage and budget",
  状态: "Status",
  查看真实工具定义: "View real tool definitions",
  "查看最终 Provider 请求结构": "View final Provider request structure",
  "先配置并启用模型，才能开始设定完善对话。":
    "Configure and enable a model before starting a setting-improvement conversation.",
  "请先保存或放弃文件编辑中的未保存修改。":
    "Save or discard the unsaved manual file edits first.",
  内容包记录: "Content-package record",
  设定完善对话历史: "Setting-improvement conversation history",
  "{count} 次对话": "{count} conversations",
  未命名对话: "Untitled conversation",
  回复中: "Responding",
  可继续: "Can continue",
  "{turns} 轮对话 · {tools} 次工具 · {files} 个文件":
    "{turns} turns · {tools} tools · {files} files",
  "正在恢复设定完善对话…": "Restoring the setting-improvement conversation…",
  "直接说你现在想做什么。": "Say what you want to do now.",
  "例如：先帮我梳理人物关系；或者直接把开场改成雨夜码头，并同步当前情境。":
    "For example: help me reason through the character relationships first; or change the opening to a rainy-night wharf and update the current situation too.",
  你: "You",
  AI: "AI",
  上一次操作未完成: "The previous operation did not complete",
  查看详情: "Show details",
  修改消息: "Edit message",
  "保存后会替换这条消息及之后的对话。请选择如何处理文件改动。":
    "Saving replaces this message and the later conversation. Choose how to handle file changes.",
  保留文件改动并继续: "Keep file changes and continue",
  撤回文件改动并继续: "Revert file changes and continue",
  "已封存修订的文件改动无法撤回；可以保留当前文件继续。修改稿已保留。":
    "Changes in a sealed revision cannot be reverted. Keep the current files to continue. Your draft was retained.",
  "撤回会使世界修订无效：{paths}。文件和对话未改变，修改稿已保留。":
    "Reverting would make the world revision invalid: {paths}. Files and conversation are unchanged, and your draft was retained.",
  "以下文件后来发生变化，无法撤回：{paths}。文件和对话未改变，修改稿已保留。":
    "These files changed later and cannot be reverted: {paths}. Files and conversation are unchanged, and your draft is preserved.",
  "撤回会使内容包无效：{paths}。文件和对话未改变，修改稿已保留。":
    "Reverting would make the content package invalid: {paths}. Files and conversation are unchanged, and your draft is preserved.",
  "旧会话的文件改动无法可靠关联到这条消息，不能自动撤回：{paths}。文件和对话未改变，修改稿已保留。":
    "Older file changes cannot be reliably attributed to this message and cannot be reverted automatically: {paths}. Files and conversation are unchanged, and your draft is preserved.",
  "完整对话和已经结算的当前树改动都已保留。":
    "The complete conversation and settled current-tree changes have been preserved.",
  "回车换行，点击发送按钮发送":
    "Enter inserts a new line. Tap the send button to send.",
  "Enter 发送，Shift + Enter 换行":
    "Enter to send; Shift + Enter for a new line",
  停止回复: "Stop response",
  发送: "Send",
  "AI 正在处理…": "The model is working…",
  "正在生成另一段对话的回复。": "Generating a reply in another conversation.",
  "第 {exchange} 次模型交换 · {tools} 次工具调用 · 已接收 {chars} 字":
    "Model exchange {exchange} · {tools} tool calls · {chars} characters received",
  "第 {exchange} 次模型交换": "Model exchange {exchange}",
  "{count} 次工具调用": "{count} tool calls",
  "等待 Runtime 结果": "Waiting for Runtime result",
  "Runtime 工具结果": "Runtime tool result",
  "AI · 工具步骤文本": "AI · tool-step text",
  正在接收的正文: "Incoming visible text",
  "已 {seconds} 秒没有收到新片段，可以停止后继续对话。":
    "No new fragment for {seconds} seconds. You can stop and continue the conversation.",
  "{path} 的完整差异": "Complete diff for {path}",
  "{count} 行未变化": "{count} unchanged lines",
  删除行: "Removed line",
  新增行: "Added line",
  未变行: "Unchanged line",
  原文件行号: "Original line number",
  新文件行号: "New line number",
  改动标记: "Change marker",
  行内容: "Line content",
  原文件无对应行: "No corresponding original line",
  新文件无对应行: "No corresponding new line",
  "原文件第 {line} 行": "Original line {line}",
  "新文件第 {line} 行": "New line {line}",
  "请先保存手动编辑，再继续 AI 设定完善。":
    "Save the manual edits before continuing setting improvement.",
  "和 AI 边聊边修改 {packageName}。成功的工具改动会像游玩一样直接写入内容包当前树。":
    "Discuss and revise {packageName} with the model. Successful tool changes write directly to the content package current tree, just like play.",
  全新上下文: "New context",
  "上下文 —": "Context —",
  "上下文 {percent}%": "Context {percent}%",
  "上下文已用 {percent}%，建议下一条从全新上下文开始":
    "Context usage is {percent}%. Consider starting the next message in a fresh context.",
  "当前上下文尚无已完成的 AI 响应。":
    "There is no completed AI response in the current context yet.",
  "当前上下文没有记录模型窗口。":
    "No model context window was recorded for the current context.",
  "Provider 未报告最近一次完整响应的输入 token 数。":
    "The Provider did not report input tokens for the latest completed response.",
  "最近一次完整响应的实报输入量：{input} / {window} tokens。仅作提示，不限制发送。":
    "Reported input for the latest completed response: {input} / {window} tokens. This is informational and does not limit sending.",
  "AI 建议在此开启全新上下文": "The AI suggests starting a fresh context here",
  取消全新上下文: "Cancel fresh context",
  下一条消息使用全新上下文: "Use a fresh context for the next message",
  玩家输入前的回合提示: "Round marker before player input",
  玩家输入后的本轮提示: "Turn guide after player input",
  " + 1 条本轮提示": " + 1 turn guide",
  "与 1 条本轮提示": " and 1 turn guide",
  本轮提示: "Turn guide",
  本轮提示各行来源: "Turn guide line sources",
  本轮提示超出软上限: "Turn guide exceeds its soft limits",
  "单行建议不超过 120 字、总行数不超过 10；超出不阻止编译，但尾部正在接近前部规则的体量。":
    "Keep each line within 120 characters and the total within 10 lines. Exceeding them does not block compilation, but the suffix is approaching the size of the prefix rules.",
  "共 {count} 行": "{count} lines in total",
  "第 {index} 行超过 120 字": "Line {index} exceeds 120 characters",
  "这些 Markdown 块按顺序进入玩法预留的世界指令位置；正文仍在独立文件中编辑。每项可附一行尾部提示，或只保留尾部提示：它们在每次游玩发送追加的本轮提示中占据世界位置，只放本世界特有且最容易丢的约束。":
    "These Markdown blocks enter the world-instruction position reserved by the playstyle in order; their bodies are edited in separate files. Each entry may carry one tail line, or consist of a tail line alone: these lines take the world position in the turn guide appended on every play send. Keep them to world-specific constraints that are easily lost.",
  独立尾部行: "Standalone tail line",
  尾部提示: "Tail line",
  "尾部提示 {title}": "Tail line for {title}",
  留空则本项不进入本轮提示:
    "Leave empty to keep this entry out of the turn guide",
  加入独立尾部行: "Add standalone tail line",
  " + 1 条回合提示": " + 1 round marker",
  "成功的 AI 改动直接写入内容包。每轮记录保留当时的差异。":
    "Successful AI edits write directly to the content package. Each turn keeps a diff from the time of the edit.",
  "创建世界前请选择书名。": "Choose a title before creating the world.",
  "内容包已准备好。先选择书名，再创建世界。":
    "Your content package is ready. Choose a title, then create the world.",
  "创建世界前请保存书名草稿或保留当前书名。":
    "Save the title draft or keep the current title before creating the world.",
  处理建议书名: "Review suggested title",
  "保存修改后的书名或保留当前书名后，即可继续聊天。":
    "Save the edited title or keep the current title to continue chatting.",
  "开始后，对话、Provider 返回内容和已生效差异会保留在这里。":
    "Conversations, Provider-returned content, and effective diffs remain here after you begin.",
  当前所选: "Selected",
  最近: "Latest",
  下一条消息将开启全新上下文: "The next message starts a fresh context",
  "新对话会从内容包当前树重新编译；原有对话仍保留在历史中。":
    "The new conversation compiles again from the content package current tree; existing conversations remain in history.",
  正在继续历史对话: "Continuing a past conversation",
  "下一条消息会追加到这段历史的原 Provider 上下文；写入仍以此刻的内容包当前树为准。":
    "The next message appends to this conversation's original Provider context; writes still target the current content package tree.",
  "完整对话和已经结算的当前树改动都已保留，可以直接继续说。":
    "The complete conversation and every settled current-tree change were retained. You can continue directly.",
  "已暂停：模型调用次数达到单条消息上限":
    "Paused: this message reached its model-call limit",
  "已完成的改动都已保存。可以让 AI 从这里接着做，也可以先查看改动或直接发新消息。":
    "Every completed change was saved. Let the AI pick up from here, review the changes first, or send a new message.",
  继续: "Continue",
  已暂停: "Paused",
  "用全新上下文给 AI 发消息": "Message the model in a fresh context",
  继续这段对话: "Continue this conversation",
  "可以讨论、要求它检查某份设定，也可以直接让它修改内容包。":
    "You can discuss, ask it to inspect part of the setting, or tell it to edit the content package directly.",
  "当时生效 · {count} 个文件": "Effective at the time · {count} files",
  当时已生效差异: "Changes applied at the time",
  本轮已改文件: "Files changed this turn",
  历史改动: "Past change",
  "正在回滚…": "Rolling back…",
  回滚这个文件: "Roll back this file",
  当前文件已是修改前版本: "This file is already at its pre-edit version",
  "已回滚这个文件；对话历史仍然保留。":
    "This file was rolled back; conversation history remains.",
  "当前文件已是修改前版本。": "This file is already at its pre-edit version.",
  "Runtime 已确认回滚结果，但重新读取内容包失败：{message}":
    "Runtime confirmed the rollback result, but reloading the content package failed: {message}",
  "迁移前的隔离草稿记录（仅回顾）":
    "Pre-migration isolated draft record (history only)",
  迁移前已应用的差异: "Changes applied before migration",
  "迁移前草稿差异（未生效）": "Pre-migration draft changes (not applied)",
  "迁移前草稿差异（结果未知）": "Pre-migration draft changes (outcome unknown)",
  "这份旧草稿在迁移前已经应用。":
    "This legacy draft was applied before migration.",
  "这份旧草稿在迁移前已经放弃。":
    "This legacy draft was discarded before migration.",
  "这份旧草稿没有自动应用；当前树保持迁移时的真实状态。":
    "This legacy draft was not auto-applied; the current tree retains its actual state at migration.",
  "旧应用收据的结果无法确认；迁移没有改写当前树。":
    "The old Apply receipt outcome cannot be proven; migration did not modify the current tree.",
};

Object.assign(englishMessages, settingImprovementEnglishMessages);

const worldFrameEnglishMessages: Record<string, string> = {
  可视化编排: "Visual arrangement",
  世界提示框架: "World prompt frame",
  "安排世界专属指令与确定性材料位置；这里不保存人物、地点或当前事实。":
    "Arrange world-specific instructions and deterministic material locations. Characters, places, and current facts are not stored here.",
  世界提示框架草稿状态: "World prompt-frame draft status",
  "V1 格式": "V1 format",
  格式待修复: "Format needs repair",
  可视化已同步: "Visual editor synchronized",
  "仅可编辑 YAML": "YAML editing only",
  "当前 YAML 暂时无法可视化": "Current YAML cannot be visualized yet",
  "修复源码后可切回表单。": "Repair the source, then switch back to the form.",
  编译角色与排序: "Compilation roles and ordering",
  "Markdown 提示块按列表顺序进入世界指令位置。在独立文件中编辑正文。":
    "Markdown prompt blocks enter the world-instruction position in list order. Edit their text in the individual files.",
  "Runtime 按列表顺序读取精确选定的材料。":
    "Runtime reads the selected materials in list order.",
  "上移或下移条目可更改注入顺序。尾部提示按指令列表顺序进入本轮提示。":
    "Move an entry up or down to change its position in the compiled prompt. Tail lines enter the turn guide in instruction-list order.",
  "建议体积（UTF-8 字节，可留空）": "Advisory size (UTF-8 bytes, optional)",
  "建议体积 · {bytes} 字节": "Advisory size · {bytes} bytes",
  设置建议体积: "Set advisory size",
  "format 不是当前世界框架版本":
    "format is not the current world-frame version",
  "Runtime 只接受 {format}。": "Runtime accepts only {format}.",
  "修复为 V1 格式": "Repair as V1 format",
  当前场景与常驻视图: "Current scene and pinned views",
  当前情境绑定: "Current-situation binding",
  未解析: "Unresolved",
  已解析: "Resolved",
  当前场景文档将从这里读取: "Reads the active scene document from here",
  "常驻视图在 control/player-views.yaml 中配置。":
    "Pinned views are configured in control/player-views.yaml.",
  当前情境文档: "Current-situation document",
  选择一份世界文档: "Choose a world document",
  "（当前未解析）": "(currently unresolved)",
  提示块顺序: "Prompt-block order",
  "提示块：{count} 个": "Prompt blocks: {count}",
  "这些 Markdown 块按顺序进入玩法预留的世界指令位置；正文仍在独立文件中编辑。":
    "These Markdown blocks enter the playstyle's world-instruction position in order. Their bodies remain editable in separate files.",
  世界指令顺序: "World-instruction order",
  引用的文件不存在: "Referenced file does not exist",
  调整顺序: "Reorder",
  移除: "Remove",
  "尚未加入世界提示块。": "No world prompt blocks have been added.",
  "要加入的 Markdown 块": "Markdown block to add",
  没有可加入的未引用块: "No unreferenced blocks are available",
  加入指令顺序: "Add to instruction order",
  上下文材料顺序: "Context-material order",
  "插槽：{count} 个": "Slots: {count}",
  必需插槽还未成对: "Required slots are not paired yet",
  当前情境: "Current situation",
  "当前情境插槽 {current} 个，附加材料插槽 {additional} 个。":
    "Required slots: current situation ({current}), additional materials ({additional}).",
  补上当前情境: "Add current situation",
  补上附加材料: "Add additional material",
  新增材料类型: "Add material type",
  新增材料插槽: "Add material slot",
  调整注入顺序: "Change injection order",
  展开直接引用: "Include direct references",
  "展开直接引用 {index}": "Include direct references {index}",
  "同时提供所选 YAML 正文中直接引用的文档，不继续展开。":
    "Also include documents directly referenced by the selected YAML content, without following further references.",
  "YAML 路径": "YAML path",
  "Markdown 标题路径": "Markdown heading path",
  "选择 YAML 节点（插槽 {index}）": "Choose YAML node (slot {index})",
  "选择 Markdown 标题（插槽 {index}）":
    "Choose Markdown heading (slot {index})",
  先选择来源文件: "Choose the source file first",
  选择一个节点: "Choose a node",
  "YAML 正文根节点": "YAML body root",
  当前路径不可用: "Current path unavailable",
  "当前路径无法解析或不唯一。请选择其他节点，或手动修正路径。":
    "The current path could not be resolved or is ambiguous. Choose another node or edit the path manually.",
  "高级：手动填写节点路径": "Advanced: enter the node path manually",
  每行填写一个标题层级: "Enter one heading level per line",
  "选择实际 YAML 文件": "Choose an actual YAML file",
  "历史消息句柄（插槽 {index}）": "History-message handle (slot {index})",
  选择实际文档文件: "Choose an actual document file",
  "只列出当前草稿中可读取的世界文档。":
    "Only readable world documents in the current draft are listed.",
  选择实际世界目录: "Choose an actual world directory",
  "（当前没有可关联文档）": "(no documents can be associated)",
  份文档: "documents",
  "只列出当前草稿中含可识别文档的目录。":
    "Only directories containing recognizable documents in the current draft are listed.",
  "实际关联 state/{directory}/。": "Associated with state/{directory}/.",
  "先选择来源 YAML 文件": "Choose the source YAML file first",
  "当前手动路径：": "Current manual path:",
  "（未解析）": "(unresolved)",
  列表: "List",
  对象: "Object",
  " 个 $ref": " $ref value(s)",
  "当前无 $ref": "No $ref values",
  "选择 YAML 文件后，这里会解析其中可持久定位的对象和列表。":
    "After choosing a YAML file, persistently addressable objects and lists are resolved here.",
  " 已解析 ": " Resolved ",
  " 个可选节点，其中 ": " selectable nodes, of which ",
  " 个当前包含 $ref。": " currently contain $ref.",
  "高级：手动填写字段路径": "Advanced: enter field path manually",
  "每行一个层级；留空表示文档根":
    "One level per line; blank means document root",
  缺失时阻止请求: "Block request when missing",
  "关闭后，目标暂时不存在时会明确略过。":
    "When disabled, a temporarily missing target is explicitly skipped.",
  "{name} 需要是可视化编辑器支持的列表。":
    "{name} needs a list supported by the visual editor.",
  "可在高级 YAML 中修复，或明确重置为空列表后重新编排。":
    "Repair it in advanced YAML, or explicitly reset it to an empty list and arrange it again.",
  "重置 {name}": "Reset {name}",
  "frame.yaml 顶层必须是 YAML map。":
    "The top level of frame.yaml must be a YAML map.",
  "YAML 无法解析。": "YAML could not be parsed.",
  "整份 YAML": "Whole YAML document",
  "先在 {root}/ 的子目录中创建带 $document 技术头的文档。":
    "Create a document with a $document technical header in a {root}/ subdirectory first.",
  "先创建一份带 $document 技术头的 YAML 世界文档。":
    "Create a YAML world document with a $document technical header first.",
  "先创建一份带 $document 技术头的世界文档。":
    "Create a world document with a $document technical header first.",
  "从上方绑定读取紧接着的叙事不能忘记的短期局面。":
    "Read the short-term situation that immediately following narrative must not forget from the binding above.",
  附加材料: "Additional materials",
  "展开当前端点为全新上下文保存的完整精确材料清单。":
    "Expand the complete exact material list saved at the current endpoint for a new context.",
  整份文档: "Whole document",
  "精确加入一份世界文档。": "Include one world document exactly.",
  文档局部节点: "Document node",
  "精确加入 YAML 路径或 Markdown 标题子树。":
    "Include a YAML path or Markdown heading subtree exactly.",
  有界目录: "Bounded catalog",
  "列出一级目录中的标题、简介和短引用，不展开正文。":
    "List titles, summaries, and short references in one directory level without expanding bodies.",
  显式引用目标: "Explicit reference targets",
  "读取 YAML 节点中的 $ref，并加入一层目标文档。":
    "Read a $ref from a YAML node and include one level of target documents.",
  最近叙事: "Recent narrative",
  "带上最近几条已提交玩家／主持原文；没有此前叙事时会明确标为空，调用链据此延续未写入文档的细节。":
    "Include recent committed player and host messages. With no earlier narrative, the slot is explicitly empty so the call chain can continue details not written into documents.",
  精确历史消息: "Exact history message",
  "按 Runtime 句柄加入一条已提交叙事。":
    "Include one committed narrative message by Runtime handle.",
  未知插槽: "Unknown slot",
  "当前可视化编辑器不识别此类型；可移动、移除或在 YAML 中修复。":
    "The visual editor does not recognize this type. Move or remove it, or repair it in YAML.",
};

Object.assign(englishMessages, worldFrameEnglishMessages);

const worldPageEnglishMessages: Record<string, string> = {
  衣着: "Clothing",
  "正在从当前世界重新拼接上下文…": "Rebuilding context from the current world…",
  "正在把玩家输入追加到现有上下文…":
    "Appending player input to the existing context…",
  "正在用当前连接重试上次未完成的步骤…":
    "Retrying the previous incomplete step with the current connection…",
  "正在沿现有上下文继续生成…": "Continuing from the existing context…",
  "正在取消模型生成…": "Cancelling model generation…",
  "模型生成已取消。": "Model generation cancelled.",
  生成已取消: "Generation cancelled",
  "本轮生成已停止；已提交的玩家原文保留，未完成的模型输出不会进入故事。":
    "This generation was stopped. The committed player message is preserved, and incomplete model output will not enter the story.",
  "模型调用已经结束，正在刷新结果…":
    "The model call has already ended; refreshing the result…",
  模型调用失败: "Model call failed",
  "调用链处理失败；旧请求不能重发，请使用全新上下文。":
    "Call-chain processing failed. The old request cannot be resent; start a new context.",
  "AI 已沿现有上下文继续生成，没有追加玩家指令。":
    "The model continued from the existing context without appending a player instruction.",
  "调用链已返回；模型完成的叙事和世界变化已经分别提交。":
    "The call chain returned. Completed narrative and world changes were committed separately.",
  "暂时无法同步有效模型配置，请重新加载。":
    "Cannot synchronize the effective model configuration. Reload to try again.",
  "正在同步有效模型配置，请稍候。":
    "Synchronizing the effective model configuration. Please wait.",
  "请先应用或放弃高级控制修改，再进入世界修订。":
    "Apply or discard the advanced control edits before opening world revision.",
  "有一份未应用的控制候选。恢复后需重新预览。":
    "There is an unapplied control candidate. Preview it again after restoring it.",
  "旧控制候选的基准已变化或未知，只能核对内容后基于当前控制重新编辑。":
    "The saved candidate has a changed or unknown base. Review it and edit from the current control instead.",
  查看旧控制候选: "Inspect the saved control candidate",
  恢复控制候选: "Restore control candidate",
  放弃控制候选: "Discard control candidate",
  "控制文件基准已变化。你的修改仍在，请核对当前控制后重新编辑。":
    "The control base has changed. Your edits are still here. Review current control before editing again.",
  "预览所用的内容已变化，请重新预览。":
    "Preview inputs changed. Preview them again.",
  "这份控制草稿已被其他操作替换或移除。你的修改仍在，请重新预览。":
    "The control draft was replaced or removed. Your edits are still here. Preview them again.",
  "世界控制修改已预览，可以一次性应用。":
    "World-control changes have been previewed and can now be applied together.",
  "世界控制已整批应用。": "World control was applied as a whole.",
  "修改后的玩家提交不能为空。": "The edited player message cannot be empty.",
  "正在当前世界中保存修改，并舍弃这条消息之后的当前时间线…":
    "Saving the edit in the current world and leaving the later current timeline behind…",
  "修改已保存。配置模型后，将输入框留空，在「{menu}」中选择「{action}」即可继续生成。":
    "Your edit was saved. After configuring a model, leave the input empty and choose “{action}” under “{menu}” to continue generating.",
  "修改已保存，正在从修改稿继续生成…":
    "Edit saved; continuing from the edited message…",
  "修改已保存，正在从全新上下文继续生成…":
    "Edit saved; continuing from a fresh context…",
  "修改已保存；模型请求中断，可以重新发送已保存的请求。":
    "The edit was saved, but the model request was interrupted. You can resend the saved request.",
  "修改已保存，可以续写中断的回复。":
    "Edit saved. Continue the interrupted response.",
  "原对话无法继续，已开启新对话。{message}":
    "The original conversation was unavailable, so a new one was opened.{message}",
  "修改已保存，但模型请求失败。":
    "Your edit was saved. The model request failed.",
  "修改已保存在当前世界，并已从修改稿继续。":
    "The edit was saved in the current world and play continued from it.",
  "修改已保存在当前世界，并已用新对话继续。":
    "Your edit was saved in the current world and play continued in a new conversation.",
  "世界名称已保存。": "World name saved.",
  "← 返回工作区": "← Back to workspace",
  "正在打开世界…": "Opening world…",
  "正在同步世界…": "Synchronizing world…",
  工作区: "Workspace",
  正在游玩的世界: "World in play",
  世界概况: "World overview",
  条已提交消息: "committed messages",
  条已加载叙事: "loaded narrative messages",
  模型调用中: "Model call in progress",
  调用链已中断: "Call chain interrupted",
  世界已保存: "World saved",
  世界页面: "World page",
  游玩: "Play",
  当前文档: "Current documents",
  已提交叙事: "Committed narrative",
  世界管理: "World management",
  导出故事: "Export story",
  "导出 Markdown": "Export Markdown",
  导出纯文本: "Export plain text",
  "故事已导出。": "Story exported.",
  "下载当前时间线的开场白、玩家原文与主持正文。":
    "Download the opening, player inputs and narration on the current timeline.",
  世界游玩: "World play",
  本次模型调用进度: "Current model-call progress",
  "正在建立调用…": "Establishing the model call…",
  "已运行 {seconds} 秒": "Running for {seconds} seconds",
  尚未收到模型数据: "No model data received yet",
  刚刚收到新数据: "New data received just now",
  "{seconds} 秒没有新数据": "No new data for {seconds} seconds",
  返回推理: "Returned reasoning",
  工具参数: "Tool arguments",
  正文: "Text",
  工具调用: "Tool calls",
  "Provider 派发": "Provider dispatches",
  "{count} 字": "{count} characters",
  "Provider 尚未返回可区分的增量；这可能是排队、模型内部思考或网络等待。":
    "The Provider has not returned a distinguishable delta yet; it may be queued, thinking internally, or waiting on the network.",
  "已有 {seconds} 秒没有收到任何新数据，模型调用可能已经卡住；你可以继续等待或取消。":
    "No new data has arrived for {seconds} seconds. The model call may be stuck; you can keep waiting or cancel it.",
  "正在准备模型请求…": "Preparing the model request…",
  "{count} 个后置请求未完成": "{count} follow-up requests did not complete",
  "服务商建议等待 {seconds} 秒后再试。":
    "The Provider recommends waiting {seconds} seconds before trying again.",
  服务商暂时限流: "Provider temporarily rate limited the request",
  连接建立超时: "Connection timed out before dispatch",
  "自动重试 {retry}/{limit}": "Automatic retry {retry}/{limit}",
  "等待约 {seconds} 秒": "Wait about {seconds} seconds",
  "等待中，可停止": "Waiting; you can stop",
  "正在等待自动重试…": "Waiting to retry automatically…",
  "正在等待模型响应…": "Waiting for the model response…",
  "思考中（正在接收 Provider 返回推理）":
    "Reasoning (receiving Provider-returned reasoning)",
  "正在输出正文…": "Streaming response text…",
  "正在处理工具调用…": "Processing tool calls…",
  "正在生成界面产物…": "Generating interface artifacts…",
  "正在取消…": "Cancelling…",
  取消生成: "Cancel generation",
  故事: "Story",
  模型响应中: "Model responding",
  调用链记录: "Call-chain record",
  "正在加载…": "Loading…",
  加载更早的故事: "Load earlier story",
  加载更早的已提交叙事: "Load earlier committed narrative",
  全新上下文从这里开始: "A new context begins here",
  故事还没有开始: "The story has not started",
  "写下你的第一个行动。": "Write your first action.",
  "你可以先写下行动。配置模型连接后，再由你发送。":
    "Write your action here. Once you connect a model, you can send it.",
  "可以先创建世界并阅读开场，发送行动时再配置模型连接。":
    "You can create the world and read its opening now. Connect a model when you’re ready to send an action.",
  返回世界: "Back to world",
  配置模型: "Configure model",
  你的行动: "Your action",
  "描述你的行动；也可以留空并追加，让 AI 沿现有上下文续写…":
    "Describe your action, or leave it blank and append to let the model continue from existing context…",
  "Ctrl / ⌘ + Enter 追加；没有上下文时自动全新开始":
    "Ctrl / ⌘ + Enter appends; without context it starts a new one",
  "正在开始…": "Starting…",
  "正在追加…": "Appending…",
  追加上下文: "Append context",
  当前情景: "Current situation",
  "这个世界还没有配置常驻玩家视图。":
    "This world has no persistent player view configured.",
  "你仍然可以正常游玩；未显示不代表秘密。":
    "You can still play normally; not being shown does not make something secret.",
  项视图诊断: "view diagnostics",
  份世界状态文件: "world-state files",
  "当前世界没有状态文档。": "The current world has no state documents.",
  "这里只显示已经进入世界权威的玩家与主持原文。":
    "Only original player and host messages committed into world authority appear here.",
  "尚无已提交叙事。": "No committed narrative yet.",
  "这些操作位于故事之外；它们不会被普通游玩 AI 擅自执行。":
    "These actions happen outside the story and cannot be performed unprompted by the regular play model.",
  "这是工作区和世界页显示的名字；修改它不会改动故事、状态或历史。":
    "This name appears in the workspace and world page. Changing it does not alter story, state, or history.",
  世界显示名称: "World display name",
  保存名称: "Save name",
  从此刻创建分叉: "Fork from this point",
  "复制当前状态和截至此刻的已提交叙事，得到一个完全独立的新世界。":
    "Copy current state and committed narrative through this point into a completely independent world.",
  "正在创建…": "Creating…",
  创建分叉: "Create fork",
  玩家消息操作: "Player message actions",
  主持消息操作: "Narrator message actions",
  重新生成: "Regenerate",
  只重写这段正文: "Rewrite just this reply",
  "保留本轮已生效的结果和状态变化。":
    "Keep the results and world changes already made this turn.",
  从这里重推: "Replay from here",
  "撤回这次推演及之后的剧情和世界变化。":
    "Undo this generation and all later story and world changes.",
  "保留这次推演开始前的故事和世界状态。撤回这次推演及之后的剧情与世界变化，重新推演一次；结果可能不同，之后的剧情不会自动重演。":
    "Keep the story and world state from before this generation. Undo this generation and all later story and world changes, then generate once. Results may differ; later story will not be replayed automatically.",
  "目标正文：{excerpt}": "Target reply: {excerpt}",
  选择如何重推: "Choose how to replay",
  原样重推玩家行动: "Replay the original player action",
  原样重推续写: "Replay the original continuation",
  "沿用原来的本轮临时要求：{note}":
    "Keep the original one-turn request: {note}",
  修改原玩家行动: "Edit the original player action",
  "正在读取原玩家行动…": "Reading the original player action…",
  "无法读取原玩家行动。": "Could not read the original player action.",
  重试读取: "Retry reading",
  插入玩家行动: "Insert a player action",
  玩家行动: "Player action",
  "仅使用此次明确填写的临时要求，留空则不附加。":
    "Only use the one-turn request entered here. Leave blank to omit it.",
  "当前无法重推，请确认世界空闲并已配置模型。":
    "Replay is unavailable. Make sure the world is idle and a model is configured.",
  确认重推: "Confirm replay",
  "正在重推…": "Replaying…",
  "已重推；原剧情及后续进展已离开当前时间线。":
    "Replayed; the original story and later progress are no longer on the current timeline.",
  "时间线已回退，新的推演尚未开始。可以重试，或放弃待生成后提交新行动或继续故事。":
    "The timeline has been rewound, but the new generation has not started. Retry, or abandon it and submit a new action or continue the story.",
  放弃待生成: "Abandon pending generation",
  "已放弃待生成，可开始新的推演。":
    "Pending generation abandoned. You can start a new generation.",
  "正在重新生成叙事…": "Regenerating narrative…",
  "已重新生成叙事。": "Narrative regenerated.",
  "叙事生成中断；可以重新发送已保存的请求。":
    "Narrative generation was interrupted; you can retry the saved request.",
  "可以使用当前选中的兼容连接，从本地最后已结算的步骤重新发送，不会重复提交玩家原文。":
    "Retry from the last locally settled step using the currently selected compatible connection, without submitting the player message again.",
  "模型请求已发出，但结果未知。请查看技术详情。":
    "The model request was sent, but its outcome is unknown. View the technical details.",
  "模型回复达到输出上限，尚未完成。可以在模型配置中调高最大输出 Token。推理也可能占用输出额度。":
    "The response reached its output limit before completion. You can increase the maximum output tokens in model settings. Reasoning may also use output tokens.",
  世界控制: "World control",
  "编辑主持框架和玩家视图。草稿必须先通过真实提示词预览，再整批应用。":
    "Edit the host frame and player views. The draft must pass a real Prompt Preview before it can be applied as a whole.",
  有尚未应用的修改: "Unapplied changes",
  当前已应用控制: "Current control applied",
  "模型调用尚未返回；完成或中断后才能应用新控制。":
    "The model call has not returned. New control can be applied after it completes or is interrupted.",
  选择控制文件: "Choose control file",
  "正在读取世界控制文件…": "Loading world-control files…",
  "正在读取当前世界文档…": "Loading current world documents…",
  "世界的判定工具在创建后固定。":
    "Resolution tools are fixed when the world is created.",
  "请输入有效的控制文件路径。": "Enter a valid control file path.",
  "路径与现有控制文件冲突。":
    "The path conflicts with an existing control file.",
  世界控制文件: "World-control files",
  "正在预览…": "Previewing…",
  预览世界控制: "Preview world control",
  "正在应用…": "Applying…",
  整批应用世界控制: "Apply all world-control changes",
  查看真实提示词预览结果: "View real Prompt Preview result",
  运行详情: "Runtime details",
  "用于排查本地恢复问题，不参与普通游玩。":
    "Used to diagnose local recovery issues; not part of normal play.",
  当前端点: "Current endpoint",
  "世界 ID": "World ID",
  "查看 Runtime 原始诊断": "View raw Runtime diagnostics",
  主持: "Host",
  未结算: "Unsettled",
  模型调用链: "Model call chain",
  本上下文已提交的世界变化: "World changes committed in this context",
  没有文档变化: "No document changes",
  新建: "Create",
  更新: "Update",
  新增: "Add",
  玩家: "Player",
  修改: "Edit",
  修改后的行动: "Edited action",
  修改后如何继续: "How to continue after editing",
  自动选择: "Choose automatically",
  "优先接着原对话；无法续传时开启新对话。":
    "Continue the original conversation when possible, or start a new one.",
  "这次修改需要开启新对话。请先配置模型，再保存修改。":
    "This edit needs a new conversation. Configure a model before saving the edit.",
  "保存修改会永久删除这条原消息及之后的故事、模型对话和产物，并撤销从这条消息起的世界改动。此前的历史会保留。":
    "Saving permanently deletes the original message and all later story, model conversation, and artifacts. It rolls back world changes from that message onward. Earlier history is kept.",
  接着原对话继续: "Continue existing session",
  "保留修改点以前的模型对话和原生续传。":
    "Keep model messages and provider-native continuation before the edit.",
  用新对话继续: "Continue in a new conversation",
  "修改稿会成为新对话的第一条玩家消息。":
    "The edited message becomes the first player message in a new conversation.",
  保存修改并继续: "Save edit and continue",
  保存修改并用新对话继续: "Save edit and continue in a new conversation",
  "AI 响应": "Model response",
  模型工具步骤: "Model tool step",
  空模型响应: "Empty model response",
  "查看工具步骤文本（未进入故事）":
    "View tool-step text (not part of the story)",
  "（本次响应只调用了工具）": "(This response only called tools)",
  "待定输出；响应完成前不会进入故事":
    "Pending output; it does not enter the story before the response completes",
  "· 第": "· dispatch",
  次派发: "",
  模型思维链: "Model reasoning",
  "Provider 返回推理（不等同隐藏思维链）":
    "Provider-returned reasoning (not hidden chain of thought)",
  默认折叠: "Collapsed by default",
  "正在接收模型输出…": "Receiving model output…",
  "（本次响应没有文本）": "(This response has no text)",
  查看模型诊断详情: "View model diagnostic details",
  响应完成后可查看模型诊断详情:
    "Model diagnostic details are available after the response completes",
  正在接收的工具调用片段: "Incoming tool-call fragments",
  "Provider usage：输入": "Provider usage: input",
  "· 输出": "· output",
  调用: "Call",
  "复用同 ID 结果": "Reused result with same ID",
  返回: "Result",
  成功: "Success",
  "拒绝／失败": "Rejected / failed",
  "后置请求 · {name}": "Follow-up request · {name}",
  "请求编码：已收到完整响应": "Request encoding: complete response received",
  "请求编码：派发后取消": "Request encoding: cancelled after dispatch",
  "请求编码：已尝试派发，响应未确认":
    "Request encoding: dispatch attempted; response unconfirmed",
  "请求编码不可用（未提供或已超出保留窗口）":
    "Request encoding unavailable (not provided or retention window expired)",
  未完成: "Incomplete",
  调用链中断: "Call chain interrupted",
  等待玩家追加: "Waiting for player append",
  上下文已结束: "Context ended",
  接收中: "Receiving",
  中断片段: "Interrupted fragment",
  "回复在这里中断。": "The reply stopped here.",
  采用这段正文: "Use this text",
  玩家已采用正文: "Text accepted by the player",
  "将上面的文字保存为本轮故事，可以直接发下一步行动。":
    "Save this text as the reply for this turn and move on to your next action.",
  "已采用这段正文。": "This text was saved to the story.",
  已完成: "Complete",
  "[参数无法序列化]": "[Arguments could not be serialized]",
  "当前没有可显示项目。": "There are no items to display.",
  "[无法显示]": "[Unable to display]",
  "扩展内容读取失败：{reason}": "Failed to read extension content: {reason}",
  重试: "Retry",
};

Object.assign(englishMessages, worldPageEnglishMessages);

const playWorkspaceEnglishMessages: Record<string, string> = {
  显示技术信息: "Show technical information",
  检查点: "Checkpoint",
  "AI 响应诊断": "Model response diagnostics",
  "AI 如何读取": "How the model reads",
  "AI 读取记录与发送预览": "AI read records and send preview",
  "AI 读取": "Model reads",
  "Ctrl / ⌘ + S 预览整笔修订": "Ctrl / ⌘ + S previews the complete revision",
  "{count} 项记录": "{count} records",
  下次发送的预览未列出这份文档:
    "This document is absent from the next send preview",
  列在下次发送的预览材料中: "Listed in the next send preview materials",
  下一次全新上下文: "Next fresh context",
  下一次行动将开启新对话: "The next action will start a new conversation",
  不完整: "Incomplete",
  世界与状态: "World and status",
  世界侧栏: "World side panel",
  "世界修订已提交。现有追加上下文已过期，下一次行动会自动使用全新上下文。":
    "The world revision was committed. The existing append context is now stale, so the next action will automatically use a fresh context.",
  "世界已在当前上下文之外更新；下一次行动会从新上下文开始。":
    "The world changed outside the current context. The next action will start from a fresh context.",
  世界阅读工具: "World reading tools",
  更多世界工具: "More world tools",
  从全新上下文发送行动: "Send action from a fresh context",
  从当前世界重新编译材料: "Recompile materials from the current world",
  从这里开新分支: "Branch from here",
  "用新对话继续（保留故事进度）":
    "Continue in a new chat (keep story progress)",
  "选择新对话（保留故事进度）": "Choose a new chat (keep story progress)",
  "当前模型协议与此对话不同。切回兼容连接即可继续，或开启新对话并保留已保存的创作工作。":
    "The selected model protocol differs from this conversation. Switch back to a compatible connection to continue, or start a new chat and keep your saved work.",
  "选择新对话（保留已保存的创作工作）": "Choose a new chat (keep saved work)",
  "当前协议要求所有 System 提示排在第一条 User 或 Assistant 提示之前。":
    "The current protocol requires every System prompt to come before the first User or Assistant prompt.",
  查看玩法: "View playstyle",
  "此诊断没有记录本次请求的玩法。":
    "The diagnostic did not record which playstyle produced the request.",
  "依据冻结 bootstrap 与已提交工具读取记录；不会把“世界里有这份文档”误写成“AI 已读”。":
    "Based on the frozen bootstrap and committed tool-read records. A document existing in the world is never presented as proof that the model read it.",
  保留这条调用链已经看到的内容: "Keep what this call chain has already seen",
  修订: "Revise",
  修订工作台: "Revision workbench",
  修订当前世界: "Revise current world",
  "修订草稿已放弃，世界端点没有推进。":
    "The revision draft was discarded; the world endpoint did not advance.",
  "修订草稿已预览；应用前当前世界没有变化。":
    "The revision draft was previewed; the current world remains unchanged until it is applied.",
  全文: "Full document",
  全文片段: "Document fragment",
  全文编辑: "Full-source editing",
  "全部 {count} 份文档": "All {count} documents",
  关闭: "Close",
  "冻结 bootstrap 的真实 coverage": "Real frozen-bootstrap coverage",
  "创建一个拥有独立状态与时间线的新世界。":
    "Create a new world with independent state and timeline.",
  "只修订已有世界文档；临时出现的地点不需要先建立档案。":
    "Revise existing world documents only. Transient locations do not need to be documented first.",
  "只改变从现在起成立的事实；旧叙事保持原样。":
    "Change facts from this point forward; earlier narrative stays unchanged.",
  "只改变工作区显示名称，不改变故事与状态。":
    "Change only the workspace display name, not the story or state.",
  可核验依据: "Verifiable evidence",
  字号: "Font size",
  字间距: "Letter spacing",
  完整: "Complete",
  "完整差异 · 真实 Prompt Preview · 一笔 Authority 修订":
    "Complete diff · real Prompt Preview · one Authority revision",
  展开完整读取记录: "Open the complete read record",
  "已修改 · 未预览": "Modified · not previewed",
  应用前确认修改: "Review before applying",
  建立后追加不重新注入世界材料:
    "Appending after creation does not reinject world materials",
  当前世界: "Current world",
  "当前世界已推进；这条追加上下文不能再继续。":
    "The current world has advanced; this append context can no longer continue.",
  当前世界文档: "Current world documents",
  当前冻结上下文: "Current frozen context",
  暂无当前对话记录: "No current conversation record",
  恢复默认: "Restore defaults",
  "找到 {visible} / {total} 份": "Found {visible} / {total}",
  按需读取: "On-demand reads",
  排版密度: "Layout density",
  "接下来，你要做什么？": "What do you do next?",
  本轮临时要求: "One-turn request",
  编辑本轮: "Edit this turn",
  立即发送: "Send now",
  在此收尾: "Wrap up here",
  "只填入本轮临时要求，供下次发送行动或继续故事时使用。点击不会发送。":
    "Fills in the one-turn request for your next action or story continuation. Nothing is sent yet.",
  "这段就在这里收尾，保存后续需要的信息，并登记检查点。":
    "Wrap up this part here, save what is needed for later, and register a checkpoint.",
  本轮: "This turn",
  本轮临时要求内容: "One-turn request text",
  清空并收起本轮临时要求: "Clear and close the one-turn request",
  "只对这一轮生效，不进入故事":
    "Applies to this turn only; it does not enter the story",
  "超过 120 字；仍会发送，但请尽量简短。":
    "Over 120 characters; it will still be sent, but keep it short.",
  "世界控制修改需先预览，再一次性应用。":
    "Preview world-control changes before applying them together.",
  收起世界栏: "Close world panel",
  收起侧栏: "Close side panel",
  收起状态栏: "Close status panel",
  全部展开: "Expand all",
  "{count} 项": "{count} items",
  放弃本地修改: "Discard local changes",
  故事之外: "Outside the story",
  故事时间线: "Story timeline",
  "文件树、搜索与全文编辑一致；这里会追加一笔世界修订，不会反向修改来源内容包。":
    "The file tree, search, and full-source editor are shared. This creates a world revision and does not modify the source content package.",
  无本地修改: "No local changes",
  暂无摘要: "No summary",
  "暂时无法加载 AI 读取记录。": "Could not load the AI read records.",
  暂无记录: "No record yet",
  未列出: "Not listed",
  本段模型调用详情: "Model-call details for this section",
  "{count} 次模型调用": "{count} model calls",
  "{count} 次": "{count}",
  "第 {number} 次调用": "Call {number}",
  "停止原因：{reason}": "Stop reason: {reason}",
  本次上下文: "Context for this call",
  本次上下文不可用: "Context for this call is unavailable",
  仅保留部分调用记录: "Only partial call records were retained",
  仅保留部分上下文: "Only partial context was retained",
  模型推理: "Model reasoning",
  未返回: "Not returned",
  调用量详情: "Token usage details",
  未记录本次用量: "Token usage was not recorded for this call",
  本对话累计用量: "Conversation token usage",
  正在接收: "Receiving",
  已取消: "Cancelled",
  游玩主链: "Main play request",
  请求编码: "Request encoding",
  "重试第 {number} 次调用": "Retry of call {number}",
  "重试模型交换 {number}": "Retry of model exchange {number}",
  "已修改内容包 · {count} 个文件": "Content package updated · {count} files",
  "已修改修订工作树 · {count} 个文件":
    "Revision working tree updated · {count} files",
  模型步骤: "Model step",
  "{count} 个模型步骤": "{count} model steps",
  本段调用详情: "Call details",
  历史调用错误: "Historical call error",
  当时的上下文: "Context at dispatch",
  "当时的上下文 · 第 {number} 次调用": "Context at dispatch · Call {number}",
  上下文加载失败: "Could not load the context",
  "仅保留当时的提示和初始材料；无法确认完整对话边界及本轮提示。":
    "Only the saved prompt and initial materials are available; the full conversation boundary and turn suffix cannot be verified.",
  "当时的上下文不可用（旧记录缺少完整证据或记录已失效）":
    "Historical context is unavailable (complete evidence was not saved or the record is no longer valid)",
  "历史逻辑上下文；原生续传载荷已省略。记录表示尝试派发，不保证服务端已收到。":
    "Historical logical context; native continuation payloads are omitted. This records a dispatch attempt, not confirmed delivery.",
  "材料目录；正文没有因此进入上下文":
    "Material catalog only; the document body did not enter context",
  "查找人物、地点、规则…": "Search characters, locations, rules…",
  查找当前文档: "Search current documents",
  查看下一次上下文的完整文本块:
    "View complete text blocks for the next context",
  "查看下一次全新上下文的完整 Prompt Preview":
    "View the complete Prompt Preview for the next fresh context",
  查看最近一次请求保存的提示材料:
    "View the saved prompt materials for the latest request",
  查看按需读取返回的完整记录:
    "View complete records returned by on-demand reads",
  标准: "Standard",
  "标题 + 摘要": "Title + summary",
  模型未配置: "Model not configured",
  次成功记录: "successful reads",
  "正在检查 AI 读过的世界文档…": "Checking which world files the AI read…",
  正文宽度: "Text width",
  较窄: "Narrow",
  适中: "Medium",
  较宽: "Wide",
  此刻: "Now",
  最近一次请求的材料未列出这份文档:
    "This document is absent from the latest request materials",
  "这段对话的请求材料未列出这份文档，也没有成功读取记录":
    "This document is absent from the conversation’s request materials, and no successful read was recorded",
  没有匹配的文档: "No matching documents",
  "管理名称、分叉、控制文件与 Runtime 诊断。":
    "Manage the name, forks, control files, and Runtime diagnostics.",
  精确全文: "Exact full document",
  精确片段: "Exact fragment",
  精确节点: "Exact node",
  紧凑: "Compact",
  舒展: "Relaxed",
  节点: "Node",
  节点片段: "Node fragment",
  行距: "Line height",
  "请先从侧栏加载 AI 读取记录。":
    "Open Model reads in the side panel to load the read records.",
  读取失败: "Read failed",
  "读取成功 · 完整文档": "Read succeeded · complete document",
  "读取成功 · 文档片段": "Read succeeded · document fragment",
  "输入完整 UTF-8 文档内容……": "Enter complete UTF-8 document contents…",
  返回编辑: "Back to editing",
  "记录显示实际发给模型的内容和工具返回的结果，无法确认模型记住了什么或会怎么做。":
    "The records show what was sent to the model and what tools returned. They cannot tell you what the model remembers or how it will respond.",
  进入方式: "How it entered",
  "追加不会重新编译世界材料。": "Appending does not recompile world materials.",
  接着当前对话继续: "Continue current session",
  追加行动: "Append action",
  发送第一步行动: "Send first action",
  继续故事: "Continue story",
  重试本轮: "Retry this turn",
  在当前对话重试本轮: "Retry this turn in the current chat",
  "用本世界的有效连接重试，保留已保存的输入和对话。":
    "Use this world’s current connection with the saved input and conversation.",
  继续本轮: "Resume this turn",
  接着暂停的本轮生成: "Resume the paused turn",
  "沿用暂停前保存的请求。": "Use the request saved before the pause.",
  "继续本轮沿用暂停前保存的请求。":
    "Resuming this turn uses the request saved before the pause.",
  更多: "More",
  选择文档: "Choose document",
  "正文为空。": "The document body is empty.",
  原始源码: "Original source",
  "文档 ID": "Document ID",
  文档身份: "Document identity",
  "配置模型后可查看下次发送的预览。":
    "Configure a model to preview the next send.",
  阅读设置: "Reading settings",
  游玩背景: "Story background",
  背景图浓度: "Image opacity",
  阅读底色浓度: "Reading backdrop opacity",
  无背景: "No background",
  "背景列表未能载入。": "Could not load the background list.",
  "这张背景图片未能载入。": "Could not load this background image.",
  重新加载背景: "Reload background",
  阅读设置保存在本机: "Reading settings are saved locally",
  预览修订: "Preview revision",
};

Object.assign(englishMessages, playWorkspaceEnglishMessages);

const worldRevisionEnglishMessages: Record<string, string> = {
  "对话历史已删除；修订工作树中的改动没有回滚。":
    "Conversation history deleted; changes in the revision worktree were not rolled back.",
  "Runtime 已确认回滚结果，但重新读取修订工作树失败：{message}":
    "Runtime confirmed the rollback, but reloading the revision worktree failed: {message}",
  世界修订: "World revision",
  世界修订导航: "World-revision navigation",
  世界修订工具: "World-revision tools",
  世界修订对话: "World-revision conversation",
  世界修订工作树: "World-revision worktree",
  世界当前文件: "Current world files",
  世界修订文件: "World-revision files",
  世界修订文件树: "World-revision file tree",
  世界修订文件编辑: "Edit world-revision files",
  世界修订文件预览: "Preview world-revision files",
  世界修订文件视图: "World-revision file view",
  世界修订状态: "World-revision status",
  世界修订文件统计: "World-revision file counts",
  世界修订对话历史: "World-revision conversation history",
  没有未保存修改: "No unsaved changes",
  "世界修订只接受 state 下的 YAML／Markdown，以及受支持的 control 文件。":
    "World revision accepts YAML or Markdown under state, plus the supported control files.",
  世界状态: "World state",
  修订工作树: "Revision worktree",
  "手动编辑和 AI 共用一份修订": "Manual edits and the model share one revision",
  "保存到修订后还可以回滚。应用修订后，改动才会进入当前世界。":
    "You can roll back saved revision edits. Applying the revision puts the changes into this world.",
  "先配置并启用模型，才能让 AI 参与或应用世界修订；手动编辑和放弃仍然可用。":
    "Configure and enable a model to involve it in or apply the revision. Manual editing and Discard remain available.",
  "先配置并启用模型，才能让 AI 参与修订。也可以先手动编辑。":
    "Configure and enable a model to use AI for revisions. You can start with manual edits.",
  世界游玩已锁定: "World play is locked",
  世界游玩未锁定: "World play is unlocked",
  "当前累计改动 {count} 个文件。应用会提交改动，应用或放弃都会解锁游玩。":
    "This revision changes {count} file(s). Applying commits the changes. Apply or discard to unlock world play.",
  修订记录: "Revision history",
  "{count} 次修改": "{count} change(s)",
  已封存修订: "Sealed revisions",
  "{count} 次记录": "{count} record(s)",
  已应用修订: "Applied revision",
  已放弃修订: "Discarded revision",
  封存时的完整差异: "Complete diff when sealed",
  "AI 修改": "Model edit",
  回滚: "Rollback",
  这次修改的完整差异: "Complete diff for this change",
  "新对话会从当前修订工作树开始；原有对话仍保留在历史中。":
    "The new conversation starts from the current revision worktree. Earlier conversations remain in history.",
  "发送时会根据世界当前文件创建修订；原有对话仍保留在历史中。":
    "Sending starts a revision from the current world files. Earlier conversations remain in history.",
  "对话和已保存的修订改动可以继续查看。":
    "You can still review the conversation and the saved revision changes.",
  "可以继续查看历史对话和已封存修订。":
    "You can still review past conversations and sealed revisions.",
  "下一条消息会追加到原 Provider 上下文；若修订 epoch 已变化，Runtime 会要求 AI 重新读取。":
    "The next message continues the original provider context. If the revision epoch changed, Runtime requires the model to read again.",
  "正在恢复世界修订…": "Restoring the world revision…",
  "例如：先检查人物关系是否自洽；或者把当前地点改成雨夜码头，并同步控制规则。":
    "For example: check whether the relationships are coherent, or move the current location to a rainy wharf and update the control rules with it.",
  "可以讨论、要求它检查状态，也可以直接让它修改当前世界修订。":
    "Discuss the world, ask the model to inspect its state, or have it edit the active revision.",
  "删除对话“{title}”？只会删除对话记录；修订工作树中的改动不会回滚。此操作无法撤销。":
    "Delete conversation “{title}”? This deletes only the conversation record; worktree changes are not rolled back. This cannot be undone.",
  "开始后，对话、Provider 返回内容和修订差异会保留在这里。":
    "Conversations, provider responses, and revision diffs are retained here.",
  正在预览已保存的修订工作树: "Previewing the saved revision worktree",
  正在浏览当前世界的已保存文件: "Browsing the world's saved files",
  "当前修订工作树还没有文件。": "The revision worktree has no files yet.",
  "当前世界还没有文件。": "The current world has no files yet.",
  "首次编辑会锁定世界并创建修订工作树。":
    "The first edit locks the world and creates a revision worktree.",
  "从左侧新建状态或控制文件。": "Create a state or control file from the left.",
  "Ctrl / ⌘ + S 保存到修订工作树":
    "Ctrl / ⌘ + S saves to the revision worktree",
  "工作树：": "Worktree:",
  修订工作树已保存: "Revision worktree saved",
  "保存只更新锁定工作树并留下可回滚记录，不会提交世界。":
    "Saving updates only the locked worktree and records a reversible change. It does not commit the world.",
  保存到修订: "Save to revision",
  应用并解锁: "Apply and unlock",
  放弃: "Discard",
  "浏览不会锁定世界；首次编辑或发送消息后才会锁定。":
    "Browsing does not lock the world. The first edit or message locks it.",
  "世界已在浏览期间发生变化；请重置草稿并重新编辑。":
    "The world changed while you were browsing. Reset the draft and edit again.",
  "世界已锁定到这份修订；关闭页面也会保留工作树。":
    "The world is locked to this revision. Closing the page still preserves the worktree.",
  "手动修改已保存到修订工作树，可以继续编辑或回滚。":
    "Manual changes were saved to the revision worktree. You can keep editing or roll them back.",
  "这个文件已经是该次修改前的版本。":
    "This file already matches its version before that change.",
  "已回滚所选文件；其他修订保持不变。":
    "The selected file was rolled back; other revision changes remain.",
  "世界修订已应用并解锁。再次继续原对话时，AI 会先重新读取当前世界。":
    "The world revision was applied and unlocked. Continuing the same conversation later requires the model to read the current world again.",
  "世界修订已应用并解锁，但刷新世界失败。请重新打开世界：{message}":
    "The world revision was applied and unlocked, but refreshing the world failed. Please reopen the world: {message}",
  "这次世界修订已放弃，原世界保持不变并已解锁，但刷新世界失败。请重新打开世界：{message}":
    "This world revision was discarded. The original world is unchanged and unlocked, but refreshing failed. Please reopen the world: {message}",
  "放弃“{name}”的这次世界修订？所有尚未应用的手动和 AI 修改都会丢失。":
    "Discard this revision of “{name}”? Every unapplied manual and model change will be lost.",
  "这次世界修订已放弃，原世界保持不变并已解锁。":
    "This world revision was discarded. The original world is unchanged and unlocked.",
  "世界正在修订，游玩和其他世界修改已锁定；应用或放弃后会解锁。":
    "The world is being revised, so play and other world changes are locked until you apply or discard it.",
  "世界修订期间，分叉和控制变更已锁定；本地显示名称仍可修改。":
    "Forking and control changes are locked during world revision. The local display name remains editable.",
  继续修订: "Continue revision",
  发送与读取记录: "Send and read records",
  "这里只查看上下文证据，不会开启修订或锁定世界。":
    "This view only inspects context evidence; it does not start a revision or lock the world.",
};

Object.assign(englishMessages, worldRevisionEnglishMessages);

const dynamicEnglishMessages: Record<string, string> = {
  开场: "Opening",
  控制: "Control",
  其他资源: "Other assets",
  "打开 {path}": "Open {path}",
  "文件编辑器：{path}": "File editor: {path}",
  "编辑 {path}": "Edit {path}",
  "{count} 个世界": "{count} world(s)",
  "打开世界：{title}": "Open world: {title}",
  "重命名世界：{title}": "Rename world: {title}",
  "删除世界：{title}": "Delete world: {title}",
  "{count} 份": "{count} package(s)",
  " · 1 份待修复": " · 1 needs repair",
  " · {count} 份待修复": " · {count} need repair",
  "{count} 份内容包": "{count} content package(s)",
  "{count} 份可用": "{count} ready",
  "打开内容包：{name}": "Open content package: {name}",
  "已从当前端点拉取 {count} 个模型 ID。":
    "Fetched {count} model ID(s) from the current endpoint.",
  "叙事规则、后置请求与工具契约":
    "Narrative rules, follow-ups, and tool contracts",
  "AI 创作方法；工具契约保持内置":
    "Model authoring method; tool contracts remain built in",
  设定完善: "Setting improvement",
  "频道挂载、面板与扩展引用":
    "Channel mounts, panels, and extension references",
  提示内容: "Prompt content",
  "阅读、编辑并排序主持规则块": "Read, edit, and order host rule blocks",
  高级文件: "Advanced files",
  带用途说明的完整源文件: "Complete source files with purpose notes",
  产物预览: "Artifact preview",
  "冻结 contract 与 renderer 的真实预览":
    "Real preview of frozen contracts and renderers",
  "已复制推荐{name}；所有文件均可编辑。":
    "Copied the recommended {name}; every file is editable.",
  "{name} 显示位置": "{name} display location",
  "叙事规则 {index}": "Narrative rule {index}",
  "删除叙事提示块 {index}": "Delete narrative prompt block {index}",
  "后置请求 {index} 显示名": "Follow-up {index} display name",
  "后置请求 {index} 标识": "Follow-up {index} identifier",
  "删除后置请求 {id}": "Delete follow-up {id}",
  剧情内容区: "Story area",
  跟随剧情正文显示: "Displayed with the story",
  此刻侧栏: "Now sidebar",
  适合持续状态面板: "Suitable for persistent status panels",
  输入框上方: "Above composer",
  适合行动建议或临时提示: "Suitable for action suggestions or temporary notes",
  输入框下方: "Below composer",
  适合不打断输入的辅助内容:
    "Suitable for supporting content that does not interrupt input",
  浮层: "Overlay",
  覆盖在游玩页面上方: "Displayed over the play page",
  调试区: "Debug area",
  只用于检查原始产物: "Only for inspecting raw artifacts",
  "{label} 内容": "{label} content",
  "编辑提示内容 {path}": "Edit prompt content {path}",
  "{name} 产物标识": "{name} artifact identifier",
  "{name} 内容格式": "{name} content format",
  "{name} 更新方式": "{name} update strategy",
  "{name} 技术频道": "{name} technical channel",
  "{name} 脚本": "{name} scripts",
  "{name} 资源": "{name} assets",
  "玩家视图面板 {index} 标题": "Player-view panel {index} title",
  "玩家视图面板 {index} 视图": "Player-view panel {index} view",
  "玩家视图面板 {index} 显示位置": "Player-view panel {index} display location",
  "玩家视图面板 {index} 脚本": "Player-view panel {index} scripts",
  "玩家视图面板 {index} 资源": "Player-view panel {index} assets",
  "打开玩法文件 {path}": "Open playstyle file {path}",
  "编辑玩法文件 {path}": "Edit playstyle file {path}",
  "产物预览 {request}/{output}": "Artifact preview {request}/{output}",
  "产物预览 {id}": "Artifact preview {id}",
  "frame.yaml 无法更新：{message}": "Could not update frame.yaml: {message}",
  "启用顺序 {index}": "Enabled order {index}",
  "停用 {path}": "Disable {path}",
  "启用 {path}": "Enable {path}",
  "启用 {name}": "Enable {name}",
  "上移 {path}": "Move {path} up",
  "下移 {path}": "Move {path} down",
  "编辑提示块内容 {path}": "Edit prompt-block content {path}",
  "Runtime 系统": "Runtime system",
  "权威、真实工具与提交边界，由 Runtime 固定提供。":
    "Authority, real tools, and commit boundaries are fixed by the Runtime.",
  创作指令: "Author instructions",
  "当前玩法、世界专属创作政策与玩法叙事规则。":
    "The current playstyle, world-specific authoring policy, and play narrative rules.",
  世界上下文: "World context",
  "真实 slot 展开、材料覆盖和当前世界正文。":
    "Real slot expansion, material coverage, and current world content.",
  玩家原文: "Player text",
  "本次预览显式使用的动态玩家输入。":
    "The dynamic player input explicitly used for this preview.",
  已提供: "Provided",
  可选未证明完整: "Optional; completeness not proven",
  分页目录: "Paged catalog",
  材料目录: "Material catalog",
  引用目标: "Reference targets",
  "最大输出 {count}": "Maximum output {count}",
  "打开第 {index} 条逻辑消息：{title}": "Open logical message {index}: {title}",
  "可继续：{continuation}": "Continuation: {continuation}",
  "按需读取入口：{tools}": "On-demand read entry points: {tools}",
  "Provider 映射 · {provider}": "Provider mapping · {provider}",
  列目录: "List directory",
  搜索: "Search",
  读取: "Read",
  写入: "Write",
  改节点: "Patch node",
  移动: "Move",
  已移动: "Moved",
  自检: "Check",
  "第 {round} / {maxRounds} 轮": "Round {round} / {maxRounds}",
  "正在输出 {count} 字": "Streaming {count} characters",
  "{seconds} 秒前更新": "Updated {seconds} seconds ago",
  "已有 {seconds} 秒没有收到任何输出，模型调用可能已经卡住。":
    "No output has arrived for {seconds} seconds; the model call may be stuck.",
  "补足人物动机、关系与可持续冲突，让角色更容易推动故事。":
    "Add character motivations, relationships, and sustainable conflicts so the cast can drive the story.",
  "强化可以反复游玩的行动循环，同时保持节奏和信息披露边界。":
    "Strengthen repeatable play loops while preserving pacing and information boundaries.",
  "检查现有设定的缺口，并补齐当前情境、主持原则与玩家视图。":
    "Find gaps in the current setting and complete the current situation, host principles, and player views.",
  "注入 {path}": "Inject {path}",
  "始终提供一份指定世界文档。": "Always provide one specified world document.",
  "只提供一份 YAML 路径或 Markdown 标题下的内容。":
    "Provide only one YAML path or the content under one Markdown heading.",
  "从一个 YAML 节点读取 $ref，并提供一层目标文档。":
    "Read $ref values from a YAML node and provide one level of target documents.",
  "提供指定一级目录的标题、简介和短引用目录。":
    "Provide titles, summaries, and short references from one specified top-level directory.",
  "带上最近几条已提交叙事，让全新上下文读得到此前写出的细节。":
    "Include recent committed narrative so a fresh context can read previously written details.",
  "上移 {title}": "Move {title} up",
  "下移 {title}": "Move {title} down",
  "移除指令 {title}": "Remove instruction {title}",
  "上移材料 {index}": "Move material {index} up",
  "下移材料 {index}": "Move material {index} down",
  "移除材料 {index}": "Remove material {index}",
  "文档 {index}": "Document {index}",
  "来源 YAML 文件 {index}": "Source YAML file {index}",
  "从 YAML 哪个字段读取 $ref（插槽 {index}）":
    "YAML field containing $ref (slot {index})",
  "手动 YAML 字段路径（插槽 {index}）": "Manual YAML field path (slot {index})",
  "最多目标数 {index}": "Maximum targets {index}",
  "目录 {index}": "Directory {index}",
  "最多目录项 {index}": "Maximum catalog entries {index}",
  "带上最近几条 {index}": "Recent entries to include {index}",
  "实际关联 {path}；frame.yaml 保存 @短引用：{handle}":
    "Linked to {path}; frame.yaml stores the short reference @{handle}.",
  "实际关联 world/{directory}/；创建世界后对应 state/{directory}/。":
    "Linked to world/{directory}/; after world creation it maps to state/{directory}/.",
  "缺失时阻止请求 {index}": "Block the request when missing {index}",
  "YAML 无法解析：{message}": "Could not parse YAML: {message}",
  "调用 {tool}": "Call {tool}",
  "{count} 项产物": "{count} artifact(s)",
  端点方言: "Endpoint dialect",
  协议标准: "Protocol standard",
  "Effort（推理强度）": "Effort (reasoning intensity)",
  "Thinking（思考模式）": "Thinking mode",
  "Thinking（兼容预算模式）": "Thinking (compatibility budget mode)",
  "标准 Google Interactions 用 thinking_level 控制推理强度，用 thinking_summaries 控制是否返回摘要。请按所用模型选择推理强度，或保留 Provider 默认。":
    "Standard Google Interactions uses thinking_level for effort and thinking_summaries for summaries. Choose a level your model supports or leave it at Provider default.",
  "CLIProxyAPI 用 thinking_level 控制推理强度，用 thinking_summaries 控制是否返回摘要。兼容预算模式用 thinking_budget，adaptive 为 -1，disabled 为 0，手动模式发送填写的整数。":
    "CLIProxyAPI uses thinking_level for effort and thinking_summaries for summaries. Compatibility budget modes use thinking_budget. Adaptive sends -1, disabled sends 0, and manual sends the entered integer.",
  "这份配置含有旧的思考预算。请把兼容预算模式设为 Provider 默认，或选择模型支持的推理强度。如果端点是兼容代理，可以切换到 CLIProxyAPI 方言并保留预算。":
    "This connection has a saved thinking budget. Set compatibility budget mode to Provider default or choose a level your model supports. If the endpoint is a compatible proxy, switch to the CLIProxyAPI dialect to keep the budget.",
  "标准 Google Interactions 的 Gemini 4 Neon 和 Gemini 4 Hydrogen 支持 low、medium、high 和 xhigh。请重新选择推理强度或 Provider 默认。":
    "Gemini 4 Neon and Gemini 4 Hydrogen on standard Google Interactions support low, medium, high, and xhigh. Choose one of those levels or Provider default.",
  "标准 Google Interactions 的 xhigh 适用于 Gemini 4 Neon 和 Gemini 4 Hydrogen。请为当前连接选择可用的推理强度或 Provider 默认。":
    "Standard Google Interactions supports xhigh for Gemini 4 Neon and Gemini 4 Hydrogen. Choose an available level for this connection or leave it at Provider default.",
  "Thinking 返回内容": "Returned thinking content",
  "思考预算（token）": "Thinking budget tokens",
  "手动 token 预算": "Manual token budget",
  "Provider 默认": "Provider default",
  方言: "Dialect",
  推理强度: "Reasoning effort",
  思考模式: "Thinking mode",
  推理摘要: "Reasoning summary",
  "CLIProxyAPI 方言只启用代理明确支持的兼容参数；响应仍按所选协议解析，不从可见文本猜测思考块。Claude 的签名 thinking 请选 Responses 或 Anthropic Messages；Chat Completions 通常只有 reasoning_content，不能承诺无损续传签名。模型名的 (high) 等 thinking 后缀会覆盖请求参数，因此 Effort 与 Thinking 都必须保留“Provider 默认”。":
    "The CLIProxyAPI dialect enables only compatibility parameters explicitly supported by the proxy. Responses are still decoded as the selected protocol; visible text is never guessed to be a thinking block. Use Responses or Anthropic Messages for signed Claude thinking. Chat Completions usually exposes only reasoning_content and cannot guarantee lossless signature continuation. Model-name thinking suffixes such as (high) override request fields, so leave both Effort and Thinking at Provider default.",
  "Effort 控制整份响应投入；Anthropic Thinking 独立控制思考块，手动预算必须小于最大输出。Thinking 返回内容只进入模型诊断；原生续传块仍会原样保存。":
    "Effort controls work across the whole response. Anthropic Thinking independently controls thinking blocks, and a manual budget must be lower than maximum output. Returned thinking is diagnostic only; provider-native continuation blocks are still retained unchanged.",
  "查看实际 HTTP 请求（凭据已省略）":
    "View actual HTTP request (credentials omitted)",
  字节: "bytes",
  缓存策略: "Cache strategy",
  "由 Provider 管理，无显式断点": "Provider-managed; no explicit breakpoint",
  输入: "Input",
  未缓存输入: "Uncached input",
  缓存读取: "Cache read",
  缓存写入: "Cache write",
  推理: "Reasoning",
  "推理（输出内）": "Reasoning (inside output)",
  "Google 的输入、输出、思考、缓存及合计采用 Provider 实报字段；各项关系不作推断。":
    "Google input, output, thought, cache, and total counts come from Provider-reported fields; their relationships are not inferred.",
  "端点列出的模型能否用于 Interactions，取决于所选模型。":
    "Interactions support depends on the selected model.",
  "按顺序合并到 system_instruction 的来源":
    "Sources merged into system_instruction in order",
  输出: "Output",
  "输出（含推理）": "Output (includes reasoning)",
  合计: "Total",
  "Token 用量明细": "Token usage breakdown",
  未报告: "Not reported",
  "Provider 报告": "Provider reported",
  "由 Provider 字段计算": "Derived from Provider fields",
  "Provider 未报告": "Not reported by Provider",
  "缓存读取和缓存写入属于输入构成；推理 tokens 已包含在输出 tokens 中，不应重复相加。":
    "Cache-read and cache-write tokens are components of input. Reasoning tokens are already included in output tokens and must not be added twice.",
};

const tabletopEnglishMessages: Record<string, string> = {
  "d20 {mode} {dice} 取 {die}": "d20 {mode} {dice} keep {die}",
  奖励骰取较低的十位: "Bonus dice keep the lower tens",
  惩罚骰取较高的十位: "Penalty dice keep the higher tens",
  奖励骰: "Bonus dice",
  惩罚骰: "Penalty dice",
  "抽到 {token}": "Drew {token}",
  抽到特殊标记: "Drew a special token",
  特殊标记: "Special token",
  默认混乱袋: "Default chaos bag",
  世界混乱袋: "World chaos bag",
  行动: "Action",
  修正: "Modifier",
  难度: "Difficulty",
  掷骰方式: "Roll mode",
  掷出的骰: "Dice rolled",
  采用的骰: "Die used",
  总值: "Total",
  "差值（总值 − 难度）": "Margin (total − difficulty)",
  结果: "Result",
  目标值: "Target",
  个位: "Units",
  十位骰: "Tens dice",
  候选值: "Candidates",
  选取: "Selection",
  采用的结果: "Result used",
  "余量（目标值 − 结果）": "Headroom (target − result)",
  属性值: "Value",
  袋子: "Bag",
  抽到: "Drew",
  效果: "Effect",
  骰子: "Dice",
  左值: "Left operand",
  运算: "Operation",
  右值: "Right operand",
  失败: "Failure",
  大成功: "Critical success",
  大失败: "Critical failure",
  普通: "Normal",
  优势: "Advantage",
  劣势: "Disadvantage",
  加: "Add",
  减: "Subtract",
  乘: "Multiply",
  除: "Divide",
  判定结果: "Resolution result",
  标记: "Token",
  数量: "Count",
  本次使用的混乱袋: "Chaos bag used for this check",
  互动式小说: "Interactive fiction",
  跑团: "Tabletop",
  判定工具: "Resolution tools",
  推荐玩法: "Recommended playstyle",
  "无（叙事裁决）": "None (narrative adjudication)",
  "由 AI 根据世界规则叙事裁决，不挂载机械判定工具。":
    "AI adjudicates narratively using the world's rules, without mechanical resolution tools.",
  "推荐玩法决定如何主持故事，与判定工具独立。":
    "The recommended playstyle determines how the story is hosted, independently of resolution tools.",
  "判定工具：{name}": "Resolution tools: {name}",
  "掷一颗个位骰，可加奖励骰或惩罚骰；结果不高于目标值即成功。":
    "Roll one units die, with optional bonus or penalty tens dice; a result at or under the target succeeds.",
  "切换后下次设定完善使用新上下文。请按需整理世界规则；已有世界和历史不受影响。":
    "The next setting-improvement conversation uses a new context after switching. Update world rules as needed; existing worlds and history are unaffected.",
  "文档工具已升级，已保存的创作工作会保留。请开启全新上下文继续。":
    "The document tools have changed. Your saved authoring work is preserved. Start a fresh context to continue.",
  "判定工具已经更改。此对话仅供查阅，请用新上下文继续设定完善。":
    "Resolution tools have changed. This conversation is read-only; use a new context to continue setting improvement.",
  此对话仅供查阅: "Read-only conversation",
  在内容包的判定工具设置中修改:
    "Change this in the package's resolution tools settings",
  "判定工具已保存；已有世界保持原工具。":
    "Resolution tools saved. Existing worlds retain their tools.",
  混乱袋: "Chaos bag",
  创建: "Create",
  "掷一颗 d20 加修正，总值不低于难度即成功；可掷优势或劣势。":
    "Roll one d20 plus a modifier; a total at or above the difficulty succeeds. Advantage and disadvantage are available.",
  "从混乱袋抽一枚标记；数值标记加修正后与难度比较，特殊标记直接决定大成功或大失败。":
    "Draw one token from the chaos bag. A numeric token adds its modifier and is compared with the difficulty; a special token decides a critical result directly.",
  内容包创建失败: "The content package could not be created",
  "正在创建内容包…": "Creating content package\u2026",
  "世界判定工具，修订中保持不变":
    "World resolution tools stay unchanged during revision",
};

Object.assign(englishMessages, tabletopEnglishMessages);
Object.assign(englishMessages, dynamicEnglishMessages);

Object.assign(englishMessages, {
  模型请求结果未知: "Model request outcome unknown",
  模型上下文已达上限: "Model context limit reached",
  "当前上下文超过了模型的输入上限。旧请求不能重发。":
    "The current context exceeds the model input limit. The previous request cannot be resent.",
  模型输出已达上限: "Model output limit reached",
  模型上下文无法继续: "Model context unavailable",
  "当前上下文的续传信息缺失或不可用。旧请求不能重发。":
    "Continuation data is missing or unavailable. The previous request cannot be resent.",
  模型请求可以重新发送: "Model request can be resent",
  "模型拒绝了请求，或请求尚未发出。可以重新发送已保存的请求，不会重复提交玩家原文。":
    "The model rejected the request, or it was not dispatched. You can resend the saved request without submitting the player text again.",
  模型连接发生错误: "Model connection error",
  "模型服务未能完成请求。请检查模型连接。":
    "The model service could not complete the request. Check the model connection.",
  "处理这次请求时发生错误。旧请求不能重发。请查看技术详情。":
    "An error occurred while processing this request. The previous request cannot be resent. View the technical details.",
  "可以重新发送已保存的请求，不会重复提交玩家原文；请求使用当时冻结的配置。":
    "You can resend the saved request without submitting the player text again; it uses the original frozen settings.",
  重新发送: "Resend request",
  继续生成: "Continue generating",
  游玩生成已暂停: "Play generation paused",
  "本次生成已达模型请求上限。已完成的工具结果已保存，可以从这里继续。":
    "This run reached the model request limit. The completed tool results are saved, and you can continue from here.",
  "正在续写上次未完成的回复…": "Continuing the interrupted response…",
  通用续写指令: "Continuation instruction",
  续写: "Continue response",
  用新上下文: "Use new context",
  "可以从已保存的部分回复接着生成。": "Continue from the saved partial reply.",
  "如果上游拒绝了原稿，续写将重新生成完整回复，可能修改原稿。":
    "If the provider rejected the draft, continuing requests a complete new reply that may revise it.",
  "游玩工具已升级，已提交的世界进度会保留。下一次行动将开启全新上下文。":
    "The play tools have changed. Your saved progress is preserved. Your next action will start a fresh context.",
  "已提交的玩家行动和工具变更会保留。未完成的回复不会重发或续写。":
    "Committed player actions and tool changes are preserved. The unfinished reply will not be resent or continued.",
  "缺少这次请求的历史记录，无法还原原请求。":
    "The saved request is missing and cannot be restored.",
  "原上下文的模型续传记录缺失或已损坏。":
    "The model continuation record is missing or damaged.",
  "相关文件已经改变，无法从上次保存的位置恢复。":
    "The affected files have changed since the last saved step.",
  "这次世界修订已应用或放弃。":
    "This world revision has been applied or discarded.",
  中断回复的续写方式: "Interrupted response continuation",
  "普通 assistant 预填充": "Plain assistant prefill",
  "prefix: true（DeepSeek）": "prefix: true (DeepSeek)",
  "prefix: true（Mistral，响应包含前缀）":
    "prefix: true (Mistral, response includes prefix)",
  "partial: true（Kimi / 千问）": "partial: true (Kimi / Qwen)",
  "partial: true（火山方舟）": "partial: true (Volcano Engine Ark)",
  "默认随原请求发送已收到的正文，并要求模型只返回后文。服务和模型支持原生预填充时，可以选择对应的格式。":
    "By default, the original request includes the saved response text and asks the model for the remaining text. Choose a native prefill format if the service and model support it.",
  "普通预填充依赖具体端点；标准 OpenAI 不支持，OpenRouter 等兼容端点须确认模型支持。Anthropic 仅限受支持的旧模型，并须关闭 Thinking；Claude 4.6 及后续模型不支持。":
    "Plain prefill depends on the endpoint. Standard OpenAI does not support it; compatible endpoints such as OpenRouter require a supported model. Anthropic requires a supported older model with Thinking disabled; Claude 4.6 and later do not support it.",
  "DeepSeek 前缀补全须使用支持此能力的 /beta 端点；响应按新增正文拼接。":
    "DeepSeek prefix completion requires a /beta endpoint that supports it. The returned text is appended to the prefix.",
  "Mistral 返回包含已发前缀的完整正文，不重复拼接。":
    "Mistral returns the full text including the sent prefix, which is not appended twice.",
  "Kimi / 千问的模型与思考模式须支持 partial。":
    "The Kimi / Qwen model and thinking mode must support partial.",
  "火山方舟 Responses 仅限支持 partial 的模型；标准 OpenAI Responses 不支持。":
    "Volcano Engine Ark Responses requires a model that supports partial. Standard OpenAI Responses does not support it.",
  调整最大输出: "Adjust maximum output",
  检查模型连接: "Check model connection",
  技术详情: "Technical details",
  "无法刷新对话内容：{message}":
    "Could not refresh the conversation: {message}",
});

const orchestrationWorkbenchEnglishMessages: Record<string, string> = {
  完整内容包提示: "Complete world prompt",
  "指定的玩法已停用。请重新启用该方案，或选择其他方案。":
    "The selected playstyle is disabled. Enable it or choose another playstyle.",
  "指定的玩法已删除。请选择其他方案，或恢复跟随工作区。":
    "The selected playstyle was deleted. Choose another playstyle or follow the workspace default.",
  "指定的模型连接已删除。请选择其他连接，或恢复跟随工作区。":
    "The selected model connection was deleted. Choose another connection or follow the workspace default.",
  "当前玩法无法使用。请选择可用的玩法。":
    "The current playstyle is unavailable. Choose an available playstyle.",
  开启: "On",
  关闭提示词: "Off",
  已删除: "Deleted",
  未设置: "Unset",
  玩法与模型偏好: "Playstyle and model preferences",
  游玩提示词: "Play prompts",
  作者提示词: "Author prompts",
  不适用于当前判定工具: "Unavailable for these resolution tools",
  跟随方案: "Follow orchestration",
  "跟随玩法（{name}）": "Follow playstyle ({name})",
  不启用: "Disabled",
  从内置目录添加: "Add from built-in catalog",
  尚未加入的提示词: "Prompts not included",
  请选择提示词: "Choose a prompt",
  添加到方案: "Add to playstyle",
  保存并应用: "Save and apply",
  仅保存草稿: "Save draft only",
  "应用会同时发布此草稿的手动及 AI 改动。":
    "Applying publishes this draft's manual and AI changes together.",
  "保存并应用后，修改在绑定该方案的对象下一次正常发送时生效。":
    "Saving and applying makes changes effective on the next normal send for objects using this playstyle.",
  "草稿需要修复，已应用版本不变。":
    "The draft needs repair. The applied version is unchanged.",
  "玩法已删除。": "Playstyle deleted.",
  跟随工作区: "Follow workspace",
  本页指定: "Selected here",
  工作区默认: "Workspace default",
  必选: "Required",
  选项: "Choice",
  政策: "Policy",
  文风: "Style",
  尾部行: "Tail line",
  新提示词: "New prompt",
  新尾部行: "New tail line",
  设定完善提示词编排: "Ordered authoring prompts",
  游玩提示词编排: "Ordered play prompts",
  合并相邻同角色消息: "Merge adjacent messages with the same role",
  新增提示词: "Add prompt",
  新增尾部行: "Add tail line",
  提示词顺序: "Prompt order",
  需判定工具: "Requires resolution tools",
  "拖动或按 Alt + 方向键排序。启用选项组中的一项会关闭同组其他项。":
    "Drag or use Alt + arrow keys to reorder. Enabling one option in a choice group turns the others off.",
  仅有判定工具时生效: "Worlds with resolution tools only",
  副本: "copy",
  克隆提示词: "Clone prompt",
  删除提示词: "Delete prompt",
  提示词名称: "Prompt name",
  未启用模型连接: "No active model connection",
  编辑模型连接: "Edit model connection",
  "世界指令在此展开；全新上下文时，frame 选中的材料与目录索引作为初始工具结果提供。继续时保留初始材料，追加真实交互。请在具体世界或内容包的真实提示预览中检查正文。":
    "World instructions appear here. On a fresh context, frame-selected materials and the directory index are supplied as an initial tool result. Continuing retains these materials and appends actual interactions. Inspect the content in a world or content-package Prompt Preview.",
  "世界 frame（control/frame.yaml 的 instructions 中带 turnGuide 的项）声明的尾部行在此位置进入本轮提示。":
    "Turn-guide lines declared by the world frame (control/frame.yaml instructions with turnGuide) join the turn guide at this position.",
  "尾部行为每次游玩请求的本轮提示贡献一行。":
    "A tail line contributes one line to the guide for each play request.",
  "系统引用始终使用应用最新版正文；克隆获得可编辑、独立的固定副本。":
    "Application builtin: always resolves the latest text. Clone to keep an editable, independent copy.",
  本轮尾部提示: "Turn-guide line",
  留空则本块不进入本轮提示: "Empty: this block adds no line to the turn guide",
  恢复默认尾部行: "Restore default line",
  本轮提示预览: "Turn guide preview",
  "本轮提示只用于当前请求，各行按上方列表顺序排列。在提示词预览的 Provider 映射中可以查看实际发送位置。":
    "The guide applies to the current request. Lines follow the order above. Provider mapping in Prompt Preview shows how they are sent.",
  "世界 frame 的尾部行在此位置": "World frame turn-guide lines appear here",
  "超过 120 字，建议精简": "Over 120 characters; consider shortening",
  "没有启用的条目贡献尾部行，不追加本轮提示。":
    "No enabled entry contributes a line; nothing is appended.",
  "超过 10 行，本轮提示正在接近前部规则的体量。":
    "More than 10 lines; the turn guide is approaching the size of the prefix rules.",
  世界修订工具契约: "World revision tool contract",
  "根据本轮已提交叙事，生成下面声明的界面产物。":
    "Generate the declared interface outputs from the settled narrative.",
  内容包后置组: "Content-package follow-ups",
  回复完成后: "After the reply",
  "每个启用的后置请求会在回复完成后额外调用模型一次。":
    "Each enabled follow-up makes one extra model request after the reply.",
  "启用此项后可预览样例。": "Enable this follow-up to preview an example.",
  系统: "System",
  用户: "User",
  "纯界面 · 不调用模型": "Interface · no model",
  新增纯界面: "Add interface panel",
  世界状态栏: "World status",
  克隆状态栏: "Clone status panel",
  "用内置样式展示世界已有的状态视图。关闭后恢复默认卡片，不调用模型。":
    "Apply the built-in style to the world's existing status view. Turning it off restores the default cards. No model request is needed.",
  "系统 / 内容包": "System / package",
  提示词: "Prompt",
  界面产物: "Outputs",
  高级设置: "Advanced",
  "系统示例完整只读；克隆后独立编辑。":
    "The complete system example is read-only. Clone to edit independently.",
  后置请求名称: "Follow-up name",
  将产物引用加入提示词: "Insert output references",
  此产物的数据格式要求: "This output's data requirements",
  "一条请求，可以生成多个界面产物。":
    "One request can generate several interface outputs.",
  尚未填写用途: "No purpose yet",
  "＋ 新增产物": "＋ Add output",
  "JavaScript 示例 · 新建独立产物":
    "JavaScript examples · create independent output",
  "新建示例不会覆盖现有资源，不会授予脚本许可。":
    "Creates independent files without overwriting resources or granting script permission.",
  新建行动按钮示例: "Create action button example",
  新建场景卡片示例: "Create scene card example",
  "AI 如何提交这些产物": "How AI submits these outputs",
  "同一次后置模型响应，分别调用 artifact_emit；output 指定产物，payload 提交数据。不为每个产物另发请求。提交名自动分配，友好名称修改不改变绑定。":
    "In the same follow-up response, call artifact_emit for each output. output selects the declaration; payload supplies data. No separate request per output. Renaming a display label preserves its stable submission name.",
  产物前移: "Move output earlier",
  产物后移: "Move output later",
  产物名称: "Output name",
  生成内容用途: "Generation purpose",
  移除此产物: "Remove output",
  "约定字段、类型与必填项。要求会说明给模型，提交时由应用校验；不为模型开启 JSON 输出模式，不保证模型合法输出，也不自动往返修复。":
    "Fields, types and required values are explained to the model and checked by the app on submission. This does not enable JSON output mode for the model, guarantee valid output, or automatically repair responses.",
  "此产物的数据格式要求（JSON）": "This output's data requirements (JSON)",
  移除格式要求: "Remove requirements",
  更新方式: "Update policy",
  保存范围: "Save scope",
  清空条件: "Clearing condition",
  "更新方式决定同一产物如何合并：替换只留最新一份，追加保留多份，按标识更新只替换同标识的内容。保存范围、清空条件和生成期间显示的限制共同决定何时可见；关闭世界中的扩展仍会隐藏产物，清空指令仍可清除它。":
    "The update policy combines results for this output: replace keeps the latest, append keeps multiple results, and keyed updates replace only the matching key. Save scope, clearing conditions and generation-only display limits jointly determine visibility. Disabling the world's extension still hides its outputs, and clear instructions can still remove them.",
  "更新标识（相同标识覆盖旧内容）":
    "Update key (replaces the result with the same key)",
  "AI 必须生成此产物": "Required output",
  样例校验通过: "Sample valid",
  "游玩效果预览 · 就地展开": "Play preview · expand here",
  "预览当前修改与本页样例，不调用模型，也不改变世界。自定义脚本沿用此玩法的脚本设置。":
    "Preview your current edits with this page's sample data, without model calls or world changes. Custom scripts follow this playstyle's script settings.",
  "正在解析当前草稿…": "Resolving draft…",
  示例输入: "Sample input",
  载入当前格式样例: "Load current format sample",
  移除首个必填字段: "Remove first required field",
  处理后显示文本: "Processed display text",
  预览禁交互状态: "Preview disabled interactions",
  "此产物未设置显示位置。": "This output has no display position.",
  "本页输入草稿（尚未发送）": "Local input draft (not sent)",
  显示模板: "Display template",
  显示方式: "Renderer",
  默认显示: "Default display",
  模板: "Template",
  "新建 HTML 模板": "Create HTML template",
  运行方式: "Rendering mode",
  "交互界面（需本地脚本许可）":
    "Interactive app (local script permission required)",
  "模板用 <!-- narraeon:content --> 放置显示后内容；命名资源按声明引用提供给宿主。解绑保留原资源及其他引用。":
    "Place displayed content with <!-- narraeon:content -->. The host resolves declared resource references. Unlinking retains resources and other references.",
  "样式、JavaScript 与命名资源": "Styles, JavaScript and named resources",
  移除此引用: "Unlink resource",
  引用已有脚本: "Attach existing script",
  引用已有资源: "Attach existing resource",
  选择已有内容: "Select existing content",
  资源名称: "Resource name",
  资源类型: "Resource type",
  新建命名资源: "Create named resource",
  "新建 JavaScript": "Create JavaScript",
  "JavaScript 数据与操作参考": "JavaScript data and command reference",
  "render.update 的 payload.content 是显示处理后的字符串；JSON 使用 JSON.parse。payload 还包含 contentType、worldId、channel、key、interactionDisabled。请核对 event.source === parent、instanceId 和 nonce；requestId 用于关联 bridge.response 的 ok / error 回执。示例中的 request / fromHost 是源码定义的 helper。":
    "render.update supplies payload.content as a processed string; parse JSON with JSON.parse. payload also carries contentType, worldId, channel, key and interactionDisabled. Check event.source === parent, instanceId and nonce; correlate bridge.response ok / error with requestId. request / fromHost are helpers defined in the example source.",
  "window.__NARRAEON_ASSETS__ 按声明的资源引用映射源文本；CSS 自动注入，HTML/JS 资源作为文本提供，不会自动执行。":
    "window.__NARRAEON_ASSETS__ maps declared resource references to source text. CSS is injected; HTML/JS assets are text and are not executed automatically.",
  读取当前已显示频道产物: "Read displayed channel artifacts",
  读取宿主提供的已提交玩家视图:
    "Read committed player views supplied by the host",
  "仅填写输入草稿；禁交互时拒绝":
    "Fill the input draft only; rejected when interactions are disabled",
  关闭当前实例: "Close this instance",
  重新挂载当前实例并刷新宿主数据: "Remount this instance and refresh host data",
  上报本地诊断: "Report a local diagnostic",
  正则显示处理: "Regex display processing",
  "只处理显示内容，不改变发给 AI 的提示词。禁用保留原规则。":
    "Changes display only, never prompts sent to AI. Disabled rules are retained.",
  规则集: "Rule set",
  无显示处理: "No processing",
  新建规则集: "Create rule set",
  "原始规则（修复）": "Original rules (repair)",
  新增正则规则: "Add regex rule",
  启用规则: "Enable rule",
  删除规则: "Delete rule",
  阶段: "Stage",
  原始显示文本: "Raw display text",
  结构化数据的文本值: "Structured text values",
  查找: "Find",
  替换: "Replace",
  标志: "Flags",
  最大匹配次数: "Maximum matches",
  失败行为: "On failure",
  恢复原文: "Fallback",
  跳过规则: "Skip",
  停止处理: "Fail",
};

Object.assign(englishMessages, orchestrationWorkbenchEnglishMessages);

// These workbench labels share Chinese text with other messages but use different English wording.
const orchestrationWorkbenchVariants: Readonly<
  Record<string, Record<AppLocale, string>>
> = {
  "orchestration.prompt.enabled": { "zh-CN": "启用", en: "Enabled" },
  "orchestration.followup.new": { "zh-CN": "新后置请求", en: "New follow-up" },
  "orchestration.followup.source.package": { "zh-CN": "内容包", en: "Package" },
  "orchestration.panel.empty": {
    "zh-CN": "当前没有可显示内容。",
    en: "No content to display.",
  },
  "orchestration.followup.clone": {
    "zh-CN": "克隆后置请求",
    en: "Clone follow-up",
  },
  "orchestration.followup.packageExpansion": {
    "zh-CN":
      "在此位置展开当前世界的内容包后置请求。无声明时为空组，不调用模型；正文由内容包管理。",
    en: "The current world's follow-ups expand here. An empty group makes no model requests; edit definitions in the content package.",
  },
  "orchestration.followup.promptPlaceholder": {
    "zh-CN": "这次额外请求要做什么",
    en: "What should this follow-up do?",
  },
  "orchestration.followup.outputs.heading": {
    "zh-CN": "界面产物",
    en: "Interface outputs",
  },
  "orchestration.output.displayPosition": {
    "zh-CN": "显示位置",
    en: "Display position",
  },
  "orchestration.output.position": {
    "zh-CN": "产物显示位置",
    en: "Output position",
  },
  "orchestration.followup.maxTotalBytes": {
    "zh-CN": "本次所有产物合计上限（bytes）",
    en: "Total output byte limit",
  },
  "orchestration.output.maxEmits": {
    "zh-CN": "单次最多输出次数",
    en: "Maximum emits",
  },
  "orchestration.display.regexRule": { "zh-CN": "规则", en: "Rule" },
};

Object.assign(englishMessages, {
  查看图片: "View image",
  "这张图片未能载入。": "This image could not be loaded.",
  "查看图片：{title}": "View image: {title}",
  "图片操作失败，请重试。": "Image operation failed. Please try again.",
  "图片已加入图库。": "Image added to the gallery.",
  "图片已更新。": "Image updated.",
  选择图片: "Select image",
  图片库: "Image gallery",
  读取图片库: "Read image gallery",
  视觉画风: "Visual style",
  "视觉画风已保存。": "Visual style saved.",
  视觉画风说明: "Visual style description",
  "用于图片拟词和生图，不改变世界事实。":
    "Used for image prompts and generation, without changing world facts.",
  "还未选择生图连接。": "No image connection selected.",
  打开生图设置: "Open image settings",
  搜索图片: "Search images",
  含退役图片: "Include retired images",
  "没有符合条件的图片。": "No matching images.",
  已退役: "Retired",
  选用: "Use image",
  "正在读取图片库…": "Reading image gallery…",
  图片名称: "Image name",
  "画面说明（可选）": "Image description (optional)",
  加入图片库: "Add to gallery",
  "构图焦点：水平": "Focal point: horizontal",
  "构图焦点：垂直": "Focal point: vertical",
  "可选：高画质 WebP（保留分辨率和动图原格式）":
    "Optional: high-quality WebP (preserve resolution and animation format)",
  在场人物图片: "Present characters",
  "请选择有效的 YAML 图片字段。": "Choose a valid YAML image field.",
  绑定图片: "Bind image",
  "图片字段（已有或新建）": "Image field (existing or new)",
  "例如：场景图、肖像": "For example: scene image, portrait",
  "将所选字段设置为图片引用，仍需按原流程保存文档。":
    "Set the selected field to an image reference; save the document as usual.",
  选择或添加图片: "Select or add image",
  文档图片: "Document images",
  自动跟随: "Follow scene",
  查看背景原图: "View background",
  图片自动绑定: "Automatic image bindings",
  "在源码中声明 images，仅展示明确选择的字段，路径从框架实际绑定的当前情境开始。":
    "Declare images in source. Only explicitly selected fields are displayed, starting from the current situation bound in the frame.",
  图片绑定诊断: "Image binding diagnostics",
  兜底背景: "Fallback background",
  "生图时也会带入视觉画风说明。":
    "Image generation also includes the visual style description.",
  "文字模型会参考选中的文档、当前画风和已填写的意图。":
    "The text model uses the chosen document, visual style and written intent.",
  "未配置文字模型，仍可手填提示词。":
    "No text model configured; you can still write the prompt yourself.",
  生成图片: "Generate image",
  图片: "Image",
  修改源码: "Edit source",
});

export function setWebLocale(locale: AppLocale): void {
  if (!isAppLocale(locale)) throw new Error("Unsupported web locale");
  activeLocale = locale;
  if (typeof document !== "undefined") document.documentElement.lang = locale;
}

export function getWebLocale(): AppLocale {
  return activeLocale;
}

export function uiText(
  message: string,
  variables: Readonly<Record<string, string | number>> = {},
): string {
  const template =
    orchestrationWorkbenchVariants[message]?.[activeLocale] ??
    (activeLocale === "zh-CN"
      ? message
      : (englishMessages[message] ?? message));
  return template.replace(
    /\{([A-Za-z][A-Za-z0-9]*)\}/gu,
    (match, key: string) => (key in variables ? String(variables[key]) : match),
  );
}
