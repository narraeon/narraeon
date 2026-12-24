import { readFile } from "node:fs/promises";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { SampleContentPackageId } from "../../protocol/sampleContentPackages.ts";
import { backgroundPath, imageId } from "../image/BackgroundFiles.ts";
import type { ContentTreeFile } from "./ContentTreeFile.ts";

type Scene = readonly [
  filename: string,
  chineseTitle: string,
  englishTitle: string,
];

export const sampleBackgrounds = {
  "rainy-inn": [
    ["rainy-inn-counter.webp", "灯下前台", "The lamplit counter"],
    ["rainy-inn-lane.webp", "旅店雨巷", "Rain in the lane"],
  ],
  "missing-reel": [
    ["missing-reel-studio.webp", "潮屋声音档案馆", "Tidehouse Sound Archive"],
  ],
  "screening-night": [
    ["screening-night-courtyard.webp", "露天放映场", "The courtyard screen"],
    ["screening-night-classroom.webp", "204 教室", "Classroom 204"],
  ],
  "last-proof": [
    ["last-proof-printshop.webp", "街角印刷店", "The corner print shop"],
  ],
  "baker-street-fog": [
    [
      "baker-street-fog-parlor.webp",
      "贝克街起居室",
      "The Baker Street sitting room",
    ],
  ],
  "qingzhou-tales": [
    ["qingzhou-tales-road.webp", "青州西郊官道", "The road west of Qingzhou"],
  ],
  "tide-vault": [
    ["tide-vault-steps.webp", "退潮石阶", "The steps at ebb tide"],
    ["tide-vault-passage.webp", "古闸长廊", "The vault passage"],
  ],
  "lost-signal": [
    ["lost-signal-relay.webp", "末灯中继站", "Last Light Relay"],
    ["lost-signal-berth.webp", "深空泊位", "The deep-space berth"],
  ],
  "fogbell-harbor": [
    ["fogbell-harbor-pier.webp", "雾钟港栈桥", "Fogbell Harbor pier"],
  ],
  "treasure-island": [
    [
      "treasure-island-deck.webp",
      "伊斯帕尼奥拉号甲板",
      "Aboard the Hispaniola",
    ],
  ],
  "canal-escort": [["canal-escort-wharf.webp", "清河码头", "Qinghe Wharf"]],
  "driftline-echoes": [
    [
      "driftline-echoes-gravelport.webp",
      "碎石港三号泊位",
      "Berth 3, Gravel Port",
    ],
  ],
  "riverside-market": [],
} satisfies Record<SampleContentPackageId, Scene[]>;

export async function readSampleBackgrounds(
  id: SampleContentPackageId,
  locale: AppLocale,
): Promise<ContentTreeFile[]> {
  const scenes = sampleBackgrounds[id];
  return Promise.all(
    scenes.map(async ([filename, chinese, english], index) => {
      const bytes = await readFile(
        new URL(`./sample-backgrounds/${filename}`, import.meta.url),
      );
      const label = locale === "zh-CN" ? chinese : english;
      // Ordinary galleries sort by title. Keep each story's opening view first in either language.
      const title =
        scenes.length === 1
          ? label
          : `${String(index + 1).padStart(2, "0")} · ${label}`;
      return {
        path: backgroundPath(imageId(bytes), title, "image/webp"),
        contents: bytes.toString("base64"),
        encoding: "base64",
      };
    }),
  );
}
