import { legacyDefaultPlayPresetFilesForLocale } from "../support/presetFixtures.ts";
import { createHash } from "node:crypto";

import { fictionGameplay } from "../../src/protocol/gameplay.ts";
import { describe, expect, test } from "vitest";

import type { AppLocale } from "../../src/protocol/appPreferences.ts";
import {
  createMinimalFileNativePreviewInput,
  FileNativePromptCompiler,
} from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import {
  defaultPlayPresetFilesForLocale,
  parsePlayPresetFiles,
  type PlayPresetBinding,
} from "../../src/runtime/play/FileNativePlayPresetStore.ts";
import { settingImprovementToolDefinitions } from "../../src/runtime/setting/SettingAuthoringTransaction.ts";
import { worldRevisionToolDefinitions } from "../../src/runtime/world-revision/WorldRevisionAuthoringTransaction.ts";

/**
 * Fiction requests are the compatibility contract for tabletop work: every
 * compiled logical message, tool, provider payload and cache identity of a
 * fiction world or package is checked against the last intentional prompt
 * change.
 *
 * Provenance: the digests below were regenerated after main 83b6139, when the
 * four composite author blocks were split into single-rule blocks with
 * exclusive choice groups, the history tools lost their inline usage guidance,
 * the world_checkpoint description was shortened, and the per-send turn guide
 * joined the ordered bootstrap. All 76 digests moved: the tool descriptions
 * reach every request, including the 24 preset-free bootstraps.
 * Later, the turn-guide header and the author-side turn-guide block were
 * reworded to name only the suffix's sources (preset, world, player's request
 * for this turn); the digests that carry them moved again and were regenerated.
 * Later, the world_patch descriptions and prompt sentences were rewritten for
 * upsert and per-edit settlement (#113); the digests that carry them moved
 * again and were regenerated.
 * Later, the world-revision summary in ordered-author-prompts named the
 * read-only history tools (#118); only the two revision digests moved and were
 * regenerated. Fiction and preview digests are unchanged.
 * The shared main/follow-up tool universe and phase instructions (#152)
 * changed chain and preview digests; frozen requests remain unchanged.
 * Gameplay wording (control/gameplay.json mentions, bag guidance) reaches the
 * model only for tabletop worlds and packages.
 * Later, the world-revision author summary (#116) states that existing state
 * documents may be deleted or moved under the reference-blocker rule; only the
 * two revision digests moved and were regenerated.
 * Later, the directory list tools (state_list, setting_list, world_revision_list)
 * dropped limit/cursor and return the whole directory (#120); the state_list
 * tool description moved in every request, so all 76 digests were regenerated.
 * Later, receipt boilerplate was trimmed (#124): history_list and history_search
 * receipts, the history_list description, and the setting_patch rejection moved
 * the digests that carry them; the regenerated values are the current ones.
 * Later, checkpoint policy and ending blocks distinguish completed events from
 * key responses still pending, and mechanics explain recent-history fallback
 * (#128). The 52 chain/preview/authoring digests changed; the 24 preset-free
 * bootstrap digests remain unchanged. These are new compiles, not frozen retries.
 * First-play opening guidance (#156) changes chain and preview digests;
 * already frozen requests are not recompiled.
 * Continued-tool settlement guidance (#157) changes new chain and preview digests.
 * Current-focus, option and authoring guidance (#158) changes the 52 current
 * chain/preview/authoring digests; all 24 preset-free bootstraps remain unchanged.
 * Player-visible character knowledge guidance (#159) changes the 24 current
 * ordered chain/preview and four authoring digests; legacy v1 and preset-free
 * bootstrap digests stay unchanged.
 * Explicit current-player boundaries and shortened turn-guide headers (#179)
 * change fresh chain/preview and authoring digests; preset-free bootstrap input
 * also receives the boundary. Frozen requests are not recompiled.
 * Responses source-aware turn guides (#198) change the ordered append preview
 * in both locales. The remaining 74 compilation digests stay unchanged.
 * Ordered authoring adds control-file and Unicode guidance and shares the
 * play turn-guide reference with world revision (#233). Only new authoring
 * compiles change.
 * Batch 1 prompt cleanup (#245) aligns English turn guides, makes built-in
 * default prose/output wording genre-neutral, deduplicates consecutive
 * same-role provider headings and the redundant setting current-tree boundary,
 * trims play.mechanics settlement overlap, and cleans up option-group /
 * ownership / save-timing wording. The 52 chain/preview/authoring digests
 * moved; all 24 preset-free bootstrap digests remain unchanged.
 * Batch 2B mechanics, history-use-guidance, and base tool description cleanup
 * (#247) trims play.mechanics overlap with world_patch/world_retire, structures
 * history-use-guidance, and shortens base tool descriptions while preserving
 * world-revision shared history_* guardrails. The 72 play bootstrap/chain/preview
 * digests moved; the four authoring digests (setting/*, revision/*) remain unchanged.
 * Batch 3A authoring play-reference summarization (#248) renders enabled built-in
 * play blocks inside author.play-reference as concise boundary summaries while
 * keeping user/cloned blocks and active turn guides verbatim. Only the four
 * authoring digests (setting/*, revision/*) moved; all 72 play digests remain unchanged.
 * Batch 3B core play policy refinement (#249) tightens six default play policy
 * blocks (ownership, save-timing, facts, prose, checkpoint-policy, output) while
 * leaving default turn guides and authorSummary untouched. Only the 48 chain/*
 * and preview/* digests moved; all 24 preset-free bootstrap/* digests and all 4
 * ordered authoring digests (setting/*, revision/*) remain unchanged.
 * #243 names the orchestration in fresh Runtime and authoring instructions.
 * Only the 24 bootstrap and four authoring digests moved.
 * #269 adds localized play tool field descriptions and shortens their top-level
 * descriptions. The 72 bootstrap, chain and preview digests moved.
 * #270 localizes Runtime role headings for new ordered Chinese requests.
 * Only the 12 ordered chain/preview and two authoring digests for zh-CN moved.
 * #265 adopts the bilingual candidate play blocks and history-use guidance.
 * All 72 fresh bootstrap, chain and preview digests moved. The four authoring
 * digests stayed the same.
 * #287 updates the bilingual built-in authoring guidance. Only the four
 * authoring digests moved.
 * #289 moves repeated play rules into tool definitions. All 72 fresh play
 * digests moved, while the four authoring digests stayed the same.
 * #334 records the Runtime text locale in every compilation and the initial
 * preload notice in production bootstraps, so all 76 compilation digests moved.
 * #355 adds Markdown section operations to the authoring tools. The four
 * authoring digests moved, and the revision digests use the revision tools.
 * #385 explains full history replay before the first effective checkpoint and
 * preserves durable opening details in authoring guidance. All 48 chain and
 * preview digests and the two setting digests moved.
 * #394 clarifies play preload write scopes and localizes read tool framing.
 * All 72 play digests moved.
 * #398 distinguishes intended speech from private action limits in the default
 * continuation block and turn guide. The 52 chain, preview and authoring
 * digests moved; preset-free bootstraps stay unchanged.
 * #397 adds bounded scene verification and scoped edits to world revision.
 * Only the two revision digests moved.
 * #413 adds the content-package title suggestion tool and creation guidance.
 * Only the two setting digests moved.
 * #504 promotes the bilingual #347/#349 prose block and summaries, reframes
 * play.stop-beat around direct scene response, and tightens first-principles
 * in-place conflict patching, write-prose alignment, state/action continuity,
 * time anchoring, private-knowledge ownership, and write restraint across
 * play.facts, play.save-timing, play.ownership, and play.situation
 * (#349, #354, #401, #410, #161).
 * The 48 chain/preview digests and four authoring digests moved; all 24
 * preset-free bootstrap digests stay unchanged.
 * #410 clarifies the player-character subject in play.facts and adds
 * stable-topic-slot guidance for evolving player-view boards in authoring and
 * revision prompts. The 24 ordered chain/preview digests and four authoring
 * digests moved; legacy v1 and preset-free bootstrap digests stay unchanged.
 * #510 describes how history_search skips originals already in the model context.
 * All 72 play digests and both revision digests moved. The two setting
 * digests stayed the same.
 * #515 and #522 update continuation and in-world output guidance for both
 * presets. All 48 chain/preview digests change, with 24 bootstraps unchanged.
 * The four authoring digests also reflect the new play reference summaries,
 * guidance for revisions and reviews (#513, #514), and bilingual author patch
 * field descriptions (#519).
 * #411 adds future play capabilities and consolidates default reminders in
 * author references. Only the four authoring digests change.
 * Saved historical requests and user-authored copies retain their original text.
 */
function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function bindingFrom(
  files: Record<string, string>,
  id: string,
): PlayPresetBinding {
  const parsed = parsePlayPresetFiles(files);
  if (parsed.kind !== "valid") throw parsed.error;
  return {
    id,
    name: id,
    revision: "rev-golden",
    definition: parsed.definition,
    files,
    scriptsEnabled: true,
  };
}

const presets: [string, (locale: AppLocale) => Record<string, string>][] = [
  ["ordered-default", (locale) => defaultPlayPresetFilesForLocale(locale)],
  ["legacy-v1", (locale) => legacyDefaultPlayPresetFilesForLocale(locale)],
];

const providers = [
  "chat_completions",
  "openai_responses",
  "anthropic_messages",
] as const;

const locales: AppLocale[] = ["en", "zh-CN"];

function computeDigests(): Record<string, string> {
  const digests: Record<string, string> = {};
  for (const locale of locales) {
    const compiler = new FileNativePromptCompiler({ locale });
    for (const [presetName, filesFor] of presets) {
      const binding = bindingFrom(filesFor(locale), presetName);
      for (const provider of providers)
        for (const placement of ["bootstrap", "append"] as const) {
          const input = createMinimalFileNativePreviewInput({
            provider,
            modelId: "golden-model",
            contextWindowTokens: 200_000,
            maxOutputTokens: 4096,
            playerInput: "我推开石门。",
            playerInputPlacement: placement,
            locale,
          });
          const key = `${locale}/${presetName}/${provider}/${placement}`;
          const preview = compiler.preview(input, binding);
          digests[`preview/${key}`] = digest({
            compilation: preview.compilation,
            initialAppend: preview.initialAppend,
            playPreset: preview.playPreset
              ? {
                  bootstrap: preview.playPreset.bootstrap,
                  toolUniverse: preview.playPreset.toolUniverse,
                  toolStrategy: preview.playPreset.toolStrategy,
                  followups: preview.playPreset.followups,
                  cache: preview.playPreset.cache,
                }
              : null,
          });
          const chain = compiler.compilePlayCallChain(input, binding);
          digests[`chain/${key}`] = digest({
            bootstrap: chain.bootstrap,
            toolUniverse: chain.toolUniverse,
            toolStrategy: chain.toolStrategy,
            followups: chain.followups,
          });
          digests[`bootstrap/${key}`] = digest(
            compiler.compileBootstrap(input),
          );
        }
    }
    const binding = bindingFrom(
      defaultPlayPresetFilesForLocale(locale),
      "ordered",
    );
    const modelBinding = createMinimalFileNativePreviewInput({
      provider: "anthropic_messages",
      modelId: "golden-model",
      contextWindowTokens: 200_000,
      maxOutputTokens: 4096,
      playerInput: "",
      playerInputPlacement: "bootstrap",
      locale,
    }).modelBinding;
    digests[`setting/${locale}`] = digest(
      compiler.compileSettingImprovement({
        gameplay: { mode: "interactive-fiction" },
        contentPackageTitle: "Golden package",
        playPreset: binding,
        modelBinding,
        tools: settingImprovementToolDefinitions(locale, fictionGameplay),
      }),
    );
    digests[`revision/${locale}`] = digest(
      compiler.compileWorldRevision({
        gameplay: { mode: "interactive-fiction" },
        worldTitle: "Golden world",
        epoch: { id: "epoch-golden", baseHead: "head-golden" },
        playPreset: binding,
        modelBinding,
        tools: worldRevisionToolDefinitions(locale, fictionGameplay),
      }),
    );
  }
  return digests;
}

describe("fiction request compatibility", () => {
  test("compiled fiction requests match the current prompt contract byte for byte", () => {
    expect(computeDigests()).toEqual(expectedDigests);
  });
});

test.each([
  ["en", "The current orchestration declares narrative rules"],
  ["zh-CN", "当前编排方案声明叙事规则"],
] as const)(
  "fresh Runtime authority text names the orchestration in %s",
  (locale, line) => {
    const compiler = new FileNativePromptCompiler({ locale });
    const bootstrap = compiler.compileBootstrap(
      createMinimalFileNativePreviewInput({
        provider: "chat_completions",
        modelId: "preview",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
        playerInput: "Preview",
        playerInputPlacement: "bootstrap",
        locale,
      }),
    );
    expect(
      bootstrap.logicalMessages.find(({ role }) => role === "runtime_system")
        ?.markdown,
    ).toContain(line);
  },
);

const expectedDigests: Record<string, string> = {
  "bootstrap/en/legacy-v1/anthropic_messages/append":
    "28de0ab48fe812306e49b9700cbc12f8a0327fc3bd3d580fff37d5b8bfe965fb",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "0e53b5a13634e73836058019339d8125c4a022031862b00c3c8ad594594e7be3",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "2c5e6c6a26df3ea15a84342daf273303f736ab4642d1eb23951e02fc667d3319",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "9f440bb7c1838b1b0fbd0b2659de70b8d0da2533da75fe3595dae1a685cef7e1",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "f9bafbbdd9c35c11b67192307520291bdc2e32f682d1ce281864f15f001aa232",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "b7b2b8e47c6feb34f866b752d580a98348728fa501e4acdff05b7491099343ac",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "28de0ab48fe812306e49b9700cbc12f8a0327fc3bd3d580fff37d5b8bfe965fb",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "0e53b5a13634e73836058019339d8125c4a022031862b00c3c8ad594594e7be3",
  "bootstrap/en/ordered-default/chat_completions/append":
    "2c5e6c6a26df3ea15a84342daf273303f736ab4642d1eb23951e02fc667d3319",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "9f440bb7c1838b1b0fbd0b2659de70b8d0da2533da75fe3595dae1a685cef7e1",
  "bootstrap/en/ordered-default/openai_responses/append":
    "f9bafbbdd9c35c11b67192307520291bdc2e32f682d1ce281864f15f001aa232",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "b7b2b8e47c6feb34f866b752d580a98348728fa501e4acdff05b7491099343ac",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "4eb658db0e5be493be96061970d96360023b5438872a4d63c90b745de3cc3482",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "c62ebcb42af0d69b269d6a73f5cbe84a46cfbe5aa4f722e6af1bff434807ed82",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "18519391dd2fd340f8d0fd99f9861d99a7856692344c7cb7f77ba9f59147e3bf",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "a5b3fe7c5d2ee6ae0623e9734b299ae7613c07407a3ef79b83d934573967fd92",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "58f7d566b2693c0fa12414798db49b4a1a0133bf8c8c6a0d5e007fe25c7aa8fa",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "1583afb2088280776e607b49373367dc0887146311b86958b9bdab2dc9c93caf",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "4eb658db0e5be493be96061970d96360023b5438872a4d63c90b745de3cc3482",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "c62ebcb42af0d69b269d6a73f5cbe84a46cfbe5aa4f722e6af1bff434807ed82",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "18519391dd2fd340f8d0fd99f9861d99a7856692344c7cb7f77ba9f59147e3bf",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "a5b3fe7c5d2ee6ae0623e9734b299ae7613c07407a3ef79b83d934573967fd92",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "58f7d566b2693c0fa12414798db49b4a1a0133bf8c8c6a0d5e007fe25c7aa8fa",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "1583afb2088280776e607b49373367dc0887146311b86958b9bdab2dc9c93caf",
  "chain/en/legacy-v1/anthropic_messages/append":
    "5a2ba6c9e08fd4d73937a3d5c9f0015e201dbcea46a9921e03d6331ba4ca4df1",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "c952b6d79113431c2004969b13e9df8449efb33d648b1e84b425490369676b0e",
  "chain/en/legacy-v1/chat_completions/append":
    "2fa362aee465ee8b4d66a61c65318414659cd1cfc4a7a7c7ca21afffa1045d1c",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "36eea40b59b0b1a9aa2a8fb6aef2cf158350f1ea619d84fb4e836d2b889fc34a",
  "chain/en/legacy-v1/openai_responses/append":
    "6e3dbd7937f149e4aff8284188dfdc44778b2b33fdad10b419208a98788b9bc9",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "f793817b8c708d561019c75470cc3410cbb38a7abe78d9d58bc34ae8850ae829",
  "chain/en/ordered-default/anthropic_messages/append":
    "cb95a6323fb0d1f2723babefb4fc2a49d96f470157471ad662bc98e443d82533",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "3ee243532b9251fa5a2b4b96297f9661eb81d5b0d6ae2a6454c1d1a17bf770e1",
  "chain/en/ordered-default/chat_completions/append":
    "7ccefb68974e1f8f768c561a6d7561745d1e73adbca0d79b504fa4c9f0e8f5f1",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "2bef30fa4531c1e47a20a2c77f8f597065fe00a23e7b55ce27ead1ed859ea0d6",
  "chain/en/ordered-default/openai_responses/append":
    "d932bdd8ef695bf1cb42de47f6ca9d0838f3919022e7e71189a0baec10bf1661",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "d5c41cff4269a9feadd2296ad92a63f21a9af69eaf0dad00bed9081779859e20",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "c40246900ce77a2c6a72ebcf09ff882e46a643764ec7c42749c90013bc656e85",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "d0764d864ca521a5b0739046ad6802b5b7dc711580631f06d03087fbb5ed82f6",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "bf33a93c5afb0f206e8e62588d0a7742878f38856cbd4cd0ab02fe698bf55d77",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "8980cc759f860ca51ec341b84bd0f50c2b69c2eadab16c7e6645d7aeb38aa1a3",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "49b01ce1bbcfa779fb1a5839e06277eb85b10963c9643ba88bbbdecc6db96666",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "8bddd4f70179e96cb365ec8271d736ae0131cbfd70a79b84b30d666fe0ab7014",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "0544d91c84e5589a1d71a68f382f73dfb1e1d18b0cb300c824094f316dd42b83",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "5bfb2825fd2f466d2d45462a5f31d5bb389b6b3961ba0ff27ec621c786bf0126",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "1040274ac0e3118a3039b306ada5945d3d936545b085b437206e48e73cc10831",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "e8a98209c4058cb4fa49b5ecd227f0d5f1f7382260b0530febbb3d876dd879cb",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "989cb5d7ddc646ee1b8101761624a81b0f9c83475ceb8b24675da2d2549e4a98",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "909781b9df9242a289a48f6e00ab08fa053ff8490d478b8799f8239893cf7d2b",
  "preview/en/legacy-v1/anthropic_messages/append":
    "5d5f4809c6f8407a059cb7aa45d2f4ebd299999c14271b1c19055dd46becdbca",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "4feab220ec839b8741e0ac226d27bd1b95d14478cd686ec786233875fd5654a6",
  "preview/en/legacy-v1/chat_completions/append":
    "10662f1208d89b1849e2fa6521dcb18a6ada25fc6e2c7cc018f25c280859a882",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "5a49991eddee83f1aede25bc47ca78636b958926c5f2617198f864bd7682b3b6",
  "preview/en/legacy-v1/openai_responses/append":
    "42cad22e9614be509df690038e36b3084db25afbc042a447e99bb54f39e38341",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "c2e941e3134a114c898146a32f959e59752897966d66540bdf9d4b365937a990",
  "preview/en/ordered-default/anthropic_messages/append":
    "cf1f54659ebe45f616f1aa50517afe70b5cb5f30906fb9bd58008f0317a99500",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "a8f19d60464b57f21345d094518fce6469855bd9b05b50ab917c78957c58793e",
  "preview/en/ordered-default/chat_completions/append":
    "ab98121dbd9f702cbe5f0f843415812ab5f2ec0c67f857e04c2725457063a075",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "b079e6b41fa00695acfbcf8a6ec8c04d04ac7e5289624e2adc153674f1c7ae5d",
  "preview/en/ordered-default/openai_responses/append":
    "1ccf2fbc6403b230fd805ee3f2d31d5c06b259bbb07e0b5b84ff94d00a2216e5",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "ad5095a0cf24a5f913aede4fec694efc0833cf31a324dd66587e14cf8324d114",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "c001ba6a7d24758b64ea793e37e0567483826df8fe9a738928e072ec1a39a88e",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "e0ff40f9ef2242ab0a9734448d91068d0f80ba568fb533529674a45a71d8024f",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "815edd4ddac9c611c4cd9ae8abff24f22fce6d2022e9f8a7617a5609848caec5",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "ffd125726f66727a2c4823d416a0823fd08fb330385d024eea247ed276a3f36d",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "75a36ae448e0b1354c5e50e3896d4e578798f30457b7fb25938f7964d82c2adc",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "46023839bde36ef292a4dc5ea1c97ca902582ff16741cd741994d4dfb64f43d4",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "688966d5d1b6845dc7a7470c7a8be3929bf35ebd0eb26b051ff72d9460434e85",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "db3d9211622c70149a378bc99aa69c18a936b4b0a872b7463a3cc6cbef4a2e9d",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "fa7003960c729984df510dd679b15a165241b886dc1b214bccbcc5997265c9eb",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "4f3dcd0c22072c8a1ba175558aa85911d8d8acac29083120e7f7769382285a68",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "edbd40812b3482ec484aea12225babd338b1ff6e14a5101aa4861bfb543b76b1",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "db81720514828dd4e754e3dc29204768a32cecc20cdbab7c9fc02be9fe5aa25f",
  "revision/en":
    "466ca0bfd30239ce9d3c467394df0e5bc5aec2800014b969586af3857311443f",
  "revision/zh-CN":
    "6f7839c67cc31cbac41aee7d91743cc389ffdb9b3a27234f7853f9af424ddbe6",
  "setting/en":
    "07cad6488d79a2a382dda432e41f5c2fc2988ce0f561f5c70ae9f82ee094a3ab",
  "setting/zh-CN":
    "36bb49a76ec3eb4dcbedb50c3f8f0bf4f2b9b2ab98e92c43af962293101efcec",
};
