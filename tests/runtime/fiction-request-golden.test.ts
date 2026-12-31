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
 * discovery of offstage characters. #615 updates shared document-tool contracts;
 * the integrated fresh compiler regenerates all 76 digests.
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
    "e20ebd83dc54515c92897fec3aa6b118d6fb97921a7225a3fd50aead3165fa4b",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "92e46c0f4dc6f2ce07a59c685a1a33248e57d013942f675ab6540d36d0cbd27c",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "b15654a969607f4335283a26a57d0e71ac9ec577a15ad407c0b5ca757470452e",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "f92bb71b6103f7f4dd037c8d49cad97828cda3bce5381c4f587a902c24b808e1",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "942e64601579e5a73e40e1e86c0ba3ec53c6b3bac0d43e5719913f8462877f95",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "4d184cebd9d7426f3f08590480c5a2a4c51d57e77ae508c488e749bb11a59938",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "e20ebd83dc54515c92897fec3aa6b118d6fb97921a7225a3fd50aead3165fa4b",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "92e46c0f4dc6f2ce07a59c685a1a33248e57d013942f675ab6540d36d0cbd27c",
  "bootstrap/en/ordered-default/chat_completions/append":
    "b15654a969607f4335283a26a57d0e71ac9ec577a15ad407c0b5ca757470452e",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "f92bb71b6103f7f4dd037c8d49cad97828cda3bce5381c4f587a902c24b808e1",
  "bootstrap/en/ordered-default/openai_responses/append":
    "942e64601579e5a73e40e1e86c0ba3ec53c6b3bac0d43e5719913f8462877f95",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "4d184cebd9d7426f3f08590480c5a2a4c51d57e77ae508c488e749bb11a59938",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "24c3ccc516bc10c55eba3a31e3fa53dab06d0c6a021fb0e418d0b1ea05ec625f",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "a8f9af8651aa4ad3e3aef44c7b9f6efdcde09a3a30ec761360b919ac67b0a82a",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "dcf0818e533e91664c385b48879f2212e9390d282a5356a64b080103688fec6c",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "9f9f15f32436ac818df0bebef3244fd1b90dd04c40d0ddb13e7c115d924017bd",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "ac3afc16ae1ba6be28fc742382c33ffc53650d2cec894925411ed0c93b006efb",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "3287a549f3befeb383c03e7654b4e64f2ef1e892aa5d7ed120c973aeb5bf6ccb",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "24c3ccc516bc10c55eba3a31e3fa53dab06d0c6a021fb0e418d0b1ea05ec625f",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "a8f9af8651aa4ad3e3aef44c7b9f6efdcde09a3a30ec761360b919ac67b0a82a",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "dcf0818e533e91664c385b48879f2212e9390d282a5356a64b080103688fec6c",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "9f9f15f32436ac818df0bebef3244fd1b90dd04c40d0ddb13e7c115d924017bd",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "ac3afc16ae1ba6be28fc742382c33ffc53650d2cec894925411ed0c93b006efb",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "3287a549f3befeb383c03e7654b4e64f2ef1e892aa5d7ed120c973aeb5bf6ccb",
  "chain/en/legacy-v1/anthropic_messages/append":
    "d7d41b819231bc4e2ed3806289c36f3a31fa418ac31a50d8a6b535044afb55f3",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "d7180ef3384d353f1e812c8fce6d16b023ad31965da0a7130722504be0930eb3",
  "chain/en/legacy-v1/chat_completions/append":
    "ff78cc23ee680f50dcf0367ae23bcc9b1599ce84921a95bd90c4254fee4cd5fe",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "31640c444ce631e7283236ebdb0c3aee53eaddadf520ab8c28170d73e00f12ec",
  "chain/en/legacy-v1/openai_responses/append":
    "7ebecf146b0714a010bc252b8ee72a7c4de93c5885667ac471ca3f52dee3723e",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "5bce7a0575abd354ed26ec528fcfc27f69e895872327f32d9f0a56e9848b967a",
  "chain/en/ordered-default/anthropic_messages/append":
    "35b5cc0b2d44ea80471b207274f4c9637973b3a982d090f8fb28277704d680f7",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "5e87c2d085795ea620207bfca70da37b48f6d6c5591456676f5c657894342c65",
  "chain/en/ordered-default/chat_completions/append":
    "9b66831567d2eee6307d495cc4cce0cc9192f6e0c686fb49c00031701cc41230",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "1062da088137dabaa86ea216038ff40f9a38e8fd5b6358764256863492894588",
  "chain/en/ordered-default/openai_responses/append":
    "810c9d6276fb1917f3418bdbc059263cef16c0f67098e6179b451f0276c4b795",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "9d162e17cbe8e3aa7f159f264f2bb13bbf5ca1c9882b3751ce2283d5275e177f",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "cc3d9dc45e6b759ce07f7fc974d445a4a03b4bf8b59815cd31fac5a86f2b9364",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "7b1795e08725539ee5710e40c7a78730e714f707be8a226d8eac3ae6af5b4e7a",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "956735e8359015d3cb17bae1f2f060607e55239dfac68d572a9ca61991ed7c37",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "0bb7f56bfa3274c13cc1e607f38985257d374b378e964ff1b1f20270e1be7bc3",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "89549ab899849968ada102428201782a3053bf825c981f59cf03fdb76e114cc8",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "2a8e6895969c3dbf8e1351c0fc5d8a5a7f22af746f480c729fcb1d2800faf0bd",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "8a936dba595f4226e11cf6677c039efac26a17ad2d369e20e9c43f2816c810a3",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "c52120c951f27c72e1cd19b58ef09429736053df9ac5b8ccf9ce08c816ebd97d",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "baf0d34544d64b409e6a80b5e3a94d5ce52c61f2203f5569512809b6b92b61d6",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "6863029ca5576af6567e879a46d2b4fbf97a05be3b215d4bf5ef5cf2bc0cfc4b",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "e38e9ad8185c94c188baa53fb09c210ec26212aeca0e37d1c9ecfc2aa1d4285e",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "877b9af32f4c42bd44859e43bc9dcac9b6c43da3f7d663280132eb8a2ee88468",
  "preview/en/legacy-v1/anthropic_messages/append":
    "c4be15b8714c84bfb92b95002204a357532af1dcdec7e9b56d31c46962b90c88",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "16385206c0b94c2acd2f4ec077b41e70cbf88b7ebb626edb33062cc3ef2fc40a",
  "preview/en/legacy-v1/chat_completions/append":
    "6a3e4fd5a1321e3b3c91cb2c9ef440f6f21b8815a027ccf0e4f396bf9e87e7e3",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "1152a884ef13232500ab3420cfe1be54cb5791f0189d88327e179080dfbc34e6",
  "preview/en/legacy-v1/openai_responses/append":
    "a6c1c5ba32598867cabb5622b47479734bd35a464683dbdde181fe0ad1139163",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "94b072a5b73877d8ec449e5b5964d7245443a8e8f3e66806cbc757bf1a1161c5",
  "preview/en/ordered-default/anthropic_messages/append":
    "10b1c50799a0d7a1c48bf21b186dc92a02b64bcfdd8bb81a2cd56b141cb05a34",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "f5e82f4a4fc7a28b18c685025d433c67b1bedf545e92856bd03756e4bd305d2e",
  "preview/en/ordered-default/chat_completions/append":
    "4bf46b9fbe3fc7954755c5617eb91a4472d6bdb2c6ff1c17f85b2d237f4cd12e",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "15b6486dc57a414acee9fba02b411b4d7c87bcb9f0c55df1952d96172122462a",
  "preview/en/ordered-default/openai_responses/append":
    "0c6a491c155b352da0af153fbba656dd10357dd1324e211493017bfbbafea12e",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "100091f5a87c15c91d594a808d86129781516916c9aa460adb5a6ef6cc70d8b2",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "f4cc665d96900882ca4844d7505b3b0ce1fb93071c2ac62dd0afaea0b75439cb",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "607b9a484ad1de9861142702a53e01f50f3f76fb44cb9a7ab8717368ad02079b",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "18172503135178ab19b1da40de473d82f0fddfe5389c4a3f016e439e7365556b",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "c8143deb682ec0801251e3139d6f9b6fe1ee5eade8d711fef7aa72aa1fa233f7",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "e172808f2d0ebe2af38a76091fbb60c9754f83b0cd7423f16a614b4a6803160c",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "8f9bb3c1661f388e559367229a7952d641a0d5813cf31e06127ecfe47b30120c",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "7dca0f3bba7aec68111a5931636ae1a07853b4ef51b6c08bf4d94f41b5dd149c",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "6b9e819413d63bb9c2e6aaef172c9f5effd54075ac8bfb1fb558b7bf08b833f6",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "15e71691e5f8793d1b2a57e2764020c43e3e720b062ef7927c447a23f3f8157e",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "0686295ca0691399d864d27d5df5a8c313a3b9a6286f1bb85d216c13b7149097",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "c31c23eba5978be35f2253e148acc1e3c976aabb3a6920d05636ca3bd1b6e3b3",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "3920e0074540ab5fa063c6330e3c650e81dcdfb5e77ab0d4dd1d96522a3c392a",
  "revision/en":
    "d8d5b52ef34b3f1c129d69396e7de4be10f9dc69586bf7594017894f8c0d349c",
  "revision/zh-CN":
    "5c295ab18163425a47850d2b909d723ce746e128467b0e2643ae740011a84d06",
  "setting/en":
    "780dbffe9b8119c3eee9bdde2f434a751852cfdf50b4f308fe2a26623f39ec4d",
  "setting/zh-CN":
    "6c6f5054f6da67fde35e320966bf193bfe2ceb848463c7797689e5d958c0d3f1",
};
