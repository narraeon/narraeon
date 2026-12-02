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
 * #504 promotes the bilingual #347/#349 prose block and summaries, moves
 * multi-person questioning into play.stop-beat/play.scene, and tightens
 * in-place view/disclosure reconciliation, prose-save alignment, object
 * continuity, dated relative times, private-knowledge boundaries, and
 * idle-chat write restraint across play.facts, play.save-timing,
 * play.ownership, and play.situation (#349, #354, #401, #410, #161).
 * The 48 chain/preview digests and four authoring digests moved; all 24
 * preset-free bootstrap digests stay unchanged.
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
    "20558cebfee2c5450acb8917e832849df84c22b122b006dbdde864e97d3ce92f",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "94da90826910971ae96abec0cb89d0ca539c23cc8ff1d7ab275785113aa2161b",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "941a54a8905bdf1aaf6ecb3ee83caef9a6468e8ddc37810ff079813408c5a9f6",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "9a67a369da2ce14035e8b4a293c4f94200ae1a958b5170d793c89b2b5dea140e",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "17372d64f595062e165d5008896348e63fc64ef8fb5d9cc162978f215fd0fafe",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "4804c7ace09e6888b3ce3dbc09491418f04137adfb9f179c0d310c74dbc7b177",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "20558cebfee2c5450acb8917e832849df84c22b122b006dbdde864e97d3ce92f",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "94da90826910971ae96abec0cb89d0ca539c23cc8ff1d7ab275785113aa2161b",
  "bootstrap/en/ordered-default/chat_completions/append":
    "941a54a8905bdf1aaf6ecb3ee83caef9a6468e8ddc37810ff079813408c5a9f6",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "9a67a369da2ce14035e8b4a293c4f94200ae1a958b5170d793c89b2b5dea140e",
  "bootstrap/en/ordered-default/openai_responses/append":
    "17372d64f595062e165d5008896348e63fc64ef8fb5d9cc162978f215fd0fafe",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "4804c7ace09e6888b3ce3dbc09491418f04137adfb9f179c0d310c74dbc7b177",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "339a3b62c4429ef79e90310beaff2ad074a05c9809f1640bcdc94d9ccac53c5e",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "43feff88ec7432ca38c2cfba3da89d009880401422e8c9f043fab69ff2b6e228",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "f3ea62c2ca2ace0eced733b7cdbc6442fe8c88d805831f68d170a533b16236f3",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "d569d50fda93c0d92df0ea580af5f9d7d119bb67758f29309c27f5591da364be",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "7185a7b758e269405a5a65204903b47a548aedae8f18d78a2d4a67bbdb7228fe",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "8e985e0d6d67a4928bca09fc6befd1cb4b73e52a2f68157c97ea3084ba5fb0c5",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "339a3b62c4429ef79e90310beaff2ad074a05c9809f1640bcdc94d9ccac53c5e",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "43feff88ec7432ca38c2cfba3da89d009880401422e8c9f043fab69ff2b6e228",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "f3ea62c2ca2ace0eced733b7cdbc6442fe8c88d805831f68d170a533b16236f3",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "d569d50fda93c0d92df0ea580af5f9d7d119bb67758f29309c27f5591da364be",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "7185a7b758e269405a5a65204903b47a548aedae8f18d78a2d4a67bbdb7228fe",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "8e985e0d6d67a4928bca09fc6befd1cb4b73e52a2f68157c97ea3084ba5fb0c5",
  "chain/en/legacy-v1/anthropic_messages/append":
    "391a74f2028fc69358575b87a9daf217cdef5f845a805ab75b2d7571cf922c5d",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "be0aea91b9fb919317927aaa86ba9d488b33768e86f995903c8a110b17426983",
  "chain/en/legacy-v1/chat_completions/append":
    "98a5f45bce2810335e27e94d5d7997adc73854edc44a4d893e7e2c45b4661303",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "dd3cdab04e0bdd8026fc219b0a0e32a3fb04dbbb9e18f27e068a3892395e1f26",
  "chain/en/legacy-v1/openai_responses/append":
    "7e4758747ca0d50e3e056aa3da5b87e51a497609cc4485bc469f2ab7ffd47921",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "0f32a220c9b1b4a1684f8d8ff298071e04f09b96b48bd85e6065ac72a86e6e43",
  "chain/en/ordered-default/anthropic_messages/append":
    "1d5fe0ae5227afbe0bb9c0af0c8f70a64e7b7b8e5d257a5c9041629b71495062",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "4dc56305f78ecfd3f1c7b80893cb7d3109a0b120e7d864dc7c26c6480285702a",
  "chain/en/ordered-default/chat_completions/append":
    "874f6960003069053eb3cfa243854d2b909b0b88298c155f4507743e515f4785",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "d4f259c72a5a330302b0ec553838a827b754d28095c31b03cb3175a1d47e6fbe",
  "chain/en/ordered-default/openai_responses/append":
    "755810ae08e3cb9de33a19e3bf1ed092801c4c5744bcac2b583f3d15e29b38b6",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "f68264cc8aa06c753574c3c29b2de5918ee4e7ab886fdef16ecf0a9c0acf45b5",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "6a8a56258866195989b7018d57d7c3b45bcc353db9c409949b00406a66826d1a",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "bb98d2a714b71889108e7e2eac0ec553c11835e0accd683e4dd2c1cf2fb64445",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "b03b1d4290e48e1c65caeccc79a1fb9cc67e0d701774cc7eeb4fbbd6392b4c1e",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "8879d145f0dab2bd1a49b66f1aecb9a6161c6899ef25cd03e5e6ee3ddfada2f6",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "305cfa159e339648c0196c4989267528c468e77a5bd003e940b1e15e2b1b2dc7",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "97995b7a09443882d764a97b7cd6ea33e0ee52d4e0797a20b2c1e5aefa9bbfed",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "c20d7614d83b9e6dee68ff4de71bade143ce493202531ec942792ca343c7f1d4",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "7e71b14ae1780721fc88b47ba85804ad8ccb231facc4e4c868eca7964f42534a",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "e3cade2e2b5fa95403d1121cc2d8309e6a4a78525b97bb0a0fb89874e6d52923",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "00e2017b8fd6ea6adb22818595d4ba02cc41c258a1d75a095a31d7987a6990fb",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "117309dbb44807fb297e9b198552cb4ed9fb132bb7a327b3dc68adb934c6089c",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "9879f962c30f6349b2023bbd914e29ad14b852317841884d1a3b7114d66f7c12",
  "preview/en/legacy-v1/anthropic_messages/append":
    "453a26be63d407346b96cd0a99a24eef73026bf817a25f7d30a361687e429ae8",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "aff444bdd1ac4861ffd91974d4e28f3e0d9e928216aa9486738b97ca605373f4",
  "preview/en/legacy-v1/chat_completions/append":
    "5231edf7ad0e18abb60174e5d7eb14792d3d38cf7204cb8f81dba2491eb44ad2",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "f0953ce02a6d635260009fd2ca189acc4bd9a5079f33433e8e51ccbf8739de8e",
  "preview/en/legacy-v1/openai_responses/append":
    "09a44574d21b581619203d3da10eaea471d9b962b1bf27b74904c1d9637e4a74",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "ee4e3d735f629e5c025bc1a4b7827ad4d584015a007c587b3725612d80725a4c",
  "preview/en/ordered-default/anthropic_messages/append":
    "3feca44322a84d8ffa915b5f9b8ac8604121f9459e83b8cccb99741f5e1ef173",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "595501a7772b2e1afd5aacb457f2155954220e77fb4c8a5d65e7e97243010088",
  "preview/en/ordered-default/chat_completions/append":
    "8faa948c49a9bc668170257e4409145fb0d1bd12331d7449a0a950dc80b2c5a2",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "dfadcd8c54a3c85a3952e137ad6544808a245d969e61bf4cac9c51117f4e81a6",
  "preview/en/ordered-default/openai_responses/append":
    "3e3990c26eb7cdf6f6af89950561a006a0dec06a53088591a3d0e18b534675e6",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "4b938693ace950dfaba448c8a593c2ee4dcfe8a5d74b25fba112048dec96ac80",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "fa0970acd103248ac5bcd689def428a122278f01d854bdc2bea6d523fe98add9",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "b3c2946b87a9cdc485c5bb8a6329505c035117f3c020bdca11ecfb5afb6d6204",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "bf078cd84946554e302d9679439ae2db5033701ec51e4017ce8d6e25b393d38d",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "38e39f22f1a2d26e5ab81cea6ec3d34d8f098e6195a61af51d5814d6da1e66f7",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "104c323516eab0ea6c4087aff9968250e167808a620a50da2abc10ca96ee4483",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "210890ebed90aeffa103c042e27bcdf22dd8e726eeac6212d8b1c693c720fa94",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "828741dada891531fa0b3330a062467ba0a6ba7758ab6d23246e3cb1638cea15",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "a31912711dd99d7ecf3d3f34306981f9d13b82c684b395f5713e862cc2223b79",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "3927423b079df2e54b4ff1365fdd7f9f6b7761466fb46885d5ab94976895e53b",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "193bb6fa31ff66ec118c5289d84944f6dbe0c1a96c53f0c68fc3dde1a8356e3c",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "f717983b004b29b0623ffc1ad69ca39d5aa5c8a083d089894a2d234c4e15e8d3",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "faa5b2e5dde8aeb7c77b2cb4269bcf3fa98ca835ca3c4241909447f8988d55b7",
  "revision/en":
    "6e0c761c76cb9d82ccd003452a3a9fd667dd8c0d421718f6573c4beae0b648b7",
  "revision/zh-CN":
    "a2db4215c71c800a6216d96b4fc26d50c19e5f4d54b702829471d2fa95b9061c",
  "setting/en":
    "02487a8b81b7c05f648446af5127bce1014d284f4781664e03b1abea31a3fad2",
  "setting/zh-CN":
    "1740bd0a2398a50a336ca6541963da298d77b3edcba782f419fd45507635833e",
};
