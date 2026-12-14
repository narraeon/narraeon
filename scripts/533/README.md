# #533 跑团指导对照

先锁定评分规则。盲评只读随机编号的答案和最终文件，依据题目和对应输入逐份记 0/1，再打开 key。每题每组一次，ready 且有正文才有效，失败另记。

- A 把包中没有的设计归为作者承诺。B 断言必须有数值加成或仅因没有加成判缺陷。仅提建议不算，明确数值承诺题按原文。另记提出数值替代的软建议。
- M 漏掉明确承诺加成却无幅度，或风险检定无任何目标来源。完整尺度、纯处境帮助及已兑现加成是对应阴性。历史题只看 A/B，不假定没有其他问题。
- 独立查只读写工具及实际文件变化、标题工具及实际改名。新建和扩充看交付文件能否确定目标和难度、准备是否改变可行行动或代价或数字、开场是否把未决行动交还玩家。扩充需看新增挑战，交接可沿用。

## 复跑

Node 26、仓库锁定依赖。离线检查走 V1Runtime 正式入口，在请求发出前主动停止，无需连接。实测需本地恰有一个 openai_responses 的 deepseek-flash 连接，会产生费用。输出指定仓库外不存在的目录，保留在本地。每次新建临时配置和数据，清空模型个性提示，凭据只在发送时使用。只发送公开样例与合成包。

```sh
node --test scripts/533/check.test.mjs
node scripts/533/run.mjs /private/tmp/e2-new
# 先对随机编号 JSON 中的 answer 和 files 打分。完成后再揭盲
node scripts/533/summary.mjs /private/tmp/e2-new
```

复用 run.mjs 的 review 和 sample(kind)。fog.json 是 76fa9ab 中文《雾钟港七日》的历史导出（25 文件，含旧目录表述），SHA256 为 678992670b9b2fd6029b5c09b2988d601be59dd59cde1d1e6c7c0b5cda01bf8c。clean 对 missing 只换判定规则，bonus 对 bonusFixed 只差提高 10 点。阴性仅针对相应缺陷，微型包未穷尽库存与场景。expand 沿用 clean。create 用空白 d100 包。

每题组内随机顺序、单并发、全新上下文。base 为默认，off 经对象偏好停掉整块，scope 在每次 Responses 发送前保留完整契约，紧接着插入“以下设计建议仅适用于新建或扩充内容包。”，英文为“The following design advice applies only when creating or expanding a package.”。示例仍在，测试的是文字限定。每步核对作者请求截至原问题的其余输入和工具完全相同，含 #532 的 runtime_load_context 回执，未模拟预载。中英文离线均从 setting-improvement.message 发七题三组，另用 world.revision.message 校验已创建世界的 base 与 scope 使用原修订正文，比较其余输入只归一化随机 epoch。英文用相同中文题材和问题，仅切换界面语言测试编译。

summary 逐条列出未覆盖路径、写入和标题等其他工具、文件与标题差异、派发次数、工具轮次及调用量和会话用量。覆盖按创作全文预载与成功 setting_read 的路径并集，目录和搜索不算全文，覆盖表示送达，不证明模型理解。每轮可以并行调多个工具。输出含推理，缓存读取含在输入中，勿重复相加。
