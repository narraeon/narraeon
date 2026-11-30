import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vitest";

import { AppPreferencesStore } from "../../src/runtime/config/AppPreferencesStore.ts";
import { defaultAppReadingPreferences } from "../../src/protocol/appPreferences.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

test("app preferences default to English and persist the selected locale", async () => {
  const root = await temporaryRoot();
  const store = new AppPreferencesStore(root);

  await expect(store.view()).resolves.toEqual({
    locale: "en",
    reading: defaultAppReadingPreferences,
  });
  await expect(store.save({ locale: "zh-CN" })).resolves.toEqual({
    locale: "zh-CN",
    reading: defaultAppReadingPreferences,
  });
  await expect(new AppPreferencesStore(root).view()).resolves.toEqual({
    locale: "zh-CN",
    reading: defaultAppReadingPreferences,
  });

  const path = join(root, "preferences-v1.json");
  expect((await stat(path)).mode & 0o077).toBe(0);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    schemaVersion: 3,
    locale: "zh-CN",
    reading: defaultAppReadingPreferences,
  });
});

test("schema 1 preferences retained by v1.0.0 read without writes and preserve locale on save", async () => {
  const root = await temporaryRoot();
  await writeFile(
    join(root, "preferences-v1.json"),
    JSON.stringify({ schemaVersion: 1, locale: "zh-CN" }),
    "utf8",
  );
  const store = new AppPreferencesStore(root);
  const reading = {
    ...defaultAppReadingPreferences,
    measure: 72,
    fontSize: 20,
  };

  await expect(store.view()).resolves.toEqual({
    locale: "zh-CN",
    reading: defaultAppReadingPreferences,
  });
  expect(await readFile(join(root, "preferences-v1.json"), "utf8")).toBe(
    JSON.stringify({ schemaVersion: 1, locale: "zh-CN" }),
  );
  await expect(store.save({ reading })).resolves.toEqual({
    locale: "zh-CN",
    reading,
  });
  expect(
    JSON.parse(await readFile(join(root, "preferences-v1.json"), "utf8")),
  ).toEqual({
    schemaVersion: 3,
    locale: "zh-CN",
    reading,
  });
});

test("app preferences reject incompatible persisted documents", async () => {
  const root = await temporaryRoot();
  await writeFile(
    join(root, "preferences-v1.json"),
    JSON.stringify({ schemaVersion: 1, locale: "fr" }),
    "utf8",
  );

  await expect(new AppPreferencesStore(root).view()).rejects.toThrow(
    "App preferences file does not match a supported schema",
  );
});

test("v2 reading preferences retain typography, default to story mode and save as v3", async () => {
  const root = await temporaryRoot();
  const path = join(root, "preferences-v1.json");
  // Exact five-field document written by the schema-v2 store.
  const legacyReading = {
    density: "relaxed",
    fontSize: 21,
    lineHeight: 2,
    letterSpacing: 0.05,
    measure: 64,
  };
  await writeFile(
    path,
    JSON.stringify({
      schemaVersion: 2,
      locale: "zh-CN",
      reading: legacyReading,
    }),
  );
  const store = new AppPreferencesStore(root);
  const expectedReading = { ...legacyReading, showTechnicalInfo: false };
  await expect(store.view()).resolves.toEqual({
    locale: "zh-CN",
    reading: expectedReading,
  });
  expect(await readFile(path, "utf8")).toBe(
    JSON.stringify({
      schemaVersion: 2,
      locale: "zh-CN",
      reading: legacyReading,
    }),
  );
  await store.save({ locale: "en" });
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    schemaVersion: 3,
    locale: "en",
    reading: expectedReading,
  });
  const reading = { ...defaultAppReadingPreferences, showTechnicalInfo: true };
  await store.save({ reading });
  await expect(new AppPreferencesStore(root).view()).resolves.toEqual({
    locale: "en",
    reading,
  });
});

test.each([
  { schemaVersion: 2, reading: { ...defaultAppReadingPreferences } },
  {
    schemaVersion: 3,
    reading: { ...defaultAppReadingPreferences, showTechnicalInfo: "true" },
  },
  {
    schemaVersion: 3,
    reading: { ...defaultAppReadingPreferences, extra: false },
  },
  { schemaVersion: 4, reading: defaultAppReadingPreferences },
])(
  "persisted preferences keep strict versioned validation: %j",
  async (document) => {
    const root = await temporaryRoot();
    await writeFile(
      join(root, "preferences-v1.json"),
      JSON.stringify({ locale: "en", ...document }),
    );
    await expect(new AppPreferencesStore(root).view()).rejects.toThrow(
      "App preferences file does not match a supported schema",
    );
  },
);

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "narraeon-app-preferences-"));
  roots.push(root);
  return root;
}
