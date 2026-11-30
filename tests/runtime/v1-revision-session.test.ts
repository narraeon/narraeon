import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { FileNativeWorldRevisionStore } from "../../src/runtime/world-revision/FileNativeWorldRevisionStore.ts";

const fixture = new URL(
  "./fixtures/v1.0.0-authoring/revision-session.json.gz",
  import.meta.url,
);

test("a revision conversation saved by the v1.0.0 migration retains its transcript on read and write", async () => {
  const root = await mkdtemp(join(tmpdir(), "v100-revision-"));
  try {
    const source = gunzipSync(await readFile(fixture)).toString("utf8");
    const raw = JSON.parse(source) as {
      sessionId: string;
      schemaVersion: number;
    };
    expect(raw.schemaVersion).toBe(3);
    const directory = join(root, "world-revisions", "sessions");
    await mkdir(directory, { recursive: true });
    const path = join(directory, raw.sessionId + ".json");
    await writeFile(path, source);
    const store = new FileNativeWorldRevisionStore(root);
    const session = await store.readSession(raw.sessionId);
    expect(session).toEqual(raw);
    expect(await readFile(path, "utf8")).toBe(source);
    const next = { ...session, schemaVersion: 4 as const, lastFailure: null };
    await store.saveSession(next);
    expect(
      await new FileNativeWorldRevisionStore(root).readSession(raw.sessionId),
    ).toEqual(next);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each(["request", "exchange", "status", "google"] as const)(
  "schema 3 rejects a %s retry checkpoint mismatch",
  async (corruption) => {
    const root = await mkdtemp(join(tmpdir(), "revision-retry-codec-"));
    try {
      const raw = JSON.parse(
        gunzipSync(await readFile(fixture)).toString("utf8"),
      ) as Record<string, unknown>;
      const sessionId = raw.sessionId as string;
      raw.schemaVersion = 3;
      raw.runStatus = corruption === "status" ? "ready" : "interrupted";
      const requests = raw.requests as { requestId: string }[];
      raw.retryDispatch = {
        requestId:
          corruption === "request"
            ? "wrong-request"
            : requests.at(-1)!.requestId,
        exchange: Number(raw.exchange) + (corruption === "exchange" ? 5 : 1),
        modelItemCount: (raw.modelItems as unknown[]).length,
        state: "retryable",
      };
      if (corruption === "google")
        (raw.modelBinding as Record<string, unknown>).provider =
          "google_interactions";
      const directory = join(root, "world-revisions", "sessions");
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, `${sessionId}.json`),
        JSON.stringify(raw),
      );
      await expect(
        new FileNativeWorldRevisionStore(root).readSession(sessionId),
      ).rejects.toThrow(/durable schema/iu);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
