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
    "3fd0c745815b1ad0cc1b34818fd5e6eeb80962353200791d50633ddecb768fb7",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "cc02a9e9961a28f8bcc40e1a24ad52099d01ce8e72a415ac5079e12c48525c1c",
  "chain/en/legacy-v1/chat_completions/append":
    "49bf51f83998a636ac4cbe498c77b353e6f448ca128b1bac8792da107f077745",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "d0ad70e1d427fca801ba6547b9ec1868e5a296bbccac9d2ba8f31ef0e25e6baf",
  "chain/en/legacy-v1/openai_responses/append":
    "f68d9d9d0d6abb97d4065833ab682ad28920886139c144d15fa95e1d134b2a35",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "2beed8f21a8719799d56690fb130b649f12693fc11dafd18f3cec671bf76dbe0",
  "chain/en/ordered-default/anthropic_messages/append":
    "58e1c0daaab5d4f400558b5eece9dbe14ab1d315ad8945e19608a5b34b8aee6c",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "bacabc0ee79eee1a0e513ae04b410163036169369553b26a012d85e63e4a282a",
  "chain/en/ordered-default/chat_completions/append":
    "8233827cdf0fcd60e059554fe097000bce7a679f1c510fe8f46de918dfe3b034",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "8790beceee7bd1ab918c9530881b9e944ead8d84fc8bab73d82d39fcb807c24f",
  "chain/en/ordered-default/openai_responses/append":
    "be8f207475ab5a7cf442e6d8852ac966beb4125cf3594038a1520fb912866c1b",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "77b5a8b0d33b6e08110fda7d8053951ceb3be672a1b97d664016703a8cf43e02",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "8d5502fd4cea7e92164fce27fad9da88e98e7837f3f1a7cc865512c6a6db36f9",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "c89a5359136034dacd1c1466536d26146b468b544f97dbc0e4359b9266a58dce",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "4d2128f7d79f2ec7859759957f5c3f263ce02cebd3b2e7178f6ab7c1ff8bd7b8",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "cdc9b2cab2319e9b014bb0943f7798617d37dc6fa7570a1222b22219507a2f03",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "dd7340ea47c3bd937a15bd312105f184b328abb4ebb6268fa4dc76e6816b5bde",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "43b5f8226fcf5965436352404b64c8ed50f25b0204778b560201a5a7ef1e552c",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "aaee4c49968e28711f30afc5ae68279d762a2e1a23a56a20d5342d60f206ef98",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "4fafc288b892d3ca81757a4be87aafc0b32cfda13b16a49c4179074b80fd9d34",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "c01b09decd897dc6fce865dde9a017d54d9e8aaa8d3622dfb52d66e03b83ed56",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "0138835a06ff31eda1e88ea85da913969b904b00cfe83faa3e11d14907a34214",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "8b25f1b735a1120818c2f0d050e3a4d91e857c0ed3bc1b616b3d61269364639a",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "d8b309a5dfcc6c17dbba1a20e007c2c15a343368862e610e812487b53552bf77",
  "preview/en/legacy-v1/anthropic_messages/append":
    "df2f82b45e830b423a494795479c099a7d86377224876e27b8296747ea8b05da",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "8ee6e82d714f980ae4092e427a86195e23672863adb90e5b83768d3c78d30c9e",
  "preview/en/legacy-v1/chat_completions/append":
    "32dbb467e8b6ab8956e5a4ea953bdcdc26403c72b9e1a5d67bc9158540a3a444",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "d1072fd7d0b5ec07073dee8431f4bc97edc7009c1644514e11b119b0954d989d",
  "preview/en/legacy-v1/openai_responses/append":
    "cfe7ef1910212ac8ff90483fa6c5829a14d978401b392a5b2f2e8ae77c5fbac0",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "07c3dfa88c80cc9c63b08e50c73a2a66b4f37f76689d0730801f20afd9f1e027",
  "preview/en/ordered-default/anthropic_messages/append":
    "b14a7b495d7fa421329b3bd73f41787c0667a7a8e263bad1d640a0836ae75d00",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "c6f1862bfe71bc71eba975437efb319912b4e237bfaf044b19bf0ddb15206554",
  "preview/en/ordered-default/chat_completions/append":
    "86c37f37f928ad264039aa276e3d93a4cb951ae3313638fcdc9d5141a96e2e0f",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "c5f1c4bff578349f7c0d3f0feb99eb1f79b7b06237da35d1bc86a5703f6b3097",
  "preview/en/ordered-default/openai_responses/append":
    "367a9a6612feda47dd21bfae281a5faba9b8898bc3de15d3c3aa0862805e7ab4",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "bfb25f1ad4475358d5e734fda9fd442346a3dc71c307eb3da70bf94cf0c07a6c",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "f7802921d206b86ba9cfd3cf1e47331c4700d091f4ab1dbcd3b118ba4957b4bf",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "1bbf61dc702a1681be6b485411eec5d315af400f9c6d34316b68ba7f6fbd5649",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "475602ebb447d7c176779cc70035c24a747552e9e5a7d7b697ef06758451e43f",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "b5b0f21c1326183666b42444e65dc5ac3503af1224e5f2dc5b08f19075692474",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "5912411ec283b6064fda8e1c5f3bc409e94c02f951f2324a9cbe6aef1d8e93f9",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "289f7c43442092890ee0478e2dc5cd8bc623564597b8b5d681ff920b4ce7f7dd",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "f9810abc0f9e5bd44e65fdbc07ad179ef8d5c660ae64540b714425dbb71316e6",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "7ec3ad033044d1c5fbec3802823115dbf4d976f85933863d3c98dea40edef36d",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "f079891bd7a5c263739a4317ebd3e420c0334fc7114a9b2e699739e9f272d323",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "fd9d9614cbf3ca6430874eb5cfb8914e5eb467d3d203cb3fa9a3a68fd60df6f4",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "552c5b71e043ac157b9860ef6ea71a73a623c7b420bb124ae52e937a64beb8d5",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "941373a66aa32f6185b8c98ad6d3b9608edb0053387b652b61df9dcd21404f2a",
  "revision/en":
    "9316a01f4c8a481da968a2b22bd080371c257f8a754ed8308343b4a3110bd40e",
  "revision/zh-CN":
    "0513e0ad9a10dff6a32f6d634d5cf3ebd0ea169309dae7efc52c4d1116d5a18b",
  "setting/en":
    "b4b1f440d69acfb3632e356f1fce777b64f66ad91ee79b9afa50e5ef8bc0148c",
  "setting/zh-CN":
    "97e31e48874859ba8ebc67b8108cf98b7624a4f659f6c6106254b62f00b6d575",
};
