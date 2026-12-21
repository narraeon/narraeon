# world_patch 请求和实存对照（#543）

这是可复跑的隔离实验，不是第二份项目进度记录。每次运行新建临时工作区，只加载合成码头场景和工具参数；退出后清理工作区。JSONL 只输出请求形态、指纹和计数，不保存 URL、凭据、模型原文、工具回执、存档内容或原始请求。

## 固定三组

- **A**：Narraeon 1.2.0，`36790895702861b6fd582ff9551230df26747ab7`。
- **B**：同一产品基线应用 [实验补丁](baseline-b.patch)，对应 `b83ec382188a723cf3f0d896a07c92a0384cbb39` 的源码。只添加双语工具示例和失败定位提示；不改变验证、授权或写入。勿将 B 的源码变更并入生产。
- **C**：集成候选 `98a7378cf0f8cad0b474b5c6d4b638a5cb5ebb73`，使用顶层 `path` 和 YAML `set`，开启全新上下文切换。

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
- 统计首个 patch 结果提交后全套事实是否匹配、最终文件事实匹配、未分类项（如缺结算）、额外派发（每题超过最少两步）、自动修复调用数及字段数（再单列顶层 `path`）、无变化项和部分结果。逐条分母按 Runtime 解析得到的编辑数组计数，字符串形式成功修复时也计入；不能解析为数组的批次单列为 `uncountableBatches`，不猜测编辑数。中英回执明确报告零写入时，已解码编辑列为失败，不算未分类。同一调用已结算的重放不再计数。重复操作同一目标且先前有失败视为手工纠错候选，不当成已确认的独立样本。无 Provider 用量时保留 null。

## A/B/C 模拟传输结果

Node 26，每题每种语言两次。A 与 B 在 8/8 组合中的 Schema 结构一致，B 多出明确定位器示例且支持原 v1 接口。A 中 `locator.path` 的批写无法应用；手工按 v1 改为 `locator.yaml` 后，两个字段实际提交。B 在相同预置输入下多发出修正提示而不改变文件结果。旧协议在缺失列表上不能直接 append；明确 null 和未读兄弟字段没有改变。

C 的四种适配器中英共 8/8 份派发只保留一份新工具定义。旧版程序生成的中英归档在 C 打开后，以全新上下文继续并提交预期字段。初次派发携带已提交的旧玩家原文，不带旧原生工具调用。C 的缺失列表能追加为单项，明确 null 不变；纠错不重复追加。两处 JSON 字符串形式的路径可在同一次调用中修复，值中的 JSON 样式文本仍原样存储。三组均为脚本结果，不是实模效果。

| 模拟指标 | A | B | C |
| --- | ---: | ---: | ---: |
| 首次全套实存正确 | 12/28 | 12/28 | 20/28 |
| 最终全套实存正确 | 24/28 | 24/28 | 28/28 |
| 失败编辑 / 提交的编辑参数 | 32/84 | 32/84 | 20/72 |
| 手工纠错候选中最终完成 | 12/12 | 12/12 | 8/8 |
| 部分结果 / 无变化编辑 | 8 / 4 | 8 / 4 | 8 / 4 |
| 自动修复调用 / 字段（其中顶层 path） | 4 / 8 (0) | 4 / 8 (0) | 4 / 8 (8) |
| 派发 / 超过两步的额外派发 | 76 / 20 | 76 / 20 | 72 / 16 |

B 在 8 条回执提供专用于旧定位器的修正提示，不影响写入。B 的原有 Schema、授权与底层写入回归 56/56 通过。三个组各收到 4 次需补读的授权提示（中英各 2 次）。模拟传输未报告 token，不当作零消耗数据。

另跑计数回归：在 C 检出执行 `node --test scripts/543/run.test.mjs`，或者对三个检出分别运行 `node scripts/543/run.mjs A scripted accounting`（其他检出换成对应的 B、C）。此题不计入上表。每组每种语言均观察到 4 条可计数编辑（2 条全批失败，2 条通过单次 `edits` 字符串修复写入）、0 条未分类，另有 2 个无法解析为数组的批次。最终文件与预期一致。

## 补测未归档的 v1.2.0 世界

从当前候选检出运行 `node scripts/verify-play-tool-upgrade-540.mjs "$A"`。脚本用干净的 v1.2.0 检出生成两种真实旧档（仅提交玩家行动、另已提交资源写入），检查冻结请求逐字节不变、历史与检查点保留、旧执行被拒、归档与分叉仍可用，以及新上下文重启后可续玩。只使用隔离目录和测试传输。

## 真实模型试验（需明确批准的隔离测试连接）

本次没有使用真实模型、账户或密钥。未测真实模型首成功率、重试恢复率、成本和网关行为。批准后用独立的 Responses 测试端点，明确设定 `NARRAEON_543_TEST_URL`（HTTPS 基础 URL）、`NARRAEON_543_TEST_MODEL`、从安全来源注入 `NARRAEON_543_TEST_KEY`，最后设置 `NARRAEON_543_LIVE_APPROVED=yes`。没有从用户配置或凭据存储回退。给每个臂使用相同模型、配置和合成初始档，把 `scripted` 改为 `live`。如需交错次序，可把 `all` 换成单题名，再按题随机化三组的运行次序，最后按题、语言和重复号统一排序 JSONL。遇到传输中止保留样本，不用成功样本顶替。记录已批准的 Provider、模型、实际样本量与重复数。每题最多 14 次派发、每次至多 2,048 输出 token，具体费用取决于测试端点；实际计量缺失不补零。其他三个适配器在此仅有测试传输证据。
