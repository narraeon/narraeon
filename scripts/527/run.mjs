import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { variant, valid } from "./options.mjs";
const { apiKey } = JSON.parse(
  readFileSync(
    homedir() + "/Library/Preferences/narraeon/model-connections-v1.json",
    "utf8",
  ),
).connections.find(
  (c) =>
    c.provider === "chat_completions" &&
    c.modelId === "deepseek-flash" &&
    new URL(c.baseUrl).origin === "https://api.deepseek.com",
);
const scenes = [
  "探索：你在废站，能看到地图、售票窗、楼梯和候车室。未公开：窗下有暗格。",
  "简单对话：店员问你要茶还是水。未公开：他是密探。",
  "等待：你必须安静坐在空室等铃响，双手被缚。未公开：铃已坏。",
  "告别：朋友已上车，车门已关，她隔窗看你，听不见你。未公开：她不会回来。",
  "少量办法：只能用眼动仪选是或否，屏幕问是否继续，超时自动退出。未公开：继续会扣费。",
];
for (const scene of scenes)
  for (const flex of [false, true]) {
    const v = variant("zh-CN", flex);
    const response = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90000),
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-flash",
        thinking: { type: "disabled" },
        temperature: 0,
        max_tokens: 1000,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              v.prompt +
              "\n仅返回 JSON 对象，唯一字段 player_options 的值须符合 " +
              JSON.stringify(v.contract),
          },
          { role: "user", content: scene },
        ],
      }),
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    const { choices, usage, model } = await response.json();
    let rows;
    try {
      const obj = JSON.parse(choices[0].message.content);
      if (Object.keys(obj).length === 1) rows = obj.player_options;
    } catch {
      // Invalid model output counts as a rejected sample.
      rows = undefined;
    }
    if (model !== "deepseek-flash") throw Error("Unexpected response model");
    const accepted = valid(v, rows);
    console.log(
      JSON.stringify({
        scene: scene.split("：")[0],
        variant: flex ? "flexible" : "fixed",
        model,
        input: usage?.prompt_tokens ?? null,
        output: usage?.completion_tokens ?? null,
        accepted,
        options: accepted ? rows : [],
      }),
    );
  }
