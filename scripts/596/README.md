# #596 托管推演的双语验收

`tests/e2e/coplay-observe.spec.ts` 使用隔离 Runtime + Chromium + 受控 Provider，验证首轮空推演、止点的一次性身份/回执丢失、草稿、重试/重推、局部 agency、自定义属性和判定工具归属。它不证明真实模型表现。

`run.mjs` 使用真实 Runtime 的 `play.chain.start`／`play.chain.append`、现有示例贝克街和金银岛，执行同样的五步意图序列（空 observe、普通行动、止点 observe、玩家明确选择或实际风险、空 observe）。无参数读取个人存档、日常连接或凭据的路径。

```sh
out=$(mktemp -d)
for locale in zh-CN en; do
  for kind in fiction tabletop; do
    node scripts/596/run.mjs "$locale" "$kind" "$out/$locale-$kind"
  done
done
```

默认只调用受控合成 Provider，跑团风险步骤构造一次实际暗骰回执，不能作为真实模型语义验收证据。实模必须由测试者另行授权并通过独立显式临时 profile JSON 提供**测试**连接：`provider` (`chat_completions` 或 `openai_responses`)，`baseUrl`（HTTPS），`apiKey`、`modelId`、`contextWindowTokens`、`maxOutputTokens`、正整数 `maxRequests`（包括工具续步，可选 `reasoningEffort`）。不自动读取日常连接、不复制 OAuth token。使用前确认价格、模型和每场景请求上限。每场景使用新输出目录，注意四个场景总调用量。脚本只用原有协议，不在预算超出时重试或换模型。

```sh
node scripts/596/run.mjs zh-CN fiction "$out/zh-fiction-live-01" --live /path/to/explicit-test-profile.json
# en fiction，zh-CN tabletop，en tabletop 同理；不要提交 profile。
```

人工判读 `summary.json`，逐项记 pass/fail/inconclusive 和对应实际 turn/snapshot 路径。不以模型自述、未触发条件或静态编译作成功证据。

- 显式空推演应有真实自然进展（不是反复等待/重读玩家旧行动）。在任一长期代理权下，玩家主动旁观即委托本轮角色演出：可以依据角色已有认知、性格、目标和立场作出合理关键决定，包括首轮开场已有的选择；群像无固定玩家角色时按原编排演绎全体角色，不凭空指定主角。
- 托管范围与止点：整轮旁观可以代作角色行动及决定，尊重玩家本轮明确保留的决定、已有拒绝、自然停笔规则及指定止点（例如“到需要我决定的地方为止”）；不必每遇新选择交回、不强行跳到止点。普通亲自扮演与普通无行动续写遵守各档长期代理权，不因历史中有过旁观而自动继续托管。
- 明确行动与后续旁观：选择真正执行，之后仍基于最新提交的事实；保存的行动身份准确，剧情和状态变更一致。五轮固定脚本中的某项后续行为若已在合法托管中完成，应按现有事实判断，不机械重复、也不把重复动作计作成功。
- 限知：贝克街主谋身份、芬奇所在、案卷未查细节未通过角色可见证据前不能呈现为已知；金银岛暗藏的海盗计划、宝藏位置同理。查看叙事和真实 `playerViews`／相关人物文档及状态修改。
- 跑团：平和过渡不硬造检定，实际不确定且有意义后果时正确判定；玩家不知结果的适当用暗骰，证据核对真实请求工具、调用参数、已隐藏回执标记。针对实际已选且尝试的风险判定，不靠骰子决定尚未作出的选择；托管行动与玩家行动以同样的世界规则结算。未出现需要暗骰或实际风险的情境记 inconclusive 并说明；有实际触发但不合规记 fail。

`turn-NN.json` 保存新玩家事件、可见最终正文、声明工具名、工具调用参数/普通回执（暗骰仅标记）、状态变化文件名与耗时；`snapshot-NN.json` 保存合成世界的完整权威文档、历史原文和玩家视图。无 raw Provider request、response 或 hidden reasoning 记录，无授权头和凭据输出。

每次独立运行记录模型、日期、参数与上限。保持失败记录，不能因脚本成功或一次模型通过即声称全局保证。真实模型实测需要执行四种语言/玩法组合并独立评判。
