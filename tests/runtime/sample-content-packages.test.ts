import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { parse } from "yaml";

import { appLocales } from "../../src/protocol/appPreferences.ts";
import { readGameplay, type Gameplay } from "../../src/protocol/gameplay.ts";
import {
  sampleContentPackageIds,
  type SampleContentPackageId,
} from "../../src/protocol/sampleContentPackages.ts";
import type { RenderedPlayerView } from "../../src/protocol/playerViews.ts";
import {
  parseV1Envelope,
  v1Protocol,
  type ContentTreeFile,
  type V1PlayCallChainEvent,
  type V1PlayCallChainView,
  type V1Request,
} from "../../src/protocol/v1.ts";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import type { EditableContentPackageDetail } from "../../src/runtime/content/ContentWorkspace.ts";
import { inspectContentPackageCurrentTree } from "../../src/runtime/content/FileNativeContentTree.ts";
import type { PromptPreview } from "../../src/runtime/prompt/FileNativePromptCompiler.ts";
import { FileNativeWorldStore } from "../../src/runtime/world/FileNativeWorldStore.ts";
import { sampleContentPackageForLocale } from "../../src/shared/sample-packages/index.ts";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});

test("sample creation requires a supported locale and only allows an optional built-in story ID", () => {
  for (const locale of appLocales)
    expect(
      parseV1Envelope({
        protocol: v1Protocol,
        request: { type: "content.create-sample", locale },
      }).request,
    ).toEqual({ type: "content.create-sample", locale });
  for (const sampleId of sampleContentPackageIds)
    expect(
      parseV1Envelope({
        protocol: v1Protocol,
        request: { type: "content.create-sample", locale: "en", sampleId },
      }).request,
    ).toEqual({ type: "content.create-sample", locale: "en", sampleId });
  for (const fields of [
    {},
    { locale: "en", story: "missing-reel" },
    { locale: "en", sampleId: null },
    { locale: "fr" },
    { locale: null },
    { locale: "" },
    { locale: "en", sampleId: "special" },
  ])
    expect(() =>
      parseV1Envelope({
        protocol: v1Protocol,
        request: { type: "content.create-sample", ...fields },
      }),
    ).toThrow();
});

const backgroundScenes: Record<SampleContentPackageId, string[]> = {
  "rainy-inn": ["counter", "lane"],
  "tide-vault": ["steps", "passage"],
  "missing-reel": ["studio"],
  "lost-signal": ["relay", "berth"],
  "screening-night": ["courtyard", "classroom"],
  "last-proof": ["printshop"],
  "fogbell-harbor": ["pier"],
  "qingzhou-tales": ["road"],
  "treasure-island": ["deck"],
  "baker-street-fog": ["parlor"],
  "canal-escort": ["wharf"],
  "driftline-echoes": ["gravelport"],
  "riverside-market": [],
};

const expectedSampleGameplay: Record<SampleContentPackageId, Gameplay> = {
  "rainy-inn": { mode: "interactive-fiction" },
  "tide-vault": { mode: "interactive-fiction" },
  "missing-reel": { mode: "interactive-fiction" },
  "lost-signal": { mode: "interactive-fiction" },
  "screening-night": { mode: "interactive-fiction" },
  "last-proof": { mode: "interactive-fiction" },
  "fogbell-harbor": { mode: "tabletop", scheme: "d100" },
  "qingzhou-tales": { mode: "tabletop", scheme: "bag" },
  "treasure-island": { mode: "tabletop", scheme: "d20" },
  "baker-street-fog": { mode: "interactive-fiction" },
  "canal-escort": { mode: "interactive-fiction" },
  "driftline-echoes": { mode: "interactive-fiction" },
  "riverside-market": { mode: "interactive-fiction" },
};

describe.each(appLocales)(
  "all built-in sample content packages (%s)",
  (locale) => {
    test("every built-in story is usable, creates a world, compiles a clean preview, and renders player views without diagnostics", async () => {
      const { runtime } = await setup();
      const network = vi.spyOn(globalThis, "fetch");
      await request(runtime, { type: "preferences.save", locale });
      const model = {
        provider: "chat_completions" as const,
        modelId: "sample-matrix-test",
        contextWindowTokens: 128_000,
        maxOutputTokens: 16_000,
      };
      await request(runtime, {
        type: "model.save",
        connection: {
          ...model,
          name: "Sample matrix preview",
          presetId: "custom",
          baseUrl: "https://provider.invalid/v1",
          apiKey: "sample-matrix-test",
          reasoningEffort: "provider_default",
        },
      });

      const distinctImages = new Set<string>();
      for (const sampleId of sampleContentPackageIds) {
        const sample = sampleContentPackageForLocale(locale, sampleId);
        const inspection = inspectContentPackageCurrentTree(sample.files);
        expect({
          sampleId,
          status: inspection.status,
          issues: inspection.issues,
        }).toEqual({ sampleId, status: "usable", issues: [] });
        expect(readGameplay(sample.files)).toEqual(
          expectedSampleGameplay[sampleId],
        );

        const created = await request<{ localId: string }>(runtime, {
          type: "content.create-sample",
          locale,
          sampleId,
        });
        const gallery = await runtime.backgrounds.listPackage(created.localId);
        const imageIds = await Promise.all(
          backgroundScenes[sampleId].map(async (scene) => {
            const url = new URL(
              `../../src/runtime/content/sample-backgrounds/${sampleId}-${scene}.webp`,
              import.meta.url,
            );
            return createHash("sha256")
              .update(await readFile(url))
              .digest("hex");
          }),
        );
        expect(gallery.map(({ id }) => id)).toEqual(imageIds);
        for (const { id, title } of gallery) {
          distinctImages.add(id);
          expect(/\p{Script=Han}/u.test(title)).toBe(locale === "zh-CN");
          expect(title.trim()).not.toBe("");
        }
        const preview = await request<PromptPreview>(runtime, {
          type: "prompt.preview",
          packageId: created.localId,
          playerInput: locale === "zh-CN" ? "先观察周围。" : "Look around.",
          model,
        });
        expect({ sampleId, leakage: preview.leakage.status }).toEqual({
          sampleId,
          leakage: "clean",
        });

        const world = await request<{
          outcome: string;
          world: { worldId: string; title: string };
        }>(runtime, {
          type: "world.create",
          operationId: `matrix-${locale}-${sampleId}`,
          packageId: created.localId,
          model,
        });
        expect(world.outcome).toBe("created");
        expect(world.world.title).toBe(sample.title);
        const worldImages = await runtime.backgrounds.listWorld(
          world.world.worldId,
        );
        expect(worldImages.map(({ id, title }) => [id, title])).toEqual(
          gallery.map(({ id, title }) => [id, title]),
        );

        const view = await request<{
          playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
        }>(runtime, { type: "world.read", worldId: world.world.worldId });
        expect({
          sampleId,
          diagnostics: view.playerViews.diagnostics,
        }).toEqual({ sampleId, diagnostics: [] });
        expect(view.playerViews.views.length).toBeGreaterThanOrEqual(1);
      }
      expect(distinctImages.size).toBe(16);
      expect(network).not.toHaveBeenCalled();
    });
  },
);

test.each(appLocales)(
  "Riverside Market starts with independent goals, and only each owner knows their secret (%s)",
  (locale) => {
    const { files } = sampleContentPackageForLocale(locale, "riverside-market");
    const secretOwners = [
      ["aya", "donation", locale === "zh-CN" ? "红色茶叶罐" : "red tea tin"],
      ["bo", "crack", locale === "zh-CN" ? "细裂缝" : "hairline crack"],
    ] as const;
    for (const [who, key, secret] of secretOwners) {
      const path = `world/characters/${who}.yaml`;
      expect(
        files
          .filter(({ contents }) =>
            contents.replace(/\s+/gu, " ").includes(secret),
          )
          .map(({ path }) => path),
      ).toEqual([path]);
      const owner: unknown = parse(
        files.find((file) => file.path === path)!.contents,
      );
      expect(owner).toMatchObject({
        knowledge: {
          private: { [key]: expect.stringContaining(secret) as unknown },
        },
      });
    }
    const goals = ["aya", "bo", "lin"].map((who) => {
      const person = parse(
        files.find(({ path }) => path === `world/characters/${who}.yaml`)!
          .contents,
      ) as { goal: string };
      expect(person).toMatchObject({
        personality: expect.any(String) as unknown,
        relationships: expect.any(Object) as unknown,
        knowledge: expect.any(Object) as unknown,
        goal: expect.any(String) as unknown,
      });
      return person.goal;
    });
    expect(new Set(goals).size).toBe(3);
    expect(files.some(({ path }) => path.includes("protagonist"))).toBe(false);
    expect(
      parse(
        files.find(({ path }) => path === "control/frame.yaml")!.contents,
      ) as unknown,
    ).toMatchObject({ bindings: { currentSituation: "@current-situation" } });
  },
);

test.each(appLocales)(
  "keeps Fogbell Harbor's public and private material distinct after ZIP import (%s)",
  async (locale) => {
    const { runtime } = await setup();
    const zh = locale === "zh-CN";
    const { worldId, playerViews, readViews, files } =
      await importPlayableSample(runtime, locale, "fogbell-harbor");
    const labels = playerViews.views
      .find((view) => view.id === "investigation-progress")
      ?.items.map((item) => item.label);
    expect(labels).toContain(zh ? "已获线索" : "Gathered leads");
    const inn = files.find((file) =>
      file.path.endsWith("/fogbell-inn.yaml"),
    )?.contents;
    expect(inn).toMatch(
      zh ? /第 5 天大低潮[^\n]*午/u : /Day 5 spring ebb[^\n]*afternoon/iu,
    );
    expect(readViews["scene-status"]?.time).toBe(
      zh ? "第 1 天 · 傍晚" : "Day 1, dusk",
    );
    expect(readViews["investigator-sheet"]?.skills).toMatchObject({
      [zh ? "体能" : "Athletics"]: 55,
    });
    expect(Object.keys(readViews["investigation-progress"] ?? {})).toEqual([
      "confirmed-clues",
      "open-mysteries",
      "factions",
    ]);
    const clues = readViews["investigation-progress"]?.["confirmed-clues"];
    expect(clues).toMatchObject(
      zh
        ? {
            守塔人与补给交接: {
              现状: "原守塔人老周在调查员登岸前三天失踪，只留下一张未签字的补给交接单。",
            },
            灯塔信号与目击证言: {
              现状: "梅姨在调查员登岸时私下透露，登岸前一夜无风时雾钟自鸣三声，灯塔顶层亮过绿光。",
            },
          }
        : {
            "Keeper and supply handover": {
              Status:
                "Keeper Bram vanished three days before the investigator landed, leaving an unsigned supply handover slip.",
            },
            "Lighthouse signal and witness reports": {
              Status:
                "At the landing, Mae quietly reported that the fogbell tolled three times in dead calm on the night before the investigator landed while a green light shone in the lighthouse.",
            },
          },
    );
    expect(
      files.find(({ path }) => path === "control/blocks/world.md")?.contents,
    ).toContain(
      zh ? "原地更新该主题的「现状」" : "update that topic's Status in place",
    );

    expect(
      files.find(({ path }) => path === "world/current-situation.yaml")
        ?.contents,
    ).not.toMatch(/^ {2}(?:原话|Words):/mu);
    const planTime = zh ? "第 3 天深夜" : "late on Day 3";
    const planAction = zh
      ? "砸毁带双重货号的货箱铅封"
      : "smash the double-stamped crate seals";
    const hidingPlace = zh ? "老周藏身之处" : "Bram's shelter";
    const secrets = [planTime, planAction, hidingPlace];
    for (const secret of secrets)
      expect(JSON.stringify(playerViews.views)).not.toContain(secret);
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected Provider request"))
      .mockResolvedValueOnce(
        toolResponse("plan", "context_read", {
          documents: ["@wreck-insurance-truth"],
        }),
      )
      .mockResolvedValueOnce(
        toolResponse("reef", "context_read", { documents: ["@wreck-reef"] }),
      )
      .mockResolvedValueOnce(
        narrativeResponse(zh ? "柯林把笔递给你。" : "Colin holds out the pen."),
      );
    const chainId = "fogbell-reads";
    const played = await request<V1PlayCallChainView>(runtime, {
      type: "play.chain.start",
      worldId,
      chainId,
      exchangeId: "first",
      playerText: zh
        ? "我打听沉船礁和灯塔的旧账。"
        : "I ask about the reef and the old lighthouse records.",
    });
    expect(played.status).toBe("ready");
    expect(network).toHaveBeenCalledTimes(3);
    const body = network.mock.calls[0]?.[1]?.body;
    if (typeof body !== "string")
      throw new Error("Expected a JSON Provider request");
    const wire = JSON.parse(body) as { messages: { content: string | null }[] };
    const preload = wire.messages.map(({ content }) => content).join("\n");
    expect(preload).toContain(zh ? "公开日程" : "Public schedule");
    expect(preload).toContain(zh ? "第 5 天大低潮" : "Day 5 spring ebb");
    expect(preload).toContain(zh ? "第 8 天黎明" : "Day 8 dawn");
    expect(preload).toContain(
      zh
        ? "推进至第三夜之前，用 context_read 核对 @wreck-insurance-truth"
        : "Before advancing to the third night, use context_read to check the private plan and its conditions in @wreck-insurance-truth",
    );
    expect(preload).toContain(zh ? "昨晚半夜无风" : "Dead calm last night");
    expect(preload).toContain(
      zh ? "雾钟港当前情境" : "Current situation at Fogbell Harbor",
    );
    expect(preload).not.toMatch(/七日时钟|Seven-day clock/);
    for (const secret of secrets) expect(preload).not.toContain(secret);

    const details = await Promise.all(
      ["plan", "reef"].map(async (callId) => {
        const summary = played.events.find(
          (event) => event.kind === "tool_result" && event.callId === callId,
        );
        if (summary === undefined)
          throw new Error(`Missing tool result ${callId}`);
        const detail = await request<V1PlayCallChainEvent>(runtime, {
          type: "play.timeline.detail",
          worldId,
          chainId,
          eventId: summary.id,
        });
        if (detail.kind !== "tool_result" || !detail.ok)
          throw new Error(`Failed context_read ${callId}`);
        return detail.markdown;
      }),
    );
    expect(details[0]).toContain(planTime);
    expect(details[0]).toContain(planAction);
    expect(details[1]).toContain(hidingPlace);
    expect(details[1]).toContain(zh ? "体能检定" : "Athletics check");
  },
);

const longStoryChecks = [
  {
    sampleId: "qingzhou-tales",
    board: "qingzhou-ledger",
    archive: "archive.qingzhou-mirror-bride",
    secret: /借运纸人|paper fate-effigy/i,
    catalogSpoilers:
      /青丘狐女|铜镜都用素绢|真正病因|fox spirit|mirrors.*silk|real cause of Zhou/i,
    prematureClue: /白素心|柳溪旧宅|Bai Suxin|Willow Brook Old Manor/i,
    openingClue: /生辰帖|birth.tall/i,
    openingTitle: /秋雨夜的城西茶肆|Westgate Teahouse on a rainy night/i,
  },
  {
    sampleId: "treasure-island",
    board: "voyage-board",
    archive: "archive.ti-ben-gunn-hoard",
    secret: /英国奶酪|English cheese/i,
    catalogSpoilers:
      /老海盗头目|真正去向|空藏宝坑|转移宝藏|empty pit|moved hoard|leading the mutiny|treasure.s true hiding place/i,
    prematureClue: /值得信赖|trustworthy|can be trusted/i,
    openingClue: /草图|sketch/i,
    openingTitle: /启航前夜|Eve of sailing/i,
  },
  {
    sampleId: "baker-street-fog",
    board: "london-case-board",
    archive: "archive.bs-anchor-coin",
    secret: /换酒钱|pawned one for drink/i,
    catalogSpoilers:
      /被软禁|挂假货旗|沉船骗保案真相|held locked|false.flagged|truth of the .*insurance/i,
    prematureClue:
      /泰晤士航运|亚瑟·芬奇|Thames Shipping|盯梢者|watcher across the street/i,
    openingClue: /金币|sovereign/i,
    openingTitle: /灰雾中的三条急件|three.*errands/i,
  },
] as const;

describe.each(appLocales)("long-story ZIP and scene change (%s)", (locale) => {
  test.each(longStoryChecks)(
    "$sampleId distinguishes the opening board, catalog and private dossier",
    async (story) => {
      const { runtime } = await setup();
      const zh = locale === "zh-CN";
      const { worldId, files, documents, readViews } =
        await importPlayableSample(runtime, locale, story.sampleId);
      const board = JSON.stringify(readViews[story.board]);
      const opening = files.find(({ path }) => path === "opening.md")!.contents;
      expect(opening).toMatch(story.openingClue);
      expect(board).toMatch(story.openingClue);
      expect(board).not.toMatch(story.prematureClue);
      if (story.sampleId === "baker-street-fog") {
        const boardItems = readViews[story.board]!;
        expect(JSON.stringify(boardItems["evidence-in-hand"])).toMatch(
          story.openingClue,
        );
        expect(JSON.stringify(boardItems["evidence-in-hand"])).not.toMatch(
          /借书单|call slip/i,
        );
        expect(JSON.stringify(boardItems["reported-testimony"])).toMatch(
          /小指|little finger/i,
        );
        expect(JSON.stringify(boardItems["pending-leads"])).toMatch(
          /借书单|call slip/i,
        );
      }
      if (story.sampleId === "qingzhou-tales") {
        expect(opening + JSON.stringify(readViews)).not.toMatch(
          /白素心|白姑娘|狐女|Bai Suxin|Miss Bai|fox spirit/i,
        );
        const threads = readViews[story.board]!["unresolved-threads"];
        expect(JSON.stringify(threads)).toMatch(/停下翻书|pause mid-page/i);
        expect(JSON.stringify(threads)).toMatch(/兰若|Lanruo/i);
      }
      const situation = files.find(
        ({ path }) => path === "world/current-situation.yaml",
      )!.contents;
      const identity = documents.find(
        (doc) => doc.ref === "current-situation",
      )!;
      expect(identity.title).not.toMatch(story.openingTitle);
      expect(identity.summary).not.toMatch(
        /明晨起锚|sails at dawn|同时浮出水面|surface at once|三条指向|three leads.*221B/iu,
      );
      expect(situation).not.toMatch(/^ {2}(?:原话|Words):/mu);

      const archive = documents.find((doc) => doc.id === story.archive)!;
      const archiveRef = "@" + archive.ref;
      const place = zh ? "离开开场地点后" : "Away from the opening location";
      const edits = [
        {
          op: "set",
          path: [zh ? "背景" : "background", zh ? "地点" : "Place"],
          value: place,
        },
      ];
      if (story.sampleId === "treasure-island") {
        edits.push({
          op: "set",
          path: [zh ? "背景" : "background", zh ? "航程阶段" : "Voyage act"],
          value: zh ? "海上航行" : "Under way",
        });
      }
      const network = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Unexpected provider request"))
        .mockResolvedValueOnce(
          toolResponse("move", "world_patch", {
            documents: [
              {
                target: "@current-situation",
                edits,
              },
            ],
          }),
        )
        .mockResolvedValueOnce(
          toolResponse("lookup", "context_read", { documents: [archiveRef] }),
        )
        .mockResolvedValueOnce(narrativeResponse(place));
      const played = await request<V1PlayCallChainView>(runtime, {
        type: "play.chain.start",
        worldId,
        chainId: "change-scene",
        exchangeId: "start",
        playerText: zh ? "我出发了。" : "I set out.",
      });
      expect(played.status).toBe("ready");
      const wireText = (call: number) => {
        const body = network.mock.calls[call]?.[1]?.body;
        if (typeof body !== "string")
          throw new Error("Missing provider request");
        const wire = JSON.parse(body) as {
          messages: { role: string; content: string | null }[];
        };
        return wire.messages
          .filter(({ role }) => role === "tool")
          .map(({ content }) => content)
          .join("\n");
      };
      const preload = wireText(0);
      if (story.sampleId === "qingzhou-tales") {
        expect(preload).toContain(zh ? "白素心" : "Bai Suxin");
        expect(preload).toContain(zh ? "青丘狐女" : "fox spirit of Qingqiu");
        expect(preload).toContain(
          zh
            ? "叙述中称她为白斗篷女客"
            : "call her “the woman in the white cloak”",
        );
      }
      const catalog = preload
        .split("\n")
        .filter((line) => line.includes("[ref: @"))
        .join("\n");
      expect(catalog).toContain("[ref: " + archiveRef + "]");
      expect(catalog).not.toMatch(story.catalogSpoilers);
      expect(preload).not.toMatch(story.secret);
      expect(wireText(2)).toMatch(story.secret);

      const after = await request<{
        playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
      }>(runtime, { type: "world.read", worldId });
      expect(after.playerViews.diagnostics).toEqual([]);
      const values = (id: string) =>
        after.playerViews.views
          .find((view) => view.id === id)
          ?.items.map((item) => item.value);
      expect(values("scene-status")).toContain(place);
      if (story.sampleId === "treasure-island") {
        expect(values(story.board)).toContain(zh ? "海上航行" : "Under way");
        expect(JSON.stringify(values(story.board))).not.toMatch(
          /尚未起锚|still at anchor|At anchor \(Bristol/i,
        );
      }
    },
  );
});

describe.each(appLocales)("ordinary sample content package (%s)", (locale) => {
  test("has independent identities and supports editing, copying, ZIP round-trip and deletion", async () => {
    const { runtime, root } = await setup();
    const sample = sampleContentPackageForLocale(locale);
    const first = await request<{ localId: string; title: string }>(runtime, {
      type: "content.create-sample",
      locale,
    });
    const second = await request<{ localId: string }>(runtime, {
      type: "content.create-sample",
      locale,
    });
    expect(first.localId).not.toBe(second.localId);
    expect(first.title).toBe(sample.title);
    const original = await request<EditableContentPackageDetail>(runtime, {
      type: "content.read",
      packageId: first.localId,
    });
    expect(original.status).toBe("usable");
    expect(original.issues).toEqual([]);
    expect(original.files).toHaveLength(13);
    expect(
      original.documents.filter(({ path }) =>
        path.startsWith("world/characters/"),
      ),
    ).toHaveLength(3);
    expect(
      JSON.parse(
        await readFile(
          join(root, "data/content/packages", first.localId, "local.json"),
          "utf8",
        ),
      ),
    ).toEqual({
      schemaVersion: 2,
      localId: first.localId,
      title: sample.title,
    });

    const edited = original.files.map((file) =>
      file.path === "opening.md"
        ? { ...file, contents: "Your own opening.\n" }
        : file,
    );
    await request(runtime, {
      type: "content.replace",
      packageId: first.localId,
      baseTreeRevision: (
        await request<{ treeRevision: string }>(runtime, {
          type: "content.read",
          packageId: first.localId,
        })
      ).treeRevision,
      files: edited,
    });
    await request(runtime, {
      type: "content.rename",
      packageId: first.localId,
      name: "My inn",
    });
    const copied = await request<EditableContentPackageDetail>(runtime, {
      type: "content.copy",
      packageId: first.localId,
    });
    expect(copied.localId).not.toBe(first.localId);
    expect(copied.title).toBe("My inn · Copy");
    expect(copied.files).toEqual(edited);

    const exported = await request<{ base64: string; fileName: string }>(
      runtime,
      { type: "content.export", packageId: copied.localId },
    );
    expect(exported.fileName).toBe("My-inn-Copy.zip");
    const imported = await request<EditableContentPackageDetail>(runtime, {
      type: "content.import",
      archiveBase64: exported.base64,
      title: "Imported inn",
    });
    expect(imported.status).toBe("usable");
    expect(imported.files).toEqual(edited);
    expect(imported.localId).not.toBe(copied.localId);
    const gallery = await runtime.backgrounds.listPackage(first.localId);
    expect(gallery).toHaveLength(2);
    const ids = gallery.map(({ id }) => id);
    for (const id of [copied.localId, imported.localId]) {
      expect(
        (await runtime.backgrounds.listPackage(id)).map((image) => image.id),
      ).toEqual(ids);
    }
    const { world } = await request<{ world: { worldId: string } }>(runtime, {
      type: "world.create",
      packageId: imported.localId,
      operationId: "open-inn-copy",
    });
    const fork = await request<{ world: { worldId: string } }>(runtime, {
      type: "world.derive",
      operationId: "fork-inn",
      sourceWorldId: world.worldId,
      sourceHead: "genesis",
    });
    for (const id of ids) await runtime.backgrounds.remove(first.localId, id);

    await request(runtime, {
      type: "preferences.save",
      locale: locale === "en" ? "zh-CN" : "en",
    });
    const cold = new V1Runtime({
      dataRoot: join(root, "data"),
      configRoot: join(root, "config"),
    });
    await cold.initialize();
    const persisted = await request<EditableContentPackageDetail>(cold, {
      type: "content.read",
      packageId: first.localId,
    });
    expect(persisted.files).toEqual(edited);
    expect(await cold.backgrounds.listPackage(first.localId)).toEqual([]);
    const forkImages = await cold.backgrounds.listWorld(fork.world.worldId);
    expect(forkImages.map(({ id, title }) => [id, title])).toEqual(
      gallery.map(({ id, title }) => [id, title]),
    );
    const forkImage = await cold.backgrounds.open(
      "world",
      fork.world.worldId,
      ids[0]!,
    );
    expect(forkImage?.mediaType).toBe("image/webp");
    expect(createHash("sha256").update(forkImage!.bytes).digest("hex")).toBe(
      ids[0],
    );
    const untouched = await request<EditableContentPackageDetail>(cold, {
      type: "content.read",
      packageId: second.localId,
    });
    expect(untouched.files).toEqual(original.files);
    expect(sampleContentPackageForLocale(locale).files).toEqual(sample.files);
    await request(cold, { type: "content.delete", packageId: first.localId });
    await expect(
      request(cold, { type: "content.read", packageId: first.localId }),
    ).rejects.toThrow();
    expect(
      (
        await request<EditableContentPackageDetail>(cold, {
          type: "content.read",
          packageId: second.localId,
        })
      ).status,
    ).toBe("usable");
  });

  test("imports and opens without calling a model, then carries the unanswered invitation into the first turn", async () => {
    const { runtime } = await setup();
    const network = vi.spyOn(globalThis, "fetch");
    await request(runtime, { type: "preferences.save", locale });
    const sample = sampleContentPackageForLocale(locale);
    const inspection = inspectContentPackageCurrentTree(sample.files);
    expect(inspection.status).toBe("usable");
    expect(inspection.issues).toEqual([]);
    const created = await request<{ localId: string }>(runtime, {
      type: "content.create-sample",
      locale,
    });
    const archive = await request<{ base64: string }>(runtime, {
      type: "content.export",
      packageId: created.localId,
    });
    const imported = await request<EditableContentPackageDetail>(runtime, {
      type: "content.import",
      archiveBase64: archive.base64,
      title: sample.title,
    });
    expect(imported.status).toBe("usable");
    await request(runtime, {
      type: "model.save",
      connection: {
        name: "Preview only",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "https://provider.invalid/v1",
        apiKey: "sample-test",
        modelId: "sample-test",
        contextWindowTokens: 128000,
        maxOutputTokens: 16000,
        reasoningEffort: "provider_default",
      },
    });
    const model = {
      provider: "chat_completions" as const,
      modelId: "sample-test",
      contextWindowTokens: 128000,
      maxOutputTokens: 16000,
    };
    const preview = await request<PromptPreview>(runtime, {
      type: "prompt.preview",
      packageId: imported.localId,
      playerInput: "Look around.",
      model,
    });
    expect(preview.leakage.status).toBe("clean");
    expect(preview.initialAppend?.logical.text).toBe("Look around.");
    const bootstrap = preview.compilation.logicalMessages
      .map(({ markdown }) => markdown)
      .join("\n");
    const opening = sample.files.find(
      ({ path }) => path === "opening.md",
    )!.contents;
    const invitation =
      locale === "zh-CN"
        ? "先擦擦雨吧。我们正找一封信——你愿意帮忙看看吗？"
        : "Welcome in. We're having a small mystery with a letter. Would you mind lending us a fresh pair of eyes?";
    const offer =
      locale === "zh-CN" ? "她递来一条干毛巾。" : "She holds out a dry towel.";
    expect(opening).toContain(invitation);
    expect(opening.trimEnd().endsWith(offer)).toBe(true);
    expect(bootstrap.split(opening)).toHaveLength(2);
    expect(bootstrap).toContain("@current-situation");
    expect(bootstrap).toContain("@letter-entrusted");
    expect(bootstrap).toContain(
      locale === "zh-CN" ? "自己记得的动作" : "Remembered action",
    );
    expect(bootstrap).not.toContain("character.shen-he");
    expect(bootstrap).not.toContain("character.nora");

    const world = await request<{
      outcome: string;
      world: { worldId: string; title: string };
    }>(runtime, {
      type: "world.create",
      operationId: `sample-${locale}`,
      packageId: imported.localId,
      model,
    });
    expect(world.outcome).toBe("created");
    expect(world.world.title).toBe(sample.title);
    const worldId = world.world.worldId;
    const view = await request<{
      playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
    }>(runtime, { type: "world.read", worldId });
    expect(view.playerViews.diagnostics).toEqual([]);
    expect(view.playerViews.views[0]?.items.map(({ value }) => value)).toEqual(
      locale === "zh-CN"
        ? ["秋日，雨夜，晚上九点", "溪桥镇，雨灯旅店大厅"]
        : [
            "An autumn evening, nine o'clock, steady rain",
            "Rain Lantern Inn lobby, Brookbridge",
          ],
    );
    const history = await request<ContentTreeFile[]>(runtime, {
      type: "world.surface.read",
      worldId,
      surface: "history",
    });
    expect(history).toHaveLength(1);
    expect(history[0]?.contents).toBe(opening);
    await request(runtime, {
      type: "content.delete",
      packageId: imported.localId,
    });
    expect(
      (
        await request<ContentTreeFile[]>(runtime, {
          type: "world.surface.read",
          worldId,
          surface: "history",
        })
      )[0]?.contents,
    ).toBe(opening);
    expect(network).not.toHaveBeenCalled();

    const firstReply =
      locale === "zh-CN"
        ? "她把浅蓝信封的样子说给你听。"
        : "She describes the pale blue envelope.";
    network
      .mockRejectedValue(new Error("Unexpected Provider request"))
      .mockResolvedValueOnce(
        toolResponse("check-invitation", "context_read", {
          documents: ["@current-situation"],
        }),
      )
      .mockResolvedValueOnce(narrativeResponse(firstReply));
    const first = await request<V1PlayCallChainView>(runtime, {
      type: "play.chain.start",
      worldId,
      chainId: "sample-first-turn",
      exchangeId: "first",
      playerText:
        locale === "zh-CN"
          ? "信封是什么样的？"
          : "What does the envelope look like?",
    });
    expect(first.status).toBe("ready");
    expect(first.events).toContainEqual(
      expect.objectContaining({
        kind: "tool_result",
        callId: "check-invitation",
        ok: true,
      }),
    );
    expect(network).toHaveBeenCalledTimes(2);
    const requestBody = network.mock.calls[0]?.[1]?.body;
    if (typeof requestBody !== "string")
      throw new Error("Expected a JSON Provider request");
    const firstWire = JSON.parse(requestBody) as {
      messages: { content: string | null }[];
    };
    const dispatched = firstWire.messages
      .map(({ content }) => content)
      .join("\n");
    expect(dispatched.split(opening)).toHaveLength(2);
    expect(dispatched).toContain(invitation);
    expect(dispatched).toContain(
      locale === "zh-CN"
        ? "干毛巾尚未被接过"
        : "offered towel has not been taken",
    );
    const played = await request<ContentTreeFile[]>(runtime, {
      type: "world.surface.read",
      worldId,
      surface: "history",
    });
    expect(played.map(({ contents }) => contents)).toContain(firstReply);
  });
});

test("English background survives play, a later advancement, and a cold history read", async () => {
  const { root, runtime } = await setup();
  await request(runtime, { type: "preferences.save", locale: "en" });
  const model = {
    provider: "chat_completions" as const,
    modelId: "history-test",
    contextWindowTokens: 128_000,
    maxOutputTokens: 512,
  };
  await request(runtime, {
    type: "model.save",
    connection: {
      ...model,
      name: "History fixture",
      presetId: "custom",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "fixture-only",
    },
  });
  const { localId: packageId } = await request<{ localId: string }>(runtime, {
    type: "content.create-sample",
    locale: "en",
  });
  const {
    world: { worldId },
  } = await request<{ world: { worldId: string } }>(runtime, {
    type: "world.create",
    operationId: "english-history-world",
    packageId,
    model,
  });
  const chainId = "english-history";
  const evening = {
    Time: "An autumn evening, nine o'clock, steady rain",
    Place: "Rain Lantern Inn lobby, Brookbridge",
  };
  const morning = { Time: "The next morning", Place: "Brookbridge steps" };
  const noon = { Time: "Noon the next day", Place: "Brookbridge market" };
  const advance = (id: string, value: typeof evening) =>
    toolResponse(id, "world_patch", {
      documents: [
        {
          target: "@current-situation",
          edits: [{ op: "set", path: ["background"], value }],
        },
      ],
    });
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected Provider request"))
    .mockResolvedValueOnce(advance("morning", morning))
    .mockResolvedValueOnce(narrativeResponse("We arrived at the steps."))
    .mockResolvedValueOnce(advance("noon", noon))
    .mockResolvedValueOnce(
      toolResponse("old-history", "history_read", { latest: 4 }),
    )
    .mockResolvedValueOnce(narrativeResponse("The market was busy."));

  const first = await request<V1PlayCallChainView>(runtime, {
    type: "play.chain.start",
    worldId,
    chainId,
    exchangeId: "first",
    playerText: "Head for the steps in the morning.",
  });
  expect(first.status).toBe("ready");
  expect(first.events).toContainEqual(
    expect.objectContaining({
      kind: "tool_result",
      callId: "morning",
      ok: true,
    }),
  );

  const dataRoot = join(root, "data");
  const cold = new V1Runtime({ dataRoot, configRoot: join(root, "config") });
  await cold.initialize();
  const next = await request<V1PlayCallChainView>(cold, {
    type: "play.chain.append",
    worldId,
    chainId,
    exchangeId: "second",
    playerText: "Head to the market and recall how we got here.",
  });
  expect(next.status).toBe("ready");
  expect(next.events).toContainEqual(
    expect.objectContaining({ kind: "tool_result", callId: "noon", ok: true }),
  );
  expect(provider).toHaveBeenCalledTimes(5);

  const yaml = ({ Time, Place }: typeof evening) =>
    `Time: ${Time}\nPlace: ${Place}`;
  const { history } = await new FileNativeWorldStore(dataRoot).recoverEndpoint(
    worldId,
  );
  expect(history.map(({ background }) => background)).toEqual([
    { kind: "snapshot", value: yaml(evening) },
    { kind: "snapshot", value: yaml(evening) },
    { kind: "narrative", before: yaml(evening), after: yaml(morning) },
    { kind: "snapshot", value: yaml(morning) },
    { kind: "narrative", before: yaml(morning), after: yaml(noon) },
  ]);
  const readSummary = next.events.find(
    (event) => event.kind === "tool_result" && event.callId === "old-history",
  );
  if (readSummary === undefined) throw new Error("History result missing");
  const read = await request<V1PlayCallChainEvent>(cold, {
    type: "play.timeline.detail",
    worldId,
    chainId,
    eventId: readSummary.id,
  });
  expect(read).toMatchObject({ kind: "tool_result", ok: true });
  if (read.kind !== "tool_result") throw new Error("Expected a tool result");
  expect(read.markdown).toContain(yaml(evening));
  expect(read.markdown).toContain(yaml(morning));
  expect(read.markdown).toContain("Rain patters from the inn's eaves.");
  expect(read.markdown).toContain("We arrived at the steps.");
  expect(read.markdown).not.toContain(noon.Time);
  expect(read.markdown).not.toContain(noon.Place);
  const view = await request<{
    playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
  }>(cold, { type: "world.read", worldId });
  expect(view.playerViews.diagnostics).toEqual([]);
  expect(view.playerViews.views[0]?.items.map(({ value }) => value)).toEqual([
    noon.Time,
    noon.Place,
  ]);
});

describe.each(appLocales)(
  "world expansion directory handles (%s)",
  (locale) => {
    test.each(["canal-escort", "driftline-echoes"] as const)(
      "%s",
      async (sampleId) => {
        const { runtime } = await setup();
        const { files, worldId } = await importPlayableSample(
          runtime,
          locale,
          sampleId,
        );
        const block = files.find(
          ({ path }) => path === "control/blocks/world.md",
        )!.contents;
        const guidance = block
          .split("\n")
          .find((line) => line.includes("parent"))!;
        expect(guidance).toMatch(
          /world_create.*@dir-\/characters.*@dir-\/locations.*state_list/,
        );
        expect(block).not.toMatch(/world\/(characters|locations)\//);
        expect(block).toContain("@important-events");

        const network = vi
          .spyOn(globalThis, "fetch")
          .mockResolvedValueOnce(
            toolResponse("list", "state_list", { parent: "@dir-/" }),
          );
        function receipt(init: RequestInit | undefined, id: string) {
          if (typeof init?.body !== "string")
            throw new Error("Expected a JSON Provider request");
          const { messages } = JSON.parse(init.body) as {
            messages: { tool_call_id?: string; content: string }[];
          };
          return messages.find((message) => message.tool_call_id === id)!
            .content;
        }
        function create(name: string, parent: string) {
          return toolResponse(name, "world_create", {
            documents: [
              {
                parent,
                codec: "yaml",
                ref: name,
                title: name,
                summary: name,
                aliases: [],
                body: "marker: " + name + "\n",
              },
            ],
          });
        }
        for (const [directory, name] of [
          ["characters", "pilot"],
          ["locations", "dock"],
        ] as const) {
          network
            .mockImplementationOnce((_, init) => {
              const parent = receipt(init, "list")
                .match(/@dir-\/[\w-]+/g)!
                .find((handle) => handle === "@dir-/" + directory)!;
              return Promise.resolve(create(name, parent));
            })
            .mockImplementationOnce((_, init) =>
              Promise.resolve(
                toolResponse("read-" + name, "context_read", {
                  documents: [/^@[\w-]+/.exec(receipt(init, name))?.[0]],
                }),
              ),
            );
        }
        network
          .mockResolvedValueOnce(create("path", "world/characters/"))
          .mockResolvedValueOnce(create("unknown", "@dir-/unknown"))
          .mockResolvedValueOnce(
            toolResponse("final-list", "state_list", { parent: "@dir-/" }),
          )
          .mockResolvedValueOnce(narrativeResponse("Done."))
          .mockRejectedValue(new Error("Unexpected request"));
        const chain = await request<V1PlayCallChainView>(runtime, {
          type: "play.chain.start",
          worldId,
          chainId: "growth",
          exchangeId: "first",
          playerText: "Look around.",
        });
        expect(chain.status).toBe("ready");
        expect(network.mock.calls[0]?.[1]?.body).toContain(guidance);
        for (const [id, ok] of [
          ["pilot", true],
          ["dock", true],
          ["path", false],
          ["unknown", false],
        ] as const)
          expect(chain.events).toContainEqual(
            expect.objectContaining({ kind: "tool_result", callId: id, ok }),
          );
        const finalRequest = network.mock.calls.at(-1)?.[1];
        expect(receipt(finalRequest, "read-pilot")).toContain("marker: pilot");
        expect(receipt(finalRequest, "read-dock")).toContain("marker: dock");
        expect(receipt(finalRequest, "final-list")).toEqual(
          receipt(finalRequest, "list"),
        );
      },
    );
  },
);

async function importPlayableSample(
  runtime: V1Runtime,
  locale: (typeof appLocales)[number],
  sampleId: SampleContentPackageId,
) {
  await request(runtime, { type: "preferences.save", locale });
  await request(runtime, {
    type: "model.save",
    connection: {
      provider: "chat_completions",
      modelId: "sample-zip-test",
      name: "Sample ZIP dispatch fixture",
      presetId: "custom",
      baseUrl: "https://provider.invalid/v1",
      apiKey: "fixture-only",
      contextWindowTokens: 128_000,
      maxOutputTokens: 512,
    },
  });
  const { localId: packageId } = await request<{ localId: string }>(runtime, {
    type: "content.create-sample",
    locale,
    sampleId,
  });
  const { base64 } = await request<{ base64: string }>(runtime, {
    type: "content.export",
    packageId,
  });
  const imported = await request<EditableContentPackageDetail>(runtime, {
    type: "content.import",
    archiveBase64: base64,
    title: sampleId + " ZIP",
  });
  expect(imported.status).toBe("usable");
  expect(imported.issues).toEqual([]);
  const {
    world: { worldId },
  } = await request<{ world: { worldId: string } }>(runtime, {
    type: "world.create",
    operationId: "world-from-zip",
    packageId: imported.localId,
  });
  const { playerViews } = await request<{
    playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
  }>(runtime, { type: "world.read", worldId });
  expect(playerViews.diagnostics).toEqual([]);
  const readViews = Object.fromEntries(
    playerViews.views.map(({ id, items }) => [
      id,
      Object.fromEntries(items.map((item) => [item.id, item.value])),
    ]),
  );
  return {
    worldId,
    playerViews,
    readViews,
    files: imported.files,
    documents: imported.documents,
  };
}

function toolResponse(id: string, name: string, args: object): Response {
  return Response.json({
    choices: [
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
  });
}

function narrativeResponse(content: string): Response {
  return Response.json({
    choices: [
      { message: { role: "assistant", content }, finish_reason: "stop" },
    ],
  });
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "narraeon-sample-"));
  roots.push(root);
  const runtime = new V1Runtime({
    dataRoot: join(root, "data"),
    configRoot: join(root, "config"),
  });
  await runtime.initialize();
  return { root, runtime };
}

async function request<T = unknown>(
  runtime: V1Runtime,
  input: V1Request,
): Promise<T> {
  const envelope = parseV1Envelope({ protocol: v1Protocol, request: input });
  return (await runtime.handle(envelope.request)).result as T;
}
