# world_patch 请求和实存对照（#543）

这是可复跑的隔离实验，不是第二份项目进度记录。每次运行新建临时工作区，只加载合成码头场景和工具参数；退出后清理工作区。JSONL 只输出请求形态、指纹和计数，不保存 URL、凭据、模型原文、工具回执、存档内容或原始请求。

## 固定三组

- **A**：Narraeon 1.2.0，`36790895702861b6fd582ff9551230df26747ab7`。
- **B**：同一产品基线应用 [实验补丁](baseline-b.patch)，对应 `0c8f69aacf5a9a820d18240ad13a3c5ea22f6f79` 的源码。只添加双语工具示例和失败定位提示；不改变验证、授权或写入。勿将 B 的源码变更并入生产。
- **C**：#540 的候选，使用顶层 `path` 和 YAML `set`，开启全新上下文切换。记录实际受测提交，不能拿 A/B 打包版本代替。

用 Node 26 和每个检出的锁定依赖。将同一份 `scripts/543/` 复制给三个独立检出，先运行 A/B 再切换 C。下例中 `A`、`B`、`C` 指各检出绝对路径，B 额外从仓库根目录应用补丁。旧存档由 A 的真实 Runtime 创建并导出，三个组都从相同的两种语言存档起步；这不是把手改 JSON 当作旧存档。

```sh
git -C "$B" apply "$A/scripts/543/baseline-b.patch"
export NARRAEON_543_FIXTURES="$(mktemp -d)"
out="$(mktemp -d)"
node "$A/scripts/543/run.mjs" A seed
for spec in "A:$A" "B:$B" "C:$C"; do
  arm="${spec%%:*}"
  checkout="${spec#*:}"
  git -C "$checkout" rev-parse HEAD
  node "$checkout/scripts/543/run.mjs" "$arm" wire > "$out/$arm-wire.jsonl"
  node "$checkout/scripts/543/run.mjs" "$arm" scripted all 2 > "$out/$arm-scripted.jsonl"
done
node "$A/scripts/543/compare.mjs" "$out/A-wire.jsonl" "$out/B-wire.jsonl" "$out/C-wire.jsonl"
node "$A/scripts/543/compare.mjs" "$out/A-scripted.jsonl" "$out/B-scripted.jsonl" "$out/C-scripted.jsonl"
```

- `wire` 启动真实 Runtime，从游玩入口送到 Chat Completions、OpenAI Responses、Anthropic Messages 和 Google Interactions 的测试传输，验证各自接收的一份 `world_patch`、`edits.items.oneOf`、字段、必填项、操作枚举、分支描述和示例的有无。校验 B 与 A 派发 Schema 去掉文案后完全相同。测试传输截断请求，不联网。没有拿到历史故障原请求，只在 A 重现类似形态故障，不能由此断言网关或 Provider 删除字段。
- `scripted` 走 Responses 的真实请求与结算实现，响应由脚本预定。两种语言分别跑背景地点批写、嵌套与合法 JSON 文本、缺失/null/已有列表、Markdown、节点精读、混合失败与纠错、旧归档首次全新上下文；双语各 7 题。剧本有意覆盖 malformed 和越权边界，三组间构造操作会按接口调整，不能用脚本比例推断模型首成功率。最终核对两个 YAML 正文和 Markdown 内容，检查元数据及其余世界文件没变。旧原生工具往返不进入新派发。
- 统计首个 patch 结果提交后全套事实是否匹配、最终文件事实匹配、未分类项（如缺结算）、额外派发（每题超过最少两步）、自动修复调用数及字段数（再单列顶层 `path`）、无变化项和部分结果。编辑失败保留原批次分母。同一调用已结算的重放不再计数。重复操作同一目标且先前有失败视为手工纠错候选，不当成已确认的独立样本。无 Provider 用量时保留 null。

## A/B 模拟传输结果

Node 26，每题每种语言两次。8/8 组合中的 Schema 结构一致，B 多出明确定位器示例且支持原 v1 接口。A 中 `locator.path` 的批写无法应用；手工按 v1 改为 `locator.yaml` 后，两个字段实际提交。B 在相同预置输入下多发出修正提示而不改变文件结果。旧协议在缺失列表上不能直接 append；明确 null 和未读兄弟字段没有改变。

| 模拟指标 | A | B |
| --- | ---: | ---: |
| 首次全套实存正确 | 12/28 | 12/28 |
| 最终全套实存正确 | 24/28 | 24/28 |
| 失败编辑 / 提交的编辑参数 | 32/84 | 32/84 |
| 手工纠错候选中最终完成 | 12/12 | 12/12 |
| 部分结果 / 无变化编辑 | 8 / 4 | 8 / 4 |
| 自动修复调用 / 字段 | 4 / 8 | 4 / 8 |
| 派发 / 超过两步的额外派发 | 76 / 20 | 76 / 20 |
| 定位器纠正提示 | 0 | 8 |

## 真实模型试验（需明确批准的隔离测试连接）

本次没有使用真实模型、账户或密钥。未测真实模型首成功率、重试恢复率、成本和网关行为。批准后用独立的 Responses 测试端点，明确设定 `NARRAEON_543_TEST_URL`（HTTPS 基础 URL）、`NARRAEON_543_TEST_MODEL`、从安全来源注入 `NARRAEON_543_TEST_KEY`，最后设置 `NARRAEON_543_LIVE_APPROVED=yes`。没有从用户配置或凭据存储回退。给每个臂使用相同模型、配置和合成初始档，把 `scripted` 改为 `live`。如需交错次序，可把 `all` 换成单题名，再按题随机化三组的运行次序，最后按题、语言和重复号统一排序 JSONL。遇到传输中止保留样本，不用成功样本顶替。记录已批准的 Provider、模型、实际样本量与重复数。每题最多 14 次派发、每次至多 2,048 输出 token，具体费用取决于测试端点；实际计量缺失不补零。其他三个适配器在此仅有测试传输证据。
