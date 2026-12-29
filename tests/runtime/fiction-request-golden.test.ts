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
    "a8948ddc4f0f33457ead78a9054d1e4ab594557a1b03904539d84372dae78e5b",
  "chain/en/legacy-v1/anthropic_messages/bootstrap":
    "c77d3860d0591177e3a895e1b979e67bdfa887ec7152b38a6902a8d715670cc4",
  "chain/en/legacy-v1/chat_completions/append":
    "0e6181046e70553e0d8399bda9bde7ecdee78e7a3d551e6ab54e1684c4da795e",
  "chain/en/legacy-v1/chat_completions/bootstrap":
    "aaa078cb24d7bbe258a0037f8891233d3f04d945329d65af8dc347ab9414ff60",
  "chain/en/legacy-v1/openai_responses/append":
    "9464d9251827a1e2cb931890ab1aa88f410a4622c94415be450648891413df16",
  "chain/en/legacy-v1/openai_responses/bootstrap":
    "c476e3611faa30da239b029165d9a08b750999604606b4a733c82e121b004d5e",
  "chain/en/ordered-default/anthropic_messages/append":
    "d58b96d4f2a51fcd832855e10810993924a23c6d5ae29ec669d533a1d03a91af",
  "chain/en/ordered-default/anthropic_messages/bootstrap":
    "5468ecba0abca8a53892298ffe6372fc6a83dc393141f8655bc3314f79b70719",
  "chain/en/ordered-default/chat_completions/append":
    "c3962d7f728ee3e5e6fa58123315a346ed56567ba8065b205daccb333a29c0dc",
  "chain/en/ordered-default/chat_completions/bootstrap":
    "18ced2d757b51ee09247cb224a3203148a0f8f4a71ef286da5c692a95668194d",
  "chain/en/ordered-default/openai_responses/append":
    "73fa9825af6cd73491889edbf2512c39efa0ac85a45ffafaf946d20af6d42371",
  "chain/en/ordered-default/openai_responses/bootstrap":
    "3d4c3f6dc33e5cd548a0fae9b23bc95671ac8246f3e75d86a2f86a52d63ddc19",
  "chain/zh-CN/legacy-v1/anthropic_messages/append":
    "5465117ddbc67a9f6df5faf42a89cabdb412abc4071871c730754b20cbdf8ed1",
  "chain/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "63fa0b8c41155558bb6f6d242bee611a7ef70e3b5608d59e4276008d9c2c9ea5",
  "chain/zh-CN/legacy-v1/chat_completions/append":
    "e02a740b1f96456b4ca30b9a848f845cbde99cbfeaf00d82453a80cff8bc1309",
  "chain/zh-CN/legacy-v1/chat_completions/bootstrap":
    "a47faf9315c27d6d0cf7ddaece5827ffc724c8a324e5b70988dc9456127116cf",
  "chain/zh-CN/legacy-v1/openai_responses/append":
    "0f2e6952c1c489b7f690e9e7f3b2419db2dfc1dc15665ed23cdc7fc27a226b4d",
  "chain/zh-CN/legacy-v1/openai_responses/bootstrap":
    "eeb67ac2907a99ce689ca148d5f06c9064fa54dbad95fc6116ad306dc3de74dc",
  "chain/zh-CN/ordered-default/anthropic_messages/append":
    "63265a8449040c995208af9475eab5f125f9635a7d411ecd5f8c885ab80169a1",
  "chain/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "3b205f9de730970bd7a8515d6881db8229bccf7041ee9a70f2a89d1175f2a1a6",
  "chain/zh-CN/ordered-default/chat_completions/append":
    "7314d459904097d67a5fbfefcbef7ef22a493afc482c5b145a43bee716eef477",
  "chain/zh-CN/ordered-default/chat_completions/bootstrap":
    "aba6a60a2eb7f614bf9c64a56e3854b4a7f8f0648deedeb91e019a5e4037f78e",
  "chain/zh-CN/ordered-default/openai_responses/append":
    "d21821c154f8cf1325fea0fa67d4feeb9f67544c736a1df964a9f0f78d7bd82a",
  "chain/zh-CN/ordered-default/openai_responses/bootstrap":
    "3378d86aea2fac85f705dade2a753162702a3b7419f56d309dde38ae9ebdff93",
  "preview/en/legacy-v1/anthropic_messages/append":
    "f2f793896bb1a1a63eda8adc910b3e3f50400932365e765e55fdd86b10f1e3a9",
  "preview/en/legacy-v1/anthropic_messages/bootstrap":
    "9d0fedbf9dea03b2439e9128c48dbd0018fb5acad755633d176f685563d19a94",
  "preview/en/legacy-v1/chat_completions/append":
    "200b53b9250de9f8a4bc9859333af325b4ad6f932ba04d3251ce4dddc5046edb",
  "preview/en/legacy-v1/chat_completions/bootstrap":
    "e40f1f684389ba8609f61dd196c0b8b9b4e2f51e1b10c88e00f3f40db6c4ed86",
  "preview/en/legacy-v1/openai_responses/append":
    "0b5815cb3333e9315fbdd42c3c71832d422cdba4bc6886bc2920fabc8710aef3",
  "preview/en/legacy-v1/openai_responses/bootstrap":
    "098201ec189d3b1caf3725fab7d97e1542fdffb41013ec5433f01263402f4976",
  "preview/en/ordered-default/anthropic_messages/append":
    "d0e893a2cb9662bb0bf65dead251fa7622a8bfe2d744835e260720b6564a0a50",
  "preview/en/ordered-default/anthropic_messages/bootstrap":
    "8bfc413a1659961dc66d9ae5641c464d1ee59a368668bd28417ab1eb42a14ff0",
  "preview/en/ordered-default/chat_completions/append":
    "427c86a436cd38759de9f9cce5bece7851de45a5beb6c383fe513ed2765a5838",
  "preview/en/ordered-default/chat_completions/bootstrap":
    "58d55bb1580f171285089f58d731bff6ab8312ddf77d571c7526864e05fc7229",
  "preview/en/ordered-default/openai_responses/append":
    "f0a27fc840922b64b56e7eab3237e97a84d4f2d2510dd1f06b5ce3b70b26935e",
  "preview/en/ordered-default/openai_responses/bootstrap":
    "0a5e5213e7dc09276e0a60b1495354b2be7c5b27224124c54b18b7b7d0a3d2ba",
  "preview/zh-CN/legacy-v1/anthropic_messages/append":
    "dfe482d3a9bc6932ec598abfd3b2ccd70b3476b360e8e4d0b330f4f614c3955c",
  "preview/zh-CN/legacy-v1/anthropic_messages/bootstrap":
    "de0210a8ec5aedb297c1ac0acb131761ebdc5d567583dfbc0a72e354efab1a21",
  "preview/zh-CN/legacy-v1/chat_completions/append":
    "78b0f5a041edd00ee321158190ec75ee8cc947e126a67a0ca26bfab17a39b0da",
  "preview/zh-CN/legacy-v1/chat_completions/bootstrap":
    "9a4a7c92214eaf25dd41adec8ccf91a36dadd3c59356176230170d83bba03666",
  "preview/zh-CN/legacy-v1/openai_responses/append":
    "56b312237ac300da7e6deeb9d714be255174ef50ee32588d6353910bbf6093be",
  "preview/zh-CN/legacy-v1/openai_responses/bootstrap":
    "998c5d92f884b0603960c7b55e41fae299a20c1a6a0b8223a3abc2fc07405e1a",
  "preview/zh-CN/ordered-default/anthropic_messages/append":
    "951b05c9c10e2fcb76e2d20e66bf636689aee2f0264c69f55587d17f6b976af0",
  "preview/zh-CN/ordered-default/anthropic_messages/bootstrap":
    "09cc2047084a3be13f9675b027b973ebe1ec4d3ba2fd0b3d9e4d11a682d180aa",
  "preview/zh-CN/ordered-default/chat_completions/append":
    "b4ab0d679b9939401f8126d321e9b7285a034100867a7db5f9602bbea8513ce5",
  "preview/zh-CN/ordered-default/chat_completions/bootstrap":
    "c191e5cda81f72a37a8e8fa4c45661778564748b01714eee453d54fc269fd97a",
  "preview/zh-CN/ordered-default/openai_responses/append":
    "975dd77466894113cddaef9aa46caa449ae590faf96a51f5059089e80c51ecc7",
  "preview/zh-CN/ordered-default/openai_responses/bootstrap":
    "14d57c9ad7c4635323cd8c18c525b6bc54bfec271dd3063e274f80671d94499a",
  "revision/en":
    "598a0dec88d1245d95acf9f4f30551cb39b8210399af46e6f9758418163d9e9d",
  "revision/zh-CN":
    "ebc774564e85de05a8b47b34b0d9c04dfbe44fa5cb2aeceec941cac9a1f9bba2",
  "setting/en":
    "63c6e23e8ef1fd3bb86ce4734fc9692b1d27d09710acc0822c7e2ff16511d7a4",
  "setting/zh-CN":
    "08cf2628f23b9fd3408e45880484b0f65732ae5078472d766e64639776b998bb",
};
