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
 * #617/#618/#620 and #353 update saving principles, independent-call guidance
 * and natural-gap language. The optional policy is off by default. Newly
 * compiled messages change; frozen history is untouched.
 * #619 anchors short-term plans in shared authoring guidance and clarifies
 * discovery of offstage characters.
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
    "b3a7436d79aa4b603048654bbda3ebcbaf69d2942ecfb16281718ce228a0474b",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "e1f642643d39f67c899a9205274aaac7a7c7c088292a2873d1989107872bbc39",
  "chain/en/ordered-default/chat_completions/append":
    "148512d1896400c6739328df2486535ba389b1730bfcb507ca09516cc6518e10",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "38972609455af4f8e924bad07a798c26c5ece527a2f65ea4def15f1d018c50e3",
  "chain/en/ordered-default/openai_responses/append":
    "fee5860d3248a80d493e9410b0d6b1ed8495abc7842f93783272a06e1832d3e9",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "538b77d7d5ff12179fc261823a2b7a8d3c703b224c37451c55e3a9718e57cb71",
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
    "989adcd8b88e16ee6e326c2e17beab26840fd5fa47eea558005276a6be149374",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "4a04cd7c3426bbd9da16f998bb7935f72946058f609f12a0394003b3dec44fea",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "f4e78b3f093b09997513f38337f65ceec7ea3a1b91fca1fabbe2b7c6f8bd5241",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "4e2f9a534b9b7491b9c0b7ddf676ba7dc91497bacd0f0dac398ef6c334659c59",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "2bbeb4acbf61d40ac909e4ffdd7bb39eefa2d24490a0a44e8a80f28a14303211",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "212d922c0cd74cd13a6222df96001ff8c5b012a3ca84d4129606798578a016f4",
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
    "14859c11cac42000e98c0c4047575064594ad8919fe5f6d715626e440f92561b",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "a791c7e7fa25e968a45349b18d53ba909ff2e2800759cb3d86e57f974f55fede",
  "preview/en/ordered-default/chat_completions/append":
    "9c195ba8a12b03c3eb1eb474f4681361c87d839d7a4f04f44933b2ade6a32e90",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "fbabd660e7275f6134c0e94859c7ed1a8141d33f03aab7860e74518f662be677",
  "preview/en/ordered-default/openai_responses/append":
    "524e051d734b54215c0e73fef3c59db4781d946ec456ff884403f9e256a706ec",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "b2152497f23be8f5e81fcdb91150549d8d150fd9ce4098eef7db2f5428a075a7",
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
    "91fa17dde9c044a7268c2ccae75477758fe3d40feb7e6b3ad0b7d60e10aabad8",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "3893120dbaeb50dbb14255ba78cc2e69fb6650cda9eb9da896958718c363e05b",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "5bf03139438bc9ac119c4cd0992411ad918ff3d624aeac762e5b0429f1c7ddb7",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "93fc5117bf4d8710c523b216be545a9359bb47551d0ef682bbce4936e13e9754",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "c5c6d9fbe850c1372c92f54a8b9fc8d7e528dcca1a756f4a760e3968aeb333e6",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "aa7272088e7a3f9fea15b4c5ac58fe5d3ac5cc5506f3411b987e1961d0266c59",
  "revision/en":
    "6a911d3218aaa5bfa819bdcb1377f0b1e3b6ff7000521307a0871d192107a1df",
  "revision/zh-CN":
    "448f1c3c6e50c3934dcc54f41e334755a3e8fa44dbe0b697c8763e9b520a3c02",
  "setting/en":
    "e9faa79377ff59ad216fcfe20e402ef1fb0c1970e2126d30eae99ccb4c08993f",
  "setting/zh-CN":
    "4f852129582d117bb37388f116e981e810f9a6110f94d52a0a01084f77f32512",
};
