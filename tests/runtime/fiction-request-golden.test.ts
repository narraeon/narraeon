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
    "f42315997613c746edd419bb2cd17b621e75fac449d7bf39d948d0a8c8f31464",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "8a469af8243cd3a398c11e042f3f6ceb210ffe3ba91d5a3017c0a39bd2ef22ea",
  "chain/en/legacy-v1/chat_completions/append":
    "9b7697d7c1d7d1cef3d6811825b1b5aed9f3e22ddd32a51e46675eb79a3b832b",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "6bd8d06fb1f20c7ebdc3bc0286c3a846e810d47c9cf147480f200331b2300348",
  "chain/en/legacy-v1/openai_responses/append":
    "5cea5a1189740863b3b3c208723df09686545af36aed9a3fa10ad22c580d74d6",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "e4d7957ce7c66d214c9c72440925fac9e0eaf47d5f0692694bef51e63e3545e8",
  "chain/en/ordered-default/anthropic_messages/append":
    "9247693400f092b4fedd8d47f5c1a77e7009e47c11bc084a23500a89fd4b0669",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "c01efede54ebf9143517f4264c505b156fcd9722286c9487af209757e75b8b1c",
  "chain/en/ordered-default/chat_completions/append":
    "d4292623c258b0cd2f4cec499352bfaaf9a3e0772bc7cc6ec5b0fd1c275758da",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "d4c1f17558a250be6bf25ee2c362017eb9f565ecfcc5ce6fcc4ddb1fd5be3511",
  "chain/en/ordered-default/openai_responses/append":
    "4dc48419d5bea10673e4330e00ab97ed752414adcbbb11ae2e6eb743ae1b377f",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "436653246cf338f78985a57813b645734c97f9551606ac2cf1653be92ce6498e",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "d8a1a1b53501ef16ede7caafb3c3619715b974d8984f571c622ca01ce0cfa7e8",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "e8ea26c8ea3b8cc10ffc19a3fdb55da69aed2af0cbd664df87bd2aaa387e35e4",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "e35c45c1aa84162e8b7a5327de373c63e3ff64abc9b02181a20899e9054a7a9a",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "223ea8bfaee42587be244dd414df50cf17fe604c00d1d48cc7460761c0222fc2",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "b0eadc5918d62a8f7b8b2fc09989002a6af5f5660df005a929dfe1c6baeb0501",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "cbe11b08a57084efeb51ada8ce885751f832bd45e4bd7287173abb4677f7b12a",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "03d90bebc27deb486f2adaea200861ce01b358af7ca4d3dcf9ae0d5d5b74e339",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "3d6824f11579d113b35f6ed6fbeed4978a762875ba139343129aae2cf25d8d74",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "cf8e7623d17f57774624679a828e0773b990e705b6b4ec9aca6348a9db15084b",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "39c22ecfed82adb7dba900ae81dece740d2f16664f22e05d49105a704e812c1a",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "ed19e9139fbd0e9cd03419e10f75de8110f8aba4c350055f907be9a05064722a",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "9fc69b356899ad2f074fd38b89044c74f5a7877ceebcbeefa268f17a825cb949",
  "preview/en/legacy-v1/anthropic_messages/append":
    "d0e0e41edfd21c08580ed955cb1226815221d8a652980ced20bc9c8071007751",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "e12942b0319750d343dd601d0265d4702a4423e3d3c3ae84dd2cd47a6b9caca2",
  "preview/en/legacy-v1/chat_completions/append":
    "6eb3b983c732a7058b123727fa1137cb580b933f676a9a29e00803e7e32fc69b",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "4a9e3ed875a4e797a9984a065a254b401e0c5368a050d6c0c563592702504617",
  "preview/en/legacy-v1/openai_responses/append":
    "32b319e6425bd68cc52487b6b8235a3ce94b6739c33f1ab16fb33f0210533235",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "f1085a955fd4666bd86a15417ae81a1c77f7cd577167387dd2348874d5eba45e",
  "preview/en/ordered-default/anthropic_messages/append":
    "43f63ce58b43e2db0fcd6b212441fc2901208135a33af014081760a971884409",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "d97e62d4900b968f996cb1f1c8b25e4d72942efcbcfdb262db9341b4b296e956",
  "preview/en/ordered-default/chat_completions/append":
    "b65d8c949dee300c48c3fa7070fdf6e14cb4ff978468222f72709c454e50bb33",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "5462845862f6765c2e9d9880f0c36a6ae3b9bad7664b93388faffb57ce5ba30f",
  "preview/en/ordered-default/openai_responses/append":
    "69189fafc8d0d855111241d61fd48faa672fb4cf48a3d2fa58d85d68c83de82a",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "9ff1d76140f0ddbcf36657aa37283a5dd12e405936d0f1481ff970f66ab28a5b",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "4b778d8e809647d2bdcee703cd26aee0cd990b7a8b8aae0294abea4ab2fe7a62",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "04d4c0a40fb2b906c3d99c749d079671ed2728a4c89e0c5c6c482e9389668dcf",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "22dc723a63a0eeec261c7c15255b7ca5eff4191b8ea805eb39c02de1c5b35a26",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "11b2ed6d9844da9a95799b1a72a4ef74f56ce63fed60d8107a603d6487ef64d1",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "4132a2c66a7e6e4ea5352c4e50e538b46af4b0700f575f581c23a50a5e108cc8",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "280d8ce50d06550bcaac1020b7b72a52741c1db2190db4c0719956c8e9c78fc2",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "db45102ff28ae12bd6bf5d25d116b24269992a48dfac93f845082ef7e2913489",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "2e7052a39f782c490aec269324d5aabe84b15982438230f156cd54156b627ff4",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "dffaea4d8676ad882c0bd6c337e7a508bbdc55693da4f9470da63707913bc6b4",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "28748717c73456c1742fc09d1fcfc974aaf9607953da92bc5cc09578fd9f676f",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "0f2c476edbcb653d56be112f2f3227285c1594334ff36eaff60f554021e25c58",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "f7ac7a5fa4b3c53ced6419a1baf13bd48e137508e2c942d0ebb4b4d8c74c9854",
  "revision/en":
    "d5ac191784aeb7342c356635bb7e9e66285a2be88b18d2db88a085e3647f9ac3",
  "revision/zh-CN":
    "d6c26a662eb828cc517492b73ba75e684ac4f03b7f8c3267ea85eb701fe491af",
  "setting/en":
    "57e1a6030bfa4e40ea096c784691be57b6fcb6b47c7abc6f7f5d12190fd8999b",
  "setting/zh-CN":
    "f9dc06aab1b1db93b6f0630b238c448b87699862e96d24e1ae1fe7eb4cd52659",
};
