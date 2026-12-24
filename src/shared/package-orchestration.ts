import { isPortableOrchestrationKey } from "./builtin-orchestration-templates.ts";
import { parseRestrictedYamlDocument } from "./restricted-yaml.ts";

export const packageOrchestrationPath = "control/orchestration.yaml";

interface Source {
  path: string;
  contents: string;
  encoding?: string;
}

/** Metadata only; never selected as a world prompt, nor copied into a new world. */
export function readPackageOrchestrationRecommendation(
  files: readonly Source[],
): string | undefined {
  const matches = files.filter(
    ({ path }) => path.toLowerCase() === packageOrchestrationPath,
  );
  if (matches.length === 0) return;
  const file = matches[0]!;
  if (
    matches.length !== 1 ||
    file.path !== packageOrchestrationPath ||
    file.encoding !== undefined
  )
    throw new Error(
      "Orchestration recommendation must be UTF-8 control/orchestration.yaml",
    );
  const parsed = parseRestrictedYamlDocument(file.contents, {
    rejectRawControlCharacters: false,
  });
  const value: unknown = parsed.document?.toJS();
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !("recommended" in value) ||
    !isPortableOrchestrationKey(value.recommended)
  )
    throw new Error(
      "Orchestration recommendation must declare one stable recommended template key",
    );
  return value.recommended;
}

export function packageOrchestrationRecommendationFile(key: string) {
  if (!isPortableOrchestrationKey(key)) throw new Error("Invalid template key");
  return { path: packageOrchestrationPath, contents: `recommended: ${key}\n` };
}
