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
    "9fb1f01d184d66307c23573018b007567720ffb52cf4b0269eb49a9ca534d274",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "f5ed826911b28631cd6cd34294c6fb506857d8a684953c812d2eccf417ce4bdf",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "1aec3f3967e4d61574cc1515ae77551d7c85b7f251c60c34ac5bf3374e929144",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "9d8dbcfd2a69e3885ae84e7ca2a7a0d6126a67111bb0d9688d05910b195695b4",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "dc78e329e89d68c3aef41793fb99505ca762dace38375296f25fe5375f156c95",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "d0dd7586e3659ec5cb28879f9f4bc5678b1aab486b34c4f29c16fc72e0a47b41",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "9fb1f01d184d66307c23573018b007567720ffb52cf4b0269eb49a9ca534d274",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "f5ed826911b28631cd6cd34294c6fb506857d8a684953c812d2eccf417ce4bdf",
  "bootstrap/en/ordered-default/chat_completions/append":
    "1aec3f3967e4d61574cc1515ae77551d7c85b7f251c60c34ac5bf3374e929144",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "9d8dbcfd2a69e3885ae84e7ca2a7a0d6126a67111bb0d9688d05910b195695b4",
  "bootstrap/en/ordered-default/openai_responses/append":
    "dc78e329e89d68c3aef41793fb99505ca762dace38375296f25fe5375f156c95",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "d0dd7586e3659ec5cb28879f9f4bc5678b1aab486b34c4f29c16fc72e0a47b41",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "343ebc4ca31a994357ac989ee3477b6005d2903a2176711ce9932533cfb80e08",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "75bf58e2815034ec63ec5a82494e27694db454623c33baacea3427c0a6631e76",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "8497a4197af05a8a81fed2e89be36136c703e5f59e94b2b1f05b5fd4c78f37fa",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "7117dd1d0d5425b8b70d99c70aae220a5a150929aaf697ee7462519c3f292535",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "aba76762c909c8a1c3592faec4a68d6cc47165862de32181b81c1f1b9dae8be3",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "0c2054625acdfa417f66c5247bcf95ab1dddbdb8034a52cf70c2eca9b9a076ac",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "343ebc4ca31a994357ac989ee3477b6005d2903a2176711ce9932533cfb80e08",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "75bf58e2815034ec63ec5a82494e27694db454623c33baacea3427c0a6631e76",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "8497a4197af05a8a81fed2e89be36136c703e5f59e94b2b1f05b5fd4c78f37fa",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "7117dd1d0d5425b8b70d99c70aae220a5a150929aaf697ee7462519c3f292535",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "aba76762c909c8a1c3592faec4a68d6cc47165862de32181b81c1f1b9dae8be3",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "0c2054625acdfa417f66c5247bcf95ab1dddbdb8034a52cf70c2eca9b9a076ac",
  "chain/en/legacy-v1/anthropic_messages/append":
    "694f4ea6e2f8b94f344609e65aaea3b99c3ce65bb14eadc628f3243e8d796823",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "3b4e33bd3cbac40e74266f476e5a841b8e7eb401650b291472cafac970d930e5",
  "chain/en/legacy-v1/chat_completions/append":
    "59f771d699cad71bb490c2319344269b95bc8233e4fc4b3b06050df81b42cca5",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "a92b0c89b95a3f7307d58d5bcd8d23e0f5c85721eabd3aa0571546b96160641d",
  "chain/en/legacy-v1/openai_responses/append":
    "a9c1ef00a890cf996d1d0c28aa3745d3a20a0079f0e790ca3b4e8dd74bbacbab",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "ee2f1d60fd39ea8ab56a1037160f9c0988b57c4be57f61d4b17fafd96f8bb7a7",
  "chain/en/ordered-default/anthropic_messages/append":
    "70bfc43c40fb338e53c7af3aa77d560abe6535c82ad83670f32470ab067c65b9",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "5263e5e662a8b7c7b726f63eb6baed4883899038dde737100c27178a512f6403",
  "chain/en/ordered-default/chat_completions/append":
    "4c72a23a197366cb5a0cda8b4a3feeb044c9abc03773ef68a6e0a11d32897cb4",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "cfa663198411f2bafa21432f04f9100c77234342ab77c6347d588750190eaf0c",
  "chain/en/ordered-default/openai_responses/append":
    "03057d4cf029999a664ae4db5a36484b115471940d66c6c41dc08f926463aab2",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "735726125530ab2ddedd4fe7408198e6dc343e75de0d9bc84bb3e029b5b5ba1a",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "7e0dcbfe39c2b6125d0c2669803366abb80376fa037807734dc8b6425c171db3",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "99004eee730e77b9e80d178ea25c11e89c14ec5e2a4e006d46214b60dd6810c2",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "0adeb20c94890ffee15ffbeb2d018765de50a26fce8852b1521bc4473c151595",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "9649e3b9711fa33e702f68be93cc8079679ad9d55c3455551973b63aa91139a8",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "73a2a1417b67127f8691b4d92e0480031ec53a0be1d2de772c33add015e875d3",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "7095c9a276ce1fe24b5f99970ddd4559d13dccae59244631301f2c13b5a29f69",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "15e6fd6bd15e67a4a4f4cfa6da56aef7bea2af9981a82de3ed40e8bc9ed70b5b",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "f5e6976a07a4c3e7dd4828afeda548baab733f59af2bda45c607cd63c5bb0ad1",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "5a41f0db1ff2b89728ffa24dd977a0cc8412d46c710725bf0bc1702e787f60fb",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "cad53bbd775b233264bb1b18955c7596121fa0430edd5fdec725b2190840aace",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "e8c009f0e99add47c3d5439d1d0980cf391e228a9725b18fb7ddc9e345568793",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "9b3621a9dde1a6dddb3c73a6e9dc12a74a419143c8e06851b68de7ed321f9b59",
  "preview/en/legacy-v1/anthropic_messages/append":
    "d2f3796a789cedd150be8c696d306e73df5290ae12737d8fed72470e8ce9e8b4",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "ea9f2db2be3000157cb73d8773446a6b876c32037f72c18db397d1b3ca77a572",
  "preview/en/legacy-v1/chat_completions/append":
    "49656a032ac55b7092383306ca86f0312ce0666a483d4434ea001058c8448eb9",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "521d01dc9d87a44435fce3398fda885983ba3b031b0b161202dcc9bed0b0f076",
  "preview/en/legacy-v1/openai_responses/append":
    "998d3907fe011c5309d5c2cdc1432001b47588e69cb2ccc675516314ec785d2c",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "ecf35d451af4336cc6627d0730488720a34d1e1d658fba48c7f5da11ea72e5f6",
  "preview/en/ordered-default/anthropic_messages/append":
    "6f0f50f025b40799bba64a99ec1a4ab4ae407a81a1b38b420eec0223f628a874",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "e1e914411e97a016c5efcbe1433ae7ad62b34430e38f89b573ee0cbd58af0978",
  "preview/en/ordered-default/chat_completions/append":
    "6360f6090db63963046e50159894c7bd0792e4756d78d1f3ab03a3c26255c30a",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "ccc52e104e8acdbc1306b0d8d013969317d90d953a7a440fb46a109a538e603c",
  "preview/en/ordered-default/openai_responses/append":
    "e0b6925359c958f74173e46e4282586670074c9a191bd04d55bf802878192e50",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "5cee9b11839120666cf33ff667a9ad8342ef098d792118039ccf2af442ea839c",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "49baa8a2594d5405247748c64071456c314529e6ffedf23b5357766ec7990065",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "eab0347da2cc2199b0d262d0fdb8e990f6dcb49702b10c71a88695f2a7d588cb",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "863d7492001c1e14b2b4a317e36f7f8d511e692f62b958b31dd9107070b076ac",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "baec20b911e112efc1268da8157e907f4dad39c777e1b3486ba8f9829a405016",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "7dd7260306dfc15453dab7cea716663df1e475e42ca2230965578af63ae2f40a",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "c77a6419a7724b5b23293ba297cf7e8f6ceb6e8ae760ecb01815b8cd97a745db",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "1a2b3093b42fe494ab550c9d175d654358f8e671e24b8d65de7fce6a71bc1811",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "6638804248206e7acb3bee12292ed0d539c441fbfae752a692c9f130cbe5a863",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "fea89944ca0c8d6ef7106933f89df880c976bc07c0810d92c52af34a1cd6be77",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "5b69e3ed024cbb0fb845ffe08669a5de9eba8a11c13c1506e15f57b8a0c293f5",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "e207a4a5cd2e139e7924edd22c1eb56bbe3629f6584d1800691ef5e5075406ba",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "5c6fee0f174c172fd9ea6d2b6f2eedb9cf3d01d4805c9abd63b10ded2629f6cb",
  "revision/en":
    "5485bbed0337faf5723ffdb0bcc148fa1eff6de25d91171232fe5da97695f311",
  "revision/zh-CN":
    "71785c79136540c21526d73f63ba8581a44da7c1860330a4cdf616f368dba6e5",
  "setting/en":
    "79663e3ceb894e565d7dabe358036dd8f17285d34911dee0c3dc6f3ab7eee7f7",
  "setting/zh-CN":
    "8b5b1dc0854912017de9f478bd92e974d4175e8e66c5cf2f26a97698f9afef43",
};
