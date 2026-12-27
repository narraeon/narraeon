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
    "f300486f70aeba7c83d536f31470deb7b3b170420bc2761aac8d78d1ca8c129c",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "48190afd8d80b16f8166e2396e17f89ad3e55aa00fa9fd03ca6842095db04ae7",
  "chain/en/legacy-v1/chat_completions/append":
    "0f7855b5215ffc2fc95ce836c899b3ac317ab3e3b3bafc66565cb5c094497de3",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "146e39e65663165f67fd9bf102bd9683893859f1cb4f2aebd6e5b627ce1ce823",
  "chain/en/legacy-v1/openai_responses/append":
    "40bb9303a41cd35de8160cd2d74867d9d832ffd54c435b02fd40046d1f5d6563",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "90706f9d61429ca1d831789169715758ae2546808fc3ad2680051c09a1ce1fd0",
  "chain/en/ordered-default/anthropic_messages/append":
    "db2779950eec7aaacc320a3dcc2d99eca010bcc426546696f42e7f01f8d8b034",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "5f2327ad6cc9cfabfb1dc6f266ecc5f5c749fa4be9480c2fbb9ec438ceffd204",
  "chain/en/ordered-default/chat_completions/append":
    "664da9c19b259b61209732b7f2f07df429c30ac701220d9480818bbcb6de7c00",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "e0d9eb89faaaf558c288ed96ca1d3b41d7679091759f229e8c703269a874c2e3",
  "chain/en/ordered-default/openai_responses/append":
    "b1cc5c450f9e14e5c80be01d064178a2b258b406916c6d17307fca2ab703ed1c",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "301a2079e15d2de31ca6548a86715d3ec9ef998b7ec3400417531038f797de91",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "953f1f5ab8c062e757d88a439245d33595b7a26f719b15791b689e752a277eec",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "229203d692411542b928f5f56da2e8933efadde39602d085cd7e36b762173bcf",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "689e7411d75a797e3855209460c2c5e2f5c0c72bcfdee8491c38cd1ad94f3f6e",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "fe73df9bc98760d69f917b9786fdd09ab771488a651a9ed8671527ae7f0462a2",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "834d28629a2d2974694d59fddb3766157f8b938d8fe6f4ad614577c7cfa53cf9",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "72b27bf23c4afaa0551a376348e027ecf54f3c12e574c4cbc694950e58741610",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "305bb7e465b739218f015db1de45e7ae6a72bcbdb5a3e27d0e8f2c15d044fb32",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "60ab19226c6d86972f860e106d1e5d7415ba273b6c9e05560ebcf4d754fdef2c",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "470f97271b5e887c2c83fe48f6fcbb61235dbed82b96552ccad2214195c285b7",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "a14862516195cccb1905195c0b65df74022031b88831cd2092094a221b69b3d8",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "3de2b16f62e083b12fdb0fc70c01d61af311fee28c2f3b188e2efbb87d71c665",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "ba2239a21ac233ad445c885455f2de266af8f44c6e859d74389df92f25bb64c8",
  "preview/en/legacy-v1/anthropic_messages/append":
    "0037a0a4232ebf81a1acff8b984ed0f189fe3d20eb7893b22373c98380df7275",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "728e3e0bba115f38768c8042a6e06689a3efe9405e62e0f77df13b5df2f1a458",
  "preview/en/legacy-v1/chat_completions/append":
    "06d41d9461ad4184b46d49533bd614f527b668dcb962f2f6a1c774d2d5102d40",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "14a17436cba3001a167e196ffa9c61a98657b67d3ea818eb6d2bd0cae72f71c8",
  "preview/en/legacy-v1/openai_responses/append":
    "f7922d676428d4ef9f18a2666d45bb91e5207534c96fb66ffc249884e3d5d02b",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "82df2de52f8ac5410b3649312f0648085d9bb11fda15220e6429c40d54863669",
  "preview/en/ordered-default/anthropic_messages/append":
    "1cde7a1268c0932ff86282bd4662c473a79c4f5b781c7c7c0719c1b4ece6f14d",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "7d63549ca7fbda20aaeb08cdf3feef2c36d27c0c7442bfc443786ccc23d5182b",
  "preview/en/ordered-default/chat_completions/append":
    "461e786155805a46c855739a36d65e1b30109edfa0bfd1aede5e578ab6d2cf84",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "7456d95dae5855e2ad5fd5be4baefb6a4ba5fd6cd0603947b0aa6f893aa01db3",
  "preview/en/ordered-default/openai_responses/append":
    "eb5c2bfa125921559b12e8dc7e4ba79bd2aa7ab08f789803185086c670f4e839",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "d0a108a84dbe5343bf3365cdb245a5f8f5cef803a0196572f5a581aefd218974",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "2edd901fba06fbd383bdecde10235a1d98b594868724433f52a7be95a6d5d5e1",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "27c8493b57bd3531d7d752ec37f6f36949d0b380c96adacd0ee4d61c08af4805",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "06db1557737b9678d414a0f22843772c519cf7f7ca8acb261da9542673cfced0",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "9c6a879fdb638bed932619c5949b83b60b48e1d75c35d6aa59a2559101764138",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "b2c64fc42c71abc933b41edea6fe805b5f325e1d957b063cca372c0334d2015b",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "450ae2cddf39432fe78dc1015179f4dc5a374a336c9da62c514666dcee9da2c9",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "f4626261d36d4b2c8a4e6a999fc935f08bca06fd05da6dd1a9d16afbc8bc0934",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "561953d88b33c584d3f41532a2dbb69eb892b8d765553f65d42a48455d1e8ef0",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "bc915f9739cdc581543de4cceb2392f1f8d4f59f153fb18f9428a26f8a6f843f",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "e1f204519253b782eae21e8c8d76095b2fb70955ac812c9b16252bba1f9a1b2a",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "a4e13d6591319f42fb6a4c57eec8e69cea60c20fe1074592d92e4338c88a6dbd",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "cfc0a7f5433576581f23e2226a7abfcf00dae529a8a9b655e82d3500d57e88f0",
  "revision/en":
    "de7a9a92385b060e32414db5fe826c06037aaa7f3d56ae14798e006ad799b7aa",
  "revision/zh-CN":
    "96adc7027b2b654b46e950bb8a1f92bf633ca6f2e64ee0d03a21b5d0eb9fabef",
  "setting/en":
    "b79faaefc89547906087a7ae693ef5bfdb9826c5d0c1ab1c663ce9051d954dac",
  "setting/zh-CN":
    "b8cbeb5b5ddcc763c37f56128bf4be107a544ae403405aa815818f1e9c51da01",
};
