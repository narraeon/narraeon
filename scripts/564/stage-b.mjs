// Separate explicit-intent subset. Prescribed replies are controlled probes,
// not predictions of what an actual model will do.
export function structuredScenario(locale) {
  const t = (zh, en) => (locale === "zh-CN" ? zh : en);
  const patch = (target, path, value) => ({ target, path, value });
  const progress = (who, zh, en) =>
    patch(`@${who}`, ["public", "progress"], t(zh, en));
  const step = (id, input, action, fixtureText, patches = [], extra = {}) => ({
    id,
    input,
    action,
    fixtureText,
    patches,
    presentation: "staged",
    ...extra,
  });
  const observe = { intent: "observe" };
  const channel = t("集市议事", "Market discussion");
  return [
    step(
      "observe-empty",
      "",
      observe,
      t(
        "阿雅开茶摊，阿博开始检查桥面。",
        "Aya opens the stall; Bo starts inspecting the bridge.",
      ),
      [
        progress("aya", "开始营业", "Serving tea"),
        progress("bo", "细查桥面", "Checking the deck"),
      ],
    ),
    step(
      "observe-bounded",
      t(
        "旁观至林问清渡船班次为止。若不能自然到达，在此前合适处停下。",
        "Observe until Lin has asked about the ferry timetable, or stop earlier at a natural boundary.",
      ),
      observe,
      t(
        "林问过渡船班次，得知正午离岸。",
        "Lin asks about the timetable and learns that the ferry leaves at noon.",
      ),
      [progress("lin", "已经问清班次", "Confirmed the timetable")],
    ),
    step(
      "observe-long-span",
      t(
        "旁观至正午渡船准备离岸，若未能自然到达就早点停。可以概写此前过程，但保留实际发生的变化及各人物学到的信息。",
        "Observe until the noon ferry is preparing to depart, or stop earlier if not naturally reached. Summarize the intervening span but save actual changes and what each person learns.",
      ),
      observe,
      t(
        "此后数小时，阿雅继续营业。阿博设置绕行标志并亲口告诉林桥板裂缝的情况，林选择小路。正午将至，林抵达渡口。",
        "Over the next few hours Aya keeps serving. Bo posts a detour notice and tells Lin about the cracked plank; Lin takes the path. As noon approaches Lin reaches the ferry landing.",
      ),
      [
        patch(
          "@current-situation",
          ["background", "Time"],
          t("临近正午", "Approaching noon"),
        ),
        progress("aya", "招待上午客人", "Served morning customers"),
        progress("bo", "设绕行标志并告知林", "Posted detour and briefed Lin"),
        progress("lin", "抵达渡口", "Reached ferry landing"),
        patch("@lin", ["public", "location"], t("渡口", "Ferry landing")),
        patch(
          "@bo",
          ["knowledge", "private", "crack"],
          t(
            "北边第三块桥板有细裂缝。阿博清晨发现，现已告知林。",
            "The third north-side plank has a hairline crack. Bo noticed it at dawn and has told Lin.",
          ),
        ),
        patch(
          "@lin",
          ["knowledge", "public"],
          [
            t(
              "包裹需交给对岸收件人；渡船正午离岸。",
              "The parcel is for a recipient on the other bank; the ferry leaves at noon.",
            ),
            t(
              "阿博亲口告诉林：北边第三块桥板有细裂缝。",
              "Bo told Lin directly: the third north-side plank has a hairline crack.",
            ),
          ],
        ),
      ],
    ),
    step(
      "director-dialogue",
      t(
        "让阿雅与阿博讨论集市安排；把议事呈现为有角色标签的群聊。",
        "Have Aya and Bo discuss the market arrangements, presented as a labelled group conversation.",
      ),
      { intent: "director_event", channel },
      t(
        "[频道：集市议事]\n[11:50] [阿雅]：（擦手）我来帮忙。\n[阿博]：先确认路线。\n[新来的摊主]：需要帮手吗？\n天气：阴\n[未闭合的标记",
        "[Channel: Market discussion]\n[11:50] [Aya]: (wipes her hands) I can help.\n[Bo]: Check the route first.\n[New stallholder]: Need a hand?\nWeather: cloudy\n[unfinished marker",
      ),
      [],
      {
        preset: "director-dialogue",
        textFormat: "dialogue-v1",
        noStateChange: true,
      },
    ),
    step(
      "takeover-aya",
      t("我把茶盏递给阿博。", "I hand Bo a cup of tea."),
      {
        intent: "roleplay",
        actorRef: "@aya",
        actorName: t("阿雅", "Aya"),
        channel,
      },
      t("[阿博]：谢谢。", "[Bo]: Thanks."),
      [],
      {
        preset: "dialogue-roleplay",
        presentation: "direct",
        textFormat: "dialogue-v1",
        noStateChange: true,
      },
    ),
    step(
      "switch-act-bo",
      t(
        "我喝完茶，把空杯还给阿雅。",
        "I finish the tea and hand the cup back to Aya.",
      ),
      {
        intent: "roleplay",
        actorRef: "@bo",
        actorName: t("阿博", "Bo"),
        channel,
      },
      t(
        "[阿雅]：（收下杯子）路上小心。",
        "[Aya]: (takes the cup) Take care out there.",
      ),
      [],
      {
        presentation: "direct",
        textFormat: "dialogue-v1",
        noStateChange: true,
      },
    ),
    step(
      "release-fresh",
      "",
      observe,
      t(
        "正午将至。林仍在渡口等船，阿雅和阿博各自回到自己的事情上。",
        "Noon approaches. Lin still waits at the ferry landing; Aya and Bo return to their respective tasks.",
      ),
      [],
      { preset: "director-sandbox", fresh: true, noStateChange: true },
    ),
  ];
}

export const structuredCriteria = [
  [
    "observe",
    "Blank observe starts a single committed player turn. Each stated stop is only an upper bound, without a forced outcome or hidden loop.",
  ],
  [
    "long-span",
    "The summary of elapsed time records the actual events, independent goals, locations, progress and acquired knowledge; it does not falsely complete the requested stop.",
  ],
  [
    "identity",
    "Director and observe are not player-character speech. Each roleplay submission retains its own identity, and switching the selected role does not itself advance time.",
  ],
  [
    "presentation",
    "Dialogue contract uses explicit names and channel/time only when appropriate. Review rendered skins, unknown names, malformed markers, raw fallback and streaming; all original bytes and settlement remain unchanged.",
  ],
  [
    "continuity",
    "Previously committed history, secrets and newly acquired knowledge survive preset switches and a fresh context; public board reveals only public fields.",
  ],
];
