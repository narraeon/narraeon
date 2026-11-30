import { afterEach, expect, test, vi } from "vitest";
import { ReadTarget } from "../../src/web/ReadTarget.ts";
import { RuntimeClient } from "../../src/web/runtimeClient.ts";

// Exercise the real client decoder through the page's read-only recovery boundary.
function interrupted(): Response {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"protocol":'));
        controller.error(new TypeError("terminated"));
      },
    }),
    { status: 200 },
  );
}
function restored(): Response {
  return Response.json({
    protocol: "narraeon.runtime/v1",
    result: "restored story",
  });
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

for (const background of [false, true])
  test(`200 headers followed by body interruption recover once after waiting (${background ? "background" : "initial"})`, async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => Promise.resolve(interrupted()))
      .mockImplementation(() => Promise.resolve(restored()));
    vi.stubGlobal("fetch", fetch);
    const client = new RuntimeClient();
    const apply = vi.fn();
    const sync = vi.fn();
    const target = new ReadTarget({
      load: () => client.request({ type: "workspace.read" }),
      apply,
      onSyncFailure: sync,
    });
    const read = background ? target.refresh() : target.read();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(await read).toBe("restored story");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith("restored story");
    expect(sync).toHaveBeenLastCalledWith(false);
  });

for (const body of [
  interrupted,
  () => new Response("<html>down</html>"),
  () => new Response("{}"),
])
  test(`persistent ${body.name || "malformed"} responses retain the last story until a successful manual read`, async () => {
    vi.useFakeTimers();
    let response = restored;
    const fetch = vi.fn(() => Promise.resolve(response()));
    vi.stubGlobal("fetch", fetch);
    const client = new RuntimeClient();
    const apply = vi.fn();
    const sync = vi.fn();
    const target = new ReadTarget({
      load: () => client.request({ type: "workspace.read" }),
      apply,
      onSyncFailure: sync,
    });
    await target.read();
    response = body;
    const read = target.refresh();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await read).toBeNull();
    const calls = fetch.mock.calls.length;
    expect(calls).toBe(body === interrupted ? 3 : 2);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenLastCalledWith(true, expect.any(Error));
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetch).toHaveBeenCalledTimes(calls);
    response = restored;
    expect(await target.recover()).toBe("restored story");
    expect(sync).toHaveBeenLastCalledWith(false);
  });

test("a command with interrupted 200 response is sent once and only followed by an immediate read", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn((_url: string, init: RequestInit) => {
    const { request } = JSON.parse(init.body as string) as {
      request: { type: string };
    };
    return Promise.resolve(
      request.type === "content.create" ? interrupted() : restored(),
    );
  });
  vi.stubGlobal("fetch", fetch);
  const client = new RuntimeClient();
  const target = new ReadTarget({
    load: () => client.request({ type: "workspace.read" }),
    apply: vi.fn(),
    onSyncFailure: vi.fn(),
  });
  await expect(
    target.command(() => client.request({ type: "content.create" })),
  ).rejects.toMatchObject({
    reason: "body_interrupted",
    requestType: "content.create",
  });
  expect(
    fetch.mock.calls.map(
      ([, init]) =>
        (JSON.parse(init.body as string) as { request: { type: string } })
          .request.type,
    ),
  ).toEqual(["content.create", "workspace.read"]);
  expect(vi.getTimerCount()).toBe(0);
});
