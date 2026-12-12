import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
registerHooks({
  load(url, context, next) {
    if (!url.endsWith("/orchestration/OrchestrationEditorSession.ts"))
      return next(url, context);
    const source = readFileSync(new URL(url), "utf8");
    const original = "const system = orchestrationEditorSystem(locale);";
    if (!source.includes(original)) throw Error("Unexpected session");
    return {
      shortCircuit: true,
      format: "module-typescript",
      source:
        "import {candidate} from " +
        JSON.stringify(new URL("./guide.mjs", import.meta.url).href) +
        ";\n" +
        source.replace(original, "const system = candidate(locale).system;"),
    };
  },
});
