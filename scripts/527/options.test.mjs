import test from "node:test";
import assert from "node:assert/strict";
import { variant, valid } from "./options.mjs";
const rows = Array.from({ length: 5 }, (_, i) => ({
  id: String(i),
  label: "选项" + i,
  prompt: "草稿" + i,
}));
for (const locale of ["zh-CN", "en"])
  test(locale, () => {
    const old = variant(locale, false);
    const snapshot = structuredClone(old);
    const candidate = variant(locale, true);
    assert.match(
      candidate.prompt,
      locale === "en" ? /two to four/ : /二至四种/,
    );
    assert.match(old.prompt, locale === "en" ? /provide four/ : /给出四种/);
    for (let n = 0; n <= 5; n++) {
      assert.equal(valid(candidate, rows.slice(0, n)), n >= 2 && n <= 4);
      assert.equal(valid(old, rows.slice(0, n)), n === 4);
    }
    for (const patch of [
      { id: "1" },
      { extra: true },
      { label: 1 },
      { prompt: "" },
    ])
      assert.equal(
        valid(candidate, [{ ...rows[0], ...patch }, rows[1]]),
        false,
      );
    assert.deepEqual(old, snapshot);
  });

import { chromium } from "playwright";
test("first-party renderer requests drafts only", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  for (const [flex, n] of [
    [false, 4],
    [true, 2],
    [true, 3],
    [true, 4],
  ]) {
    const { files } = variant("zh-CN", flex);
    await page.setContent("<textarea></textarea><iframe></iframe>");
    await page.evaluate(() => {
      globalThis.commands = [];
      globalThis.onmessage = ({ data }) => {
        globalThis.commands.push(data.command);
        if (data.command === "composer.set_draft")
          globalThis.document.querySelector("textarea").value =
            data.payload.text;
      };
    });
    const frame = page.frames()[1];
    await frame.setContent(files["renderers/player-options.html"]);
    await frame.addStyleTag({ content: files["assets/player-options.css"] });
    await frame.addScriptTag({ content: files["scripts/player-options.js"] });
    await frame.evaluate(
      (data) =>
        globalThis.postMessage(
          {
            namespace: "narraeon.extension.v1",
            type: "render.update",
            payload: { content: JSON.stringify(data) },
          },
          "*",
        ),
      rows.slice(0, n),
    );
    const buttons = frame.getByRole("button");
    await buttons.first().waitFor();
    assert.equal(await buttons.count(), n);
    for (let i = 0; i < n; i++) {
      assert.equal(await buttons.nth(i).innerText(), rows[i].label);
      await buttons.nth(i).click();
      await page.waitForFunction(
        (text) => globalThis.document.querySelector("textarea").value === text,
        rows[i].prompt,
      );
    }
    await page.locator("textarea").fill("自由输入");
    assert.equal(await page.locator("textarea").inputValue(), "自由输入");
    assert.deepEqual(
      await page.evaluate(() => globalThis.commands),
      Array(n).fill("composer.set_draft"),
    );
  }
});
