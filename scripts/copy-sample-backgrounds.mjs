import { copyFile, mkdir } from "node:fs/promises";
import { sampleBackgrounds } from "../dist/node/runtime/content/SampleBackgrounds.js";

const source = new URL(
  "../src/runtime/content/sample-backgrounds/",
  import.meta.url,
);
const destination = new URL(
  "../dist/node/runtime/content/sample-backgrounds/",
  import.meta.url,
);
await mkdir(destination, { recursive: true });
for (const [filename] of Object.values(sampleBackgrounds).flat()) {
  await copyFile(new URL(filename, source), new URL(filename, destination));
}
