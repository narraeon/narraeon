// @vitest-environment jsdom
import { createElement, useEffect } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { MediaLibraryView } from "../../src/protocol/media.ts";
import {
  MediaWorkspaceProvider,
  useMediaLibrary,
  useMediaWorkspace,
  useMediaObservation,
} from "../../src/web/MediaWorkspace.tsx";
import { RuntimeClient } from "../../src/web/runtimeClient.ts";
afterEach(cleanup);
const oldView: MediaLibraryView = { assets: [], visualStyle: "old-snapshot" };
const newView: MediaLibraryView = { assets: [], visualStyle: "new-snapshot" };
const owner = { kind: "package" as const, id: "review" };
const fixture = () => {
  const client = new RuntimeClient();
  const old = Promise.withResolvers<MediaLibraryView>();
  const next = Promise.withResolvers<MediaLibraryView>();
  const request = vi
    .spyOn(client, "request")
    .mockImplementation(() =>
      request.mock.calls.length === 1 ? old.promise : next.promise,
    );
  function Consumer({ stamp }: { stamp?: string }) {
    const library = useMediaLibrary();
    useMediaObservation(stamp);
    return createElement("output", {}, library?.visualStyle ?? "loading");
  }
  function page(stamp: string, world = false) {
    return createElement(MediaWorkspaceProvider, {
      client,
      owner,
      modelConfigured: true,
      onConfigureImages: () => undefined,
      ...(world ? {} : { observationStamp: stamp }),
      children: createElement(Consumer, world ? { stamp } : {}),
    });
  }
  return { request, old, next, page, client };
};
for (const world of [false, true])
  test(`initial in-flight read must not miss ${world ? "world" : "authoring"} observation`, async () => {
    const { request, old, next, page } = fixture();
    const mounted = render(page("stamp:1", world));
    expect(request).toHaveBeenCalledTimes(1);
    mounted.rerender(page("stamp:2", world));
    await act(async () => {
      old.resolve(oldView);
      await old.promise;
    });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2), {
      timeout: 300,
    });
    await act(async () => {
      next.resolve(newView);
      await next.promise;
    });
    await screen.findByText("new-snapshot");
  });
test("local mutation invalidates old response synchronously before next effect", async () => {
  const { request, old, next, client } = fixture();
  let invalidate: () => void = () => {
    throw Error("not mounted");
  };
  function Consumer() {
    const library = useMediaLibrary();
    const workspace = useMediaWorkspace()!;
    useEffect(() => {
      invalidate = workspace.notifyChanged;
    }, [workspace.notifyChanged]);
    return createElement("output", {}, library?.visualStyle ?? "loading");
  }
  render(
    createElement(MediaWorkspaceProvider, {
      client,
      owner,
      modelConfigured: true,
      onConfigureImages: () => undefined,
      children: createElement(Consumer),
    }),
  );
  expect(request).toHaveBeenCalledTimes(1);
  await act(async () => {
    invalidate();
    old.resolve(oldView);
    await old.promise;
  });
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("old-snapshot")).toBeNull();
  await act(async () => {
    next.resolve(newView);
    await next.promise;
  });
  await screen.findByText("new-snapshot");
});
