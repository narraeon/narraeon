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
    "7d41b03bbff2e6dee770d9d68c613b5ec57a60c54eb59d5edd53623462302e95",
  "bootstrap/en/legacy-v1/anthropic_messages/bootstrap":
    "5eaa22b0b3461536340df2a31ac6dfc7a1aaf2bef6185ddc80f062b3c97678bd",
  "bootstrap/en/legacy-v1/chat_completions/append":
    "681f922fc93f8bd7bb47c26c3964e50d36e300c9ca27fa8d51be4e11ee46605d",
  "bootstrap/en/legacy-v1/chat_completions/bootstrap":
    "9fccd065c6145b72ec1417432b869a329fc66f1f5a8c4fd0a08ccd6503ea0ebd",
  "bootstrap/en/legacy-v1/openai_responses/append":
    "e8c01090a5bc5c218f0d5617e0a567673440d8a953aa680d5658f59a90ec0b24",
  "bootstrap/en/legacy-v1/openai_responses/bootstrap":
    "f48794a9c2ed68c66a44f27427b994bd026ecf82456a1b5848613baf6c7842cf",
  "bootstrap/en/ordered-default/anthropic_messages/append":
    "7d41b03bbff2e6dee770d9d68c613b5ec57a60c54eb59d5edd53623462302e95",
  "bootstrap/en/ordered-default/anthropic_messages/bootstrap":
    "5eaa22b0b3461536340df2a31ac6dfc7a1aaf2bef6185ddc80f062b3c97678bd",
  "bootstrap/en/ordered-default/chat_completions/append":
    "681f922fc93f8bd7bb47c26c3964e50d36e300c9ca27fa8d51be4e11ee46605d",
  "bootstrap/en/ordered-default/chat_completions/bootstrap":
    "9fccd065c6145b72ec1417432b869a329fc66f1f5a8c4fd0a08ccd6503ea0ebd",
  "bootstrap/en/ordered-default/openai_responses/append":
    "e8c01090a5bc5c218f0d5617e0a567673440d8a953aa680d5658f59a90ec0b24",
  "bootstrap/en/ordered-default/openai_responses/bootstrap":
    "f48794a9c2ed68c66a44f27427b994bd026ecf82456a1b5848613baf6c7842cf",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/append":
    "875734e4c427ee19c5417b45b1c0a868bd68dea48d31ee52179f34cf3ebd9a98",
  "bootstrap/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "bb7e2ae62a985dd9ee8763ab62a850bbcbc16b7f3c1bfdb310c0698bfe61c29c",
  "bootstrap/zh-CN/legacy-v1/chat_completions/append":
    "f8c437f6c5cdbf40008f21e914feca6341cae486ceae35e6240ff5f7c379d350",
  "bootstrap/zh-CN/legacy-v1/chat_completions/bootstrap":
    "b205069bd74c8a8c9a81f7eb577d1b4ac9742ccbfa91523e12ac8b43935605ca",
  "bootstrap/zh-CN/legacy-v1/openai_responses/append":
    "b844358ea8339dafdc05731f2746ddd1716ee045c8d74394f3a63bdf33b2eb1a",
  "bootstrap/zh-CN/legacy-v1/openai_responses/bootstrap":
    "1f2f0e840eabb1e65956f2b1baab233e8762957571f39d455229ea827c66bd86",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/append":
    "875734e4c427ee19c5417b45b1c0a868bd68dea48d31ee52179f34cf3ebd9a98",
  "bootstrap/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "bb7e2ae62a985dd9ee8763ab62a850bbcbc16b7f3c1bfdb310c0698bfe61c29c",
  "bootstrap/zh-CN/ordered-default/chat_completions/append":
    "f8c437f6c5cdbf40008f21e914feca6341cae486ceae35e6240ff5f7c379d350",
  "bootstrap/zh-CN/ordered-default/chat_completions/bootstrap":
    "b205069bd74c8a8c9a81f7eb577d1b4ac9742ccbfa91523e12ac8b43935605ca",
  "bootstrap/zh-CN/ordered-default/openai_responses/append":
    "b844358ea8339dafdc05731f2746ddd1716ee045c8d74394f3a63bdf33b2eb1a",
  "bootstrap/zh-CN/ordered-default/openai_responses/bootstrap":
    "1f2f0e840eabb1e65956f2b1baab233e8762957571f39d455229ea827c66bd86",
  "chain/en/legacy-v1/anthropic_messages/append":
    "f79e4c81fe5b20fb8556fdfd3486c442689a65521e4a7318a1e8e0c191e84e58",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "7915394bcfcc591c111eef311bf4bf0fbf133ef0893cc817e78d00049c902d96",
  "chain/en/legacy-v1/chat_completions/append":
    "876460eff13a54e43a115f1fdcb861a108c2848f417813de1bcbd6ddc27c3501",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "0b01ce36fdf799f78677b39ce094c272430905f32b566204baf494a8a9915bd6",
  "chain/en/legacy-v1/openai_responses/append":
    "002c427b9c5ff3390a6bd05866ff0a661ca0120bfeec4d979be8b0fad46f6db6",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "b6472f69886e5804ab86b098447870392d33c921fe70ce906440efeebbd8b908",
  "chain/en/ordered-default/anthropic_messages/append":
    "3bf2edfd848bcb40c00318337891dd22b26786d7e72e7460f28a75b862d105e5",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "26fae4461dd72f0bc7645e195c82c7a27c1ca9ad38828bc701ca56e97ac324a1",
  "chain/en/ordered-default/chat_completions/append":
    "6be8f31a47622deca87e9eed6a287b0db99dbe378b7082746eb7ee0bad193e21",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "f8e9e4bfbc7d05340f456e6f7f32e1edef1233c8f33eaa7513befa8298d27eb9",
  "chain/en/ordered-default/openai_responses/append":
    "e829fcfc24a3b3ddb6935f7ec95487953b21b01c299e334fd8aecfb16c8d42ec",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "d9866da21e3ccc3069ebb289a31a8c2a1e153002e85486a6f4cf1513c53a8f90",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "eb6d4447805c7b34395b17b1742069899362ed78813e4aee2b3fb71e70ad805e",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "37e96b980ce95e1ee70fa5c6641c19094b19c24cf66f746884fb2d1c17b9c228",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "d64728a95a087212c2e069580e6b2b3a55f955f82fe4300cdb92dab5385e2ae1",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "4d628624b859216e98e33bd502bba04d4ba22fe6870b0b7c6ef610a52c6c88fe",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "1287a97a223f563ca718e661b9414295958a7ab37511032b2c180edbacc5cb7b",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "84e68bac578811a2fe18c142e98806b0713ffdf5bc3141f47b0b20668feba157",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "53711567730c2556c58b4d7edcade297893847a5869d0878d92fc09c04fd6fd9",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "48767c504f4d0de17ba0a9a62bd1edf5e575812f8f5b40b4055f6bc6844c4cd0",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "91c36188c8539eef80ff46fe7f0c9e15766bb8af01e46440d44978407c372228",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "48f7dbddea7d6bf948852cb9e388cbc84a3cf79c113ae817d455b7fd7a072eef",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "887f260ff7115cd482a16466bf8787ba540363ed7a3c50c603a30f83c848910c",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "ea39d7d548ceb6f235aae361e818e24e94211344d04485a8f5243a04b51211a6",
  "preview/en/legacy-v1/anthropic_messages/append":
    "1948b72fa02e278367389f3b9e7f48adc24dc3906a526966c087c84a93b57edd",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "778c80b60e0caabe4e76d9d27c8f4293828b92983473e6382a5c9209e956b20b",
  "preview/en/legacy-v1/chat_completions/append":
    "29890c2b05fcfe56c831379762708a2144fe6beffeb5d17ca109a96cda981581",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "c09887be05965b53510a42bb3172cbf18f1aff4dd64eb02c6fdeb274948a5829",
  "preview/en/legacy-v1/openai_responses/append":
    "d92e48e52474dda0cdad37b5d8234f94a266fa51a569b11d6c7e0e74581b3733",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "25be7f8ebbcccc66059737819d5b008988b4f6b60352c7b6064d1f6b26c44795",
  "preview/en/ordered-default/anthropic_messages/append":
    "afdeda39d279c252620f0eccdf1e44c5f80e549aef19ae80e4feb2560782f954",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "c5c64e1d44d278411ace8c89f45cf3c7f20c63503827ec4616715407db0410c4",
  "preview/en/ordered-default/chat_completions/append":
    "82faf50325a0f895ea84c9c7e7f209cef0c05f76be620573f720bbf7ab875aac",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "eafa165e4c206227884bb1d24ab169c544084da457be4fd9caf4935a8a9d2638",
  "preview/en/ordered-default/openai_responses/append":
    "786f116662d54493c25c65cf3a5ea76245d546fd32b0f9241caa84d065da29e5",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "85b76690445b7ac2fad0b37550695b2f3137cee248ed754a813515cab80ab1f1",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "45f0ada691c6d138bcdd48bff02e745ecee488d4a2fd7853b0c3082ffce2b341",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "1220085557ce9c2bf75f836ac6c03302c802a4fc43cda6f66b250f284a34750f",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "29cff562c1e232f2ccfd7f56d13ee12bb724c594097aae6abc2706fd0adfc1f2",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "1c66d2e3e71ac834dc9cc1419a6749ad8a06a0d1af0b83b40551a221397176be",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "9436718cc3422a408129e4c7492a7b33fb47af9c3ef3188059e6164e6a83091f",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "f8d31f847c85b20c80aad330912a3fb5cc3da65467c4390c66e95886ca06c065",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "7302e520374c3f86a1450dd83ce33dea4bb06334b117d1bcd6aeb59130ae9275",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "e8734ccc97e95762b9ec7c59cea60810e6912e3a7b68e94d2ceb00dc7b4fcdce",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "fc7c50f5bad0a7e8d8dabbddd34ad73dafb16da165394c6c6e29d9274b628ebe",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "c3c87b36a2aca6bb0d79330ba4744ee97156f8589bef5bc2e06fd8c4d1936260",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "974b5bcbabdff3cdd1f1aeb963904b184a17503b8ef9b9cb1e44c31cfe8c2522",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "ef1f2351e59f1fb140498a4bcb2a2129e2cc876cc6621630e4e5823bed6ced32",
  "revision/en":
    "9c53edb301112462562ae63531c19ea7f6c292f2ab6dcaa45ac5a0b95cb968ef",
  "revision/zh-CN":
    "75c8a88f48bdd1d428feaef468e3b76557df484ca5761fafe33c65bfa2db9eb8",
  "setting/en":
    "571c80d1681eae2273f9c875a3ca2a6b0c6c08bb3d39f60080b94fce68226743",
  "setting/zh-CN":
    "ce1fc02149464c42fcb740dd29b10eb082861b9b1595ce3b7975d017b041a684",
};
