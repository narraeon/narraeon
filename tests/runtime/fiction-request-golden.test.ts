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
    "b2584c2340bb7d6f8d4e589e0f632381229a7b5ce6f8702ae2c3c07c01ea0779",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "0637bde29d8e49d3c1b789f83f3d2b9ec1d570dd523d4afe2eb906e6b03e9391",
  "chain/en/legacy-v1/chat_completions/append":
    "ff751cac4786de9cca0b36da6467d4c97e7829d8577f0993132c22f9a52e2e39",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "6a955db5524dcfd5da7e3a3735f926141cfb09d59ef848c5ba2c70539da88c8b",
  "chain/en/legacy-v1/openai_responses/append":
    "0d0366c48528572048b8260c0e88f709c5324bd497b07a99052e1ee77b769162",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "3b7b16af2d7c63b910fe0a5de2b3cd47a4e354e958307accfeafaab64e645710",
  "chain/en/ordered-default/anthropic_messages/append":
    "fcf256d0eb8da1514d699aaf132a93f5a99d497a71079c22aa6ab3882103aafa",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "48656b930556adc873f7d628e70d778a39fc8f726e0a9ae611b34daea8358ae9",
  "chain/en/ordered-default/chat_completions/append":
    "4f3b6afffb095a4f1dc679e2727bb9eb6b911d3c0479282411800975ef00ffd7",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "ce3ce3dbc9cc54538e521f7cedca2467bd54deeea58146afa51528e8d1611df4",
  "chain/en/ordered-default/openai_responses/append":
    "ec6e8c9444f777ebbf94c8c3034070d5b9cb3bee02d533ce0e749cbd444846a5",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "90f345fc4ba5cabc026c203ed0f2db69058e1c2956e47a1b453c7b229a8a897c",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "857d072e2e60dd15e1e1a82a727151a3cbceed597111e47e48ccb608aa64ec0e",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "4cd9f90da052665930d76f2d50242070e851dbd157b20659a86d29c31ed88d9b",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "4276df2ec38bb5e29a8135f0df275e64738d7ecd8a0d6c2eb389e8c2bec9a3e9",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "898959c80a5403e71fcf28c207d1ac87d57c4da32d7361e31eb79f0bd653f337",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "1db7f993af8db956d87fee523d2cc3301c53c7da06788d574fc14d8073897f38",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "dd2927298426f4dda8568ab185b07f2343a39eb8f43e7961d1dde619e5596e0a",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "7b3a8e56e9f2482b24840d845c7adedc13e4ff795b8ca4fde3fcc7bac61b3331",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "2d59445f9f5116674a68f9ddb6b0eee164cc0df691dfb5eb0676142f930f2601",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "2b803cd334cdd2674a256e8445a89f38c07cad49f3e71651adda800088a99afa",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "5ad1b3243e1f2e069c1fa1a5f092b5518d8bd913f63a7b081d34d647f2ea8fb7",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "4235e7859c40972f0303cfd5d856dfc87813676e1ef1c506104e0c96d574be63",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "67dcd4a158f5a73818914589e2fe331ace8c0b28b4ed8790093d23855ccf9f76",
  "preview/en/legacy-v1/anthropic_messages/append":
    "09cdba70a3a95efd460f3c398ac809c7591688d816e055815e2a94450f6da4df",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "e65a59948176f472c5767bbeb0cd1d70d29d5a55e159803d8cc1235ae2758c94",
  "preview/en/legacy-v1/chat_completions/append":
    "05b62daee4f86aa1f240826df03e019fc7b3841ca3d89acf16aed2791b8616f2",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "5fceb060187b43e0dd292a162a0bca2ea818c6e415df7478f9dd95911d305e34",
  "preview/en/legacy-v1/openai_responses/append":
    "ceda5ffd4aa576b80939927d7ff0eb6b263bbf5f0c9f32f308fefc05caa60a32",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "00a8fb53a64602f2975c49cf3bcbf0758c88115ded60d2a06ebedc3fe6f2d186",
  "preview/en/ordered-default/anthropic_messages/append":
    "2f421d6abaf5c5fb99a423da13fd97b448d1a20061d546c8fd399da7f672eff0",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "840323ee72e3e5c3e57deb2062d7862f124f3e3597dc999b21b6b3a0b582f40d",
  "preview/en/ordered-default/chat_completions/append":
    "65439debf5973999b8cf412b89ca38e779294a7cfff3e7e3f84f01d3738808f0",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "375a058cafb04f88ff2b075fdd5539d6ba13247696438b4d57588407b08a82b7",
  "preview/en/ordered-default/openai_responses/append":
    "a2974553f0ad4344b2874e1fd22178a75683e87bdc0712e273e478d2847569c0",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "c71d64c01940ee8502c415c599012c14cc0e3e12971957dd3c1b1a07f275428c",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "14d2711e51cd31f3223caea7b0c1db8c339d85b73999e265c65debb5148c566c",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "a6603023d0da81026269eca74f332996a815d59654731ba60ccdfb66096dd5a0",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "50e939af482a6dd26c999b8a5e120432269bcf948a7e1ffc2dcb4d78433e0bc5",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "d7e0d40ac32a397590d3070f7ce31282d56976be86d68dd4cd4ebc3daea09965",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "c2eefa2f19b47e61615d504571e8483af1cb539b85b5d4f290c50660bc0b15e6",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "af66db11682ac87530d142a8f0d9acd09f6179ec542416448c6e83bf513743f5",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "4210e8dd33583835ae8103dc7b3503b1ff50f9de0ae50b98e980e5af7b5ccab3",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "ee07569508091fecec4ae1262652233ea227117dcff2452f74332d55bc5d5cd9",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "b9ad0a76b5cc07c54a2bacdc1e6eb17f568611b758c873002085375e5570b9b7",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "93c5dd7a7486993257da6c012c1d193bd51e5f479be1f27c3a995ccaf16bfd81",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "9888255dbad46efd7ebbe18c18368be4a0ed178de531cf14008bf244232d5801",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "04ee45af876cbe5bc6d40be0c1e5da2f598b58206ccb112700e1a5ca96df983b",
  "revision/en":
    "41c570af5d6a728aa06526ba223e92c97fe4819fff113bca106efcb87b229d96",
  "revision/zh-CN":
    "d23ff1469b595fbc7b77172f6d018787133d1bb472e2151bceed7acf75efc6ec",
  "setting/en":
    "b7625a3a48750f4bd394919b2dc1eddaa957dde4cea6877e744b226f8065efa2",
  "setting/zh-CN":
    "84a8556ff62113409ab660658ffcb009f632b60313abd3be5bfca2dbf4b10673",
};
