import { expect, type Page } from "@playwright/test";
import type { ModelConnectionLibraryView } from "../../src/protocol/modelConnections.ts";
import type { ObjectPreferencesView } from "../../src/protocol/objectPreferences.ts";
import type { V1Request } from "../../src/protocol/v1.ts";
import { test } from "../support/isolatedRuntimeTest.ts";

test.use({
  runtimeScope: "model-save-intent",
  viewport: { width: 1280, height: 800 },
});

const fixture = {
  presetId: "custom",
  provider: "chat_completions",
  baseUrl: "http://127.0.0.1:9/v1",
  authMode: "none",
  modelId: "fixture-model",
  contextWindowTokens: 64000,
  maxOutputTokens: 8000,
} as const;

async function runtime<T = unknown>(
  page: Page,
  request: V1Request,
): Promise<T> {
  const response = await page.request.post("/api/runtime/v1", {
    data: { protocol: "narraeon.runtime/v1", request },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { result: T }).result;
}

test("editing a backup model keeps the current model selected", async ({
  page,
}) => {
  await runtime(page, { type: "preferences.save", locale: "en" });
  await runtime(page, {
    type: "model.save",
    connection: { ...fixture, name: "Backup A" },
  });
  const setup = await runtime<ModelConnectionLibraryView>(page, {
    type: "model.save",
    connection: { ...fixture, name: "Current B" },
  });
  const a = setup.connections.find(({ name }) => name === "Backup A")!;
  const b = setup.connections.find(({ name }) => name === "Current B")!;
  await runtime(page, { type: "model.select", connectionId: b.id });
  const { localId } = await runtime<{ localId: string }>(page, {
    type: "content.create",
  });
  const { world } = await runtime<{ world: { worldId: string } }>(page, {
    type: "world.create",
    packageId: localId,
    operationId: "backup-binding",
  });
  const target = { kind: "world", id: world.worldId } as const;
  await runtime(page, {
    type: "object-preferences.set",
    target,
    change: { kind: "connection", id: a.id },
  });
  const requests: V1Request[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/runtime/v1")) {
      const input = (request.postDataJSON() as { request: V1Request }).request;
      if (input.type === "model.save" || input.type === "model.select")
        requests.push(input);
    }
  });
  await page.goto("/#/models");
  await page
    .locator(".config-card")
    .filter({
      has: page.getByRole("heading", { name: "Backup A", exact: true }),
    })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await page
    .getByLabel("Configuration name", { exact: true })
    .fill("Backup A renamed");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.getByText("Model connection saved.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".model-active-summary strong")).toHaveText(
    "Current B",
    { timeout: 2000 },
  );
  const actual = await runtime<ModelConnectionLibraryView>(page, {
    type: "model.read",
  });
  expect(actual.activeConnectionId).toBe(b.id);
  expect(actual.connections.find(({ id }) => id === a.id)?.name).toBe(
    "Backup A renamed",
  );
  await expect(
    page.getByLabel("Configuration name", { exact: true }),
  ).toHaveValue("Backup A renamed");
  expect(
    (
      await runtime<ObjectPreferencesView>(page, {
        type: "object-preferences.read",
        target,
      })
    ).connection,
  ).toMatchObject({ id: a.id, name: "Backup A renamed" });
  expect(
    (
      await runtime<ObjectPreferencesView>(page, {
        type: "object-preferences.read",
        target: { kind: "package", id: localId },
      })
    ).connection,
  ).toMatchObject({ id: b.id, name: "Current B" });
  expect(requests).toMatchObject([
    { type: "model.save", activate: false, connection: { connectionId: a.id } },
  ]);

  // Explicit enable is one save command, not a save followed by a selection.
  await page.getByLabel("Configuration name", { exact: true }).fill("Chosen A");
  await page
    .getByRole("button", { name: "Save and set as current", exact: true })
    .click();
  await expect(page.locator(".model-active-summary strong")).toHaveText(
    "Chosen A",
  );
  expect(requests).toMatchObject([
    { type: "model.save", activate: false },
    { type: "model.save", activate: true, connection: { connectionId: a.id } },
  ]);
  expect(
    (await runtime<ModelConnectionLibraryView>(page, { type: "model.read" }))
      .activeConnectionId,
  ).toBe(a.id);
  await expect(
    page.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save and set as current", exact: true }),
  ).toHaveCount(0);

  await page
    .getByRole("button", { name: "Create another", exact: true })
    .click();
  await page.getByLabel("Configuration name", { exact: true }).fill("Backup C");
  await page.getByLabel("Base URL", { exact: true }).fill(fixture.baseUrl);
  await page.getByLabel("API Key", { exact: true }).fill("fixture-key");
  await page.getByLabel("Model ID", { exact: true }).fill("model-c");
  await page
    .getByRole("button", { name: "Save model connection", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Edit configuration", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Configuration name", { exact: true }),
  ).toHaveValue("Backup C");
  await expect(page.locator(".model-active-summary strong")).toHaveText(
    "Chosen A",
  );
  await expect(
    page.getByRole("button", { name: "Save changes", exact: true }),
  ).toBeVisible();
  const created = (
    await runtime<ModelConnectionLibraryView>(page, { type: "model.read" })
  ).connections.find(({ name }) => name === "Backup C");
  expect(created).toBeDefined();
  expect(requests).toHaveLength(3);
  expect(requests[2]).toMatchObject({ type: "model.save", activate: false });
  // If the response identified the current connection instead of the saved ID,
  // this next edit would overwrite Chosen A rather than Backup C.
  await page
    .getByLabel("Configuration name", { exact: true })
    .fill("Backup C renamed");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(
    page.locator(".config-card").filter({
      has: page.getByRole("heading", {
        name: "Backup C renamed",
        exact: true,
      }),
    }),
  ).toBeVisible();
  expect(requests[3]).toMatchObject({
    type: "model.save",
    activate: false,
    connection: { connectionId: created?.id },
  });
});

for (const activate of [false, true]) {
  test(`save intent activate=${activate} handles rejection and lost receipts without replay`, async ({
    page,
  }) => {
    await runtime(page, { type: "preferences.save", locale: "en" });
    const initial = await runtime<ModelConnectionLibraryView>(page, {
      type: "model.save",
      connection: { ...fixture, name: `Intent current ${activate}` },
      activate: true,
    });
    const currentId = initial.activeConnectionId;
    const backup = await runtime<ModelConnectionLibraryView>(page, {
      type: "model.save",
      connection: { ...fixture, name: `Intent backup ${activate}` },
      activate: false,
    });
    const backupId = backup.connections.find(
      ({ name }) => name === `Intent backup ${activate}`,
    )!.id;
    const gate = Promise.withResolvers<void>();
    const saves: V1Request[] = [];
    let reads = 0;
    await page.route("**/api/runtime/v1", async (route) => {
      const { request } = route.request().postDataJSON() as {
        request: V1Request;
      };
      if (request.type === "model.read") reads++;
      if (request.type !== "model.save") return route.continue();
      saves.push(request);
      if (saves.length === 1) {
        await gate.promise;
        return route.fulfill({
          status: 400,
          json: {
            protocol: "narraeon.runtime/v1",
            error: {
              code: "invalid_request",
              message: "The save was rejected.",
            },
          },
        });
      }
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort("failed");
    });
    const draft = `Edited intent ${activate}`;
    try {
      await page.goto("/#/models");
      await page
        .locator(".config-card")
        .filter({
          has: page.getByRole("heading", {
            name: `Intent backup ${activate}`,
            exact: true,
          }),
        })
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      const name = page.getByLabel("Configuration name", { exact: true });
      await name.fill(draft);
      const primary = page.locator(
        "form.config-form button.primary-button[type=submit]",
      );
      const secondary = page.locator("form.config-form button[value=activate]");
      const clicked = activate ? secondary : primary;
      const other = activate ? primary : secondary;
      await clicked.click();
      await expect(clicked).toHaveText("Saving…");
      await expect(other).toHaveText(
        activate ? "Save changes" : "Save and set as current",
      );
      await expect(clicked).toBeDisabled();
      await expect(other).toBeDisabled();
      gate.resolve();
      await expect(
        page.getByText("The save was rejected.", { exact: true }),
      ).toBeVisible();
      await expect(name).toHaveValue(draft);
      await expect(clicked).toBeEnabled();
      let actual = await runtime<ModelConnectionLibraryView>(page, {
        type: "model.read",
      });
      expect(actual.activeConnectionId).toBe(currentId);
      expect(actual.connections.find(({ id }) => id === backupId)?.name).toBe(
        `Intent backup ${activate}`,
      );
      expect(reads).toBe(1); // one recovery (initial load uses workspace.read)

      await clicked.click();
      await expect(
        page.getByText(/Could not confirm the outcome/u),
      ).toBeVisible();
      await expect(name).toHaveValue(draft);
      await expect(page.locator(".model-active-summary strong")).toHaveText(
        activate ? draft : `Intent current ${activate}`,
      );
      await expect(primary).toBeEnabled();
      actual = await runtime<ModelConnectionLibraryView>(page, {
        type: "model.read",
      });
      expect(actual.activeConnectionId).toBe(activate ? backupId : currentId);
      expect(actual.connections.find(({ id }) => id === backupId)?.name).toBe(
        draft,
      );
      expect(reads).toBe(2); // one read after each failed receipt
      expect(saves).toMatchObject([
        {
          type: "model.save",
          activate,
          connection: { connectionId: backupId },
        },
        {
          type: "model.save",
          activate,
          connection: { connectionId: backupId },
        },
      ]);
    } finally {
      gate.resolve();
    }
  });
}
