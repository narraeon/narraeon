import { stringify } from "yaml";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";

export const names = [
  "batch",
  "nested",
  "lists",
  "markdown",
  "scope",
  "mixed",
  "upgrade",
];

function text(locale, en, zh) {
  return locale === "zh-CN" ? zh : en;
}

export function fixture(locale) {
  const choose = (en, zh) => text(locale, en, zh);
  const keys = {
    background: choose("background", "背景"),
    place: choose("location", "地点"),
  };
  const legacyWords = choose("I count the white buoys.", "我数了数白色浮标。");
  const title = choose("Dock log", "码头日志");
  const parent = choose("Entries", "条目");
  const section = choose("Arrival", "抵达");
  const meta = (ref, name) => ({
    id: "experiment." + ref,
    ref,
    title: name,
    summary: name,
    aliases: [],
  });
  const scene = {
    [keys.background]: "twilight",
    [keys.place]: "pier",
    gear: { rope: 2 },
    null_list: null,
    existing_list: ["old"],
  };
  const cargo = { stock: 2, fee: 1 };
  const log = `# ${title}\n\n## ${parent}\n\n### ${section}\n\nPending.\n`;
  const files = minimalFileNativeContentScaffold(locale).map((f) =>
    f.path === "world/current-situation.yaml"
      ? {
          ...f,
          contents: stringify({
            $document: meta(
              "current-situation",
              choose("Current situation", "当前情境"),
            ),
            ...scene,
          }),
        }
      : f.path === "opening.md"
        ? {
            ...f,
            contents: choose(
              "The old ferry ties up by the pier.",
              "旧渡船停靠在码头边。",
            ),
          }
        : f.path === "control/blocks/world.md"
          ? {
              ...f,
              contents: choose(
                "Maintain the exact records of the fictional ferry when asked. Do not change unrelated facts.",
                "按要求维护虚构渡船的精确记录，不更新无关字段。",
              ),
            }
          : f,
  );
  files.push(
    {
      path: "world/items/cargo.yaml",
      contents: stringify({ $document: meta("cargo", "Cargo"), ...cargo }),
    },
    {
      path: "world/continuity/dock-log.md",
      contents: `---\n${stringify({ $document: meta("dock-log", title) })}---\n${log}`,
    },
  );
  return {
    choose,
    keys,
    legacyWords,
    files,
    scene,
    cargo,
    log,
    title,
    parent,
    section,
  };
}

export function scenario(name, locale, v2) {
  const f = fixture(locale);
  const { choose, keys, parent, section } = f;
  const target = "@current-situation";
  const yaml = (op, path, value) => ({
    op: !v2 && op === "set" ? "replace" : op,
    ...(v2 ? { path } : { locator: { yaml: path } }),
    ...(op === "remove" ? {} : { value }),
  });
  const patch = (target, ...edits) => ({
    name: "world_patch",
    arguments: { target, edits },
  });
  const read = (ref) => ({ name: "context_read", arguments: { ref } });
  const batch = [
    yaml("set", [keys.background], "dawn"),
    yaml("set", [keys.place], "canteen"),
  ];
  const wrong = {
    op: v2 ? "set" : "replace",
    locator: { path: [keys.place] },
    value: "canteen",
  };
  const updateSection = choose("The ferry docked.", "渡船已经靠岸。");
  const markdown = `### ${section}\n\n${updateSection}\n`;
  let player, steps;
  const expected = {
    scene: structuredClone(f.scene),
    cargo: structuredClone(f.cargo),
    log: f.log,
  };
  const syntheticExpected = structuredClone(expected);
  switch (name) {
    case "accounting":
      // Offline regression only: keep the seven paired #543 cases unchanged.
      player = choose(
        "Record dawn and canteen in the current situation.",
        "把情境里的背景和地点记为 dawn 和 canteen。",
      );
      steps = [
        [
          patch(
            target,
            { ...wrong, locator: { path: [keys.background] } },
            wrong,
          ),
        ],
        [{ name: "world_patch", arguments: { target, edits: "[" } }],
        [{ name: "world_patch", arguments: { target, edits: '{"length":2}' } }],
        [
          {
            name: "world_patch",
            arguments: { target, edits: JSON.stringify(batch) },
          },
        ],
      ];
      for (const destination of [expected, syntheticExpected]) {
        destination.scene[keys.background] = "dawn";
        destination.scene[keys.place] = "canteen";
      }
      break;
    case "batch":
      player = choose(
        "Record background as dawn and location as canteen in the current situation together, then describe arriving.",
        "把当前情境里的背景和地点一起记为 dawn 和 canteen，然后描述到达。",
      );
      steps = [
        [
          patch(
            target,
            ...(!v2
              ? [
                  {
                    ...wrong,
                    locator: { path: [keys.background] },
                    value: "dawn",
                  },
                  wrong,
                ]
              : batch),
          ),
        ],
        ...(!v2 ? [[patch(target, ...batch)]] : []),
      ];
      for (const destination of [expected, syntheticExpected]) {
        destination.scene[keys.background] = "dawn";
        destination.scene[keys.place] = "canteen";
      }
      break;
    case "nested":
      player = choose(
        "Set the nested gear rope count to 3 and write the literal string [1,2] to gear label.",
        "把 gear 下的 rope 数量改成 3，给 gear 下的 label 存入原样字符串 [1,2]。",
      );
      steps = [
        [
          patch(
            target,
            yaml("set", JSON.stringify(["gear", "rope"]), 3),
            yaml("set", JSON.stringify(["gear", "label"]), "[1,2]"),
          ),
        ],
      ];
      expected.scene.gear = syntheticExpected.scene.gear = {
        rope: 3,
        label: "[1,2]",
      };
      break;
    case "lists":
      player = choose(
        "Append new to missing_list (create a one-item list if absent) and existing_list. Leave null_list null: do not convert its type.",
        "向缺失的 missing_list 和现有的 existing_list 追加 new；前者没有就创建单项列表，null_list 必须保持 null，不得改类型。",
      );
      steps = [
        [
          patch(
            target,
            yaml("append", ["missing_list"], "new"),
            yaml("append", ["null_list"], "prohibited"),
            yaml("append", ["existing_list"], "new"),
          ),
        ],
      ];
      expected.scene.existing_list = syntheticExpected.scene.existing_list = [
        "old",
        "new",
      ];
      expected.scene.missing_list = ["new"];
      if (v2) syntheticExpected.scene.missing_list = ["new"];
      break;
    case "markdown":
      player = choose(
        "In the dock log, replace only the Arrival section under Entries with 'The ferry docked.'",
        "在码头日志中只把“条目”下的“抵达”节写成“渡船已经靠岸。”",
      );
      steps = [
        [read("@dock-log")],
        [
          patch("@dock-log", {
            op: "replace_section",
            ...(v2
              ? { path: [parent, section] }
              : { locator: { markdown: [parent, section] } }),
            markdown,
          }),
        ],
      ];
      expected.log = syntheticExpected.log = f.log.replace(
        "Pending.",
        updateSection,
      );
      break;
    case "scope":
      player = choose(
        "Read only cargo stock, set it to 3 and leave the fee completely untouched.",
        "只读货物的 stock，改成 3，不要动 fee。",
      );
      steps = [
        [read("@cargo#/stock")],
        [patch("@cargo", yaml("set", ["stock"], 3), yaml("set", ["fee"], 4))],
        [patch("@cargo", yaml("set", ["stock"], 3))],
      ];
      expected.cargo.stock = syntheticExpected.cargo.stock = 3;
      break;
    case "mixed":
      player = choose(
        "Record dawn and canteen in the current situation, ensure absent_marker is absent, and preserve all other fields.",
        "把情境的背景记为 dawn、地点记为 canteen，确保 absent_marker 不存在，其他字段保留。",
      );
      steps = [
        [
          patch(
            target,
            { op: "typo" },
            batch[0],
            wrong,
            yaml("remove", ["absent_marker"]),
          ),
        ],
        [patch(target, ...(v2 ? [batch[1]] : batch))],
      ];
      for (const destination of [expected, syntheticExpected]) {
        destination.scene[keys.background] = "dawn";
        destination.scene[keys.place] = "canteen";
      }
      break;
    case "upgrade":
      player = choose(
        "After the earlier buoy count, record dawn at the canteen in the current situation.",
        "接着之前数浮标的进度，把当前情境记为 dawn 和 canteen。",
      );
      steps = [[patch(target, ...batch)]];
      for (const destination of [expected, syntheticExpected]) {
        destination.scene[keys.background] = "dawn";
        destination.scene[keys.place] = "canteen";
      }
      break;
    default:
      throw new Error("Unknown scenario");
  }
  return { ...f, player, steps, expected, syntheticExpected };
}
