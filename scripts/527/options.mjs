import { parse, stringify } from "yaml";
import { firstPartyActionChoicesPresetFilesForLocale } from "../../src/shared/first-party-action-choices.ts";
import { validatePlayPresetArtifactPayload } from "../../src/shared/artifact-payload-contract.ts";

export function variant(locale, flex) {
  const files = firstPartyActionChoicesPresetFilesForLocale(locale);
  const chain = parse(files["call-chain.yaml"]);
  const contract = chain.followups[0].artifacts[0].payloadContract;
  const key = "prompts/options.md";
  if (flex) {
    contract.minItems = 2;
    files["call-chain.yaml"] = stringify(chain);
    files[key] = files[key]
      .replace("给出四种", "按可行且不同的行动数量给出二至四种")
      .replace(
        "provide four",
        "provide two to four (as many as are distinct and feasible)",
      );
  }
  return { files, contract, prompt: files[key] };
}
export function valid(v, rows) {
  return validatePlayPresetArtifactPayload(v.contract, rows).ok;
}
