import { stringify } from "yaml";
import type { AppLocale } from "../../protocol/appPreferences.ts";
import type { ContentTreeFile } from "../../protocol/v1.ts";
import { packageOrchestrationRecommendationFile } from "../package-orchestration.ts";

/** An ordinary author-owned content tree; no permanent player character. */
export function riversideMarketFiles(locale: AppLocale): ContentTreeFile[] {
  const zh = locale === "zh-CN";
  const t = (chinese: string, english: string) => (zh ? chinese : english);
  const names = {
    aya: t("阿雅", "Aya"),
    bo: t("阿博", "Bo"),
    lin: t("林", "Lin"),
  };
  const document = (
    path: string,
    id: string,
    ref: string,
    title: string,
    summary: string,
    body: Record<string, unknown>,
  ): ContentTreeFile => ({
    path,
    contents: stringify({
      $document: { id, ref, title, summary, aliases: [] },
      ...body,
    }),
  });
  const person = (
    ref: keyof typeof names,
    summary: string,
    body: Record<string, unknown>,
  ) =>
    document(
      `world/characters/${ref}.yaml`,
      `character.${ref}`,
      ref,
      names[ref],
      summary,
      body,
    );
  const market = t("溪桥集市", "Riverside Market");
  const time = t("清晨", "Dawn");
  return [
    {
      path: "opening.md",
      contents: t(
        "清晨，溪桥集市的铜铃响了两声。\n\n阿雅推开茶摊的木窗，开始烧水。阿博带着木槌走向桥头，沿途向摊主们点头。林抱着一只系绳的包裹，在公告板前核对渡船时刻。\n\n正午的渡船不会等人。远处乌云聚拢，但集市仍陆续开张。\n",
        "At dawn, the bell over Riverside Market rings twice.\n\nAya opens her tea stall shutters and puts water on to boil. Bo walks toward the bridge with a wooden mallet, greeting the stallholders on the way. Lin holds a tied parcel and checks the ferry timetable on the noticeboard.\n\nThe noon ferry will not wait. Clouds gather upstream, but the market is still opening.\n",
      ),
    },
    document(
      "world/current-situation.yaml",
      "situation.current",
      "current-situation",
      market,
      t(
        "集市此刻公开可见的局面、时刻与待回应事项。",
        "The market's public scene, time, and immediate matters.",
      ),
      {
        background: { Time: time, Place: market },
        weather: t("多云", "Cloudy"),
        publicEvent: t(
          "集市开张，渡船正午离岸。",
          "The market is opening; the ferry leaves at noon.",
        ),
      },
    ),
    person(
      "aya",
      t(
        "经营茶摊，重视邻里信誉。",
        "A tea stall keeper who values the neighbors' trust.",
      ),
      {
        personality: t(
          "务实、节俭、嘴硬心软；不爱张扬善举。",
          "Practical, frugal, blunt but kind; dislikes making a show of charity.",
        ),
        goal: t(
          "开好茶摊，并在正午前想办法把匿名捐款交给修桥人。",
          "Open the tea stall and arrange to pass an anonymous repair donation to the bridge keeper before noon.",
        ),
        public: {
          location: t("茶摊", "Tea stall"),
          progress: t("烧水准备营业", "Boiling water to open"),
        },
        relationships: {
          bo: t(
            "信任他的手艺，知道他最近忙于修桥。",
            "Trusts his craft and knows he has been busy repairing the bridge.",
          ),
          lin: t(
            "熟悉的赶早客人，常给林留一杯茶。",
            "A familiar early customer; usually saves Lin a cup of tea.",
          ),
        },
        knowledge: {
          public: [t("渡船正午离岸。", "The ferry leaves at noon.")],
          private: {
            donation: t(
              "匿名捐款的钱袋藏在红色茶叶罐里。只有阿雅知道此事；捐助人要求匿名。",
              "The anonymous repair donation is in a purse hidden inside the red tea tin. Only Aya knows; the donor requested anonymity.",
            ),
          },
        },
      },
    ),
    person(
      "bo",
      t(
        "负责溪桥巡检和修缮。",
        "The keeper who inspects and maintains the bridge.",
      ),
      {
        personality: t(
          "谨慎、守信、爱惜桥梁名声；宁可延误，也不让人冒险。",
          "Cautious, dependable, proud of the bridge; prefers delays to putting people at risk.",
        ),
        goal: t(
          "尽快完成巡检，判断是否需封闭北侧桥板，并安排一条安全的渡船路线。",
          "Finish the inspection, decide whether the north side needs closing, and arrange safe access to the ferry.",
        ),
        public: {
          location: t("桥头", "Bridge entrance"),
          progress: t("开始巡检", "Beginning the inspection"),
        },
        relationships: {
          aya: t(
            "认可她的认真，愿意商量市场需求。",
            "Respects her diligence and will discuss the market's needs.",
          ),
          lin: t(
            "知道林经常赶渡船，但不会为他降低安全标准。",
            "Knows Lin often rushes for the ferry, but won't relax safety standards for him.",
          ),
        },
        knowledge: {
          public: [t("河流近日上涨。", "The river has risen recently.")],
          private: {
            crack: t(
              "北边第三块桥板有一道细裂缝。阿博清晨独自发现，尚未告知任何人。",
              "The third plank on the north side has a hairline crack. Bo noticed it alone at dawn and has told no one yet.",
            ),
          },
        },
      },
    ),
    person(
      "lin",
      t("往返两岸的送信人。", "A courier who travels between the riverbanks."),
      {
        personality: t(
          "热心、灵活、时间观念极强；不轻易拆开受托包裹。",
          "Helpful, adaptable, and very punctual; refuses to open entrusted parcels without good reason.",
        ),
        goal: t(
          "赶上正午渡船，把包裹送到对岸收件人手中；如道路中断就找替代办法。",
          "Catch the noon ferry and deliver the parcel to its recipient across the river, finding alternatives if the way is blocked.",
        ),
        public: {
          location: t("公告板前", "Noticeboard"),
          progress: t("核对渡船班次", "Checking the ferry timetable"),
        },
        relationships: {
          aya: t(
            "喜欢她泡的茶，也担心赶船耽误聊天。",
            "Likes her tea but worries that conversation may delay the ferry.",
          ),
          bo: t(
            "尊重巡检安排，堵路时会主动询问原因。",
            "Respects inspection decisions and asks for reasons if the route is blocked.",
          ),
        },
        knowledge: {
          public: [
            t(
              "包裹需交给对岸收件人；渡船正午离岸。",
              "The parcel is for a recipient on the other bank; the ferry leaves at noon.",
            ),
          ],
        },
      },
    ),
    packageOrchestrationRecommendationFile("director-sandbox"),
    {
      path: "control/frame.yaml",
      contents: `format: narraeon.world-frame/v1
bindings:
  currentSituation: "@current-situation"
instructions:
  - markdown: blocks/world.md
context:
  - slot: { kind: current_situation }
  - slot: { kind: document, document: "@aya" }
  - slot: { kind: document, document: "@bo" }
  - slot: { kind: document, document: "@lin" }
  - slot: { kind: catalog, directory: continuity, maxEntries: 3 }
  - slot: { kind: document, document: "@pending-matters" }
  - slot: { kind: history, recent: 2 }
  - slot: { kind: additional_materials }
`,
    },
    {
      path: "control/blocks/world.md",
      contents: t(
        `# 题材与边界\n\n溪桥集市是一段温暖的群像日常，不指定主角。三位人物都有自己的目标；时间和人情会让他们相遇、分开、互助或意见不合，不保证任一目标达成，不规定固定事件顺序。\n\n## 文档约定\n\n各人物的 goal、personality、relationships、knowledge 由其自身文档维护；knowledge 是该角色的认知，其中 private 初始只由本人知晓。角色通过实际观察、交流或其他可信途径获知新信息后，再写入自己的认知。读者看到某个秘密，不等于其他角色知道。公开的地点和阶段性进展写入人物 public；公开时间、天气、现场变化写入 @current-situation；面板仅展示这些公开字段。\n\n## 自然的世界后果\n\n渡船正午离岸，桥况、天气、摊位和包裹的实际处境都会影响可行选择。按各人的性格与所知落实事件和行动，不把目标直接当成功，也不要为了制造矛盾强行写死坏结果。角色未参与的决定不自动写入其认知。\n`,
        `# Genre and boundaries\n\nRiverside Market is a warm ensemble story with no designated protagonist. Three people have independent goals. Time and relationships may bring them together or apart, into cooperation or disagreement. No outcome is guaranteed and no fixed event order is prescribed.\n\n## Document conventions\n\nKeep each person's goal, personality, relationships and knowledge in that person's own document. Knowledge is what that character knows; private starts known only to its owner. A character gains new knowledge through actual observation, communication or another credible means, then records it in their own knowledge. Reader awareness of a secret is not other characters' knowledge. Put public location and progress under each person's public fields; public time, weather and scene changes belong in @current-situation. The board selects only these public fields.\n\n## Natural consequences\n\nThe noon ferry leaves on time. Real bridge conditions, weather, stalls and the parcel's situation affect what is possible. Let events and actions play out through each person's personality and knowledge, without treating goals as successes or forcing bad outcomes just to create conflict. A character does not automatically learn a decision they did not witness.\n`,
      ),
    },
    {
      path: "control/player-views.yaml",
      contents: stringify({
        format: "narraeon.player-views/v1",
        views: [
          {
            id: "public-market",
            title: t("集市公开状态", "Public market board"),
            items: [
              {
                id: "time",
                label: t("时间", "Time"),
                select: {
                  document: "@current-situation",
                  locator: { yaml: ["background", "Time"] },
                },
              },
              {
                id: "place",
                label: t("地点", "Place"),
                select: {
                  document: "@current-situation",
                  locator: { yaml: ["background", "Place"] },
                },
              },
              {
                id: "weather",
                label: t("天气", "Weather"),
                select: {
                  document: "@current-situation",
                  locator: { yaml: ["weather"] },
                },
              },
              ...Object.entries(names).flatMap(([ref, name]) => [
                {
                  id: `${ref}-location`,
                  label: t(`${name} · 位置`, `${name} · Location`),
                  select: {
                    document: `@${ref}`,
                    locator: { yaml: ["public", "location"] },
                  },
                },
                {
                  id: `${ref}-progress`,
                  label: t(`${name} · 进展`, `${name} · Progress`),
                  select: {
                    document: `@${ref}`,
                    locator: { yaml: ["public", "progress"] },
                  },
                },
              ]),
            ],
          },
        ],
      }),
    },
  ];
}
