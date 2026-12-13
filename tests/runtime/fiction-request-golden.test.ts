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
 * #411 lists future tools and folds default reminders into author summaries.
 * Only the four authoring digests moved.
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
    "939f28aefadafaab2b80b9600b3c8a5a3d82777565a03054b325128a07c9f44a",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "24aa1ade7f4c2fbb764cc3920ea6f94c999af3b177e253b594f41963ea342ac9",
  "chain/en/legacy-v1/chat_completions/append":
    "725350c61f85bda16760421527b3498c7d1848b9e2d4f166cd6c6121c71d062c",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "a3d88e3149fad0b874cd2499593a99ef274f66653ab7e03fe75ad0f4b6776ffa",
  "chain/en/legacy-v1/openai_responses/append":
    "a0f547e59b2948d5ba216e5e9a6025012fafd7ebc8830a8e3d49cd08e6745a76",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "0457c3eeb958eeb3facdcf7ccd697b95413003897af9fee0dda3c88da47cdaab",
  "chain/en/ordered-default/anthropic_messages/append":
    "4eae3b814b48818f4ca6e2a3c4607611ae9d5df24d49ea80316b54a89f7d3699",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "0fff8a6f0a0c0095edd51ae21ef0bea0f14ffacc318872bdacbdd7aef2b881bf",
  "chain/en/ordered-default/chat_completions/append":
    "40168d6dfaa675fddf27753b1af7c3d77f54c2967fc22b517087a4076d9ca3d5",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "d4e48b9b34efda41094e73ab91f9efa254e2c3ad2446d409917d93a0bbaf4871",
  "chain/en/ordered-default/openai_responses/append":
    "d0b1b380adf67190c4c680ddff7120509f11cc506b292c7fdd410d5122240e19",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "6a308be521b316b214d0986b13c3b688e754950b4fcf4c1b6764c5e1f49b7146",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "21cc914b9cba699c976bc7a0e1a1d7170eb8c172f4d9bd5adf749b3fc9794ef8",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "af95024f2c0dc7e4027e265057d4b3d2356db1feff3ebf246487fca3f132f38c",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "87dcf4435554e26e6714576748d7d1c53fe48fbdaadf55c62a169db2eddaad08",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "35f32849b13af6afd1854b61f2397cc030a76139d4b1156de4cfd706b70d215c",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "bdce147ad1b0edf04d5e32b8b412ba1e930751565965196a4b706a61841f2834",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "cccb7efaca753316b06a1e078597387b291a608ffdd76b784a512146be30481f",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "6193b3600324bcbd83474afb548a9c4d32463047959f55da203c243fc970b34d",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "d83f156e91e4e46c6e8f6cffc031f5311594928b44bce92b45cd89b290a0477a",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "c2019caf620ba52cb2d55b35488f68ba1dee6b8ca0d410cf542f1214aefa43e2",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "7868951ed15cd4385098edc1790f9fcdb689e7ce8bf49579ebdb4e4f3fd33336",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "354979b23119fed95e330b7915c96295067e5b5b01f45c38fbfecc172e69a376",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "5989ea1911c5ca77b39035660c61fbda0fb16866c5539e978071fb34fe937ae9",
  "preview/en/legacy-v1/anthropic_messages/append":
    "3167722281ef0f79732face419356c9030db9a69687f2b99c644d67f0a378fc3",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "d145ca7990eb0fcb3a048c78bf051c6348b2284eb2e68aafa9f448def72bfe22",
  "preview/en/legacy-v1/chat_completions/append":
    "92e927eb7b96ec4a94935046055334a6368c612a7ad9c21b1b882eb67980f718",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "eb94fc2478fbfda5baa32649e0d2f7db862b0a7b72c86e32707b590502995786",
  "preview/en/legacy-v1/openai_responses/append":
    "c146c67b8f3a8db040cafd0b99236086ac8c3a4276864c6cb20df73848cb98dd",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "c4cc1178be9e32122635d1567871165c5bad2c7f2939293d604d9780c839ef26",
  "preview/en/ordered-default/anthropic_messages/append":
    "c59be8833575cb04a5705f57196bbd3bf2c02d8489f33714cf5d7a183155c5ee",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "a2b6560c88ce8b40e605d930974ea30e46e02e144b917b22c6e068917a79f9a1",
  "preview/en/ordered-default/chat_completions/append":
    "ad4d92d4af459c1407f34fe9b8483708b1af5412a514b335d82288d5706e8c4c",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "f54f3ba5a04c9d9e68cb1b7af6d75faad9186b3fc48d36f7272f79f0c08e9154",
  "preview/en/ordered-default/openai_responses/append":
    "e973043ce5b79f006f20d39653a22738900ec2abe46444c87e054566f7a58f3e",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "4248cb11c84a2e7d74c098b8b9782aec108ffe3dc8cd4be425dbbeb6a41b2de9",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "4254de3d1dc3cf30d74362a0fd95d3d12e3c0be7eca8dd03c19bff659f7235d8",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "4e95add65988dd56fa7a99d9272e318b930bc4fcb736fe4c464013ecbe26060e",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "68367b53f51287d148aac7c99a4343edb75865382a5dc78212b42eae90033223",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "c33ca0ea5076022382c3b629ac62fa1a0f2937e5b0a4890f4e0b9b925b19b10f",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "4d109750bde55d8db59e0e7b1e39140f39cb6f8b62fc6fb21c0fb0e6b576d3b1",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "41f11028fc830cf2906f99d376e94bc27259ea61d90573260290d2ab8f0ce971",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "12f0a898e67ae55747668e35d21c564da1fe5095801b7687599347bf34412aff",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "1a6d56137e76277b2a06eb42ecba09c72f3746bf00d57715a8739e75ec2e93f8",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "29c44223449ed948ad8cf10cf9b7a9a06fcc7ca295f7a66aa710ae1273d45b1a",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "40720b1360c86dfc8766fbcbe2341947a18f6a690c45b7dd012e33b309a22a1e",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "2b59a08baebf6af02ea348aa6c6ce3ecfcda469e34c6df05b32a641d292b54a2",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "d2c074a5df8dce5d75148ab8a640dadc1e988e646fb9567d6468789a6e17b228",
  "revision/en":
    "eeb94005226797f6b08cf82a50fe816807f9c94888224f1a7f6ba52de6ba4ec5",
  "revision/zh-CN":
    "1e3cef5735830c23089a8bfefef5a31155a1b51f294287df389356e7b5855fdb",
  "setting/en":
    "1c4c92dd56f941b0866308cbeea7099dc5b9d62d11e72f2e79fca2f0227bd7e4",
  "setting/zh-CN":
    "2c31203169923bf59a06145920d727f37b66ff3a15242f0e527c226743ea05b8",
};
