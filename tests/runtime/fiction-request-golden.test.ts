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
 * #596 clarifies that default/strict agency permits world progression but not
 * extra player choices. The new co-play templates have their own golden file.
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
    "5257dba5df44a8d90fe27813b0221f7d3e8a7398f19960e37e8e60f06f7fb62f",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "5cb8a54a0bfcc473e5da6ac52645fd98acb8d76e7f3883e76287416bf0f5b898",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "d71005c1183d056af4477da808105d181dca269846aaa13c75f712b72315c16f",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "fd5d920d3d23214f18a5eae37957ddf06ae1996c8f635671ac70212dd85f8c57",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "d65ca3f6ae5b547d41b087e095440823ad659fc79ffc368b5f5f515cf7bbd9a8",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "40168599fa4938c3ff230a6f0ca02729048144ca17b64cfaa58e240d2c330e66",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "5257dba5df44a8d90fe27813b0221f7d3e8a7398f19960e37e8e60f06f7fb62f",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "5cb8a54a0bfcc473e5da6ac52645fd98acb8d76e7f3883e76287416bf0f5b898",
  "bootstrap/en/ordered-default/chat_completions/append":
    "d71005c1183d056af4477da808105d181dca269846aaa13c75f712b72315c16f",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "fd5d920d3d23214f18a5eae37957ddf06ae1996c8f635671ac70212dd85f8c57",
  "bootstrap/en/ordered-default/openai_responses/append":
    "d65ca3f6ae5b547d41b087e095440823ad659fc79ffc368b5f5f515cf7bbd9a8",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "40168599fa4938c3ff230a6f0ca02729048144ca17b64cfaa58e240d2c330e66",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "ad60704f8e990ba3be5b615d5e55652cf278663c78876e769f82a8af1373889c",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "0e4b8e1c243337fdc9c6c73e21f6fd4b32b886ccc129e6857e27345c1d78b7b8",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "1af9b39d5dc2c04e72a86223544c04eca2f31337b2ba5389e50443d3613f6619",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "f0cd31dbdac678189db1846e20330e728410accdc155dc61df90ffa66c5838ca",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "35bf87f8ece77591a27cde1885291f6e3b7f41f647edac3050d20bf964c4c8b8",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "b8508a9ce641a79a4296d1a9dd57bf09f2b4bf1d2adfd4c24910cd3d400eaf9f",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "ad60704f8e990ba3be5b615d5e55652cf278663c78876e769f82a8af1373889c",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "0e4b8e1c243337fdc9c6c73e21f6fd4b32b886ccc129e6857e27345c1d78b7b8",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "1af9b39d5dc2c04e72a86223544c04eca2f31337b2ba5389e50443d3613f6619",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "f0cd31dbdac678189db1846e20330e728410accdc155dc61df90ffa66c5838ca",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "35bf87f8ece77591a27cde1885291f6e3b7f41f647edac3050d20bf964c4c8b8",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "b8508a9ce641a79a4296d1a9dd57bf09f2b4bf1d2adfd4c24910cd3d400eaf9f",
  "chain/en/legacy-v1/anthropic_messages/append":
    "2beb4f84ccda57017793c869ed3d928398131ff116ddf1df20e9e27e2bc5a02b",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "ca462a41bff8cb5142628d80a5283f95a719dbc366ef20f4ed245f54e0a10d78",
  "chain/en/legacy-v1/chat_completions/append":
    "3bf96f4ce02418e00e50f53f62162075afbaa18c738d7ffd86df301f664e6a47",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "353bb5d7086ffd52c6da0c7f1c936b8b8931822d54804eb0eb1503d8db79a30a",
  "chain/en/legacy-v1/openai_responses/append":
    "b8f5e88b2e907b5e1915a0b1ab2191087c6c3da2d9dcb6a8561fd52273a769b4",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "17b48234efa05cde5999d67473d806c7436b8272a4fb2e029f0e508bdab35867",
  "chain/en/ordered-default/anthropic_messages/append":
    "a61e13bcf021410067a47e21b06507b33edaec3e041b07d3ce87661954237fa5",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "8e6972bb327258ae79fd1eff5710161139b039435c9487d6d222b53b9d80752e",
  "chain/en/ordered-default/chat_completions/append":
    "bab26f63477d26c30e10cb096be6dc7515cab29c0a65206e24cf35a94e313699",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "116eb98b5c5b372276f6dad417567a101d849a80958bee2e01684116e4ae4f3c",
  "chain/en/ordered-default/openai_responses/append":
    "ecb6c88bb91e1d08705efd3daa9df853a76114135698258298f708bb2ddbcb10",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "955b092195e398c2a85a8149242079d96e9c7cbf1d6b32e5d0376caa0d205cef",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "9cf9d094e8146fa8c8c317163b0b67ddcb21db5aa429ebbfbb8b83743daaba0d",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "fa605c7275c9474514631692b3de253610f19b217efa78d6325af5f649baea1f",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "3d5fb306efd6ff5faa02290c62db6cc98a2708eeda54bcb91e0ea43a847c4ddb",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "6a86f6c9d8ec9e19ddd3305f4044de41832878e0d6d4c2b9ab7791934746fca9",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "df2f0c24186f1478f89463d88c222d4c3c6b92d1840fe5af575088ce1d33adb8",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "0fa87a15798e534f743b4d634a380e5d2b1e3562081ccddfa927963e4a2b42c2",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "ed0f742280b49d738328decbf819828405c381055da24ab7b2a1210177148519",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "e9f626ea4e389db44458e93709340209c5ec1fc9db5816765591a8b22c71332f",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "9a06672839980ccd18d4236b400355cb50c2dd54b326f218abd864f77de93b41",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "d2b471126972ba7155dd8ebd8b55648a68062e94e7595d1cb3a2b2eca9c2e0ec",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "f2b613dedef7a767ee41674affd82d7b4ba66e71816e831359e083983e63bebc",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "657dc93dd6e89258c65a24b793fd1487b06c1b9e89deedb88f919670a47f1e3d",
  "preview/en/legacy-v1/anthropic_messages/append":
    "e93b59422b45117240145f4de5a57f9b894f5e27cd8f3b6d9c0941c0ceccfa86",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "84d2aa99e5c1ef182bb8a8f753f75a920108dc57f8a55dca68e8c48bce1b9ebd",
  "preview/en/legacy-v1/chat_completions/append":
    "3e3623d499793b3ba0d315d501b867fd332fc2061e95cd8c4e49166d58e0d504",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "b19fab00cba67676d81e0ab2b617009f0aa59546332a387f7154820d82b934ca",
  "preview/en/legacy-v1/openai_responses/append":
    "236c830fa9a86ab5347f1399a3791b8fae3454411be279b90b8a07ee145de85d",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "840aea1da6d0291fd71721b48c3304f270d3ae085eac06df16eacc25f097bbb3",
  "preview/en/ordered-default/anthropic_messages/append":
    "7ba1793c59f9feb8891bc9fb311c815bd63364b10d95c74911d38552b743d7b5",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "086adca196e2957c63073f104a5a53d4ed2f14b46540f370d233d3695071a2ad",
  "preview/en/ordered-default/chat_completions/append":
    "6c7afadaf2cc58dee64b7b29377918f95b8fe183a3be7021c01b5095b43e985a",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "6b859816b41f607315cba3523f484ce260ab8250d9dd9497500c7fda93e7b4ff",
  "preview/en/ordered-default/openai_responses/append":
    "4c40c1aaa9d6a48869d0d04e74eaff5a317c4976870096cdce51644e183c2d62",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "fbe3c0876fe612efb6d62e32732bc208932f94a15d205f85465b57b7d76418c6",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "a847f21ce5dcf55f163fb1b3f679a8429e3c6ff65462f908e178ebd875201dfe",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "b4545cc92c98bb39d3a27148385e97353482efb56a9c63e6395aef101640e462",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "eb7fa5107ade7ebcc7714581ed12f2273bea68e888604f64e6eeb52a2d2d566f",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "704a0ba92850b97f2f603681210d261fb5124b74c26002f91b441dba48e2331b",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "c42f6beab934c66ff07a76c15be6e6b17f79b3034af52144d210b784ef9d2689",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "22b2fa706d84ec6025df186778a8957b05b234ffd5497cd453e7f92ce28a2982",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "89434dc50e1200cccee9973410024a3cf7c40faa83fe8cf4229321c2709d9cb0",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "264532e703f458eb7f4a58db52e6396bae129fef8f491821bc9606f5bf251e2c",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "b141b0558dc5e601bc2eb822174a3e3b4cd7487103a2311afbd95dd5bb46907a",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "f8b10bb6f44cd719091eac0a79c056ee0360b65dcbe16008e92c839fe90a1602",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "1121d844db5a21683d7000c391f193c0c9bc402becc947fdb4d973abd3aeb41a",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "45ad590fe671471cb788d524952cf4abbe17dc576f9e441f1d193e98069954f8",
  "revision/en":
    "c21b6732384dea9627a66e4f0e823e501472f57b3b677cf9b7adb49c5837f4e5",
  "revision/zh-CN":
    "1ee6945de5cbe4534fdf4e1163fb8f69eecf99971a582f33e8fc866cf9598a56",
  "setting/en":
    "c714e96967c0b68e64a036470b5fec5486c50b5484a18eda11459a4dd1093bd0",
  "setting/zh-CN":
    "e70587ae354076c9da4071f1a583d464b0b48efcae7041770bf53d62fd6a0ba9",
};
