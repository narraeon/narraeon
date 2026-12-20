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
    "3b2a41160b94eae834981596e392a52e00188f7bcbda221303631530a06c98b0",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "9c4e1e04555495b340197c603f3e93bac656ace7059664062d8d6ea8440a5451",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "d8e51731e0b6f33828051fd0707375dbbdd7ed6423ffde3e9d58554420494d69",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "8c16b3cf68586a295200b2d79b10c9c57cd37c8800bbd63c84fd9ee5bfc68b94",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "b29d28118a27c8c0c4bd8f3180d0216f263ce098070303196f78248af4482f73",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "fe16df7185ae2cfb7fb8820c201a79e85e2b1db8ff8cfb7e10245eb14509ab22",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "3b2a41160b94eae834981596e392a52e00188f7bcbda221303631530a06c98b0",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "9c4e1e04555495b340197c603f3e93bac656ace7059664062d8d6ea8440a5451",
  "bootstrap/en/ordered-default/chat_completions/append":
    "d8e51731e0b6f33828051fd0707375dbbdd7ed6423ffde3e9d58554420494d69",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "8c16b3cf68586a295200b2d79b10c9c57cd37c8800bbd63c84fd9ee5bfc68b94",
  "bootstrap/en/ordered-default/openai_responses/append":
    "b29d28118a27c8c0c4bd8f3180d0216f263ce098070303196f78248af4482f73",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "fe16df7185ae2cfb7fb8820c201a79e85e2b1db8ff8cfb7e10245eb14509ab22",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "d457f63f5a435170c84ea4769cfd0e1d4c1b477a461efe7394d29d138d085ad1",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "b3fa7686cd30e2c8b702c7836c2891526172816f29381205711e2bd6f2c872b5",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "138cf387ba9150d75f1a46411e66308e9673a8d60cbbc5a0acb63fe70921f629",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "7438981a7b442e5ebc6ab4078be7eac625c4a6ee2b73c28c11fa04b8dade3040",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "26c6a2bfbd7960ce86428fedb6b9f464a8cc50deda9b46a846e9ceed6e84557f",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "064958c4f42ae2b88758d14ee7090c74a1ee6a71f43d16086cbc115774dc8dfd",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "d457f63f5a435170c84ea4769cfd0e1d4c1b477a461efe7394d29d138d085ad1",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "b3fa7686cd30e2c8b702c7836c2891526172816f29381205711e2bd6f2c872b5",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "138cf387ba9150d75f1a46411e66308e9673a8d60cbbc5a0acb63fe70921f629",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "7438981a7b442e5ebc6ab4078be7eac625c4a6ee2b73c28c11fa04b8dade3040",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "26c6a2bfbd7960ce86428fedb6b9f464a8cc50deda9b46a846e9ceed6e84557f",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "064958c4f42ae2b88758d14ee7090c74a1ee6a71f43d16086cbc115774dc8dfd",
  "chain/en/legacy-v1/anthropic_messages/append":
    "52e17542c88f7e66ece06e1dcfbf87c29ae2ff6e56e0238bbd72f2781d18bb9e",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "82c33837e93ef73a4a6d601a9c2df1e5787343285dbc3b2e64d6abecb3c8abcf",
  "chain/en/legacy-v1/chat_completions/append":
    "1c3ffe7f7ef433a3fbb3a115dfcf5576d524f1117771b17bb62dcefb50d34e4b",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "ea3a23ae5ef0926a3141ab1f13f7bfb79318244ddda0bb58512cfdc961dd66eb",
  "chain/en/legacy-v1/openai_responses/append":
    "55d3f8f073c614a6f6e2db3cd333a5c2b1ccf64fcbc5d06e6833bc9e350fd997",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "5e94a03b8e785f12b3474afb730ac072fd88b13cf1bdfa2eac1b8e1a9c1876bb",
  "chain/en/ordered-default/anthropic_messages/append":
    "dc8ca6c5aadfc34b8b775e68d5a65d11575fd643345684af384d4f141db4262c",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "def12d609cd8e324e458eebf22b6f0f235e8aa5d340105214899ace0c9f9928f",
  "chain/en/ordered-default/chat_completions/append":
    "a6bedaa5eb5954e4d01f2ae84182bdde86eb3e4fcc874be94fc25d9a5e3c563d",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "0de8a6b1679c5a1525fedd19b1e5738364d63843edb57eb202c712562a0bc073",
  "chain/en/ordered-default/openai_responses/append":
    "19369c40425df64c74088170341b94c89dc3d6495ed9f8ae46fb31f254320c12",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "e042fab862ffc0b4b2f446bc59c9907f518f38abc31547c41e6601e023a0903f",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "2d3f453950ec1f65c170dd504ccc660b71d9dbf7a07d3d3a57dff7d21620e62f",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "bbca8e3bba8903df8e0c6b6820496359dc7aa534fc3aa443328d7f6092228743",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "40cec3d2e0426478363c0b32610058dc9a0111b2d0f343a97cdfa9bd79c78816",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "048875aa73199bceae3d3e7505499d8801e08aea0dae3f8569d8f21052d9bfa3",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "0bb3400d859a37c29e9f53c124c4e448bc0bbc135ca46e4439a09caa04d14f05",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "8ecc668dd578a35e80302a5aa01079e966088bd7e8cc3c888be5984fbc60faec",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "43a9437214be56676fdca1d97b400a50de72ac0ce7f2791fb85da568b9e7fc43",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "ccc5bb230f54cc5079708483726680187efcb7ae59a47218ee9eb534ccce4096",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "b21724179000d312d64dfad771aa4570068f5978c7d45f5d10426d74abadf18e",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "315a5d31f0859c777671e6367f9e009183f9e06c06b5d8434f2dde1c8120a81e",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "9e35c7664b1586d70c1a74edfa67e66a2f8e31e92c94daa54c5f21b7cbd9db66",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "b88000a2da35707bc080e35a718852c955101a224192e7e398024c531c82bbd3",
  "preview/en/legacy-v1/anthropic_messages/append":
    "355c06a10cc1686ca7693614ad0393960f8b49eefd9e7aaa7adf96a6475f3f1d",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "50cf91b11b0a932e74e62e7fa216718500c9f68c8b2fc889dc05e15667a6967b",
  "preview/en/legacy-v1/chat_completions/append":
    "e1c2ae0ac5dd65a354ff4d6161ee5773495e8215f493e2bb6b5ce21c2dbd80b4",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "a12e6644b52e112a7761d3d42ab907daa36491d6c49e71511876d40afb43124c",
  "preview/en/legacy-v1/openai_responses/append":
    "a67021143297088ec4f13da4826b00f21ae5709251dcf79d29726e9810825d1d",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "5106da9cb4201bbb01b1a3a6fdbe97867f4d4a5bb88d6869217ceee9f0b93bf3",
  "preview/en/ordered-default/anthropic_messages/append":
    "b082729a26fd95fd388463899d1cf3deb91c679311c8b9602ffa8275dbe0d318",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "9802ef95c00c5d2213792cc51ca2e6aae60fd24c9eaf12d0d4705127f150c66d",
  "preview/en/ordered-default/chat_completions/append":
    "e410221ca584325ec50a47e782ab85203ca4160acbf8258880d255c49c7a8a01",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "ba6450dbb98f30bd3d2eb4e8d1204d549daaae1994733c713337cba4d1c3bef8",
  "preview/en/ordered-default/openai_responses/append":
    "a32678a69d4fc2b353044f9ed38473f058cd04f06be5bf61632b95fad66e444f",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "1523884e6cb58b4f48e8c07732982cc08baa98478d6f4e011213ff8e530db727",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "633bb77d5cd7651a6bd9eaa057fe8cae4bd8c1c20a198344906af7b4e3b35104",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "f98964c7396b2a3bafb9325866a25d187cf29be76e3deca31133fa4465b54d29",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "bc660ef47294f388340bde27d6a10a074c3a6ddfaf1179ac10d16756896d1bf5",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "153c13a5852f499687b73e0dcb253976a7b5aa46f953a5f6998b9e1029954d2a",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "a9a9c898d1e51506e503f2f9eceb77505f5e4f9a69e16851e75b20f2388a41da",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "aa480c487f2df103d9a2d9f644925b231d1d787858a44602dba8ac0c1e26a959",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "b66ec186854d7ba0f1c0da85dd186add696ff930dbdc944e7595204c4dc940d9",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "00b41bc6742873f7bc58a7a73f2da4b426e7d6c2cd3d63dd1c237a510eda45b6",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "714d7851686016e526c6a257b08bd29e874f963ab424235d025c4f016f97b73d",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "52ee16070d13c7228e68b95aa21061b3215fe490aaa536c28bc098a27c6a0e49",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "6f6a20183263023806e5161ca2108470cf666374df43d3d024ca06aeb75fc42e",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "e14aa37f7beb7d0c554cb49f44aed8f16f25f8f982d654f1b3a70ff13447e8ea",
  "revision/en":
    "466ca0bfd30239ce9d3c467394df0e5bc5aec2800014b969586af3857311443f",
  "revision/zh-CN":
    "6f7839c67cc31cbac41aee7d91743cc389ffdb9b3a27234f7853f9af424ddbe6",
  "setting/en":
    "07cad6488d79a2a382dda432e41f5c2fc2988ce0f561f5c70ae9f82ee094a3ab",
  "setting/zh-CN":
    "36bb49a76ec3eb4dcbedb50c3f8f0bf4f2b9b2ab98e92c43af962293101efcec",
};
