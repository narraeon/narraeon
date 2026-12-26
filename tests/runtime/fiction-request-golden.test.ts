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
    "00b5c7659f17e6a924e3e6f7d02ddd64516d5b13e6260b16e864280a89c9547f",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "1c44f0974c7ea4eedbd0ff158f77cac20eed083062940190a6ddee924df0a6d7",
  "chain/en/legacy-v1/chat_completions/append":
    "e4d8ae16b7c145662defcb9f972b79b8bdce22bd751d21941fd33018c505ce19",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "db0ed294fb12ecbf21774be36da1bd7aaf8d2e24ff52a4b58497f895aed3557c",
  "chain/en/legacy-v1/openai_responses/append":
    "9be9b95f41a25f7b131236deed1393c074fb2c9f38bdc15787cb28826dcccb04",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "e23a30a7e939c5f55d13fbb78369ec07be794641f571f986008cd9c8cdedb9c1",
  "chain/en/ordered-default/anthropic_messages/append":
    "382a03f4ed226fd0b5c603031cad49420cf29b66abaf680e8360102dbe513ecf",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "4eaf6485865ca95875bfe9047c3b02601ad69fb8270f69503cc68682ea0178cc",
  "chain/en/ordered-default/chat_completions/append":
    "00f7bdd8d2199a94924cebdf1c427515476000fa0f7798ea03f2b6d0563d0583",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "24bd20380db5b4f55afcb1692a5d810e5f69a6a27b634ad8f4ab3e0ee10f3899",
  "chain/en/ordered-default/openai_responses/append":
    "ef13c8df4d973ea56f30a737a533effcfa5b007c1cbb1b2a6afdf3c8ade218c8",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "686492268766e246a1269d37c519ec14231369e521adac4063928e5fafea895f",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "17cd29351bddc6ab0f8b839596103dba9b68880a5ee5b92c59d7f5d933c82b20",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "938bfac54443aa0991bdd6971f94abc872ed8dc2677d16cd885a949b0ddaab5b",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "36517842b843d755ba9f55595b63528e430d5c8dfd7fc05b61660e2de143c91e",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "ab067da7c85d67ade842fb308a03f10b4277cd695c36be958968cec344b54d7d",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "3dd527d1f16346c30d920e9c48f8b0243b519f1ccd328db7521a7a40a0b91c72",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "28164acf71c84ceab23b883cda09a6c0b5a6a65b7e0f08b128ee4ac03cfa64c7",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "b279e60c73304fc7e01313d6e98284cc4a46ad58fde92b32e5ca8ead6dd995a1",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "b432bd97994d4538d3e6a346d44521ee46aae435ea2d2637917c117ec7737092",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "af49862ddb3c536a4a9c2d9cf7ddccdb162e3bfdf8a3f4b111c32a51e009fa59",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "9cf4d8b4274facdc49af2537ca31b0438fcb0cca259506de5b4cce303cef391e",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "5714c989e27eb0fcf5b6f68c251bb87b7532ac046bea63a616317eaa657f91bf",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "115d95ab36be5e3db968fd145aa4646803b20fdf8f4d1bd57612776f33e19dba",
  "preview/en/legacy-v1/anthropic_messages/append":
    "492fec9f2184eca0661c0c6bd24c6d00872e42e2dad0230f66787f48b0b49d3c",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "1890ca0b32d46c7a294c999a3477cc74aa6596a111cdf44584a6ddffda174b1a",
  "preview/en/legacy-v1/chat_completions/append":
    "343f858d8a39dd3994c96d776fcd6e2ac55d0826358604c55e6c020d28275eda",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "cd4d7e178872e42833a9aed214103bd6fbd9667ad959e1061230412b5c8f2593",
  "preview/en/legacy-v1/openai_responses/append":
    "caf4ccb71076fb2be64f4e97545372494a05e1b1f0fec72b7752433f22115ea9",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "24df40d2286f860fed7503666c6ff30114191e9e89da83f07180710f3f6f9067",
  "preview/en/ordered-default/anthropic_messages/append":
    "5ee09fa730461d2c8f81f73f05116a0c9971bb367315c1d0ae4de7878279a987",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "9b70bf2ec5c4b007e2a9342960272562acbcffbcc5870143847dd154f008cd44",
  "preview/en/ordered-default/chat_completions/append":
    "7a2438fbfb219f799aae9be5cd2cec3cf675625e3909657b5f22d7156665a687",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "e526150e76935c2221af6eddf7cd463f069f91cd4f36c780e4fce4e55c74e5d1",
  "preview/en/ordered-default/openai_responses/append":
    "9040b4084dfc25488cfde95e3b1676b78a3aa73c41fdf6b36756feff1a5ee34f",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "82d86d618285c60c7c5a61a1597e389c7343bbf542fca6c3d2f2606d18b4f91e",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "7bc79cae44aa0df43e50d58007b670783a332a0e86b7aa2ca31728eb1d8c7d67",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "6c9964559fe4983e9e49d476d06699f65a062c68878c7aab51a975cf0ac609f7",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "29f32b2605f1dd4cde5336094ac6b67ab33f68712ab8efe9a7e6b448dcddde3a",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "2ab0d1c7a5a1aabccc88a764b89b54613d1efa33265d2f196b169eef796b7083",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "7a9bd56abad058824d7810529a5ef6a3eee9105e97103e2a2b9e77002124b641",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "17902d60a0aed3e53a6e0d092ec822963d182e8c7d6dfebaacd7af50f5d47528",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "83debcc0cbcb5a1fda6010e681aafef981dc07ab215bb18d30f0d2825f503c23",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "f94021e7b26df2158c5c50289dc15c5cab8976f6741245a781a2ebc0c3f0f3bc",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "be547f0c5be717813f316bd68feb365644c1ea0bd07c9ad1951239d139b2fc1c",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "da5b9e00b7d7ca60aa63cfaef1ddd47b3fb011df8711a41bc3ac68b7b0e97d74",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "693695c13585d888a4640976bac8c69f37ce655f9eeac308117d837dff6977b8",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "4eb79daef6f5dc21c253a95f7864a09d35b8c1bd751322b6b3dc9587fe256381",
  "revision/en":
    "22580cee95f675406ef09a4cd8d09f5443a5437774a780b5feb5db57d92c4098",
  "revision/zh-CN":
    "4acd4eadb1c87b041e9ce13455aa3d2ead5ad2ab04afbdb832c80ae6ac7d62c5",
  "setting/en":
    "9f7972bf7614e6b3a27563329fd142a5525bb4c599b8b175a64f2fdd98a65e45",
  "setting/zh-CN":
    "c9dd8e9ebed98411546a5a5b0debd1b0e6c84dbdd28d360d37e42d77a2c36ae0",
};
