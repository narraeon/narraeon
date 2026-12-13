import test from "node:test";
import assert from "node:assert/strict";
import { orchestrationEditorSystem } from "../../src/runtime/orchestration/EditorSystem.ts";
import { candidate } from "./guide.mjs";
for (const locale of ["zh-CN", "en"])
  test(locale, () => {
    const full = orchestrationEditorSystem(locale);
    const { system, pages } = candidate(locale);
    assert.ok(
      system.includes(
        full.slice(full.indexOf("\n3. **") + 1, full.indexOf("## 3.")),
      ),
    );
    assert.equal(pages.length, 3);
    for (const { offset, limit, title } of pages) {
      const body = full.slice(offset, offset + limit);
      assert.ok(body.startsWith(title));
      assert.ok(!system.includes(body));
      assert.ok(system.includes(title));
    }
    assert.ok(system.includes(full.slice(full.indexOf("## 6."))));
  });

import { settleEditorTools } from "../../src/runtime/orchestration/EditorTools.ts";
for (const locale of ["zh-CN", "en"])
  test("reference pages grant no edit proof " + locale, async () => {
    const full = orchestrationEditorSystem(locale);
    const name = "orchestration_reference_read";
    const authorization = {
      revision: "r",
      epoch: "e",
      head: "h",
      reads: [],
      sourceEvidence: [],
    };
    for (const { offset, limit } of candidate(locale).pages) {
      let cursor = offset;
      let text = "";
      while (cursor < offset + limit) {
        const result = await settleEditorTools({
          calls: [
            {
              id: "read",
              name,
              arguments: {
                topic: "runtime-guide",
                offset: cursor,
                limit: Math.min(256, offset + limit - cursor),
              },
            },
          ],
          allowedTools: new Set([name]),
          authorization,
          locale,
        });
        assert.deepEqual(result.authorization, authorization);
        assert.equal(result.publication, undefined);
        const page = JSON.parse(result.results[0].markdown);
        assert.equal(page.length, full.length);
        assert.equal(page.offset, cursor);
        assert.ok(page.nextOffset > cursor);
        cursor = page.nextOffset;
        text += page.text;
      }
      assert.equal(text, full.slice(offset, offset + limit));
    }
  });
