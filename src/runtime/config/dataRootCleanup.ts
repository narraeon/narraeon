import { mkdir } from "node:fs/promises";

export async function prepareDataRoot(dataRoot: string): Promise<void> {
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });
}
