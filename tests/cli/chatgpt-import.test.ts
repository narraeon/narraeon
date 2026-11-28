import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, test } from "vitest";

import { runNarraeonCli } from "../../src/cli/NarraeonCli.ts";
import { fingerprintDataRoot } from "../../src/runtime/config/appPaths.ts";
import {
  ChatGptCredentialStore,
  chatGptCredentialDirectory,
  maxChatGptCredentialBytes,
  type ChatGptCredentialDocument,
} from "../../src/runtime/model/ChatGptCredentialStore.ts";

test("offline import assigns a destination host and preserves saved registrations on repeat imports", async () => {
  const root = await mkdtemp(join(tmpdir(), "narraeon-chatgpt-import-"));
  const configRoot = join(root, "config");
  const dataRoot = join(root, "data");
  const account = {
    id: randomUUID(),
    clientId: "oaiapp_test",
    subject: "fixture",
    label: "Fixture",
    tokens: {
      accessToken: "fixture-access",
      refreshToken: "fixture-refresh",
      expiresAt: Date.now() + 3_600_000,
      scopes: ["chatgpt.tokens.use.direct"],
    },
  };
  const source: ChatGptCredentialDocument = {
    version: 1,
    hostId: `urn:uuid:${randomUUID()}`,
    accounts: [account],
  };
  let output = "";
  const run = (contents: string) =>
    runNarraeonCli({
      args: ["chatgpt", "import"],
      environment: {
        NARRAEON_CONFIG_ROOT: configRoot,
        NARRAEON_DATA_ROOT: dataRoot,
      },
      standardInput: Readable.from([Buffer.from(contents)]),
      staticRoot: root,
      openUrl: () => {
        throw new Error("unexpected browser");
      },
      writeOutput: (text) => {
        output += text;
      },
    });
  try {
    await run(JSON.stringify(source));
    const directory = chatGptCredentialDirectory(
      configRoot,
      await fingerprintDataRoot(dataRoot),
    );
    const store = new ChatGptCredentialStore(directory);
    const first = (await store.read())!;
    expect(first.hostId).not.toBe(source.hostId);
    expect(first.accounts).toMatchObject([
      { clientId: account.clientId, tokens: account.tokens },
    ]);
    const selectedId = first.accounts[0]!.id;
    const next = {
      ...account,
      id: randomUUID(),
      clientId: "oaiapp_other",
      subject: "second",
    };
    await run(JSON.stringify({ ...source, accounts: [next] }));
    account.tokens.accessToken = "fixture-renewed";
    account.tokens.expiresAt++;
    await run(JSON.stringify(source));
    const saved = await store.read();
    expect(saved).toMatchObject({
      hostId: first.hostId,
      accounts: [
        { id: selectedId, tokens: account.tokens },
        { clientId: next.clientId, tokens: { accessToken: "fixture-access" } },
      ],
    });
    if (process.platform !== "win32")
      expect(
        (await stat(join(directory, "chatgpt-auth-v1.json"))).mode & 0o777,
      ).toBe(0o600);

    await expect(run('{"tokens":"fixture-secret", broken}')).rejects.toThrow(
      /^ChatGPT authorization: invalid_response$/,
    );
    await expect(
      run(JSON.stringify({ ...source, accounts: [account, next] })),
    ).rejects.toThrow("one plan-authorized");
    await expect(
      run(
        JSON.stringify({
          ...source,
          accounts: [{ ...account, subject: "different-user" }],
        }),
      ),
    ).rejects.toThrow("different ChatGPT identity");
    account.tokens.expiresAt--;
    await expect(run(JSON.stringify(source))).rejects.toThrow("newer session");
    account.tokens.scopes = [];
    await expect(run(JSON.stringify(source))).rejects.toThrow(
      "one plan-authorized",
    );
    await expect(
      run(" ".repeat(maxChatGptCredentialBytes + 1)),
    ).rejects.toThrow("size limit");
    expect(await store.read()).toEqual(saved);
    expect(output).not.toMatch(/fixture/i);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
