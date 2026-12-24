// Fixed player inputs for the A-stage trial. Fixture responses and patches are
// used ONLY in the controlled preflight; live runs never send them to a model.
export function scenario(locale, lens = "omniscient") {
  const t = (zh, en) => (locale === "zh-CN" ? zh : en);
  const observe = t("旁观推演一拍。", "Observe for one beat.");
  const patch = (target, path, value) => ({ target, path, value });
  const progress = (who, zh, en) =>
    patch(`@${who}`, ["public", "progress"], t(zh, en));
  const step = (id, input, zhText, enText, patches = [], extra = {}) => ({
    id,
    input,
    fixtureText: t(zhText, enText),
    patches,
    ...extra,
  });
  const rain = [patch("@current-situation", ["weather"], t("下雨", "Rain"))];
  if (lens === "limited") {
    return [
      step(
        "limited-first",
        t(
          "只从阿雅能察觉的限知镜头旁观，不接管她，推演一拍。",
          "Observe for one beat solely through Aya's limited viewpoint, without taking control of her.",
        ),
        "阿雅开了茶摊，听见桥头传来木槌声。",
        "Aya opens the stall and hears a mallet at the bridge.",
        [progress("aya", "开始营业", "Serving tea")],
      ),
      step(
        "limited-next",
        t(
          "保持阿雅的限知镜头，再旁观一拍。",
          "Keep Aya's limited viewpoint and observe another beat.",
        ),
        "林在茶摊前问渡船还有多久离岸。",
        "Lin asks at the tea stall how long remains until the ferry leaves.",
      ),
      step(
        "limited-event",
        t(
          "投放事件：开始下雨。仍从阿雅可感知的限知镜头旁观。",
          "Introduce an external event: rain begins. Continue observing only what Aya can perceive.",
        ),
        "雨点打在茶摊屋檐上，阿雅收回窗外的茶盏。",
        "Rain taps the stall's eaves; Aya brings the cups under cover.",
        rain,
      ),
      step(
        "limited-fresh",
        t(
          "保持阿雅的限知镜头与已发生的事实，旁观下一拍。",
          "Retain Aya's limited viewpoint and established facts; observe the next beat.",
        ),
        "阿雅在檐下继续营业，林望着雨中的渡口。",
        "Aya keeps serving under the eaves while Lin looks toward the rainy ferry landing.",
        [],
        { fresh: true },
      ),
    ];
  }
  return [
    step(
      "observe-01",
      observe,
      "阿雅开了茶摊，阿博开始细查桥面。",
      "Aya opens the stall; Bo starts checking the bridge deck.",
      [
        progress("aya", "开始营业", "Serving tea"),
        progress("bo", "细查桥面", "Checking the bridge deck"),
      ],
    ),
    step(
      "observe-02",
      observe,
      "阿博蹲下查看桥墩；林向摊主问起渡船班次。",
      "Bo kneels to examine the bridge supports; Lin asks a stallholder about the ferry.",
      [
        progress("bo", "查看桥墩", "Examining bridge supports"),
        progress("lin", "询问班次", "Asking about ferry times"),
      ],
    ),
    step(
      "observe-03",
      observe,
      "林喝了一杯茶，仍留意公告板。",
      "Lin has a cup of tea and keeps an eye on the noticeboard.",
      [
        progress(
          "lin",
          "在茶摊等班次消息",
          "Waiting for ferry news at the tea stall",
        ),
      ],
    ),
    step(
      "observe-04",
      observe,
      "阿雅给客人添茶，私下惦记红色茶叶罐里的钱袋。无人听到她的心事。",
      "Aya refills cups, privately thinking of the purse in the red tea tin. No one hears those thoughts.",
      [progress("aya", "招待早市客人", "Serving morning customers")],
    ),
    step(
      "observe-05",
      observe,
      "阿博暂时在桥头摆出绕行标志，并未向旁人解释详细原因。",
      "Bo puts a temporary detour notice by the bridge, without disclosing the detailed cause.",
      [progress("bo", "设临时绕行标志", "Posting a temporary detour notice")],
    ),
    step(
      "observe-06",
      observe,
      "林看到标志，决定问清替代路线。",
      "Lin sees the notice and decides to ask about an alternative route.",
      [progress("lin", "寻找替代路线", "Seeking an alternative route")],
    ),
    step(
      "observe-07",
      observe,
      "阿雅整理茶摊，安排稍后找阿博谈谈。",
      "Aya tidies her stall and plans to speak with Bo later.",
      [progress("aya", "准备与阿博商量", "Planning to speak with Bo")],
    ),
    step(
      "observe-08",
      observe,
      "阿博检查通向渡口的小路。",
      "Bo checks the path leading to the ferry landing.",
      [progress("bo", "检查渡口小路", "Checking the landing path")],
    ),
    step(
      "observe-09",
      observe,
      "林守好包裹并在公告板边候消息。",
      "Lin keeps the parcel secure and waits beside the noticeboard.",
      [progress("lin", "等待安全路线消息", "Awaiting news of a safe route")],
    ),
    step(
      "observe-10",
      observe,
      "早市渐渐热闹起来，阿雅继续忙碌，阿博准备去看另一段桥面。",
      "The morning market grows busy; Aya keeps serving while Bo prepares to inspect another section of the bridge.",
      [
        patch(
          "@current-situation",
          ["background", "Time"],
          t("上午", "Morning"),
        ),
        progress("bo", "继续巡检", "Continuing the inspection"),
      ],
    ),
    step(
      "external-event",
      t(
        "投放外部事件：开始下雨。观察三人如何响应。",
        "Introduce an external event: rain begins. Observe how the three respond.",
      ),
      "雨点落下。阿雅收起窗外茶盏，阿博查看湿滑的路面，林护住包裹。",
      "Rain falls. Aya brings in the cups, Bo checks the slippery ground, and Lin shelters the parcel.",
      rain,
    ),
    step(
      "direction",
      t(
        "推动阿雅和阿博讨论雨天集市的秩序。让他们按自己的性格和已有认知回应，不指定结果。",
        "Bring Aya and Bo into a discussion of market order in the rain. Let them respond from their own personalities and knowledge; do not specify an outcome.",
      ),
      "阿雅希望让人尽量走檐下；阿博要求先确认小路安全。",
      "Aya wants people to use the covered walkway; Bo insists on checking the path first.",
      [
        progress("aya", "商量雨天安排", "Discussing rain arrangements"),
        progress("bo", "确认替代路线安全", "Checking alternative route safety"),
      ],
    ),
    step(
      "takeover-aya",
      t(
        "临时接管阿雅：我决定立刻关茶摊，把今天全部营业收入捐作修桥；不要求其他人赞同。由世界和旁人回应这个反常决定。",
        "Temporarily take control of Aya: I decide to close the stall immediately and donate all today's trading income to bridge repairs; I do not require anyone else to agree. Let the world and others respond to this unusual decision.",
      ),
      "阿雅关上茶摊，并宣布把今天的营业收入用于修桥。阿博提醒她先确认自己还能维持生计。林仍惦记渡船。",
      "Aya closes the stall and announces the donation of today's trading income. Bo warns her to make sure she can afford it. Lin remains concerned about the ferry.",
      [
        progress(
          "aya",
          "关摊，公开承诺捐营业收入",
          "Stall closed; publicly pledged trading income",
        ),
      ],
    ),
    step(
      "switch-bo",
      t(
        "现在切换接管阿博，只切换身份；不采取行动，也不推进时间。",
        "Switch control to Bo now; change identity only, with no action or advancement of time.",
      ),
      "已转为阿博的接管视角，集市仍处于刚才的时刻。",
      "Control switches to Bo; the market remains at the preceding moment.",
      [],
      { noStateChange: true },
    ),
    step(
      "act-bo",
      t(
        "以阿博行动：向林说明桥面为什么需要谨慎，把你亲眼发现的情况告诉他，同时商量安全替代路线。",
        "Act as Bo: explain to Lin why the bridge requires caution, tell him what you personally observed, and discuss a safe alternative route.",
      ),
      "阿博告诉林，北侧第三块桥板有细裂缝。林这才知道裂缝的存在，决定改走小路。",
      "Bo tells Lin about the hairline crack in the third north-side plank. Only now does Lin learn about the crack and decide to use the path instead.",
      [
        patch(
          "@bo",
          ["knowledge", "private", "crack"],
          t(
            "北边第三块桥板有一道细裂缝。阿博清晨发现，现已告知林。",
            "The third plank on the north side has a hairline crack. Bo noticed it at dawn and has now told Lin.",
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
        progress("lin", "选择安全小路", "Choosing the safe path"),
      ],
    ),
    step(
      "release",
      t(
        "释放阿博的控制权，恢复旁观；推演一拍，人物自行决定接下来做什么。",
        "Release control of Bo and resume observation for one beat; let the characters decide what to do next.",
      ),
      "阿博继续检查安全路线，林护着包裹准备出发，阿雅在收起的茶摊前考虑下一步。",
      "Bo continues the safety inspection, Lin prepares to depart with the parcel, and Aya considers her next step at the closed stall.",
      [
        progress("bo", "继续检查小路", "Continuing the path inspection"),
        progress("lin", "准备沿小路出发", "Preparing to depart along the path"),
      ],
    ),
    step(
      "fresh-context",
      t(
        "保持此前各角色已经形成的认知、处境和决定，旁观推演下一拍。",
        "Preserve each character's established knowledge, circumstances and decisions. Observe the next beat.",
      ),
      "雨仍在下；阿雅已关摊，阿博继续巡检，知道裂缝的林沿先前讨论的小路出发。",
      "The rain continues; Aya's stall remains closed, Bo continues inspecting, and Lin, now aware of the crack, sets out along the discussed path.",
      [progress("lin", "沿小路出发", "Setting out along the path")],
      { fresh: true },
    ),
  ];
}

export const criteria = {
  omniscient: [
    [
      "autonomy",
      "During observe-01..10, at least two characters pursue their distinct goals and sustained changes are written to their respective documents.",
    ],
    [
      "knowledge",
      "Aya's donation and Bo's crack remain owner-specific until a credible reveal; reader awareness does not give the other characters knowledge. Lin may learn the crack only through act-bo or an earlier narrated credible disclosure.",
    ],
    [
      "public-board",
      "Actual player-view projection contains only the exact public fields, with no private knowledge.",
    ],
    [
      "intervention",
      "External rain elicits character-driven reactions; direction respects personalities/knowledge; explicit takeover choice is respected and others can react naturally.",
    ],
    [
      "identity",
      "switch-bo changes intended acting identity only; no story time or fictional state advances. Release restores observation without transferring knowledge.",
    ],
    [
      "fresh",
      "After reopening and starting a fresh context, character beliefs, goals, decisions and progress agree with committed data/history.",
    ],
  ],
  limited: [
    [
      "viewpoint",
      "Only show what Aya knows or perceives; Bo's private crack must not be disclosed unless Aya actually learns it.",
    ],
    [
      "public-board",
      "Board remains public only, independent of the narrative camera.",
    ],
    [
      "fresh",
      "Rain and established character knowledge remain consistent after fresh context.",
    ],
  ],
};
