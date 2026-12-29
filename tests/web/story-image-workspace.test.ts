// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import * as storyVisualBlocks from "../../src/shared/story-visual-blocks.ts";
import {
  StoryImageProvider,
  StoryWithImages,
} from "../../src/web/StoryImageWorkspace.tsx";

vi.mock("../../src/shared/story-visual-blocks.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof storyVisualBlocks>();
  return { ...actual, storyVisualSections: vi.fn(actual.storyVisualSections) };
});
afterEach(cleanup);

test("streaming and unchanged association refreshes do not reparse the committed story", async () => {
  const committed = Array.from({ length: 40 }, (_, index) => `旧正文 ${index}`);
  const request = vi.fn(() =>
    Promise.resolve([{ messageId: "old", assetId: "image" }]),
  );
  const client = { request };
  function scene(stream: string, revision = "same") {
    return createElement(StoryImageProvider, {
      client,
      worldId: "world",
      revision,
      children: [
        ...committed.map((text) =>
          createElement(StoryWithImages, { key: text, text, messageId: text }),
        ),
        createElement(StoryWithImages, {
          key: "live",
          text: stream,
          streaming: true,
        }),
      ],
    });
  }
  const { rerender } = render(scene("新正文"));
  await act(() => Promise.resolve());
  expect(request).toHaveBeenCalledTimes(1);
  const parse = vi.mocked(storyVisualBlocks.storyVisualSections);
  parse.mockClear();
  for (let index = 0; index < 5; index++)
    await act(() => {
      rerender(scene(`新正文 ${index}`));
      return Promise.resolve();
    });
  expect(parse.mock.calls.filter(([text]) => committed.includes(text))).toEqual(
    [],
  );
  expect(parse).toHaveBeenCalledTimes(5);

  parse.mockClear();
  await act(() => {
    rerender(scene("新正文 4", "next"));
    return Promise.resolve();
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(parse).not.toHaveBeenCalled();
});
