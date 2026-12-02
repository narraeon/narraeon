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
    "48346da21836786eee3712a7cc78901b06d3a9acf73e29ad3caeb5652fcc8870",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "7718dcb6a9473ade01810518557ff8e94b68e05fa30baf936097f554f25d7080",
  "chain/en/ordered-default/chat_completions/append":
    "179a4c647f02e7da3eb2c566a5af61d076b91642de28d3d40df634a932d4d103",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "97026462ed70c130d6f75c6b39ac70b7403da67b2e7d0fa11e9a59d370941d0f",
  "chain/en/ordered-default/openai_responses/append":
    "2c6acae7b1060d94dd17477180bc7f131a7004dcf202636fec6bcfbdedda9234",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "73b7eec255c76b8794b3d2107d817a0197c7e05ebee194df2df52de577675145",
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
    "186d0df6bab258ddd637fda6cce5af0d65625434a500bb186eb5005ef151a091",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "1cbb8e8c46429463ed0119e115db5676a3f8a10e511f4e49033b30efb57e6d3e",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "040f2407791b71c5f67c0a75e43e034fbd1006e9e3e25fe5e187116147a015a8",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "dbd40f73c1e16ab6320877b22f246429944d415156235ff761229d46fc635dd7",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "ac840d2d585ffc8a1f80c581aba547173439d3ef07dc7c10a3f16e29926f5d75",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "1a0d855427e8d71416913b734863938eeb351762d34dee0a24b28a05ece1c969",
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
    "03261b3909fa8a566675c799498afe16973c521beaa11a9345d0fa5b01622224",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "33d34dd13cf1f0e35c4eb34d237c8911dfa685fafea1a92080e3f8765fa28558",
  "preview/en/ordered-default/chat_completions/append":
    "f7e8133b95ef7aba2598ed1e76ea934f3a884a29ee0683ac50db1b9fe9aefb53",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "1b9bd23672801d9637e86fc6878c8f181b4a32ef7c03c8c6ad8b1cc9854162e0",
  "preview/en/ordered-default/openai_responses/append":
    "75bade582fe1a6bd21bd8b3a1f836d0071d5476f80cf4f5b773773a5f86a8923",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "7d0475226d461ad51b45311d8cf784b4af9e321e96630f521061c00da502cf1e",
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
    "1147cca2cbd9bc0f29ea73b53ec8d787b33cab2380ca95423f7fac88a8d555e5",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "679247f1f9e7bb7f4445bdb0cfb561d07f4e9ff9e8787e6ef1fd15bdf65f6f7f",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "a3d32e52edcd567de2ee1f2bc5a9f3e6836d8e8e7cfb9d70921479260df810c5",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "b4bd32ab498546aa5ed8ddb2e14786ab0b9cffdddbf99d18cf464bda573fedd5",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "6fe5d44531d15b2c919d568ede05156ea6453e9605f0617e2000836ecb38f8a8",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "e610ed3677f0a7a4afa44e86732d37d6529ff5548709fa4f2b69a3657ce5558b",
  "revision/en":
    "776a6a69fda916b81877357762ff8aeeb93268ec40edae75088faa745cb71896",
  "revision/zh-CN":
    "3064850349ab1098bf28480da0b6110e13c493985e46a277f79abbba8d0fb638",
  "setting/en":
    "7d593af83b93f04d80632dee2d1fbb2384e9f7e9709a15a067369533eefc7a6f",
  "setting/zh-CN":
    "c76b4136489af6a9b58f673ef5b2f0458b12e7f1e13cce39da73965fedb72bc4",
};
