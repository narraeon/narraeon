import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { V1Runtime } from "../../src/runtime/V1Runtime.ts";
import type {
  V1Request,
  V1SettingImprovementView,
  V1WorldRevisionView,
} from "../../src/protocol/v1.ts";

test("a workspace written by v1.0.0 reopens with live authoring, and starts fresh over its old play context", async () => {
  const fixture = JSON.parse(
    gunzipSync(
      await readFile(
        new URL("../fixtures/workspace-v1.0.0.json.gz", import.meta.url),
      ),
    ).toString("utf8"),
  ) as {
    commit: string;
    packageId: string;
    presetId: string;
    worldId: string;
    settingId: string;
    revisionId: string;
    files: Record<string, string>;
  };
  expect(fixture.commit).toBe("5bab88d8701009de3c675426661cb149769a1237");
  const { packageId, presetId, worldId, settingId, revisionId } = fixture;
  const root = await mkdtemp(join(tmpdir(), "released-v100-"));
  try {
    for (const [path, bytes] of Object.entries(fixture.files)) {
      await mkdir(dirname(join(root, path)), { recursive: true, mode: 0o700 });
      await writeFile(join(root, path), bytes, { mode: 0o600 });
    }
    const runtime = new V1Runtime({
      dataRoot: join(root, "data"),
      configRoot: join(root, "config"),
      modelFetch: () =>
        Promise.resolve(
          Response.json({
            choices: [
              {
                message: { role: "assistant", content: "A second bell rang." },
                finish_reason: "stop",
              },
            ],
          }),
        ),
    });
    await runtime.initialize();
    const send = async (request: V1Request) =>
      (await runtime.handle(request)).result;
    const result = (await send({
      type: "setting-improvement.message",
      packageId,
      message: "Listen again.",
      requestId: "new-setting",
      continuation: { kind: "continue_context", sessionId: settingId },
    })) as V1SettingImprovementView;
    expect(result).toMatchObject({
      sessionId: settingId,
      runStatus: "ready",
    });
    expect(result.messages.map(({ text }) => text)).toEqual(
      expect.arrayContaining([
        "The clock is in the tower.",
        "A second bell rang.",
      ]),
    );
    const revision = (await send({
      type: "world.revision.message",
      worldId,
      message: "Listen again.",
      requestId: "new-revision",
      continuation: { kind: "continue_context", sessionId: revisionId },
    })) as V1WorldRevisionView;
    expect(revision).toMatchObject({
      sessionId: revisionId,
      runStatus: "ready",
    });
    expect(revision.messages.map(({ text }) => text)).toEqual(
      expect.arrayContaining(["The tower is open.", "A second bell rang."]),
    );
    await send({
      type: "world.revision.discard",
      worldId,
      epochId: revision.epochId,
    });
    expect(await send({ type: "content.read", packageId })).toMatchObject({
      title: "Released workspace",
    });
    await send({
      type: "content.rename",
      packageId,
      name: "Renamed after upgrade",
    });
    const portablePackage = (await send({
      type: "content.export",
      packageId,
    })) as { base64: string };
    expect(
      Buffer.from(portablePackage.base64, "base64").subarray(0, 2).toString(),
    ).toBe("PK");
    await send({
      type: "play.rename",
      presetId,
      name: "Renamed orchestration",
    });
    const portablePreset = (await send({ type: "play.export", presetId })) as {
      files: { path: string }[];
    };
    expect(portablePreset.files.map((file) => file.path)).toContain(
      "orchestration.yaml",
    );
    expect(await send({ type: "play.chain.inspect", worldId })).toMatchObject({
      chainId: "release-turn",
      requiresFreshContext: true,
      freshContextReason: "play_tool_protocol_changed",
    });
    await expect(
      send({
        type: "play.chain.append",
        worldId,
        chainId: "release-turn",
        exchangeId: "second",
        playerText: "Listen again.",
      }),
    ).rejects.toMatchObject({
      details: {
        recovery: "fresh_context",
        reason: "play_tool_protocol_changed",
      },
    });
    expect(
      await send({
        type: "play.chain.start",
        worldId,
        chainId: "release-turn-v2",
        exchangeId: "second",
        playerText: "Listen again.",
      }),
    ).toMatchObject({ status: "ready" });
    const { world: fork } = (await send({
      type: "world.derive",
      sourceWorldId: worldId,
      sourceHead: "current",
      operationId: "v100-fork",
    })) as { world: { worldId: string } };
    const history = (await send({
      type: "world.surface.read",
      worldId: fork.worldId,
      surface: "history",
    })) as { contents: string }[];
    expect(history.map((file) => file.contents.trim())).toEqual(
      expect.arrayContaining(["The clock rang once.", "A second bell rang."]),
    );
    const archive = (await send({
      type: "world.archive.export",
      worldId,
      operationId: "v100-export",
    })) as { fileName: string; bytes: number };
    expect(archive.fileName).toMatch(/\.narraeon-world\.zip$/u);
    expect(archive.bytes).toBeGreaterThan(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
