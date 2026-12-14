import test from "node:test";
import { run } from "./run.mjs";
for (const locale of ["zh-CN", "en"]) test(locale, () => run(locale));
