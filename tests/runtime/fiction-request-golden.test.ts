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
 * #596 clarifies that default/strict agency permits world progression but not
 * extra player choices. The new co-play templates have their own golden file.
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
    "100a782b310eeec87c1827b8b65ff7635bfee5c604324ec04fc278de324594fe",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "df5d170ea7c9a7ab6c84e7d137cc6a12d332f2671af01fe0fbe9660b96f80536",
  "chain/en/ordered-default/chat_completions/append":
    "1adfbee135a760b9e74127f6c3712bda452e01e74b6dd5436bf30d7ee0893c71",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "a591dc207e78580450dac11cfc6fa034ad314b0884b14aa556c5940244c75b04",
  "chain/en/ordered-default/openai_responses/append":
    "6e51f1148d49e45ab890eff23d45504f263fb06baae7d348d2282dffededb222",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "7a2147b2b3e69446184ee9ef61978f83d1e06995a8f835e307906445c9426a95",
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
    "fe7a6804bc2c768bb7c8ecf7728712943b04aed276d0df08ec53902cbd9626c6",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "cd7ac7824902b778091616c96b1ce4f6761832301d220d2b8fcc4996163387aa",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "d3de5e675b4e852c4ed0d4762f57fbd1881679c1ea5b001b0d9a04e09e445822",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "a590d8ff4fdc1cac604494202b144434e42f560eae1df3025307316018652af9",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "c35272db302221de3015a6f4bdf23bcc8e65f538af8a8c744c3230deda5f7331",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "2a5b17c21dbcf8250c1029a890db84adc5e24d11952b302dcf038dad5bdae82e",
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
    "7509aac5e3001d6a06a6506412d3369762d08f56f8728a3dcef04c1b5bd043d2",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "930e7c8569a18117fd0bdd0d04bc7bd90ce21f48f9ea3c2aecc343f7a268b9d3",
  "preview/en/ordered-default/chat_completions/append":
    "a64f1114a7f7fa7f7da05be1a9bf31ee4f2f7d11f18a4326469571a63c0ea50f",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "0f9269dfc7da60d570b96b1e2d4c48bddade01502c5f5e5176cb5cec2f1b1f7f",
  "preview/en/ordered-default/openai_responses/append":
    "123368c1cf6eb23407e4e7695ddc67f2a49db3022097e73677bfaac7d5afe68b",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "94aedaf404a1355009ef0567807ec3b919a9db3c4458a5ce88c254f555837392",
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
    "4639307fa24d9a4b8c35ba43ac1fd9e426bdf1d9ddb2b9ca8b3fc91caeb169b8",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "ad83f1f21460f7e6395ff30cc08eb640e04c241d9f67aad67b12558d69d4517f",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "356d1892df39888973c675cd1392818324f5ab75504be5fdd852625e070b088d",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "8e2ec89156340161529a1debdc671eaa97ce65c44acaac57bbbd93d7f3f83124",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "c96217da1e1a2c1b96e703989cf5611f4cc4c73962f52cc415076d36e92d16cc",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "cb636497bfd921bfcaf61cf366dbb179793756d2834d79f76c66a74d02ce88e1",
  "revision/en":
    "a7497797e12fb342034f164ca8d8f4de5b8332dbe5a2c50095dbd1754436ee84",
  "revision/zh-CN":
    "10cf30d8b3889a4a3d7cddd0d2198967016048b1797c1e6e936c953170215d6c",
  "setting/en":
    "7e185009754db3940dffff69e3d22964d4585dc19760e05aa2ac79bd5578ff0c",
  "setting/zh-CN":
    "3085e9a5eaed2f5cea8209b3dc9d91910d9b8f6d79657ce9ce88f192abc558a0",
};
