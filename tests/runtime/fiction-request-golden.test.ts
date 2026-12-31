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
 * #609 adds story visual syntax/presentation guidance and scopes the ordinary
 * format/output author references accordingly. Fresh compiles change;
 * already frozen requests and transcripts are not recompiled or rewritten.
 * The unified planned-asset contract (#607/#609) adds media_propose to all
 * actual document-tool registries and replaces paragraph-based proposals with
 * normal media references. All 76 fresh fixture digests change, including
 * preset-free bootstraps and authoring; no frozen request is rewritten.
 * #596 clarifies that default/strict agency permits world progression but not
 * extra player choices. The new co-play templates have their own golden file.
 * #619 anchors short-term plans and clarifies on-demand character discovery in
 * shared authoring guidance. Only the four setting/revision digests change.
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
    "0be592466d0801bf80bd1eef874506af149a99dcaf4f62d9b27ca39ef7049b45",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "78a10ad2759978109c671429898a095146dd0689ae344303d5cc1c57a7c23365",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "671bc0766916897ab34eac05b5a7713a14df5409673abb2c8191c38f764e4d4c",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "c284293dd750070cf443efa398432fbd10aec0de00e4b762455265d6b2015e5a",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "b0a67544205bfb9b76f6e9e6470106714ce83b90614d1004bf7b92e874919d61",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "90c11e9ad003b64fb06a2d87b4ad4170ab27f7894b6b08ce4f6f52e39193e1f9",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "0be592466d0801bf80bd1eef874506af149a99dcaf4f62d9b27ca39ef7049b45",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "78a10ad2759978109c671429898a095146dd0689ae344303d5cc1c57a7c23365",
  "bootstrap/en/ordered-default/chat_completions/append":
    "671bc0766916897ab34eac05b5a7713a14df5409673abb2c8191c38f764e4d4c",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "c284293dd750070cf443efa398432fbd10aec0de00e4b762455265d6b2015e5a",
  "bootstrap/en/ordered-default/openai_responses/append":
    "b0a67544205bfb9b76f6e9e6470106714ce83b90614d1004bf7b92e874919d61",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "90c11e9ad003b64fb06a2d87b4ad4170ab27f7894b6b08ce4f6f52e39193e1f9",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "ee032d713f69dd0a38b1ff43f54575714b49d794cd3c395b8813f09b6b70cc19",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "f5d793a12957f50af23186396b27075f6f01c083e78518158e26448d07575174",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "a02a52cbc0230e1113ce5636539c8c7758082042462b1797258dbc6df9c4c3af",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "549873ef02ff50f87038af8a984211300297832520a567a782a3324684eb690b",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "1f397efea8f2576ea44c9e87b3899124731a63a25e6c4340b547267e32a6cd59",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "f84673057b68c7f51728a18f2557c4aa6e08dedf21a07fcc4344a5f595045794",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "ee032d713f69dd0a38b1ff43f54575714b49d794cd3c395b8813f09b6b70cc19",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "f5d793a12957f50af23186396b27075f6f01c083e78518158e26448d07575174",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "a02a52cbc0230e1113ce5636539c8c7758082042462b1797258dbc6df9c4c3af",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "549873ef02ff50f87038af8a984211300297832520a567a782a3324684eb690b",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "1f397efea8f2576ea44c9e87b3899124731a63a25e6c4340b547267e32a6cd59",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "f84673057b68c7f51728a18f2557c4aa6e08dedf21a07fcc4344a5f595045794",
  "chain/en/legacy-v1/anthropic_messages/append":
    "ed0bef4f8b41acab2648872a800ea9717a1ee4bd47e5dd408af85e78556de2a2",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "96d35d6e14a53f19626c1755f6b44439d4281a88c0140f53e40aca3562b18772",
  "chain/en/legacy-v1/chat_completions/append":
    "93702c9d0b63dbe0f5058e4d5b3d54134903eb525d83740be8880cc3a5932433",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "71b95a2061a68a54152bc2c9965757053f081353fa65d721a2432e3c1b4be29f",
  "chain/en/legacy-v1/openai_responses/append":
    "6fc3dc7102d7570d397a753421beb329660d3aea790192123d0d6ea7d3c3141e",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "8e12ab8ee15b316747198c6188e048fecfe37253ce0fed8d59d671b0289fa836",
  "chain/en/ordered-default/anthropic_messages/append":
    "9488e7f60e9ed2ddc5325e0e4fcc509544a4b52c6e1c6ab2585ff954759d8d62",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "36ec9b57ede3ba0f01f3f2a8de87b000d0a7e0695bb527f9207a6e71952bb2c0",
  "chain/en/ordered-default/chat_completions/append":
    "7bfc688c911a35ea020ccc9575187ad5253541af3bec196b048b486a4231fd61",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "331157b2d4df0c19dd40f476a30b436c5011b1ec9c939b75a4ed23d25c989b77",
  "chain/en/ordered-default/openai_responses/append":
    "dac07a6a7289ac743963a63b112bd3c54c24adde9650e3ff5f2a8925e1efc2e1",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "3861d19f3ec7649adde416f5ab0f3f99fb0cd0ce2f8290945c9b51801aa0cb41",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "6f84d211594a9855a0b612a8e36faa1c6f93c299f282e6931297742dcd5d798c",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "4a245414e37b6ccdf50c51d8002a2c2aa5b34bd361ac439f02b73d531f791021",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "34e3f1e778ec2a472db2e163cf0e4a3acde096998adc78ceb1b190094b873c94",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "0d7725c8ac716be491f9d6dcc7652f753e2bc4cca5ed1fc7415db5664211f255",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "21ea73558056bdab17e98fdea7d3e71b391f60957dfa728184b82aba381269bc",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "89e018b9b5789f79960f3c9408135076f98c8959373fae7368d8dbefafe30a7b",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "0bd3ea41d95a3cb0b4d6f69bb1847097c044415f9a67a3ad8f4d4d4b48754360",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "7f0922b21b3ee145c5874c43ce73385e5ad754cf85e3e5a23047b1b078cb3793",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "f680571cda4cc81f11a2e58e3b55710caa22b91c8ecc5ff890acb2835f20d21e",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "0fc76cf6936557e195b523b7254c4f08e156a5f785b5b7942a5ab8857cbda8a4",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "2af94bc8bc616636df0ed39371f5c3a215295a4bd9d173f3943ffab8742bda8b",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "52858266d2091ba93a09b61da455fb5f736e755cdb38f2bf9527869359a6ea9c",
  "preview/en/legacy-v1/anthropic_messages/append":
    "dc15abc4766a7d1343e273e00b348f451406e1b7a9ea2e79ed6283d17826e9ee",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "7cd060d1aefc26c53ba8e6523fe46dbd2808fe4421224c62b50da097e2772253",
  "preview/en/legacy-v1/chat_completions/append":
    "5010e94a2d0e4c6aaed84aae0f9d122a81698905d5615e4223c2d22b2d5a33d6",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "94a3c820f5c863d3a626eac805ff29d5fc01edbc72cffb06f6dd3e2a961623e2",
  "preview/en/legacy-v1/openai_responses/append":
    "6dfb2c7c7d828e07b65d1b66c46bf7d1e350071dbcf9eee46fc929e4e965cfc6",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "5581a7b7584ce81462cba643009d8721d2bf52885fe322ef46c444477f58c9cb",
  "preview/en/ordered-default/anthropic_messages/append":
    "b555a1299946048617118391c0574f1c5f2f4d85230271ce0e184dfa368c4c1a",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "d71caf9f9452d32a6356d6e6af086cbc8911d16c54c4cee3ff14977db660a99b",
  "preview/en/ordered-default/chat_completions/append":
    "5e7dbcbceb2b9fc56fb3d83ecf06fdad5e57c6d92ba37d43e8049c3c69a29f4d",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "75a6fcd16f14efba1912ed15a30ccffb8629f8f6b073723e8f125639cf62bce7",
  "preview/en/ordered-default/openai_responses/append":
    "4ea406362509ea3630dc88818c4d7dc0ff54e18c1c1b28503c86f183971d5a95",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "e0aa61219a7666e48d9febe10000141933fda3af7dfcee1039999fdcecbc4481",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "11eb150896d44bd1b51fd75088e56b7f591a8506ac36150238177a23021a5e43",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "7f1eb161022491bb46b7d2d1a39114701fad4d6e59adb04b1c2bec373b4dcfd1",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "5d9f06e485bf88db95d78d27dfd6675d40ec8b2ecfbb6d0f124d9a89f5489a16",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "0ff8ebfea73b8e3cf6a9f5a9172fd27eb436e3dd2a2e207b07a6e9261c28fcef",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "e39ae8876aaeec1d092cdaaf014926d030b1aee133822dbf32df412e921af0ec",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "5ad092c79ff1301635087b2807eefdcbf15b377b546c12225e28244fae663cac",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "68515a61865fead308c16ed4ae3a38b90736ecaf553f50b0a9ca9d6e3bd9a682",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "4a2df99639543d30d4fd68849aeabe81fb457f954c1d44f8bfdc776dc761ef58",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "7fb90610294c1b446c0af423ab4a9792e6a8f81e96c895349c99f11a12187512",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "198a60748a59dddaddd4ebc71a79cf1354f3a46ec24df82b2874151e77ca1d44",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "35e8b6fa95578641c65f141906375d82028d7162c82e38ebf5c7731077be52d2",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "2b773f7333ffffaf20ed45878b7ab4377f439c4591a0f816d4be83aa3d722546",
  "revision/en":
    "5edc856523e5d451c02e2a339ae8dea13cea226b8400684357261f9064f5a30b",
  "revision/zh-CN":
    "16688ade3980dd71f4ea2e49811d37c33cbf64edf94c0ca6e2cff3b2185ac559",
  "setting/en":
    "3efa6a8e5aec87737e3bf1007bb6be28395318fb16c60dacd9226afa8e1cb186",
  "setting/zh-CN":
    "dc1c5215e98c8c6dd705d8722f177a668307068dd9288e5d59e762c37fa972ab",
};
