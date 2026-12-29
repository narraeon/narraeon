// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import {
  readAndroidWorldBackground,
  saveAndroidWorldBackground,
} from "../../src/web/androidBridge.ts";
import { useWorldBackgrounds } from "../../src/web/useWorldBackgrounds.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("the Android bridge distinguishes the default, no background and an encoded image choice", async () => {
  const messages = new EventTarget();
  const postMessage = vi.fn();
  vi.stubGlobal("NarraeonAndroid", {
    addEventListener: messages.addEventListener.bind(messages),
    removeEventListener: messages.removeEventListener.bind(messages),
    postMessage,
  });
  const reply = (data: string) =>
    messages.dispatchEvent(new MessageEvent("message", { data }));
  const selected = readAndroidWorldBackground("world:1");
  expect(postMessage).toHaveBeenLastCalledWith(
    "read-world-background:world%3A1",
  );
  reply("world-background:elsewhere:default");
  reply("world-background:world%3A1:choice:image%3A2");
  await expect(selected).resolves.toBe("image:2");
  for (const [value, wire] of [
    [null, "default"],
    ["", "choice:"],
    ["image:2", "choice:image%3A2"],
  ] as const) {
    saveAndroidWorldBackground("world:1", value);
    expect(postMessage).toHaveBeenLastCalledWith(
      "save-world-background:world%3A1:" + wire,
    );
    const reread = readAndroidWorldBackground("world:1");
    reply("world-background:world%3A1:" + wire);
    await expect(reread).resolves.toBe(value);
  }
  vi.useFakeTimers();
  const unavailable = readAndroidWorldBackground("world:1");
  await vi.advanceTimersByTimeAsync(2000);
  await expect(unavailable).resolves.toBeUndefined();
});

test("a relaunched WebView restores its world choice even with fresh site storage", async () => {
  const native = new Map<string, string>();
  const requests: string[] = [];
  function launch() {
    const events = new EventTarget();
    const local = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => local.set(key, value),
      removeItem: (key: string) => local.delete(key),
    });
    vi.stubGlobal("NarraeonAndroid", {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
      postMessage: (message: string) => {
        requests.push(message);
        const [, world, ...value] = message.split(":");
        if (!world) throw new Error("Missing world ID");
        const setting = value[0] === "blend" ? world + ":blend" : world;
        if (message.startsWith("save-world-background:"))
          native.set(
            setting,
            (setting === world ? value : value.slice(1)).join(":"),
          );
        else
          queueMicrotask(() =>
            events.dispatchEvent(
              new MessageEvent("message", {
                data:
                  "world-background:" +
                  setting +
                  ":" +
                  (native.get(setting) ?? "default"),
              }),
            ),
          );
      },
    });
  }
  const images = [
    { id: "first", title: "First", assetUrl: "/first.png" },
    { id: "second", title: "Second", assetUrl: "/second.png" },
  ];
  const client = { request: () => Promise.resolve(images) };
  const open = (world: string) =>
    renderHook(() => useWorldBackgrounds(client, world));
  launch();
  let page = open("first-world");
  await waitFor(() => expect(page.result.current.selected?.id).toBe("first"));
  act(() => page.result.current.choose("second"));
  act(() => {
    page.result.current.adjustBlend("imageOpacity", 25);
    page.result.current.adjustBlend("imageOpacity", 30);
    page.result.current.adjustBlend("textBackdropOpacity", 93);
  });
  expect(
    requests.filter((message) =>
      message.startsWith("save-world-background:first-world:blend:"),
    ),
  ).toEqual([]);
  act(() => page.result.current.finishBlend());
  expect(
    requests.filter((message) =>
      message.startsWith("save-world-background:first-world:blend:"),
    ),
  ).toEqual(["save-world-background:first-world:blend:30,93"]);
  page.unmount();
  launch();
  page = open("first-world");
  await waitFor(() => expect(page.result.current.selected?.id).toBe("second"));
  expect(page.result.current.blend).toEqual({
    imageOpacity: 30,
    textBackdropOpacity: 93,
  });
  page.unmount();
  page = open("another-world");
  await waitFor(() => expect(page.result.current.selected?.id).toBe("first"));
  expect(page.result.current.blend).toEqual({
    imageOpacity: 65,
    textBackdropOpacity: 40,
  });
  act(() => page.result.current.choose(""));
  page.unmount();
  launch();
  page = open("another-world");
  await waitFor(() => expect(page.result.current.images).toHaveLength(2));
  expect(page.result.current.selected).toBeUndefined();
  page.unmount();
  const before = requests.length;
  const empty = { request: () => Promise.resolve([]) };
  const old = renderHook(() => useWorldBackgrounds(empty, "old-world"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(old.result.current.images).toHaveLength(0);
  expect(requests).toHaveLength(before);
  old.unmount();

  const modernClient = {
    request: vi.fn(() =>
      Promise.resolve({
        assets: [
          { ...images[0], legacyBackgroundId: "old-background" },
          images[1],
        ],
      }),
    ),
  };
  const openModern = (readingOpen: boolean) =>
    renderHook(
      ({ open, auto }) =>
        useWorldBackgrounds(
          modernClient,
          "media-world",
          auto ? images[0] : undefined,
          0,
          open,
        ),
      { initialProps: { open: readingOpen, auto: true } },
    );
  let modernPage = openModern(false);
  await waitFor(() =>
    expect(modernPage.result.current.selected?.id).toBe("first"),
  );
  expect(modernClient.request).not.toHaveBeenCalled();
  modernPage.rerender({ open: true, auto: true });
  await waitFor(() => expect(modernPage.result.current.images).toHaveLength(2));
  modernPage.rerender({ open: false, auto: false });
  expect(modernPage.result.current.selected).toBeUndefined();
  // A stale cached legacy asset is not an automatic background once the
  // authoritative automatic projection has removed it.
  modernPage.rerender({ open: false, auto: true });
  act(() => modernPage.result.current.choose("second"));
  expect(modernPage.result.current.selected?.id).toBe("second");
  modernPage.unmount();
  launch();
  modernPage = openModern(false);
  // Never briefly substitute the automatic scene for a stored locked image.
  expect(modernPage.result.current.selected).toBeUndefined();
  await waitFor(() =>
    expect(modernPage.result.current.selected?.id).toBe("second"),
  );
  expect(modernClient.request).toHaveBeenCalledTimes(2);
});
