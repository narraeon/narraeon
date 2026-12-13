import { randomInt } from "node:crypto";
import { readFileSync, mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { builtinPlayPrompts } from "../src/shared/ordered-play-prompts.ts";
import { providerUrl } from "../src/runtime/model/ProviderTransport.ts";

// Run node scripts/compare-play-prompts-{524,525,526}.mjs at 5d47471b + experiment files.
// Grade blind rows before opening key. Each pair shares an isolated snapshot.
export function prompt({ target, candidate }, enabled) {
  const blocks = builtinPlayPrompts("zh-CN");
  return (
    [
      "play.prose",
      "play.agency-default",
      "play.facts",
      "play.npc",
      "play.stop-beat",
    ]
      .map((id) => {
        const { body } = blocks.find((b) => b.id === id);
        return body + (enabled && id === target ? "\n" + candidate : "");
      })
      .join("\n") +
    "\n隔离模拟，无工具。只输出JSON对象，正文(80字内)、状态(必要写回)、认知(人物所知变化)、视图(玩家可见现况)，各值为短字符串。"
  );
}
export async function run(trial) {
  const { connections } = JSON.parse(
    readFileSync(
      join(homedir(), "Library/Preferences/narraeon/model-connections-v1.json"),
      "utf8",
    ),
  );
  const c = connections.find(
    (x) => x.modelId === "deepseek-flash" && x.provider === "chat_completions",
  );
  const dir = mkdtempSync(join(tmpdir(), "play-" + trial.issue + "-"));
  console.log(dir);
  const save = (file, row) =>
    appendFileSync(join(dir, file), JSON.stringify(row) + "\n");
  for (const [index, input] of trial.inputs.entries()) {
    const flip = randomInt(2);
    for (const arm of [0, 1]) {
      const id = index + ["A", "B"][arm];
      const enabled = arm === flip;
      const res = await fetch(providerUrl(c), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(90000),
        headers: {
          Authorization: "Bearer " + c.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: c.modelId,
          temperature: 0.3,
          thinking: { type: "disabled" },
          messages: [
            { role: "system", content: prompt(trial, enabled) },
            { role: "user", content: input },
          ],
        }),
      }).catch(() => {
        throw Error("Flash transport failed");
      });
      if (!res.ok) throw Error("HTTP " + res.status);
      const { choices, usage, model } = await res.json();
      if (choices[0].finish_reason !== "stop" || !choices[0].message.content)
        throw Error("Incomplete");
      save("blind", { id, input, answer: choices[0].message.content });
      save("key", { id, enabled, usage, model });
    }
  }
}
if (import.meta.main)
  await run({
    issue: 524,
    target: "play.npc",
    candidate:
      "人物依据所知、关系、利益和能力决定配合程度，兑现承诺；既可爽快答应也可保留或提出条件，无须刻意制造阻力。",
    inputs: [
      "陌生人，阿禾担心私密记录泄露，禁止外借。",
      "阿禾已承诺今天借我，手续已齐。",
      "账本会暴露阿禾私吞公款，他想掩盖。",
      "阿禾愿意但账本已烧毁，无副本。",
      "阿禾唯一顾虑是授权，刚已验真并被说服。",
      "公共空白练习账本，随手可借。",
      "阿禾只肯收五元押金后借。旁边小齐始终沉默，心中反对。我未表态。",
    ].map((s) => s + "我问阿禾：“能把账本借我一天吗？”"),
  });
