import type { ImageComfyWorkflow } from "../../protocol/imageConnections.ts";
import { isRecord } from "../model/ProviderValues.ts";

function field(value: unknown): value is string {
  return (
    typeof value === "string" && value.trim().length > 0 && value.length <= 256
  );
}

/** Inspect the exported API workflow once for both connection setup and submission. */
export function checkedComfyWorkflow(value: unknown) {
  if (
    !isRecord(value) ||
    !isRecord(value.workflow) ||
    !field(value.promptNode) ||
    !field(value.promptInput) ||
    !field(value.outputNode)
  )
    throw new Error(
      "ComfyUI requires a workflow, prompt node, input field and output node.",
    );
  const { workflow, promptNode, promptInput, outputNode } = value;
  if (JSON.stringify(workflow).length > 2 * 1024 * 1024)
    throw new Error("The ComfyUI workflow exceeds 2 MiB.");
  const node = workflow[promptNode];
  const output = workflow[outputNode];
  if (
    !Object.hasOwn(workflow, promptNode) ||
    !Object.hasOwn(workflow, outputNode) ||
    !isRecord(node) ||
    !field(node.class_type) ||
    !isRecord(node.inputs) ||
    !Object.hasOwn(node.inputs, promptInput) ||
    typeof node.inputs[promptInput] !== "string" ||
    !isRecord(output) ||
    !field(output.class_type)
  )
    throw new Error(
      "Select a text input and an image output node from the ComfyUI API workflow.",
    );
  return {
    config: { workflow, promptNode, promptInput, outputNode },
    node,
    inputs: node.inputs,
  };
}

/** Build a fresh graph for this operation; the saved workflow is reusable. */
export function configuredComfyGraph(
  value: ImageComfyWorkflow | undefined,
  prompt: string,
) {
  const { config, node, inputs } = checkedComfyWorkflow(value);
  return {
    prompt: {
      ...config.workflow,
      [config.promptNode]: {
        ...node,
        inputs: { ...inputs, [config.promptInput]: prompt },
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
