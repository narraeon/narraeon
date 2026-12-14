// Run with node scripts/534/audit.mjs > samples.jsonl. One complete offline preview per line.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import { appLocales } from "../../src/protocol/appPreferences.ts";
import { sampleContentPackageIds } from "../../src/protocol/sampleContentPackages.ts";
import { readGameplay } from "../../src/protocol/gameplay.ts";

const root = await mkdtemp(join(tmpdir(), "sample-audit-"));
const runtime = new V1Runtime({
  dataRoot: join(root, "data"),
  configRoot: join(root, "config"),
});
const request = async (input) => (await runtime.handle(input)).result;
const model = {
  provider: "chat_completions",
  modelId: "audit",
  contextWindowTokens: 128000,
  maxOutputTokens: 16000,
};
try {
  await runtime.initialize();
  await request({
    type: "model.save",
    connection: {
      ...model,
      name: "Audit",
      presetId: "custom",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "audit",
      reasoningEffort: "provider_default",
    },
  });
  for (const locale of appLocales) {
    await request({ type: "preferences.save", locale });
    for (const sampleId of sampleContentPackageIds) {
      const { localId: packageId } = await request({
        type: "content.create-sample",
        locale,
        sampleId,
      });
      const { files, treeRevision } = await request({
        type: "content.read",
        packageId,
      });
      const preview = () =>
        request({
          type: "prompt.preview",
          packageId,
          playerInput: locale === "en" ? "Look around." : "先观察周围。",
          model,
        });
      const { compilation, initialAppend } = await preview();
      const { world } = await request({
        type: "world.create",
        operationId: "audit-" + locale + "-" + sampleId,
        packageId,
        model,
      });
      const { playerViews } = await request({
        type: "world.read",
        worldId: world.worldId,
      });
      const gameplay = readGameplay(files);
      const body = compilation.provider.messages
        .map((m) => m.content)
        .join("\n");
      const preload = compilation.provider.preload.markdown;
      const reminder = initialAppend.afterPlayer.provider.content;
      const guidance = files
        .find((f) => f.path === "control/blocks/world.md")
        .contents.trim();
      assert(body.includes(guidance), sampleId);
      assert.equal(reminder, compilation.turnGuide.text);
      assert(reminder.length > 0);
      assert.deepEqual(playerViews.diagnostics, []);
      assert(playerViews.views.length > 0);
      const names = compilation.tools.map((t) => t.name);
      for (const name of [
        "context_read",
        "state_list",
        "world_create",
        "world_patch",
      ])
        assert(names.includes(name));
      const check = {
        bag: "bag_check",
        d100: "percentile_check",
        d20: "d20_check",
      }[gameplay.scheme];
      assert.deepEqual(
        names.filter((name) => name.endsWith("_check")),
        check ? [check] : [],
      );
      for (const name of ["roll_dice", "calculate"])
        assert.equal(names.includes(name), gameplay.mode === "tabletop");
      if (check) assert(preload.includes(check));
      for (const dir of ["characters", "locations", "continuity"])
        assert(preload.includes("@dir-/" + dir));
      if (sampleId === "rainy-inn") {
        const marker = "UNMOUNTED_534";
        const path = "control/blocks/probe.md";
        await request({
          type: "content.replace",
          packageId,
          baseTreeRevision: treeRevision,
          files: [...files, { path, contents: marker }],
        });
        const edited = await request({ type: "content.read", packageId });
        assert(
          edited.files.some(
            (f) => f.path === path && f.contents.includes(marker),
          ),
        );
        const isolated = await preview();
        assert(
          !JSON.stringify([
            isolated.compilation.provider,
            isolated.initialAppend,
          ]).includes(marker),
        );
        // Mount the same file to rule out a probe the compiler would always ignore.
        await request({
          type: "content.replace",
          packageId,
          baseTreeRevision: edited.treeRevision,
          files: edited.files.map((file) =>
            file.path === "control/frame.yaml"
              ? {
                  ...file,
                  contents: file.contents.replace(
                    "instructions:",
                    "instructions:\n  - markdown: blocks/probe.md",
                  ),
                }
              : file,
          ),
        });
        assert(
          JSON.stringify(
            (await preview()).compilation.provider.messages,
          ).includes(marker),
        );
      }
      console.log(
        JSON.stringify({
          locale,
          sampleId,
          gameplay,
          files,
          provider: compilation.provider,
          initialAppend,
          tools: compilation.tools,
          playerViews,
        }),
      );
    }
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
