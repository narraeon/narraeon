import { expect, type Page } from "@playwright/test";

import { appLocales } from "../../src/protocol/appPreferences.ts";
import type {
  ContentTreeFile,
  V1Request,
  V1ControlDraftView,
  V1WorldRevisionOverview,
} from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";
import {
  rawControlFile,
  selectControlFile,
  worldRulesPath,
} from "../support/worldControlEditor.ts";

test.use({ runtimeScope: "world-control-draft-conflict" });

for (const locale of appLocales) {
  test(`advanced control binds a tab to the saved and previewed files (${locale})`, async ({
    page: tabA,
  }) => {
    const t = (zh: string, en: string) => (locale === "zh-CN" ? zh : en);
    await runtime(tabA, { type: "preferences.save", locale });
    await runtime(tabA, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Control preview fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "control-preview-fixture",
        modelId: "control-preview-fixture",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
      },
    });
    const { localId } = await runtime<{ localId: string }>(tabA, {
      type: "content.create",
    });
    const {
      world: { worldId },
    } = await runtime<{ world: { worldId: string } }>(tabA, {
      type: "world.create",
      operationId: crypto.randomUUID(),
      packageId: localId,
    });
    const address = `/#/world/${worldId}`;
    const tabB = await tabA.context().newPage();
    const base = await runtime<ContentTreeFile[]>(tabA, {
      type: "world.surface.read",
      worldId,
      surface: "control",
    });

    const open = async (page: Page) => {
      await page.goto(address);
      const manage = t("世界管理", "World management");
      const dialog = page.getByRole("dialog", { name: manage });
      await page.getByRole("button", { name: manage, exact: true }).click();
      await dialog
        .getByText(
          t("世界控制 · 高级编辑", "World control · Advanced editor"),
          { exact: true },
        )
        .click();
      await selectControlFile(dialog, worldRulesPath, locale);
      const editor = rawControlFile(dialog, worldRulesPath, locale);
      await expect(editor).toHaveValue(worldRules(base));
      return {
        editor,
        preview: dialog.getByRole("button", {
          name: t("预览世界控制", "Preview world control"),
          exact: true,
        }),
        apply: dialog.getByRole("button", {
          name: t("整批应用世界控制", "Apply all world-control changes"),
          exact: true,
        }),
        conflict: dialog.getByText(
          t(
            "这份控制草稿已被其他操作替换或移除。你的修改仍在，请重新预览。",
            "The control draft was replaced or removed. Your edits are still here. Preview them again.",
          ),
          { exact: true },
        ),
      };
    };
    const a = await open(tabA);
    const b = await open(tabB);
    const sourceA = worldRules(changedFiles(base, "TAB_A"));
    const sourceB = worldRules(changedFiles(base, "TAB_B"));
    await a.editor.fill(sourceA);
    await b.editor.fill(sourceB);

    const releasePreview = Promise.withResolvers<void>();
    const previewSent = Promise.withResolvers<void>();
    await tabA.route("**/api/runtime/v1", async (route) => {
      const { request } = route.request().postDataJSON() as {
        request: V1Request;
      };
      if (request.type === "world.control-draft.preview") {
        previewSent.resolve();
        await releasePreview.promise;
      }
      await route.continue();
    });
    try {
      await a.preview.click();
      await previewSent.promise;
      await b.preview.click();
      await expect(b.apply).toBeEnabled();
    } finally {
      releasePreview.resolve();
    }
    await expect(a.conflict).toBeVisible({ timeout: 3000 });
    await expect(a.apply).toBeDisabled();
    await expect(a.editor).toHaveValue(sourceA);

    await a.preview.click();
    await expect(a.apply).toBeEnabled();

    // Replace the draft with unpreviewed bytes after both tabs have a preview.
    await runtime(tabB, {
      type: "world.control-draft.save",
      worldId,
      files: changedFiles(base, "TAB_UNPREVIEWED"),
    });
    await b.apply.click();
    await expect(b.conflict).toBeVisible();
    await expect(b.apply).toBeDisabled();
    await expect(b.editor).toHaveValue(sourceB);
    await a.apply.click();
    await expect(a.conflict).toBeVisible();
    await expect(a.apply).toBeDisabled();
    await expect(a.editor).toHaveValue(sourceA);

    const readHead = async () =>
      (await runtime<{ head: string }>(tabA, { type: "world.read", worldId }))
        .head;
    const readControl = () =>
      runtime<ContentTreeFile[]>(tabA, {
        type: "world.surface.read",
        worldId,
        surface: "control",
      });
    expect(await readHead()).toBe("genesis");
    expect(await readControl()).toEqual(base);

    // Both tabs may confirm the exact same contents. The first apply removes the draft.
    await a.preview.click();
    await expect(a.apply).toBeEnabled();
    await b.editor.fill(sourceA);
    await b.preview.click();
    await expect(b.apply).toBeEnabled();
    await a.apply.click();
    await expect.poll(readHead).toBe("commit:1");
    expect(await readControl()).toEqual(changedFiles(base, "TAB_A"));
    await b.apply.click();
    await expect(b.conflict).toBeVisible();
    await expect(b.apply).toBeDisabled();
    await expect(b.editor).toHaveValue(sourceA);
    expect(await readHead()).toBe("commit:1");
    expect(await readControl()).toEqual(changedFiles(base, "TAB_A"));

    const legacySave = await runtime<{ fingerprint: string }>(tabB, {
      type: "world.control-draft.save",
      worldId,
      files: base,
    });
    const legacyPreview = await runtime<{
      diagnosticBinding: { controlFingerprint: string };
    }>(tabB, { type: "world.control-draft.preview", worldId });
    expect(legacyPreview.diagnosticBinding.controlFingerprint).toBe(
      legacySave.fingerprint,
    );
    await runtime(tabB, { type: "world.control-draft.apply", worldId });
    expect(await readHead()).toBe("commit:2");
    expect(await readControl()).toEqual(base);
  });
}

function changedFiles(base: ContentTreeFile[], tag: string): ContentTreeFile[] {
  return base.map((file) =>
    file.path === "blocks/world.md"
      ? { ...file, contents: `${file.contents}\n${tag}\n` }
      : file,
  );
}

function worldRules(files: ContentTreeFile[]): string {
  const rules = files.find((file) => file.path === "blocks/world.md");
  if (rules === undefined) throw new Error("Missing world rules fixture");
  return rules.contents;
}

async function runtime<Result = unknown>(
  page: Page,
  request: V1Request,
): Promise<Result> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  const body = (await response.json()) as { result: Result; error?: unknown };
  expect(response.ok(), JSON.stringify(body.error)).toBe(true);
  return body.result;
}

test("one page resolves a control candidate before revision; a refreshed candidate never locks revision (#549)", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "zh-CN" });
  await runtime(page, {
    type: "model.save",
    activate: true,
    connection: {
      name: "Control candidate fixture",
      presetId: "custom",
      provider: "chat_completions",
      baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "fixture-key",
      modelId: "fixture-model",
      contextWindowTokens: 64_000,
      maxOutputTokens: 8_192,
    },
  });
  const { localId } = await runtime<{ localId: string }>(page, {
    type: "content.create",
  });
  const {
    world: { worldId },
  } = await runtime<{ world: { worldId: string } }>(page, {
    type: "world.create",
    operationId: crypto.randomUUID(),
    packageId: localId,
  });
  const address = `/#/world/${worldId}`;
  await page.goto(address);
  const dialog = page.getByRole("dialog", { name: "世界管理" });
  const openControl = async () => {
    await page.getByRole("button", { name: "世界管理", exact: true }).click();
    await dialog.getByText("世界控制 · 高级编辑", { exact: true }).click();
    await selectControlFile(dialog, worldRulesPath);
    return rawControlFile(dialog, worldRulesPath);
  };
  const edit = await openControl();
  const base = await edit.inputValue();
  const source = base + "\nCONTROL_A\n";
  const preview = dialog.getByRole("button", { name: "预览世界控制" });
  const apply = dialog.getByRole("button", { name: "整批应用世界控制" });
  const close = dialog.getByRole("button", { name: "关闭", exact: true });
  const enterRevision = async () => {
    await page.getByRole("button", { name: "世界", exact: true }).click();
    await page
      .getByRole("button", { name: "修订当前世界", exact: true })
      .click();
  };
  await edit.fill(source);
  await preview.click();
  await expect(apply).toBeEnabled();
  await close.click();
  await enterRevision();
  await expect(
    dialog.getByText("请先应用或放弃高级控制修改，再进入世界修订。"),
  ).toBeVisible();
  await selectControlFile(dialog, worldRulesPath);
  await expect(edit).toHaveValue(source);
  await expect(apply).toBeEnabled();
  await close.click();

  // Reload explicitly abandons the browser-owned editor, not the saved candidate.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  // The previous inactive candidate must not prevent opening revision.
  await enterRevision();
  await expect(
    page.getByRole("navigation", { name: "世界修订工具" }),
  ).toBeVisible();
  const opened = await runtime<V1WorldRevisionOverview>(page, {
    type: "world.revision.open",
    worldId,
  });
  const epoch = opened.epoch!;
  const revisionPath = "control/blocks/world.md";
  const edited = await runtime<V1WorldRevisionOverview>(page, {
    type: "world.revision.files.replace",
    worldId,
    epochId: epoch.epochId,
    expectedRevision: epoch.revision,
    files: epoch.files.map((file) =>
      file.path === revisionPath
        ? { ...file, contents: file.contents + "\nREVISION_B\n" }
        : file,
    ),
  });
  await runtime(page, {
    type: "world.revision.apply",
    worldId,
    epochId: epoch.epochId,
    expectedRevision: edited.epoch!.revision,
  });
  await page.reload();
  const current = await openControl();
  await expect(current).toHaveValue(base + "\nREVISION_B\n");
  await expect(
    dialog.getByText(
      "旧控制候选的基准已变化或未知，只能核对内容后基于当前控制重新编辑。",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "恢复控制候选" }),
  ).toHaveCount(0);
  await expect(preview).toBeDisabled();
  await dialog.getByRole("button", { name: "放弃控制候选" }).click();
  await expect(preview).toBeEnabled();
  await expect(current).toHaveValue(base + "\nREVISION_B\n");
});

for (const committed of [true, false]) {
  test(`lost control apply response releases only a confirmed draft (${committed ? "committed" : "not committed"}) (#549)`, async ({
    page,
  }) => {
    await runtime(page, { type: "preferences.save", locale: "zh-CN" });
    await runtime(page, {
      type: "model.save",
      activate: true,
      connection: {
        name: "Control candidate fixture",
        presetId: "custom",
        provider: "chat_completions",
        baseUrl: "http://127.0.0.1:1/v1",
        apiKey: "fixture-key",
        modelId: "fixture-model",
        contextWindowTokens: 64_000,
        maxOutputTokens: 8_192,
      },
    });
    const { localId } = await runtime<{ localId: string }>(page, {
      type: "content.create",
    });
    const {
      world: { worldId },
    } = await runtime<{ world: { worldId: string } }>(page, {
      type: "world.create",
      operationId: crypto.randomUUID(),
      packageId: localId,
    });
    const address = `/#/world/${worldId}`;
    await page.goto(address);
    const dialog = page.getByRole("dialog", { name: "世界管理" });
    const openControl = async () => {
      await page.getByRole("button", { name: "世界管理", exact: true }).click();
      await dialog.getByText("世界控制 · 高级编辑", { exact: true }).click();
      await selectControlFile(dialog, worldRulesPath);
      return rawControlFile(dialog, worldRulesPath);
    };
    const edit = await openControl();
    const base = await edit.inputValue();
    const source = base + "\nCONTROL_A\n";
    const preview = dialog.getByRole("button", { name: "预览世界控制" });
    const apply = dialog.getByRole("button", { name: "整批应用世界控制" });
    const close = dialog.getByRole("button", { name: "关闭", exact: true });
    const enterRevision = async () => {
      await page.getByRole("button", { name: "世界", exact: true }).click();
      await page
        .getByRole("button", { name: "修订当前世界", exact: true })
        .click();
    };
    await edit.fill(source);
    const addedPath = "control/blocks/added.md";
    await dialog.getByText("新建文件", { exact: true }).click();
    await dialog.getByLabel("新文件路径").fill(addedPath);
    await dialog.getByRole("button", { name: "加入草稿", exact: true }).click();
    await selectControlFile(dialog, addedPath);
    await rawControlFile(dialog, addedPath).fill("# Added rule\n");
    await selectControlFile(dialog, worldRulesPath);
    await preview.click();
    await expect(apply).toBeEnabled();
    let applies = 0;
    let confirmations = 0;
    await page.route("**/api/runtime/v1", async (route) => {
      const { request } = route.request().postDataJSON() as {
        request: V1Request;
      };
      if (request.type === "world.control-draft.apply") {
        applies++;
        if (committed) {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
        }
        await route.abort("failed");
        return;
      }
      if (
        applies > 0 &&
        request.type === "world.surface.read" &&
        request.surface === "control" &&
        request.controlDraft === true &&
        request.head === undefined
      )
        confirmations++;
      await route.continue();
    });
    await apply.click();
    if (committed) {
      await expect(
        dialog.getByText("世界控制已整批应用。", { exact: true }),
      ).toBeVisible();
    } else {
      await expect(apply).toBeEnabled();
      await expect(edit).toHaveValue(source);
    }
    const view = await runtime<V1ControlDraftView>(page, {
      type: "world.surface.read",
      worldId,
      surface: "control",
      controlDraft: true,
    });
    expect(worldRules(view.files)).toBe(committed ? source : base);
    expect(view.candidate === null).toBe(committed);
    const addedFile = { path: "blocks/added.md", contents: "# Added rule\n" };
    expect(
      (committed ? view.files : view.candidate?.files)?.find(
        ({ path }) => path === addedFile.path,
      ),
    ).toEqual(addedFile);
    expect(confirmations).toBe(1);
    expect(applies).toBe(1);
    await close.click();
    await enterRevision();
    if (committed) {
      await expect(
        page.getByRole("navigation", { name: "世界修订工具" }),
      ).toBeVisible({ timeout: 3000 });
    } else {
      await expect(
        dialog.getByText("请先应用或放弃高级控制修改，再进入世界修订。", {
          exact: true,
        }),
      ).toBeVisible();
      await selectControlFile(dialog, worldRulesPath);
      await expect(edit).toHaveValue(source);
    }
  });
}
