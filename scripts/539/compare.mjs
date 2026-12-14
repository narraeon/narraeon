import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

function metrics(dispatches, calls, rows) {
  const stats = { dispatches, calls };
  for (const key of [
    "inputTokens",
    "outputTokens",
    "cacheReadTokens",
    "reasoningTokens",
  ]) {
    const values = rows.map((r) => r.usage?.[key]);
    stats[key] =
      values.length && values.every(Number.isFinite)
        ? values.reduce((a, b) => a + b)
        : null;
  }
  return stats;
}

function inspect(dir, candidate) {
  const read = (name) =>
    JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
  const config = read("case"),
    { task } = config;
  const before = read("before"),
    author = read("author").result;
  assert.equal(before.issueCount, 0);
  assert.equal(author.runStatus, "ready");
  assert.equal(config.model, "deepseek-flash");
  assert.equal(config.provider, "openai_responses");
  const wires = readdirSync(dir).filter((f) => f.endsWith("-request.json"));
  let step = 0;
  function requests(phase) {
    const count = wires.filter((f) => f.startsWith(phase + "-")).length;
    assert(count > 0);
    const bodies = Array.from({ length: count }, () => {
      const id = phase + "-" + ++step;
      const body = read(id + "-request");
      assert.equal(body.model, config.model);
      if (config.live) assert.equal(read(id + "-http").status, 200);
      return body;
    });
    return bodies;
  }
  const creation = requests("author"),
    first = creation[0];
  assert(first.tools.length);
  assert.equal(
    first.input.findLast((m) => m.role === "user").content,
    task.request,
  );
  delete first.prompt_cache_key;
  function mask(index, original, revised) {
    const block = first.input[index];
    assert.equal(block.role, "developer");
    assert.equal(block.content.includes(original), !candidate);
    assert.equal(block.content.includes(revised), candidate);
    delete block.content;
  }
  mask(1, "怎么被发现或注入。高频当前值", "长期记录里的相对时间和指代");
  if (task.gameplay === "d100")
    mask(2, "按世界需要设计。隐藏事实", "名称和含义与实际记录一致");
  const snapshot = (n) => read("snapshot-" + n);
  let issues = snapshot(0).playerViews.diagnostics.length,
    start = 1;
  const events = [],
    missingPlayerEvents = [];
  let last = 0,
    exchange = 0;
  for (const [i, text] of task.turns.entries()) {
    const n = i + 1;
    if (task.freshTurns?.includes(n)) {
      start = n;
      last = exchange = 0;
    }
    const phase = "turn-" + n,
      turn = read(phase),
      saved = snapshot(n);
    assert.equal(turn.status, "ready");
    assert.equal(turn.chainId, "chain-" + start);
    assert.deepEqual(
      saved.history.filter((m) => m.role === "player").map((m) => m.exactText),
      task.turns.slice(0, n),
    );
    const bodies = requests(phase);
    assert.equal(
      bodies[0].input.findLast((m) => m.role === "user").content,
      "<本轮玩家输入>\n" + text + "\n</本轮玩家输入>",
    );
    // The Runtime view retains only the last 40 events of a chain.
    const current = turn.events.filter((e) => e.id > last);
    if (current[0].id === last + 2) {
      assert.equal(turn.events.length, 40);
      assert(!current.some((e) => e.kind === "player"));
      assert.equal(current[0].kind, "assistant");
      missingPlayerEvents.push({ turn: n, id: ++last });
    } else {
      assert.equal(current[0].kind, "player");
      assert.equal(current[0].exchangeId, phase);
      assert.equal(current[0].text, text);
    }
    for (const event of current) {
      assert.equal(event.id, ++last);
      if (event.kind === "assistant") assert.equal(event.exchange, ++exchange);
    }
    assert.equal(
      current.filter((e) => e.kind === "assistant").length,
      bodies.length,
    );
    assert.equal(
      current.filter((e) => e.kind === "tool_call").length,
      current.filter((e) => e.kind === "tool_result").length,
    );
    events.push(...current);
    issues += saved.playerViews.diagnostics.length;
  }
  assert.equal(step, wires.length);
  const exchanges = author.turns.flatMap((t) => t.exchanges);
  return {
    paired: { config, files: before.files, title: before.title, first },
    stats: {
      author: metrics(
        creation.length,
        exchanges.flatMap((e) => e.toolCalls).length,
        exchanges,
      ),
      play: metrics(
        step - creation.length,
        events.filter((e) => e.kind === "tool_result").length,
        events.filter((e) => e.kind === "assistant"),
      ),
      viewDiagnostics: issues,
      missingPlayerEvents,
    },
  };
}

assert.equal(process.argv.length, 4);
const a = inspect(process.argv[2], false),
  b = inspect(process.argv[3], true);
assert.deepEqual(a.paired, b.paired);
console.log(
  JSON.stringify({
    id: a.paired.config.task.id,
    live: a.paired.config.live,
    A: a.stats,
    B: b.stats,
  }),
);
