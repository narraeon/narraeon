import type { ImageComfyWorkflow } from "../../protocol/imageConnections.ts";
import { isRecord } from "../model/ProviderValues.ts";

/** Build a fresh graph for this operation; the saved workflow is reusable. */
export function configuredComfyGraph(
  config: ImageComfyWorkflow | undefined,
  prompt: string,
) {
  if (
    !config ||
    !Object.hasOwn(config.workflow, config.promptNode) ||
    !Object.hasOwn(config.workflow, config.outputNode)
  )
    throw new Error(
      "The ComfyUI workflow must contain the configured prompt and output nodes.",
    );
  const node = config.workflow[config.promptNode];
  const output = config.workflow[config.outputNode];
  if (
    !isRecord(node) ||
    !isRecord(node.inputs) ||
    !Object.hasOwn(node.inputs, config.promptInput) ||
    typeof node.inputs[config.promptInput] !== "string" ||
    !isRecord(output) ||
    typeof output.class_type !== "string"
  )
    throw new Error(
      "Select a text input and an image output node from the ComfyUI API workflow.",
    );
  return {
    prompt: {
      ...config.workflow,
      [config.promptNode]: {
        ...node,
        inputs: { ...node.inputs, [config.promptInput]: prompt },
      },
    },
    partial_execution_targets: [config.outputNode],
  };
}

/** A ComfyUI file descriptor names an entry in its output or temp directory. */
export function comfyFileParameters(
  value: unknown,
): URLSearchParams | undefined {
  if (
    !isRecord(value) ||
    typeof value.filename !== "string" ||
    !value.filename ||
    typeof value.subfolder !== "string" ||
    (value.type !== "output" && value.type !== "temp")
  )
    return;
  const segments = value.subfolder ? value.subfolder.split("/") : [];
  if (
    [...segments, value.filename].some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[/\\:]/u.test(part) ||
        Array.from(part).some((c) => c.charCodeAt(0) < 32),
    )
  )
    return;
  return new URLSearchParams({
    filename: value.filename,
    subfolder: value.subfolder,
    type: value.type,
  });
}
