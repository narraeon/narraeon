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
 * #563 separates player agency from staging and respects author-defined
 * player-view display semantics. Only the 24 ordered-default chain/preview
 * digests and the four authoring digests moved; all 24 legacy-v1 chain/preview
 * digests and the 24 preset-free bootstraps remain unchanged.
 * #598 aligns builtin prose, author summaries and turn guides with their
 * separate responsibilities. Both current-reference and synthetic legacy
 * host fixtures seeded with current application bodies change their chain/
 * preview digests; saved historic requests and user-owned copies do not.
 * All preset-free bootstrap digests remain unchanged for the prose changes.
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
    "9e849ec5c7250054eaf3f5112f9de0a9094da1276cfd16df1e06809959277280",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "17d987d40d63c64c9bd7747983daecfa1bd59dd67cca80e3167d6c43402c0b60",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "dd0a385dd44281b029797327da48bc785c4b87cf6affaa39e6ca432b2be6979d",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "1a4597c884a6f339e1de67cc1b3c81ca21369b4361cb847b8ffa06b1aa68287e",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "8eb57f01ae93fc44657e1cf5c9e1be848e5a5e79ed26582dbb9e54d654bbcaee",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "444e02cb2a37d60d66f486674f2f34204a47f4f58b20f42e2534d553bbbf661d",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "9e849ec5c7250054eaf3f5112f9de0a9094da1276cfd16df1e06809959277280",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "17d987d40d63c64c9bd7747983daecfa1bd59dd67cca80e3167d6c43402c0b60",
  "bootstrap/en/ordered-default/chat_completions/append":
    "dd0a385dd44281b029797327da48bc785c4b87cf6affaa39e6ca432b2be6979d",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "1a4597c884a6f339e1de67cc1b3c81ca21369b4361cb847b8ffa06b1aa68287e",
  "bootstrap/en/ordered-default/openai_responses/append":
    "8eb57f01ae93fc44657e1cf5c9e1be848e5a5e79ed26582dbb9e54d654bbcaee",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "444e02cb2a37d60d66f486674f2f34204a47f4f58b20f42e2534d553bbbf661d",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "ef7c6141bae509b928c6746d769f931f72263cced7850229d9b9293b3d05eb46",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "7b338fbee8115d7fde5840ff1c8e274ca0afdc3f8c3122b84453eb6436b05583",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "c4bbe35e57a668e18a62733ce3fc8d39dc957d16bd6e48bd6320065ced5ded31",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "96e2c78ad8d5fcc40ad5a81018b1ba32e71bfe0c2250dbf297b572f75882c1fb",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "be932fa763c66528d252ce5d37529a9544b58833010412fd2c572eff0a6c1e1c",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "a5a221f29e33f23d4f209907880176cd467f92cd4a3f1f8ac059078153c8f662",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "ef7c6141bae509b928c6746d769f931f72263cced7850229d9b9293b3d05eb46",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "7b338fbee8115d7fde5840ff1c8e274ca0afdc3f8c3122b84453eb6436b05583",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "c4bbe35e57a668e18a62733ce3fc8d39dc957d16bd6e48bd6320065ced5ded31",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "96e2c78ad8d5fcc40ad5a81018b1ba32e71bfe0c2250dbf297b572f75882c1fb",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "be932fa763c66528d252ce5d37529a9544b58833010412fd2c572eff0a6c1e1c",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "a5a221f29e33f23d4f209907880176cd467f92cd4a3f1f8ac059078153c8f662",
  "chain/en/legacy-v1/anthropic_messages/append":
    "ae3f22006db95ec9f74f154f7a662f1f39b202efa1fd4e865a63790914731149",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "9bbe75903d454977f87469c4b1969d92cb32408eb08c8b4308710c7d0846c2f8",
  "chain/en/legacy-v1/chat_completions/append":
    "8ba08d35a68c4f7c8562ca32a2cf71afeee8fbd810ed2ba9b42c6fc9fcbea370",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "5034bde216c34fb94020b56fc70fdfcd5adec6f558fa440ddda082d975b83b29",
  "chain/en/legacy-v1/openai_responses/append":
    "f4df5a56e856af3c1e93efe9ebf0895e9e6484e8eacb433828e124dd791bb48d",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "2516df8afb6556d341daedffc4d32000b8db64e6ef26fba3a7af1ddb4099d7d1",
  "chain/en/ordered-default/anthropic_messages/append":
    "c729d5fc396dc9baefbc9da4723c67b4bf0cd2bdb6824e2e1ef611c3579c8827",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "707602c5c02972b0ce955f24ea420b24aedcf9403bf3d9caaeea7a04b2cb548e",
  "chain/en/ordered-default/chat_completions/append":
    "7f750177c5c9709088bbc4c6628c40f9c6f0461699105496d4b847d4eac1c871",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "a984f73f2ac684294a466eeceabd236dc05d9b61616128b05b342d920be29e83",
  "chain/en/ordered-default/openai_responses/append":
    "cbe49728ee49fc172761f8f639c1bb409d4c378e0ed7543384f8bbd2138c668e",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "2c3f73040173e0d4b0dc8ad83e8ff2a68f01631064dbdee0ab60e8cbbfbb9ebf",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "1b617649d1fc22183d500b3ddf87a781772bfe601962fbe543e3682a504b0658",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "1ea85105122841fbbab6b0f75cafd3ef89ea361b41ce41fc269fd352ea44a5a4",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "d8dcf846fe3c0ceb1e3eeaf3b2e9c07280580b1e223a0945d8e7b402c72e5f8f",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "29236be89d190352e747c8f09aa61e0dc3478280ca2e6a1a2008ba8f4955ebb2",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "53c251994dce5912d698eaa3100e5bdf2961b862316cac18455626e41c49fc76",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "fea9cfb5e0f72a8c9d9d98ff0b5c41071fc8384b281cf1625dcb3a4e74cfa420",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "894d42b92cc179fdbf886f697b8562e9b12ea9bab10a6d5743a4fd977866e01f",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "a0430505ca446aa34dd2e5cda9f752a9b29b61bbfdcfdb112409c22a6e8dbb68",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "072b60236c76736390a0b91d9226b0cc9d3d842fadcdc7930ecda39946a48cc4",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "0b34f8411727361c70db5d6e9be94d9d3bfd7fe065721305417aef2d97400cca",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "cb08131c4a35039dab8a7e1f620816f7d5c1294e4267fc76359fe74379e0f78f",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "48b4285b29c2a03ce25ab4b889cf283631b581fbe2354d532a10016bf8cd4a1d",
  "preview/en/legacy-v1/anthropic_messages/append":
    "ea5737e1a2bfaf27df50b9547082cd33e17e9d4f89a7aa1cc4c51bc539fd6218",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "c2692928da9c1cf4f3f5afc051b76630a438fb0a28e4f79a451c09a2d12d2197",
  "preview/en/legacy-v1/chat_completions/append":
    "dcc10ee5c8c6f70e53ea724cc1a675aef4a1af7a7222955d529cece915ad5b22",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "ae85fc24c946c39595a184cd660013e735570e3ab19cdc03514055b7feb70ed7",
  "preview/en/legacy-v1/openai_responses/append":
    "fe77c0e952b59faf3aed4b8a3ee35bcca92c55ff091349296fdff556ab5f7a5b",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "3b84f619480e350abdd7a257e56a2f5b1339f164a5dbd856e0bd70503ac21d75",
  "preview/en/ordered-default/anthropic_messages/append":
    "6bf4477abc27194e41ce6d8422787a2401c3c7cfb11679da4198ec57fc57d4fe",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "ebadf21c285cfd4482fb679e83a1ad375d6485d026690032987d0f9f885494f1",
  "preview/en/ordered-default/chat_completions/append":
    "9cff4dc169df1769e93be818041d0e14d12c140d68019600087492271935c3ee",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "6c9604877c9788fce375e67949e48b6ba9743e7536ed6db09790d8fcadf262e5",
  "preview/en/ordered-default/openai_responses/append":
    "835232ccefe57ea24a0af412922cf08dc20ef2d51a0ec78a905628d471a25161",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "cf4c0e99f5ad50b92c3cce841c260b41ef116bddda9c7aac104ea2d0185f6a9c",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "5c3405e3a51269e0b4b4ecdaab5ddfc4e3e5ff88f5f7a453fd56ff467e08bfbb",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "e1079efd94de06b9b4959c2c274b3a6cc1b707069001b613884275619ccd8d00",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "5a64d22fa809b80126fee8574b559459d0fbfa1d055677eb22563dcbad9314ad",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "d167110bade717561cd29f9dc2d06373e1325513fe67e58fbd27ae4cebe709a7",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "45f77d6c91c9da2b89281833fe80b50c929fadacac9420fcd9a8e1196d086a96",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "f2ea4bf0a1a87fb4853ae8fb88ab9738eecd5a11f2d82c3b8b9295d7e4f4a78a",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "4cf3ab2b80fd3a5b1e953f7a59e55cbc6a9f1e25f7dca571dc19565f62763b3c",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "e55d10ad887eca04355123ec4263b6752485be0cf558cb19c27be2b233f102bb",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "99508e906aa518bcef2128dd3d9004aade5acc6fd9d09df14cf802a88da2eebc",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "355f9b9e8b7de604d59afc37d61a49a5bffc4bf3288dfa07067e6a8af80e2032",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "88bf16522581e12acdf07983b5d05c2c693b20773eca032dd025908289f04909",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "dea7ba3cff8e66d33a5e56c38d2994705279dd5ea1cf7857fc9ceb1dfa15430e",
  "revision/en":
    "de7a9a92385b060e32414db5fe826c06037aaa7f3d56ae14798e006ad799b7aa",
  "revision/zh-CN":
    "96adc7027b2b654b46e950bb8a1f92bf633ca6f2e64ee0d03a21b5d0eb9fabef",
  "setting/en":
    "b79faaefc89547906087a7ae693ef5bfdb9826c5d0c1ab1c663ce9051d954dac",
  "setting/zh-CN":
    "b8cbeb5b5ddcc763c37f56128bf4be107a544ae403405aa815818f1e9c51da01",
};
