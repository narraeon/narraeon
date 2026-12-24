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
    "4b9bac14040c5808c17fd8ac861ea6756e5e7f8d85df829a849e3eeb5cd36a6d",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "0b4b8dec9026c1135a0f824a3a4ec63f59ff53c3487cc58337964af3271746d0",
  "chain/en/ordered-default/chat_completions/append":
    "bcdec197046bf017aea7ac915a93121b1f32a83137c51b3af6921b35d9d7fcc9",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "7dc330160a0fe49ccfa8c611fcbe0054dfda8528c017e07afefade7845d00d5c",
  "chain/en/ordered-default/openai_responses/append":
    "f7a6999b109cc06a2baa9134a062874d35b79d7b29e29420cbe2dcc2f62c86e8",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "92d61b3b6afbfc70444975ce660745e6bd50a6e42c43ae4cbde37523faa8df66",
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
    "3a57456b34cb2c5a90f59ad25bd186a3902916980a8d42cfc9e7bebf2d8db9ce",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "698a8ff6b5df7666c64bbb7be9b865de3f688e9127435f43571f3d26c8efad00",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "067472daf2db1555187ef30344434dd0f4d647d2031645f9600af4937b059396",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "07e4c13a095e7d6a69e38af3cbb3573b965f04419dec8bc5784440645ded7899",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "ddf078ca5f839c08b00dc2b3cdc856a335f23f2c9b92c6b554f791bebbe543a1",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "ee5af34d51251eb6ae9d85c9dfcb95200a757da1fb70757bdc9c267bae61d52a",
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
    "b4f28bc35c51201aec103f23a349658bbf05770cf43b3f82d458be0e438d88be",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "361922018282deab54a53e17fb0da85e8251bc4d6b50ac6fd15f286ec466c4f7",
  "preview/en/ordered-default/chat_completions/append":
    "e47d056bbe00976574950351aed85f01e0b3074bc2213ebb685cb5093222e893",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "1b4825c44c8ee93cada53893c0223b23fc5cdb296dd6a9a25a4bb775d634c8f6",
  "preview/en/ordered-default/openai_responses/append":
    "1b39340856dafe43242c86e757d9df68c27925b16f289d5de7286bcbb32f9d39",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "5e34ff37462cbaccab57f8d501cb135f2d680655ab10727814b36ea527e9e35a",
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
    "ae46ad37a16b0350f94a1d761f79995b1bf82a2f5478c29d7d381e7b7f3c2c9d",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "74b5609487daf3d56cc08ab9c972b3f6037a2d8302fa358e009b4ccd600a0f6a",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "9086edc1052169b6e72b188ac9c64eb03b0506390bb832fa6d08ffc1594e5d30",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "149ca467ea28a5c680016145b46d4fad2dcc3032a7e71d6dda1fa0d7c73e46f6",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "04f0d06bd30ccfdd21197e95517c6e1604949c1d0435e2d9baf05473e3bf24a5",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "331374cbf99014609625f70869a7ddb3af04a77e1e45f6d366f4b908c5a085e5",
  "revision/en":
    "52581d78fe5b6c40239498f081512cef5998db726f84a4eb7b0c81172b0d1e7d",
  "revision/zh-CN":
    "e300b79ab713fb58c038125a491b0371b46791850bfee73a01b7ade35cad8b30",
  "setting/en":
    "ea95c9effe8302cb0c97a8f85efa23247f21c514e6c829245b06bbebc879620e",
  "setting/zh-CN":
    "2529c748ea0c81ac3b3da0922bacc9970b9bbcfc746a275be42727e1ac5bb026",
};
