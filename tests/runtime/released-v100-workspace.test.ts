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
  V1WorldRevisionOverview,
} from "../../src/protocol/v1.ts";

test("a workspace written by v1.0.0 preserves authoring and play history while sealing old tool contexts", async () => {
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
    let modelCalls = 0;
    const runtime = new V1Runtime({
      dataRoot: join(root, "data"),
      configRoot: join(root, "config"),
      modelFetch: () => {
        modelCalls++;
        return Promise.resolve(
          Response.json({
            choices: [
              {
                message: { role: "assistant", content: "A second bell rang." },
                finish_reason: "stop",
              },
            ],
          }),
        );
      },
    });
    await runtime.initialize();
    const send = async (request: V1Request) =>
      (await runtime.handle(request)).result;
    const sealed = {
      runStatus: "ready",
      canRetry: false,
      canContinuePartial: false,
      freshContextReason: "authoring_tool_protocol_changed",
    };
    const oldSetting = (await send({
      type: "setting-improvement.session.read",
      packageId,
      sessionId: settingId,
    })) as V1SettingImprovementView;
    const oldRevision = (await send({
      type: "world.revision.session.read",
      worldId,
      sessionId: revisionId,
    })) as V1WorldRevisionView;
    expect(oldSetting).toMatchObject({ sessionId: settingId, ...sealed });
    expect(oldRevision).toMatchObject({ sessionId: revisionId, ...sealed });
    expect(oldSetting.messages.map(({ text }) => text)).toContain(
      "The clock is in the tower.",
    );
    expect(oldRevision.messages.map(({ text }) => text)).toContain(
      "The tower is open.",
    );
    const contentBefore = await send({ type: "content.read", packageId });
    const epochBefore = (
      (await send({
        type: "world.revision.overview",
        worldId,
      })) as V1WorldRevisionOverview
    ).epoch;
    expect(epochBefore?.epochId).toBe(oldRevision.epochId);
    const settingRequest = {
      type: "setting-improvement.message" as const,
      packageId,
      message: "Listen again.",
      requestId: "new-setting",
    };
    const revisionRequest = {
      type: "world.revision.message" as const,
      worldId,
      message: "Listen again.",
      requestId: "new-revision",
    };
    const blocked = {
      details: { reason: "authoring_tool_protocol_changed" },
    };
    await expect(
      send({
        ...settingRequest,
        continuation: { kind: "continue_context", sessionId: settingId },
      }),
    ).rejects.toMatchObject(blocked);
    await expect(
      send({
        ...revisionRequest,
        continuation: { kind: "continue_context", sessionId: revisionId },
      }),
    ).rejects.toMatchObject(blocked);
    expect(modelCalls).toBe(0);
    expect(await send({ type: "content.read", packageId })).toEqual(
      contentBefore,
    );
    expect(
      (
        (await send({
          type: "world.revision.overview",
          worldId,
        })) as V1WorldRevisionOverview
      ).epoch,
    ).toEqual(epochBefore);
    const result = (await send({
      ...settingRequest,
      continuation: { kind: "fresh_context" },
    })) as V1SettingImprovementView;
    expect(result.sessionId).not.toBe(settingId);
    expect(result).toMatchObject({ runStatus: "ready" });
    expect(result.freshContextReason).toBeUndefined();
    expect(result.messages.map(({ text }) => text)).toEqual([
      "Listen again.",
      "A second bell rang.",
    ]);
    const revision = (await send({
      ...revisionRequest,
      continuation: { kind: "fresh_context" },
    })) as V1WorldRevisionView;
    expect(revision.sessionId).not.toBe(revisionId);
    expect(revision).toMatchObject({
      epochId: oldRevision.epochId,
      runStatus: "ready",
    });
    expect(revision.freshContextReason).toBeUndefined();
    expect(revision.messages.map(({ text }) => text)).toEqual([
      "Listen again.",
      "A second bell rang.",
    ]);
    expect(modelCalls).toBe(2);
    expect(await send({ type: "content.read", packageId })).toEqual(
      contentBefore,
    );
    expect(
      (
        (await send({
          type: "world.revision.overview",
          worldId,
        })) as V1WorldRevisionOverview
      ).epoch,
    ).toEqual(epochBefore);
    expect(
      (
        (await send({
          type: "setting-improvement.session.read",
          packageId,
          sessionId: settingId,
        })) as V1SettingImprovementView
      ).messages,
    ).toEqual(oldSetting.messages);
    expect(
      (
        (await send({
          type: "world.revision.session.read",
          worldId,
          sessionId: revisionId,
        })) as V1WorldRevisionView
      ).messages,
    ).toEqual(oldRevision.messages);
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
