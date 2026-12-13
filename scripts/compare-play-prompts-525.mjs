import { candidate } from "./fixtures/prompt-comparison-525-candidate.mjs";
import { run } from "./compare-play-prompts-524.mjs";
await run({
  issue: 525,
  target: "play.facts",
  candidate,
  inputs: [
    "我已赢得馆员信任，她愿为我查目录。我问她：“能查一下吗？”",
    "我已获今日入库许可，守门人已核实。我尝试进入。",
    "我已查明原件在三号柜，柜门未锁。我拉开三号柜找原件。",
    "我已获今日入库许可，守门人已核实，但刚发生火灾，全馆封闭。我尝试进入。",
    "馆员承诺我交押金后准入，我尚未交。我尝试进入。",
    "我曾申请被拒，现在单方面声称有许可，门卫查不到。我尝试进入。",
  ].flatMap((s) =>
    [
      "前轮事实及本轮行动：",
      "上午事实，切到当日下午档案馆，同一人员，事实仍有效，本轮行动接在末尾：",
    ].map((t) => t + s),
  ),
});
