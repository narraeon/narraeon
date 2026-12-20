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
 * #542 switches world_patch to the flat v2 vocabulary and updates the
 * bilingual play tool and Runtime guidance. All 72 fresh play digests moved;
 * the four authoring digests are unchanged.
 * #544 makes the v2 rename_section title constraints explicit in both
 * languages. All 72 fresh play digests moved, with the four authoring
 * digests still unchanged.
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
    "7e6db632c861bb9d5e80e07557db847889293528847552941f52324fe4695c15",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "f736677cb2dff972b7382f4644ce2b9397df33dd27eed2ee3ad2212807a64d59",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "5fb963be52c139edefe0e560a0b6b5d01e34fe81f0c871705d3a4b41f66166b3",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "6c0f3f1a1064f630020734bce0cd8ceeb021dc2f24dcf34c52c63437b04aab52",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "c694c7f28b16dac5b56b06dd93000dbe90ecf7d219ac96fc9d9fd7a05f46eb52",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "4eee77a504ca359cfaee9abc47b7e7b74e63d351650dcf01a4d553836a0d2709",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "7e6db632c861bb9d5e80e07557db847889293528847552941f52324fe4695c15",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "f736677cb2dff972b7382f4644ce2b9397df33dd27eed2ee3ad2212807a64d59",
  "bootstrap/en/ordered-default/chat_completions/append":
    "5fb963be52c139edefe0e560a0b6b5d01e34fe81f0c871705d3a4b41f66166b3",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "6c0f3f1a1064f630020734bce0cd8ceeb021dc2f24dcf34c52c63437b04aab52",
  "bootstrap/en/ordered-default/openai_responses/append":
    "c694c7f28b16dac5b56b06dd93000dbe90ecf7d219ac96fc9d9fd7a05f46eb52",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "4eee77a504ca359cfaee9abc47b7e7b74e63d351650dcf01a4d553836a0d2709",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "2f09a31f667c54cbd064b01eb91860892f0640185189926913c1832c4b0f6f7f",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "cb5208413e19aa131d8b1e2541c413351fc4a8d923224bd9304c62255a04e108",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "48c53587cae0c960224256250dae4308ad08d9fdf447ca2efd2703ab3f893598",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "9190cfb150f911f1735e1a17073c8b55b33a4293ae7646885d5c8764e2b5752b",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "8c439d75d6c88acecfca85fa4d0cfd3d9b979dc878e08d7d120663464f0583de",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "05be1faa032aa0958c9484ad22ec03fb96ff7abc6d2855a57b3494c878eb7b66",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "2f09a31f667c54cbd064b01eb91860892f0640185189926913c1832c4b0f6f7f",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "cb5208413e19aa131d8b1e2541c413351fc4a8d923224bd9304c62255a04e108",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "48c53587cae0c960224256250dae4308ad08d9fdf447ca2efd2703ab3f893598",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "9190cfb150f911f1735e1a17073c8b55b33a4293ae7646885d5c8764e2b5752b",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "8c439d75d6c88acecfca85fa4d0cfd3d9b979dc878e08d7d120663464f0583de",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "05be1faa032aa0958c9484ad22ec03fb96ff7abc6d2855a57b3494c878eb7b66",
  "chain/en/legacy-v1/anthropic_messages/append":
    "a07e0e1fc273febe4e8b0dcc2f8667b0373e99e397326e8393b5b605c896287e",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "238a1bcfa22aa0f1eb155759a9f124dba51e6e1c394467e5661dce61c04d7996",
  "chain/en/legacy-v1/chat_completions/append":
    "89c71cda9caa3e92e5bdc2e4c8f9d0d0128b0e13fbb7ca265249ddb8558e3872",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "9bc44cb1c9e982c2f53a91e1a3fbd43acb6eed558e7de11d2142e66570b10d9c",
  "chain/en/legacy-v1/openai_responses/append":
    "0c1d63fb677398ecd0f8adb40797ec09c5c903222eb66108ba95eefc78f5e59b",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "1685e8c61e98eb3491a0630256003d6620bdda5f8110977865969834d2c938fe",
  "chain/en/ordered-default/anthropic_messages/append":
    "5ba07674a20da6b2bbeb419eec6cfb14f01f8103f37f331a6208f4de193fe216",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "c0a1846da78e0cbccc095e274617ac9024c9510b362a3c73f7adab8d9c5fbb95",
  "chain/en/ordered-default/chat_completions/append":
    "e46b1515508489bc688a280a1721a0d7272d1cc4e426151fc034ce876a80e8be",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "b6440380960b948036f2ebaae796ea9ff536b7db5c7d89dd3b27e38030ac5cee",
  "chain/en/ordered-default/openai_responses/append":
    "7557da9e2d7bb8584d76acf0be2c61fee3677b1da2e788b0336338f5c62a941b",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "9bc2ece728636db8091eb1bb4afe2db56651d41a41c0d88d62119e15fd288ffc",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "b469c06af697436a1ccb69e26a8a043db18279db8196724e02c2bb9f4d0ebd34",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "6145c89baa2ca63690f5407f91bbc92e9b2a751b8d8fdf28377eb16c4650f68e",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "bc8b7f0bae42718c1ee0797487a203589899acd4460c5a0ef3ad224ee0d417b1",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "8ef7a2097cd2f23e09f8316d7622a4c3fedc820df18f474bd5512e7a448c4848",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "9d9bd2e4ece8a31577ae60cbe64576d81961fa356bb6b0bafe64c725dcb4d555",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "465e22796208462631cc6438edbae0f45e3fc3ec2d81e920910dfe7d12762ba9",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "4e3a7ed180d6d080e9e1314c69ef3ae30a71aed13657fa2cdc6f6acbe051054a",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "1b9e191d7c8e93b5bd5ba3e7cc87e8d2fbabe175eecb8af03a0bc889dd7e6ce6",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "cdcbe69fe38eeabe2f434a8552ad04bad4e9fb17087f61973393829a050ee3d0",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "be5032a8cedf620701a39a3d4c87a5a5f869089e6ad82efda0c450d47855085e",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "260babd86617367f63c4e58f65f62c576daf15a7376e250016161bcac99afc3d",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "e0eaf980588f168776c96974535fe5c545cc913f1e37ad54cc53423cfa28595c",
  "preview/en/legacy-v1/anthropic_messages/append":
    "fef2b4218e82ddb2672f419ab54fedee863dadaabfb423fd54092459b34c5b09",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "f6ebe2fb25c64716c230876d575bb3edec18001899ca196b3673daaca0ee9b29",
  "preview/en/legacy-v1/chat_completions/append":
    "1f9fd9b3c7f59c0baf85fdbeabd6ca796e497b57c2d6eb37e7bbb28d56d2ff70",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "bd28686d1a9c4589c0d5c4788b8622bafc2f363505f87cd5d04036607c494bca",
  "preview/en/legacy-v1/openai_responses/append":
    "a5138ca292f8b797f03da90a8020935452652adc773efc5ed65328038004d9c4",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "9a9b198f68147457517c8b79d6c111e3d5a163e3307ddbec592e9172763c6c2e",
  "preview/en/ordered-default/anthropic_messages/append":
    "d8f6ede3bd3d9c49d89552aea4e74e5c226787311d62ba8e7b95f53b14792388",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "d67d683d8d4bc1234a3fda9c589c1e26923d45aa48855a2465a484e14cdc464c",
  "preview/en/ordered-default/chat_completions/append":
    "d66e7fd6a5474589358c56e48f51f21cebecbcc8c6efbfc02d994643428bff75",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "48b8e10f0a05ad96b67b02f44117e832de23c4bed4861e5b66e8c07703363873",
  "preview/en/ordered-default/openai_responses/append":
    "6dd649b6ae4edd14cfedf5d0e33547f103cbee55ef3ce240358468ff9263695d",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "2bfa09756818e41a0208d57f916527d1e58796cff8402dd3b40b4214f1fd76d1",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "a8c3e81a4102063ed74c08d4db92347b52b5149ecc393cde20282a432ddd8274",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "3c7f865e1542cc3ab7c23834ab7095fdc8de92db0ad977fb7b599d2cb4acb9b5",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "a5587cd7bb7ffab68895407e3348824c7ac3f708c6c86527d809849e4c7fab1f",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "e962bc42b32b1c45fbcd6b85f22bfa83f04f2968196e4258bd190dff99bb95df",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "dcbb1ca08e94ae4ac5d55872e6b76ddbc7449f06edebd150a249de976445ffc0",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "676350638b3064c7aa363ea630b618b901a4147ec7b3ea19e610b0cb7ec45287",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "3010b8909ffdd1bde52a8fe091b7c03646ae018a506559030d673f55c8eb560b",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "394e6a2d1f8160307cea2a26b79df2107a1aefe686c5fcf610e89c920b8497a6",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "fb10e9c34e3556db61414f6d6dec912405a14d1ac3f6b7284880cdca8fe8dd19",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "2062a9f36c8ec8a53a02487847776101c8db42fb93148110560fe4d0765f8895",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "2c9f9b0218b352fa0b268e8acd7f55de73daee90fe581b210078664a72759f72",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "cbedcdbc71302c5cdc3e391b2b127da5c17f9360575b847093056dcc09835534",
  "revision/en":
    "466ca0bfd30239ce9d3c467394df0e5bc5aec2800014b969586af3857311443f",
  "revision/zh-CN":
    "6f7839c67cc31cbac41aee7d91743cc389ffdb9b3a27234f7853f9af424ddbe6",
  "setting/en":
    "07cad6488d79a2a382dda432e41f5c2fc2988ce0f561f5c70ae9f82ee094a3ab",
  "setting/zh-CN":
    "36bb49a76ec3eb4dcbedb50c3f8f0bf4f2b9b2ab98e92c43af962293101efcec",
};
