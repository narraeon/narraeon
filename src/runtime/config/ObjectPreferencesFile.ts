import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ObjectPreferences } from "../../protocol/objectPreferences.ts";

const filename = "local-preferences.json";

export async function readObjectPreferences(
  root: string,
): Promise<ObjectPreferences> {
  try {
    const value: unknown = JSON.parse(
      await readFile(join(root, filename), "utf8"),
    );
    if (!isObjectPreferences(value))
      throw new Error("The local prompt and model preferences are damaged");
    return {
      ...(value.presetId === undefined ? {} : { presetId: value.presetId }),
      ...(value.connectionId === undefined
        ? {}
        : { connectionId: value.connectionId }),
      ...(value.promptOverride === undefined
        ? {}
        : { promptOverride: value.promptOverride }),
      ...(value.prompts === undefined ? {} : { prompts: value.prompts }),
    };
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    )
      return {};
    throw error;
  }
}

export async function writeObjectPreferences(
  root: string,
  value: ObjectPreferences,
): Promise<void> {
  const temporary = join(root, `.preferences-${randomUUID()}.tmp`);
  try {
    await writeFile(
      temporary,
      JSON.stringify({
        // An unresolved old binding may still carry its migration source.
        // Only the reconciliation (or explicit rebind) may discard it.
        schemaVersion: value.prompts === undefined ? 2 : 1,
        prompts: value.prompts,
        presetId: value.presetId,
        connectionId: value.connectionId,
        promptOverride: value.promptOverride,
      }),
      {
        mode: 0o600,
        flag: "wx",
      },
    );
    await rename(temporary, join(root, filename));
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function identity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

export function isPromptSwitches(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (item: unknown) =>
        record(item) &&
        (item.surface === "play" || item.surface === "author") &&
        identity(item.entry) &&
        typeof item.enabled === "boolean",
    )
  );
}

function isObjectPreferences(
  value: unknown,
): value is ObjectPreferences & { schemaVersion: 1 | 2 } {
  return (
    record(value) &&
    (value.schemaVersion === 1 || value.schemaVersion === 2) &&
    (value.presetId === undefined || identity(value.presetId)) &&
    (value.connectionId === undefined || identity(value.connectionId)) &&
    (value.promptOverride === undefined ||
      (record(value.promptOverride) &&
        identity(value.promptOverride.presetId) &&
        isPromptSwitches(value.promptOverride.switches))) &&
    (value.prompts === undefined ||
      (value.schemaVersion === 1 &&
        Array.isArray(value.prompts) &&
        value.prompts.every(
          (item: unknown) =>
            record(item) &&
            identity(item.presetId) &&
            isPromptSwitches(item.switches),
        )))
  );
}
