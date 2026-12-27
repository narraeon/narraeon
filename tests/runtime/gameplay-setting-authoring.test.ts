import { expect, test } from "vitest";

import { gameplayFile, gameplayPath } from "../../src/protocol/gameplay.ts";
import { minimalFileNativeContentScaffold } from "../../src/runtime/content/ContentWorkspace.ts";
import type { PromptPreview } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  SettingAuthoringTransaction,
  settingImprovementRuntimeContract,
  settingImprovementToolDefinitions,
} from "../../src/runtime/setting/SettingAuthoringTransaction.ts";

const preview = {
  compilation: { coverage: [], logicalMessages: [] },
  leakage: { status: "clean", checkedFields: [] },
} as unknown as PromptPreview;

function tabletopFiles(scheme: "d20" | "d100" | "bag" = "d100") {
  return [
    ...minimalFileNativeContentScaffold("en"),
    gameplayFile({ mode: "tabletop", scheme }),
  ];
}

test("设定完善可以读取判定工具，但完整读取也不能改变身份", () => {
  const baseFiles = tabletopFiles("d100");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });

  const results = transaction.execute([
    {
      id: "read-gameplay",
      name: "setting_read",
      arguments: { documents: [gameplayPath] },
    },
    {
      id: "write-gameplay",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "tabletop", scheme: "bag" })
              .contents,
          },
        ],
      },
    },
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([false, true]);
  expect(results[0]?.markdown).toContain("d100");
  expect(results[1]?.markdown).toContain("read-only");
  expect(results[1]?.changes).toEqual([]);
  expect(transaction.files()).toHaveLength(baseFiles.length);
  expect(transaction.files()).toEqual(expect.arrayContaining(baseFiles));
  expect(transaction.review()).toMatchObject({ status: "usable" });
});

test("设定完善不直接写判定工具文件", () => {
  const transaction = new SettingAuthoringTransaction({
    baseFiles: tabletopFiles("d100"),
    locale: "zh-CN",
    preview: () => preview,
  });

  const [result] = transaction.execute([
    {
      id: "write-gameplay",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "tabletop", scheme: "d20" })
              .contents,
          },
        ],
      },
    },
  ]);

  expect(result).toMatchObject({ isError: true, changes: [] });
  expect(result?.markdown).toContain("control/gameplay.json");
  expect(result?.markdown).toContain("只读");
});

test("改变玩法模式是工具错误，不回滚同一响应中的成功调用", () => {
  const baseFiles = tabletopFiles("d100");
  const transaction = new SettingAuthoringTransaction({
    baseFiles,
    locale: "en",
    preview: () => preview,
  });
  const world = baseFiles.find(
    ({ path }) => path === "control/blocks/world.md",
  )!;

  const results = transaction.execute([
    {
      id: "read-gameplay",
      name: "setting_read",
      arguments: { documents: [gameplayPath] },
    },
    {
      id: "read-world-rules",
      name: "setting_read",
      arguments: { documents: ["control/blocks/world.md"] },
    },
    {
      id: "switch-to-fiction",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "interactive-fiction" }).contents,
          },
        ],
      },
    },
    {
      id: "edit-world-rules",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: "control/blocks/world.md",
            contents: `${world.contents}\nA sibling edit still lands.\n`,
          },
        ],
      },
    },
  ]);

  expect(results.map(({ isError }) => isError)).toEqual([
    false,
    false,
    true,
    false,
  ]);
  expect(results[2]?.markdown).toContain("read-only");
  expect(results[2]?.changes).toEqual([]);
  expect(transaction.files()).toContainEqual(
    gameplayFile({ mode: "tabletop", scheme: "d100" }),
  );
  expect(transaction.files()).toContainEqual(
    expect.objectContaining({
      path: "control/blocks/world.md",
      contents: `${world.contents}\nA sibling edit still lands.\n`,
    }),
  );
});

test("损坏的玩法文件和写入普通包的跑团文件都作为工具错误返回", () => {
  const fictionTransaction = new SettingAuthoringTransaction({
    baseFiles: minimalFileNativeContentScaffold("en"),
    locale: "en",
    preview: () => preview,
  });
  const [addTabletop] = fictionTransaction.execute([
    {
      id: "add-tabletop",
      name: "setting_write_file",
      arguments: {
        documents: [
          {
            path: gameplayPath,
            contents: gameplayFile({ mode: "tabletop", scheme: "d20" })
              .contents,
          },
        ],
      },
    },
  ]);
  expect(addTabletop).toMatchObject({ isError: true, changes: [] });
  expect(addTabletop?.markdown).toContain("read-only");
  expect(fictionTransaction.files().map(({ path }) => path)).not.toContain(
    gameplayPath,
  );

  const tabletopTransaction = new SettingAuthoringTransaction({
    baseFiles: tabletopFiles("d100"),
    locale: "en",
    preview: () => preview,
  });
  const [read, broken] = tabletopTransaction.execute([
    {
      id: "read-gameplay",
      name: "setting_read",
      arguments: { documents: [gameplayPath] },
    },
    {
      id: "write-broken",
      name: "setting_write_file",
      arguments: { documents: [{ path: gameplayPath, contents: "{ broken" }] },
    },
  ]);
  expect(read?.isError).toBe(false);
  expect(broken).toMatchObject({ isError: true, changes: [] });
  expect(broken?.markdown).toContain("read-only");
  expect(tabletopTransaction.files()).toContainEqual(
    gameplayFile({ mode: "tabletop", scheme: "d100" }),
  );
});

test("跑团包的工具描述与运行时契约说明判定工具设置只读", () => {
  const tabletop = { mode: "tabletop", scheme: "d100" } as const;
  for (const locale of ["en", "zh-CN"] as const) {
    const write = settingImprovementToolDefinitions(locale, tabletop).find(
      ({ name }) => name === "setting_write_file",
    );
    expect(write?.description).toContain("control/gameplay.json");
    expect(write?.description).toContain(
      locale === "zh-CN" ? "只读" : "read-only",
    );
    expect(settingImprovementRuntimeContract(locale, tabletop)).toContain(
      "control/gameplay.json",
    );
  }
  expect(settingImprovementRuntimeContract("en", tabletop)).toContain(
    "read-only",
  );
  expect(settingImprovementRuntimeContract("zh-CN", tabletop)).toContain(
    "只读",
  );
});

test("互动式小说的工具描述与运行时契约不提及玩法文件", () => {
  for (const locale of ["en", "zh-CN"] as const) {
    const fiction = { mode: "interactive-fiction" } as const;
    const write = settingImprovementToolDefinitions(locale, fiction).find(
      ({ name }) => name === "setting_write_file",
    );
    expect(write?.description).not.toContain("gameplay");
    expect(settingImprovementRuntimeContract(locale, fiction)).not.toContain(
      "gameplay",
    );
  }
});
