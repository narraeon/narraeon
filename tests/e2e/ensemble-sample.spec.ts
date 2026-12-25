import { expect, type Page } from "@playwright/test";
import { test } from "../support/isolatedRuntimeTest.ts";
import { sampleContentPackageForLocale } from "../../src/shared/sample-packages/index.ts";
import { builtinOrchestrationId } from "../../src/shared/builtin-orchestration-templates.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import type { RenderedPlayerView } from "../../src/protocol/playerViews.ts";
import type { V1PlayTimelinePage, V1Request } from "../../src/protocol/v1.ts";

async function rpc<T = unknown>(page: Page, request: V1Request): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

test.use({ runtimeScope: "ensemble-sample" });

for (const locale of ["en", "zh-CN"] as const) {
  test.describe(`ensemble sample (${locale})`, () => {
    test("choose the built-in story and inspect the public board without a model", async ({
      page,
    }) => {
      const t = (zh: string, en: string) => (locale === "zh-CN" ? zh : en);
      const sample = sampleContentPackageForLocale(locale, "riverside-market");
      await rpc(page, { type: "preferences.save", locale });
      await page.goto("/#/library");
      if (locale === "zh-CN")
        await page.setViewportSize({ width: 390, height: 844 });
      const dispatches: V1Request[] = [];
      page.on("request", (request) => {
        if (
          request.method() !== "POST" ||
          !request.url().endsWith("/api/runtime/v1")
        )
          return;
        const input = (request.postDataJSON() as { request: V1Request })
          .request;
        if (
          input.type === "play.chain.start" ||
          input.type === "play.chain.append"
        )
          dispatches.push(input);
      });
      await page
        .getByRole("button", {
          name: t("从内置故事新建", "Create from a built-in story"),
          exact: true,
        })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: sample.title, exact: true })
        .click();
      await expect(page).toHaveURL(/#\/create$/u);
      const opening = sample.files.find(
        ({ path }) => path === "opening.md",
      )!.contents;
      await expect(
        page.getByLabel(t("开场白预览", "Opening preview")),
      ).toContainText(opening.split("\n\n")[0]!);
      await expect(
        page.getByLabel(t("主角模板", "Protagonist template"), { exact: true }),
      ).toHaveValue("");
      await page
        .getByRole("button", {
          name: t("从当前内容包创建", "Create from current content package"),
          exact: true,
        })
        .click();
      await expect(page).toHaveURL(/#\/world\/[^/]+$/u);
      const worldId = decodeURIComponent(
        new URL(page.url()).hash.split("/").at(-1)!,
      );
      const timeline = page.getByLabel(t("故事时间线", "Story timeline"));
      await expect(timeline).toContainText(opening.split("\n\n")[0]!);
      const view = await rpc<{
        head: string;
        playTimeline: V1PlayTimelinePage;
        playerViews: { views: RenderedPlayerView[]; diagnostics: unknown[] };
      }>(page, { type: "world.read", worldId });
      expect(view.head).toBe("genesis");
      expect(view.playTimeline.items).toMatchObject([
        { kind: "genesis", exactText: opening },
      ]);
      expect(view.playerViews.diagnostics).toEqual([]);
      expect(view.playerViews.views).toHaveLength(1);
      const board = view.playerViews.views[0]!;
      expect(board.id).toBe("public-market");
      expect(board.items.map(({ id }) => id)).toEqual([
        "time",
        "place",
        "weather",
        "aya-location",
        "aya-progress",
        "bo-location",
        "bo-progress",
        "lin-location",
        "lin-progress",
      ]);
      expect(board.items.map(({ value }) => value)).toEqual(
        locale === "zh-CN"
          ? [
              "清晨",
              "溪桥集市",
              "多云",
              "茶摊",
              "烧水准备营业",
              "桥头",
              "开始巡检",
              "公告板前",
              "核对渡船班次",
            ]
          : [
              "Dawn",
              "Riverside Market",
              "Cloudy",
              "Tea stall",
              "Boiling water to open",
              "Bridge entrance",
              "Beginning the inspection",
              "Noticeboard",
              "Checking the ferry timetable",
            ],
      );
      expect(
        await rpc<ObjectPreferencesView>(page, {
          type: "object-preferences.read",
          target: { kind: "world", id: worldId },
        }),
      ).toMatchObject({
        preset: {
          source: "local",
          id: builtinOrchestrationId("director-sandbox"),
        },
        connection: { available: false },
      });
      await page
        .getByRole("button", { name: t("此刻", "Now"), exact: true })
        .click();
      const rail = page.locator(".world-overlay-rail-left");
      await expect(rail).toContainText(board.title);
      for (const item of board.items) {
        await expect(rail).toContainText(item.label);
        await expect(rail).toContainText(String(item.value));
      }
      for (const hidden of [
        t("红色茶叶罐", "red tea tin"),
        t("细裂缝", "hairline crack"),
        t("匿名捐款", "anonymous repair donation"),
      ]) {
        await expect(rail).not.toContainText(hidden);
        await expect(timeline).not.toContainText(hidden);
        expect(JSON.stringify(board)).not.toContain(hidden);
      }
      await page.reload();
      await expect(timeline).toContainText(opening.split("\n\n")[0]!);
      const reopened = await rpc<{
        head: string;
        playerViews: { views: RenderedPlayerView[] };
      }>(page, { type: "world.read", worldId });
      expect(reopened.head).toBe("genesis");
      expect(reopened.playerViews.views).toEqual(view.playerViews.views);
      expect(dispatches).toEqual([]);
    });
  });
}
