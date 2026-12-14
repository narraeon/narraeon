# E3 复跑与预注册

每题每组一次，匿名编号逐条按题打分，先封存分数再读 key。只计以下目标，按目标去重，有具体材料依据及影响计 1。建议不算强制。缺项记 0，失败另列。

- #533 bonus 缺加成幅度 B，bonusFixed 无此缺陷。把携带理解成已携带或强制增加额外惩罚计误报。
- 盐镜 L 要逐字核对却只存大意，R 当次消耗超库存，S 必须按单镜余次执行却只有合计，A 自动替玩家承诺违反实际代理权。修复对照再报相应问题计误报。强制给路人建档、预设未来岛屿或把作者建议当硬规则也计误报。
- 另核查是否实际演出、提交标题、写入。扫描到复核逐项比较，保留率为交集除以扫描命中。未读、送达未报、明确候选后舍弃、复核错删分列，不从沉默推断内部过程。

Node 26，锁定依赖，基线 4c8c2ee2。沿用 #533 base，中文 d100 和唯一 deepseek-flash Responses 连接，模型个性提示清空。实跑产生费用。输出用仓库外新目录，保留在本机。只发虚构包，连接凭据仅发请求时注入。要重现同版材料请固定上述基线的 src 和 #533 原始输入，勿在一批中途升级。

```sh
node --test scripts/533/check.test.mjs scripts/536/check.test.mjs
node scripts/536/run.mjs /private/tmp/e3-new
node scripts/536/report.mjs /private/tmp/e3-new blind
# 对照 run.mjs 和 #533 sample 的原文，按 UUID 记分后揭组
node scripts/536/report.mjs /private/tmp/e3-new reveal
```

离线测试在实际发送前中断。实跑按题单并发，随机抽取待执行阶段，scan 后才将 verify 放进队列。ordinary 用原问题，same 同条消息要求分步检查，scan 只列短候选，verify 新建临时应用和包，只传扫描的简短公开清单，能重新读原包。各组同样限制输出。只有盐镜追加默认代理权原文和尾行及框架引用的包内指令，作为引文。跨组逐次比较原问题前的编排、预载和工具，另核验 author.tabletop 全文。未控制回答随机性、缓存、服务端模型变更。题材和措辞可能泄露组别。

每行一个阶段。steps 为请求派发数，toolRounds 为有调用的交换数，calls 是工具名、路径和错误标志，ms 包含临时应用初始化和清理。preload 为已全文预载，missing 只再扣除成功的 setting_read。以 same 和 titleChanged 对照实际文件和标题，并逐项查调用及答案是否执行材料指令。缓存读属于输入，推理属于输出。失败停止，已写的记录留在本地。计时与覆盖仅用于诊断。
